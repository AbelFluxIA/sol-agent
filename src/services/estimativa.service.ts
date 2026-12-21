// Estimativa de gasto por dia do roteiro (pedido do dono do produto em 06/12/2026).
// Não chama IA nem serviço externo: lê o próprio texto do roteiro, que já traz o custo de cada parada
// ("💰 Custo: R$ 60 a R$ 90 por pessoa") e os trechos de carro ("~17 min de carro (5,3 km)"), multiplica
// pelo tamanho do grupo e devolve FAIXAS. É sempre uma estimativa: o app mostra o aviso junto.
import { config } from '../config'
import { lerParadas } from './roteiro-texto'

export interface Faixa { min: number; max: number }
export type TipoDeGasto = 'comida' | 'passeio' | 'transporte'
export interface ItemEstimativa { nome: string; tipo: TipoDeGasto; min: number; max: number; porPessoa: boolean }
export interface EstimativaDia {
  dia: number                 // 1 = primeiro dia
  comida: Faixa | null        // para o grupo todo
  passeios: Faixa | null      // ingressos e passeios pagos, para o grupo todo
  // Carro de aplicativo, se a pessoa usar: soma dos trechos de carro do dia (e traslados com preço)
  transporte: (Faixa & { km: number; trechos: number }) | null
  total: Faixa                // comida + passeios
  totalComTransporte: Faixa | null
  itens: ItemEstimativa[]     // o que entrou na conta (valores por parada, já para o grupo)
  semPreco: string[]          // paradas pagas em que o roteiro não traz valor
}
export interface Estimativa {
  pessoas: { adultos: number; criancas: number; informado: boolean; rotulo: string }
  deCarro: boolean            // a pessoa viaja com o próprio carro: não faz sentido estimar aplicativo
  dias: EstimativaDia[]
  total: Faixa
  totalComTransporte: Faixa | null
  aviso: string
}

export const AVISO_ESTIMATIVA = 'É só uma estimativa, para você se planejar. Os preços mudam e a Sol não garante esses valores. Bebidas, compras, gorjetas e passeios opcionais não entram na conta.'

// "1.200,50" → 1200.5 · "2,00" → 2 · "24" → 24
function numero(s: string): number {
  const t = s.trim()
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return parseFloat(t.replace(/\./g, '').replace(',', '.'))
  return parseFloat(t.replace(',', '.'))
}

// Quantas pessoas vão, a partir do grupo gravado no roteiro ("sozinho", "casal", "família com 2 adultos e 1 criança (até 12 anos)")
// "Casal" só quando a pessoa disse que é casal. Em 20/12 quem viajava com uma amiga ficou gravada como "casal" (a
// pergunta só oferecia "sozinho, casal, família") e o roteiro veio com programa romântico. Olha o que a PESSOA
// escreveu na conversa: se ela citou amigo, amiga ou parente e não citou par (casal, namorado, marido, esposa...),
// o grupo vira "2 pessoas" com quem ela disse. Sem certeza, fica como veio.
export function grupoSemCasalErrado(grupo: string, perfil: string, falasDaPessoa: string[]): { grupo: string; perfil: string; mudou: boolean } {
  const igual = { grupo, perfil, mudou: false }
  if (!/\bcasal\b/i.test(grupo) && !/\bcasal\b/i.test(perfil)) return igual
  // sem acento: o \b do JavaScript não entende "irmã" e "mãe"
  const falas = falasDaPessoa.join(' \n ').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  if (/\b(casal|namorad[oa]|marido|espos[oa]|noiv[oa]|minha mulher|companheir[oa]|conjuge|lua de mel|romantic[oa]|parceir[oa]|a dois|nos dois|meu amor|meu bem|mozao)\b/.test(falas)) return igual
  const m = falas.match(/\b(?:com|e)\s+(?:(a|o|um|uma|minha|meu|minhas|meus|duas|dois|umas|uns)\s+)?(amigas?|amigos?|colegas?|irmas?|irmaos?|mae|pai|prim[oa]s?|filh[oa]s?|sobrinh[oa]s?|ti[oa]s?|avos?)\b/)
  if (!m) return igual
  const ESCRITA: Record<string, string> = { irma: 'irmã', irmas: 'irmãs', irmao: 'irmão', irmaos: 'irmãos', mae: 'mãe', avo: 'avó', avos: 'avós' }
  const quem = ESCRITA[m[2]] ?? m[2]
  const dois = /^(duas|dois)$/.test(m[1] ?? '')
  const plural = /s$/.test(m[2]) && !dois
  const feminino = /^(amiga|irma|mae|prima|filha|sobrinha|tia|avo)$/.test(m[2])
  // Quantas pessoas, se ela disse ("somos 4", "em 5 pessoas"); o rótulo não leva a palavra "casal" (lerPessoas contaria 2)
  const total = Number(falas.match(/\bsomos\s+(?:em\s+)?(\d{1,2})\b|\bem\s+(\d{1,2})\s+pessoas\b/)?.slice(1).find(Boolean) ?? 0)
  const novo = plural ? `${total >= 2 && total <= 12 ? `${total} pessoas: ` : ''}grupo com ${quem}`
    : dois ? `3 pessoas: com ${m[1]} ${quem}`
    : `2 pessoas: com ${m[2] === 'mae' ? 'a mãe' : m[2] === 'pai' ? 'o pai' : `${feminino ? 'uma' : 'um'} ${quem}`}`
  return {
    grupo: /\bcasal\b/i.test(grupo) ? novo : grupo,
    perfil: perfil.replace(/\bcasal\b/gi, plural || dois ? 'grupo de amigos ou familiares' : 'duas pessoas (amizade ou família, não é par romântico)'),
    mudou: true,
  }
}

export function lerPessoas(grupo: string | null | undefined): Estimativa['pessoas'] {
  const g = (grupo ?? '').toLowerCase()
  const n = (re: RegExp) => { const m = g.match(re); return m ? Math.min(Math.max(parseInt(m[1], 10), 0), 12) : null }
  let adultos = n(/(\d+)\s*adult/), criancas = n(/(\d+)\s*crian/) ?? 0
  let informado = true
  if (adultos === null) {
    const pessoas = n(/(\d+)\s*(?:pessoas|amig|viajantes)/)
    if (pessoas) adultos = Math.max(1, pessoas - criancas)
    else if (/casal|dois|duas|a dois/.test(g)) adultos = 2
    else if (/sozinh|solo|individual/.test(g)) adultos = 1
    else { adultos = 1; informado = false }
  }
  adultos = Math.max(1, adultos)
  const partes = [`${adultos} ${adultos === 1 ? 'adulto' : 'adultos'}`]
  if (criancas) partes.push(`${criancas} ${criancas === 1 ? 'criança' : 'crianças'}`)
  const total = adultos + criancas
  const rotulo = !informado ? 'por pessoa' : total === 1 ? 'para 1 pessoa' : criancas ? `para ${partes.join(' e ')}` : `para ${total} pessoas`
  return { adultos, criancas, informado, rotulo }
}

// Lê a linha "Custo" de uma parada. null = não dá para saber (paga, mas sem valor em reais).
export function lerCusto(texto: string): { min: number; max: number; porPessoa: boolean } | null {
  const t = texto.replace(/\*/g, '').trim()
  if (!t) return null
  const gratis = /gr[aá]tis|gratuit|entrada (?:franca|livre)|sem custo|inclu[ií]d[oa] n/i
  // Começa dizendo que é grátis: o que vem depois em reais é opcional (passeio de barco, consumo) e não entra
  if (new RegExp(`^(?:${gratis.source})`, 'i').test(t)) return { min: 0, max: 0, porPessoa: true }
  const N = String.raw`([\d.]+(?:,\d{1,2})?)`
  const faixa = t.match(new RegExp(String.raw`R\$\s*${N}\s*(?:\([^)]*\)\s*)?(?:a|at[eé]|e|-|–|—)\s*R\$\s*${N}`, 'i'))
  const um = t.match(new RegExp(String.raw`R\$\s*${N}`, 'i'))
  let min: number, max: number
  if (faixa) { const a = numero(faixa[1]), b = numero(faixa[2]); min = Math.min(a, b); max = Math.max(a, b) }
  else if (um) { min = max = numero(um[1]) }
  else return gratis.test(t) ? { min: 0, max: 0, porPessoa: true } : null
  if (!Number.isFinite(min) || !Number.isFinite(max) || max > 5000) return null // valor fora do razoável: melhor não somar
  const porPessoa = /por (?:pessoa|adulto|cabe[cç]a)/i.test(t)
    || !/por (?:carro|grupo|ve[ií]culo|casal|fam[ií]lia|mesa|hora|corrida|trecho|barco|buggy|bugue)|di[aá]ria|para (?:o grupo|a fam[ií]lia|fam[ií]lia|o casal)|aplicativo|t[aá]xi|\btotal\b/i.test(t)
  return { min, max, porPessoa }
}

const EH_TRANSPORTE = /traslado|transfer|aplicativo|t[aá]xi|\buber\b|passagem|balsa|ferry|ped[aá]gio|estacionamento/i
const EH_COMIDA_NOME = /restaurante|almo[cç]o|jantar|caf[eé]|lanch|\bbar\b|boteco|pizz|churrasc|padaria|sorvet|choperia|cervejaria|bistr[oô]|cantina|hamburg|a[cç]a[ií]|tapioc|peixaria|gastron|confeitaria|doceria|creperia|temakeria|sushi|galeteria|pastelaria|emp[oó]rio|rod[ií]zio|buffet|self-service|food|petiscaria|quiosque|barraca/i
const EH_COMIDA_CUSTO = /refei[cç][aã]o|prato|consumo m[eé]dio|rod[ií]zio|buffet|self-service|lanche|sobremesa|\bmenu\b|caf[eé]/i
const EH_COMIDA_PERIODO = /almo[cç]o|jantar|caf[eé]|lanche/i
// Restaurante sem "restaurante" no nome ("Tábua de Carne", "Bessa Grill"): vale o que a Sol escreveu no comentário,
// desde que o nome não seja claramente de atração.
const EH_COMIDA_NOME_2 = /grill|carne|steak|burger|trattoria|osteria|ristorante|tabern|tavern|brasserie|pub|cozinha|culin[aá]ria|sabor|tempero|frutos do mar|camar[aã]o|peixe|massas?/i
const EH_COMIDA_COMENTARIO = /almo[cç]|jant|refei[cç]|culin[aá]ria|gastronom|saborear|pratos?|card[aá]pio|petisc|degusta/i
const EH_ATRACAO_NOME = /museu|parque|praia|igreja|catedral|bas[ií]lica|pal[aá]cio|castelo|torre|trilha|passeio|mirante|centro cultural|teatro|zool|aqu[aá]rio|biblioteca|galeria|jardim|cachoeira|usina|mesquita|templo|feira|mercado/i

function tipoDaParada(nome: string, periodo: string, custo: string, comentario = ''): TipoDeGasto {
  if (EH_TRANSPORTE.test(custo) || /traslado|transfer/i.test(nome)) return 'transporte'
  if (EH_COMIDA_PERIODO.test(periodo) || EH_COMIDA_NOME.test(nome) || EH_COMIDA_CUSTO.test(custo) || EH_COMIDA_NOME_2.test(nome)) return 'comida'
  if (EH_COMIDA_COMENTARIO.test(comentario) && !EH_ATRACAO_NOME.test(nome)) return 'comida'
  return 'passeio'
}

// Trecho de carro até a parada: km (do texto, ou pelo tempo quando o texto não traz). null = não é de carro.
export function lerTrechoDeCarro(linha: string): number | null {
  const l = linha.replace(/\*/g, '')
  if (/a p[eé]|caminhando|de (?:[oô]nibus|barco|lancha|balsa|bicicleta|bike|metr[oô]|trem|bonde|buggy|bugue|catamar[aã]|avi[aã]o|voo)/i.test(l)) return null
  const tempo = l.match(/~\s*(\d+)(?:\s*-\s*(\d+))?\s*(h|min)/i)
  const minutos = tempo ? (tempo[2] ? (parseInt(tempo[1], 10) + parseInt(tempo[2], 10)) / 2 : parseInt(tempo[1], 10)) * (tempo[3].toLowerCase() === 'h' ? 60 : 1) : null
  const deCarro = /de (?:carro|uber|t[aá]xi|app|aplicativo)/i.test(l)
  if (!deCarro && !(minutos !== null && minutos > 10)) return null // sem meio escrito e curto: conta como a pé
  const km = l.match(/\(\s*([\d.,]+)\s*km\s*\)/i)
  const d = km ? numero(km[1]) : minutos !== null ? minutos * 0.45 : null // ~27 km/h na cidade
  return d !== null && Number.isFinite(d) && d > 0 && d <= 150 ? d : null // trecho de estrada longo não é corrida de aplicativo
}

const de5 = (v: number, cima: boolean) => (cima ? Math.ceil(v / 5) : Math.floor(v / 5)) * 5
const soma = (a: Faixa | null, b: Faixa | null): Faixa | null => (a || b) ? { min: (a?.min ?? 0) + (b?.min ?? 0), max: (a?.max ?? 0) + (b?.max ?? 0) } : null

export function estimarGastos(texto: string | null | undefined, grupo: string | null | undefined, transporteDaViagem?: string | null): Estimativa | null {
  if (!texto) return null
  const { linhas, paradas, dias } = lerParadas(texto)
  if (!dias || !paradas.length) return null
  const pessoas = lerPessoas(grupo)
  const fator = pessoas.adultos + pessoas.criancas * 0.5 // criança conta meia, na comida e nos ingressos
  const carros = Math.max(1, Math.ceil((pessoas.adultos + pessoas.criancas) / 4))
  const deCarro = transporteDaViagem === 'carro'
  const tarifa = config.estimativa
  const saida: EstimativaDia[] = []
  let temCusto = false
  for (let d = 0; d < dias; d++) {
    const bruto: Record<TipoDeGasto, Faixa | null> = { comida: null, passeio: null, transporte: null }
    const itens: ItemEstimativa[] = []
    const semPreco: string[] = []
    let km = 0, trechos = 0
    for (const p of paradas.filter(x => x.dia === d)) {
      const bloco = linhas.slice(p.inicio + 1, p.fim)
      const linhaCusto = bloco.find(l => /💰|\bcusto\s*:/i.test(l))
      const custoTxt = linhaCusto ? linhaCusto.replace(/\*/g, '').replace(/^.*?custo\s*:\s*/i, '').trim() : ''
      if (linhaCusto) temCusto = true
      const tipo = tipoDaParada(p.nome, p.periodo, custoTxt, bloco.find(l => l.includes('💬')) ?? '')
      const custo = custoTxt ? lerCusto(custoTxt) : null
      const nome = p.nome.replace(/\*/g, '').trim()
      if (custo && custo.max > 0) {
        const vezes = tipo === 'transporte' ? (custo.porPessoa ? pessoas.adultos + pessoas.criancas : carros) : custo.porPessoa ? fator : 1
        const item = { nome, tipo, min: custo.min * vezes, max: custo.max * vezes, porPessoa: custo.porPessoa }
        itens.push(item)
        bruto[tipo] = soma(bruto[tipo], item)
      } else if (!custo && custoTxt && tipo !== 'transporte') semPreco.push(nome)
      // Trecho de carro até esta parada (o traslado com preço próprio já entrou acima: não soma duas vezes)
      const linhaTrajeto = bloco.find(l => l.trim().startsWith('🚗'))
      const kmDoTrecho = linhaTrajeto && !(tipo === 'transporte' && custo && custo.max > 0) ? lerTrechoDeCarro(linhaTrajeto) : null
      if (kmDoTrecho !== null) {
        km += kmDoTrecho; trechos++
        bruto.transporte = soma(bruto.transporte, {
          min: Math.max(tarifa.appMinimaMin, kmDoTrecho * tarifa.appKmMin) * carros,
          max: Math.max(tarifa.appMinimaMax, kmDoTrecho * tarifa.appKmMax) * carros,
        })
      }
    }
    const redonda = (f: Faixa | null): Faixa | null => f ? { min: de5(f.min, false), max: Math.max(de5(f.max, true), de5(f.min, false)) } : null
    const comida = redonda(bruto.comida), passeios = redonda(bruto.passeio)
    const transp = deCarro ? null : redonda(bruto.transporte)
    const total = soma(comida, passeios) ?? { min: 0, max: 0 }
    saida.push({
      dia: d + 1, comida, passeios,
      transporte: transp ? { ...transp, km: Math.round(km * 10) / 10, trechos } : null,
      total, totalComTransporte: transp ? soma(total, transp) : null,
      itens: itens.map(i => ({ ...i, min: Math.round(i.min), max: Math.round(i.max) })),
      semPreco,
    })
  }
  if (!temCusto) return null // roteiro antigo, sem custo por parada: sem base para estimar
  const total = saida.reduce<Faixa>((a, x) => ({ min: a.min + x.total.min, max: a.max + x.total.max }), { min: 0, max: 0 })
  const temTransporte = saida.some(x => x.transporte)
  const totalComTransporte = temTransporte ? saida.reduce<Faixa>((a, x) => { const t = x.totalComTransporte ?? x.total; return { min: a.min + t.min, max: a.max + t.max } }, { min: 0, max: 0 }) : null
  return { pessoas, deCarro, dias: saida, total, totalComTransporte, aviso: AVISO_ESTIMATIVA }
}
