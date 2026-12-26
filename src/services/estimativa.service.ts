// Estimativa de gasto por dia do roteiro (pedido do dono do produto em 06/12/2026).
// Não chama IA nem espera serviço externo: lê o próprio texto do roteiro, que já traz o custo de cada parada
// ("💰 Custo: R$ 60 a R$ 90 por pessoa") e os trechos de carro ("~17 min de carro (5,3 km)"), multiplica
// pelo tamanho do grupo e devolve FAIXAS. É sempre uma estimativa: o app mostra o aviso junto.
//
// Regras de 24/12/2026 (RA-ROT-30 e RA-ROT-31): valor por pessoa e total do grupo (D-596), parada sem preço
// nunca entra como zero (D-598), duas moedas quando a do destino é diferente da de origem (D-597, D-604) e,
// fora do Brasil, o carro de aplicativo sai só com os quilômetros (a tarifa de config.estimativa é brasileira).
// Os campos antigos da resposta continuam iguais (valores em reais, para o grupo): os apps já instalados leem
// só eles. Tudo o que é novo vem em campos novos. A cotação é a última que cambio.service guardou em memória.
import { config } from '../config'
import { lerParadas, ehLogistica, type Parada } from './roteiro-texto'
import { MOEDAS, MOEDA_DO_BRASIL, moedaDoLugar, moedaDoPais, paisesDoLugar } from './moedas'
import { cotacaoGuardada, type Cotacao } from './cambio.service'

export interface Faixa { min: number; max: number }
export type TipoDeGasto = 'comida' | 'passeio' | 'transporte'
export interface ItemEstimativa { nome: string; tipo: TipoDeGasto; min: number; max: number; porPessoa: boolean }
// Uma parada do dia na conta: com preço, sem custo ou com preço não encontrado (esta nunca vale zero)
export type SituacaoDoPreco = 'preco' | 'sem_custo' | 'sem_preco'
export interface ParadaEstimativa {
  nome: string
  tipo: 'comida' | 'passeio'
  situacao: SituacaoDoPreco
  porPessoa: Faixa | null     // valor de 1 pessoa (null quando não há preço)
  grupo: Faixa | null         // valor de todos que vão
}
export interface EstimativaPorPessoa {
  comida: Faixa | null
  passeios: Faixa | null
  transporte: Faixa | null    // o carro dividido por quem vai (1 carro a cada 4 pessoas)
  total: Faixa                // comida + passeios
  totalComTransporte: Faixa | null
}
export interface EstimativaDia {
  dia: number                 // 1 = primeiro dia
  comida: Faixa | null        // para o grupo todo
  passeios: Faixa | null      // ingressos e passeios pagos, para o grupo todo
  // Carro de aplicativo, se a pessoa usar: soma dos trechos de carro do dia (e traslados com preço).
  // Fora do Brasil, quando há trechos sem tarifa, vem null (o valor não existe): os quilômetros estão em "carro".
  transporte: (Faixa & { km: number; trechos: number }) | null
  total: Faixa                // comida + passeios
  totalComTransporte: Faixa | null
  itens: ItemEstimativa[]     // o que entrou na conta (valores por parada, já para o grupo)
  semPreco: string[]          // paradas em que o preço não foi encontrado (ficam fora do total)
  // ── campos novos (24/12/2026) ──
  porPessoa: EstimativaPorPessoa
  paradas: ParadaEstimativa[] // todas as paradas do dia que são um lugar, na ordem do roteiro
  carro: { km: number; trechos: number; semTarifa: boolean } | null // trechos de carro do dia; semTarifa = fora do Brasil, sem valor
}
export interface MoedasDaEstimativa {
  preco: string               // moeda dos valores desta resposta, a dos preços do roteiro (hoje sempre BRL)
  origem: string              // moeda de origem: a do país da cidade de origem do perfil; sem ela, a do Brasil
  destino: string | null      // moeda do país do destino; null = não deu para saber (ou mais de uma)
  paisDestino: string | null  // código do país do destino, quando é um só
  opcoes: string[]            // moedas que a pessoa pode escolher como origem (vazio = sem seletor)
  nomes: Record<string, string> // nome em português das moedas citadas acima
  // Cotação de referência: 1 unidade de `base` vale taxas[X] na moeda X. null = sem cotação: mostrar só a moeda do preço
  cotacao: { data: string; base: string; taxas: Record<string, number> } | null
}
export interface Estimativa {
  pessoas: { adultos: number; criancas: number; informado: boolean; rotulo: string; total: number }
  deCarro: boolean            // a pessoa viaja com o próprio carro: não faz sentido estimar aplicativo
  dias: EstimativaDia[]
  total: Faixa
  totalComTransporte: Faixa | null
  aviso: string
  // ── campos novos (24/12/2026) ──
  porPessoa: { total: Faixa; totalComTransporte: Faixa | null }
  semPrecoTotal: number       // quantas paradas ficaram fora do total, na viagem inteira
  foraDoBrasil: boolean       // o destino é em outro país (o carro de aplicativo sai sem valor)
  carroSemTarifa: boolean     // algum dia tem trecho de carro sem valor: o total não conta o carro de aplicativo
  moedas: MoedasDaEstimativa
  precosDe: string | null     // "AAAA-MM-DD": só vem quando os preços têm mais de 30 dias
}
// O que a rota sabe do roteiro e da pessoa, além do texto. Tudo opcional: sem nada, vale Brasil e reais.
export interface OpcoesDaEstimativa {
  destino?: string | null     // destino gravado no roteiro ("Praga - República Tcheca"); sem ele, lê do link de mapa das paradas
  origem?: string | null      // cidade de origem do perfil (Padrões da viagem)
  precosEm?: Date | string | null // quando o roteiro foi montado, que é quando os preços foram encontrados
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
  return { adultos, criancas, informado, rotulo, total }
}

// O preço escrito vale para 1 pessoa? ("por carro", "para o grupo", "diária" e parecidos valem para todos)
const ehPorPessoa = (t: string) => /por (?:pessoa|adulto|cabe[cç]a)/i.test(t)
  || !/por (?:carro|grupo|ve[ií]culo|casal|fam[ií]lia|mesa|hora|corrida|trecho|barco|buggy|bugue)|di[aá]ria|para (?:o grupo|a fam[ií]lia|fam[ií]lia|o casal)|aplicativo|t[aá]xi|\btotal\b/i.test(t)

// Como a moeda aparece escrita ao lado do número, além do código de 3 letras
const SIMBOLOS: Record<string, string> = { EUR: '€|euros?', USD: 'US\\$|d[oó]lares?(?: americanos?)?', GBP: '£|libras?(?: esterlinas?)?', JPY: '¥|ienes?' }

// Lê um custo escrito só na moeda do destino ("€ 12 a € 18 por pessoa", "150 CZK"). O valor volta nessa moeda.
// null = a linha não traz valor nessa moeda.
export function lerCustoNaMoeda(texto: string, moeda: string): { min: number; max: number; porPessoa: boolean } | null {
  if (!/^[A-Z]{3}$/.test(moeda)) return null
  const t = texto.replace(/\*/g, '').trim()
  const M = `(?:${SIMBOLOS[moeda] ? `${SIMBOLOS[moeda]}|` : ''}\\b${moeda}\\b)`
  const N = String.raw`(\d[\d.]*(?:,\d{1,2})?)`
  const faixa = t.match(new RegExp(`(?:${M}\\s*)?${N}\\s*(?:${M}\\s*)?(?:a|at[eé]|e|-|–|—)\\s*(?:${M}\\s*)?${N}(?:\\s*${M})?`, 'i'))
  const um = t.match(new RegExp(`${M}\\s*${N}|${N}\\s*${M}`, 'i'))
  let min: number, max: number
  if (faixa && new RegExp(M, 'i').test(faixa[0])) { const a = numero(faixa[1]), b = numero(faixa[2]); min = Math.min(a, b); max = Math.max(a, b) }
  else if (um) { min = max = numero(um[1] ?? um[2]) }
  else return null
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= 0) return null
  return { min, max, porPessoa: ehPorPessoa(t) }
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
  return { min, max, porPessoa: ehPorPessoa(t) }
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

// País (ou países) do roteiro: o destino gravado; sem ele, o que a maioria dos links de mapa das paradas diz
// (o link termina com o destino: "Castelo de São Jorge Lisboa - Portugal"). Lista vazia = não deu para saber.
function paisesDoRoteiro(destino: string | null | undefined, paradas: Parada[]): string[] {
  const doDestino = paisesDoLugar(destino)
  if (doDestino.length) return doDestino
  const votos = new Map<string, number>()
  let comLink = 0
  for (const p of paradas) {
    if (!p.consulta) continue
    comLink++
    const paises = paisesDoLugar(p.consulta)
    if (paises.length === 1) votos.set(paises[0], (votos.get(paises[0]) ?? 0) + 1)
  }
  const [maisVotado] = [...votos].sort((a, b) => b[1] - a[1])
  return maisVotado && maisVotado[1] > comLink / 2 ? [maisVotado[0]] : []
}

// Moedas da tela (RA-ROT-31). Os valores da resposta ficam na moeda dos preços (reais); o app converte com a
// cotação que vai junto. Sem cotação guardada, não vai cotação nenhuma e o app mostra só a moeda dos preços.
const ORIGENS_PARA_ESCOLHER = ['USD', 'EUR', 'GBP']
function moedasDaEstimativa(paisesDestino: string[], origemEscrita: string | null | undefined): { moedas: MoedasDaEstimativa; cotacao: Cotacao | null } {
  const preco = MOEDA_DO_BRASIL
  const doDestino = paisesDestino.map(moedaDoPais)
  const destino = doDestino.length && doDestino[0] && doDestino.every(m => m === doDestino[0]) ? doDestino[0] : null
  const origem = moedaDoLugar(origemEscrita) ?? MOEDA_DO_BRASIL
  // Só mexe com cotação quando alguma moeda da tela é diferente da moeda dos preços (viagem no Brasil não precisa)
  const cotacao = origem !== preco || (destino !== null && destino !== preco) ? cotacaoGuardada() : null
  const semRepetir = (l: string[]) => l.filter((x, i) => l.indexOf(x) === i)
  // Só a moeda de origem pode ser trocada, e só quando há duas moedas na tela (D-604)
  const opcoes = cotacao && destino !== null && destino !== origem
    ? semRepetir([origem, preco, ...ORIGENS_PARA_ESCOLHER]).filter(m => m !== destino && !!cotacao.taxas[m])
    : []
  const citadas = semRepetir([preco, origem, ...(destino ? [destino] : []), ...opcoes])
  const taxas: Record<string, number> = {}
  if (cotacao) for (const m of citadas) if (cotacao.taxas[m]) taxas[m] = cotacao.taxas[m]
  const serve = !!cotacao && !!taxas[preco] && Object.keys(taxas).length > 1
  return {
    cotacao: serve ? cotacao : null,
    moedas: {
      preco, origem, destino,
      paisDestino: paisesDestino.length === 1 ? paisesDestino[0] : null,
      opcoes: serve && opcoes.length > 1 ? opcoes : [],
      nomes: Object.fromEntries(citadas.map(m => [m, MOEDAS[m] ?? m])),
      cotacao: serve && cotacao ? { data: cotacao.data, base: cotacao.base, taxas } : null,
    },
  }
}

// "Preços de [data]" (D-598): só quando o roteiro foi montado há mais de 30 dias
const TRINTA_DIAS = 30 * 24 * 60 * 60 * 1000
function dataDosPrecos(quando: Date | string | null | undefined): string | null {
  const d = quando instanceof Date ? quando : typeof quando === 'string' && quando ? new Date(quando) : null
  if (!d || Number.isNaN(d.getTime()) || Date.now() - d.getTime() <= TRINTA_DIAS) return null
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d) // "AAAA-MM-DD"
}

export function estimarGastos(texto: string | null | undefined, grupo: string | null | undefined, transporteDaViagem?: string | null, opcoes?: OpcoesDaEstimativa): Estimativa | null {
  if (!texto) return null
  const { linhas, paradas, dias } = lerParadas(texto)
  if (!dias || !paradas.length) return null
  const pessoas = lerPessoas(grupo)
  const gente = pessoas.total // criança conta como adulto, na comida e nos ingressos (D-596)
  const carros = Math.max(1, Math.ceil(gente / 4)) // 1 carro a cada 4 pessoas
  const deCarro = transporteDaViagem === 'carro'
  const tarifa = config.estimativa
  const paisesDestino = paisesDoRoteiro(opcoes?.destino, paradas)
  const foraDoBrasil = paisesDestino.length > 0 && !paisesDestino.includes('BR')
  const { moedas, cotacao } = moedasDaEstimativa(paisesDestino, opcoes?.origem)
  // Custo escrito só na moeda do destino ("€ 15"): entra na conta convertido pela cotação de referência; sem cotação, fica sem preço
  const taxaDoDestino = moedas.destino && moedas.destino !== moedas.preco ? cotacao?.taxas[moedas.destino] ?? null : null
  const lerCustoDaParada = (custoTxt: string) => {
    const emReais = lerCusto(custoTxt)
    if (emReais || !taxaDoDestino || !moedas.destino) return emReais
    const fora = lerCustoNaMoeda(custoTxt, moedas.destino)
    const convertido = fora ? { ...fora, min: fora.min / taxaDoDestino, max: fora.max / taxaDoDestino } : null
    return convertido && convertido.max <= 5000 ? convertido : null
  }
  const inteira = (f: Faixa): Faixa => ({ min: Math.round(f.min), max: Math.round(f.max) })
  const saida: EstimativaDia[] = []
  let temCusto = false
  for (let d = 0; d < dias; d++) {
    const bruto: Record<TipoDeGasto, Faixa | null> = { comida: null, passeio: null, transporte: null } // para o grupo
    const cada: Record<TipoDeGasto, Faixa | null> = { comida: null, passeio: null, transporte: null }  // para 1 pessoa
    const itens: ItemEstimativa[] = []
    const lugares: ParadaEstimativa[] = []
    const semPreco: string[] = []
    let km = 0, trechos = 0
    for (const p of paradas.filter(x => x.dia === d)) {
      const bloco = linhas.slice(p.inicio + 1, p.fim)
      const linhaCusto = bloco.find(l => /💰|\bcusto\s*:/i.test(l))
      const custoTxt = linhaCusto ? linhaCusto.replace(/\*/g, '').replace(/^.*?custo\s*:\s*/i, '').trim() : ''
      if (linhaCusto) temCusto = true
      const tipo = tipoDaParada(p.nome, p.periodo, custoTxt, bloco.find(l => l.includes('💬')) ?? '')
      const custo = custoTxt ? lerCustoDaParada(custoTxt) : null
      const nome = p.nome.replace(/\*/g, '').trim()
      if (custo && custo.max > 0) {
        // Comida e ingressos multiplicam por quem vai; o que é cobrado do grupo (ou por carro) divide
        const doGrupo: Faixa = custo.porPessoa ? { min: custo.min * gente, max: custo.max * gente }
          : tipo === 'transporte' ? { min: custo.min * carros, max: custo.max * carros } : { min: custo.min, max: custo.max }
        const deCada: Faixa = { min: doGrupo.min / gente, max: doGrupo.max / gente }
        itens.push({ nome, tipo, ...doGrupo, porPessoa: custo.porPessoa })
        bruto[tipo] = soma(bruto[tipo], doGrupo)
        cada[tipo] = soma(cada[tipo], deCada)
        if (tipo !== 'transporte') lugares.push({ nome, tipo, situacao: 'preco', porPessoa: inteira(deCada), grupo: inteira(doGrupo) })
      } else if (tipo !== 'transporte') {
        if (custo) lugares.push({ nome, tipo, situacao: 'sem_custo', porPessoa: null, grupo: null })
        // Preço não encontrado (D-598): a parada aparece na conta, fica fora do total e nunca vale zero.
        // Parada sem a linha de custo também conta, a não ser que seja só logística (traslado, chegada, descanso).
        else if (custoTxt || !ehLogistica(nome)) { semPreco.push(nome); lugares.push({ nome, tipo, situacao: 'sem_preco', porPessoa: null, grupo: null }) }
      }
      // Trecho de carro até esta parada (o traslado com preço próprio já entrou acima: não soma duas vezes)
      const linhaTrajeto = bloco.find(l => l.trim().startsWith('🚗'))
      const kmDoTrecho = linhaTrajeto && !(tipo === 'transporte' && custo && custo.max > 0) ? lerTrechoDeCarro(linhaTrajeto) : null
      if (kmDoTrecho !== null) {
        km += kmDoTrecho; trechos++
        // A tarifa é brasileira: fora do Brasil o trecho conta só os quilômetros, sem valor
        if (!foraDoBrasil) {
          const doGrupo: Faixa = {
            min: Math.max(tarifa.appMinimaMin, kmDoTrecho * tarifa.appKmMin) * carros,
            max: Math.max(tarifa.appMinimaMax, kmDoTrecho * tarifa.appKmMax) * carros,
          }
          bruto.transporte = soma(bruto.transporte, doGrupo)
          cada.transporte = soma(cada.transporte, { min: doGrupo.min / gente, max: doGrupo.max / gente })
        }
      }
    }
    const redonda = (f: Faixa | null): Faixa | null => f ? { min: de5(f.min, false), max: Math.max(de5(f.max, true), de5(f.min, false)) } : null
    const semTarifa = foraDoBrasil && trechos > 0 // há trecho de carro sem valor: o dia fica sem o total com carro
    const comida = redonda(bruto.comida), passeios = redonda(bruto.passeio)
    const transp = deCarro || semTarifa ? null : redonda(bruto.transporte)
    const total = soma(comida, passeios) ?? { min: 0, max: 0 }
    const comidaDeCada = redonda(cada.comida), passeiosDeCada = redonda(cada.passeio)
    const transpDeCada = transp ? redonda(cada.transporte) : null
    const totalDeCada = soma(comidaDeCada, passeiosDeCada) ?? { min: 0, max: 0 }
    saida.push({
      dia: d + 1, comida, passeios,
      transporte: transp ? { ...transp, km: Math.round(km * 10) / 10, trechos } : null,
      total, totalComTransporte: transp ? soma(total, transp) : null,
      itens: itens.map(i => ({ ...i, min: Math.round(i.min), max: Math.round(i.max) })),
      semPreco,
      porPessoa: {
        comida: comidaDeCada, passeios: passeiosDeCada, transporte: transpDeCada,
        total: totalDeCada, totalComTransporte: transpDeCada ? soma(totalDeCada, transpDeCada) : null,
      },
      paradas: lugares,
      carro: !deCarro && trechos > 0 ? { km: Math.round(km * 10) / 10, trechos, semTarifa: foraDoBrasil } : null,
    })
  }
  if (!temCusto) return null // roteiro antigo, sem custo por parada: sem base para estimar
  const somaDosDias = (de: (x: EstimativaDia) => Faixa) => saida.reduce<Faixa>((a, x) => { const f = de(x); return { min: a.min + f.min, max: a.max + f.max } }, { min: 0, max: 0 })
  const total = somaDosDias(x => x.total)
  const carroSemTarifa = saida.some(x => x.carro?.semTarifa)
  // Com trecho de carro sem valor em algum dia, a viagem não tem "total com carro" (seria um total pela metade)
  const temTransporte = !carroSemTarifa && saida.some(x => x.transporte)
  const totalComTransporte = temTransporte ? somaDosDias(x => x.totalComTransporte ?? x.total) : null
  return {
    pessoas, deCarro, dias: saida, total, totalComTransporte, aviso: AVISO_ESTIMATIVA,
    porPessoa: {
      total: somaDosDias(x => x.porPessoa.total),
      totalComTransporte: temTransporte ? somaDosDias(x => x.porPessoa.totalComTransporte ?? x.porPessoa.total) : null,
    },
    semPrecoTotal: saida.reduce((n, x) => n + x.semPreco.length, 0),
    foraDoBrasil, carroSemTarifa, moedas,
    precosDe: dataDosPrecos(opcoes?.precosEm),
  }
}
