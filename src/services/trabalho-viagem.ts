// Viagem a trabalho (RA-ROT-29, D-575). Em "Criar roteiro" a pessoa diz que a viagem é a negócios, o horário
// de trabalho (o mesmo em todos os dias) e os dias da viagem em que NÃO trabalha. Nos dias de trabalho o
// roteiro traz só sugestões para o horário livre (em geral à noite, perto da hospedagem); nos dias sem
// trabalho, o roteiro completo de sempre.
// Sem esses campos no pedido (versões antigas do app, pedido pela conversa, viagem de lazer) nada daqui é usado.
import { lerParadas, ehLogistica, minutos, chaveDeNome } from './roteiro-texto'

export interface TrabalhoNaViagem {
  inicio: string        // HH:MM
  fim: string           // HH:MM, sempre depois do início
  diasLivres: string[]  // AAAA-MM-DD: dias da viagem marcados como "sem trabalho"
  chegada: string       // datas do pedido em que isto foi informado: o horário só vale para esta viagem
  saida: string
}
// Horário de trabalho de um dia, em minutos desde 00:00
export interface JanelaDeTrabalho { inicio: number; fim: number }

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/
const DATA = /^\d{4}-\d{2}-\d{2}$/
const emMinutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5))
export const horaDeMinutos = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
// Parada que começa a menos de 30 min do início do trabalho também conta como "dentro do horário de trabalho"
export const FOLGA_ANTES_DO_TRABALHO = 30

// Todas as datas da viagem, da chegada à volta (as duas contam), no máximo 16
function datasEntre(chegada: string, saida: string): string[] {
  const datas: string[] = []
  for (let t = Date.parse(`${chegada}T12:00:00Z`); t <= Date.parse(`${saida}T12:00:00Z`) && datas.length < 16; t += 86400000) datas.push(new Date(t).toISOString().slice(0, 10))
  return datas
}

// Lê o que o app mandou: motivo "negocios" e trabalho { inicio, fim, diasLivres }.
// - null: não é viagem a trabalho (campo ausente, formato estranho, ou todos os dias marcados como livres);
// - 'invalido': é viagem a trabalho, mas o horário não serve (hora fora do formato HH:MM ou fim que não vem depois do início);
// - senão, o horário pronto para usar, só com dias livres que caem dentro da viagem.
export function lerTrabalhoDoPedido(motivo: unknown, trabalho: unknown, chegada: unknown, saida: unknown): TrabalhoNaViagem | 'invalido' | null {
  if (motivo !== 'negocios' || !trabalho || typeof trabalho !== 'object' || Array.isArray(trabalho)) return null
  if (typeof chegada !== 'string' || typeof saida !== 'string' || !DATA.test(chegada) || !DATA.test(saida) || saida < chegada) return null
  const t = trabalho as Record<string, unknown>
  if (typeof t.inicio !== 'string' || typeof t.fim !== 'string' || !HORA.test(t.inicio) || !HORA.test(t.fim) || t.fim <= t.inicio) return 'invalido'
  const datas = datasEntre(chegada, saida)
  const livres = Array.isArray(t.diasLivres)
    ? [...new Set(t.diasLivres.filter((d): d is string => typeof d === 'string' && DATA.test(d) && datas.includes(d)))].sort()
    : []
  // Todos os dias sem trabalho: é uma viagem comum
  if (livres.length >= datas.length) return null
  return { inicio: t.inicio, fim: t.fim, diasLivres: livres, chegada, saida }
}

// Horário de trabalho de cada data do roteiro (null no dia sem trabalho). Devolve null quando não há o que
// aplicar: sem horário informado, horário de outra viagem (datas fora do pedido) ou nenhum dia de trabalho.
export function janelasDeTrabalho(t: TrabalhoNaViagem | null | undefined, datas: string[]): (JanelaDeTrabalho | null)[] | null {
  if (!t || !datas.length || !HORA.test(t.inicio ?? '') || !HORA.test(t.fim ?? '') || t.fim <= t.inicio || !Array.isArray(t.diasLivres)) return null
  if (datas.some(d => !DATA.test(d)) || datas[0] < t.chegada || datas[datas.length - 1] > t.saida) return null
  const janela: JanelaDeTrabalho = { inicio: emMinutos(t.inicio), fim: emMinutos(t.fim) }
  const lista = datas.map(d => (t.diasLivres.includes(d) ? null : janela))
  return lista.some(Boolean) ? lista : null
}

// O que o roteiro deve trazer num dia de trabalho, escrito para quem monta o roteiro (uma linha por data)
export function pedidoDoDiaDeTrabalho(j: JanelaDeTrabalho): string {
  const ini = horaDeMinutos(j.inicio), fim = horaDeMinutos(j.fim)
  const partes: string[] = []
  // Depois do trabalho: só quando sobra noite (trabalho que acaba até 21:30)
  const temNoite = j.fim <= 21 * 60 + 30
  if (temNoite) partes.push(`DEPOIS das ${fim}, de 1 a 3 paradas (uma delas o jantar), perto da hospedagem e com pouco deslocamento`)
  // Antes do trabalho: só quando o intervalo é longo (trabalho que começa das 10:30 em diante)
  const ateAntes = horaDeMinutos(Math.max(0, j.inicio - 45))
  if (j.inicio >= 13 * 60) partes.push(`de manhã, de 1 a 2 paradas perto da hospedagem e um almoço cedo, tudo terminando até ${ateAntes}`)
  else if (j.inicio >= 10 * 60 + 30) partes.push(`antes do trabalho, UMA parada curta (café da manhã ou passeio perto da hospedagem), terminando até ${ateAntes}`)
  if (!partes.length) partes.push(`quase não sobra horário livre: UMA sugestão só, um lugar para comer perto da hospedagem que esteja aberto logo depois das ${fim}`)
  return `TRABALHO das ${ini} às ${fim}, roteiro SÓ para o horário livre: ${partes.join('; ')}. NENHUMA parada começa entre ${horaDeMinutos(Math.max(0, j.inicio - FOLGA_ANTES_DO_TRABALHO))} e ${fim}.`
}

// Garantia que não depende da IA: nos dias de trabalho, a parada que começa dentro do horário de trabalho sai
// do roteiro. Traslado não é mexido. Se TODAS as paradas do dia cairiam fora, o dia fica como veio (dia sem
// nenhuma parada quebraria a leitura do roteiro); quem chama registra o caso.
export function tirarDoHorarioDeTrabalho(texto: string, janelas: (JanelaDeTrabalho | null)[]): { texto: string; tiradas: string[]; diasSemSaida: number[] } {
  const { linhas, paradas } = lerParadas(texto)
  const fora: typeof paradas = []
  const diasSemSaida: number[] = []
  for (let d = 0; d < janelas.length; d++) {
    const j = janelas[d]
    if (!j) continue
    const doDia = paradas.filter(p => p.dia === d && !ehLogistica(p.nome))
    const noTrabalho = doDia.filter(p => {
      const m = minutos(p.hora)
      return /dia\s*inteiro/i.test(p.periodo) || (m !== null && m >= j.inicio - FOLGA_ANTES_DO_TRABALHO && m < j.fim)
    })
    if (!noTrabalho.length) continue
    if (noTrabalho.length >= doDia.length) { diasSemSaida.push(d + 1); continue }
    // A parada que passa a ser a primeira do dia não pode dizer "a X min de" uma parada que saiu
    const primeira = doDia.find(p => !noTrabalho.includes(p))
    const antesDela = primeira ? noTrabalho.filter(p => p.inicio < primeira.inicio).map(p => chaveDeNome(p.nome)) : []
    if (primeira && antesDela.length) {
      for (let i = primeira.inicio; i < primeira.fim; i++) {
        if (!/^\s*🚗/.test(linhas[i])) continue
        const linha = chaveDeNome(linhas[i])
        if (antesDela.some(n => n.length >= 4 && linha.includes(n))) linhas[i] = '🚗 *Primeira parada do dia*'
        break
      }
    }
    fora.push(...noTrabalho)
  }
  if (!fora.length) return { texto, tiradas: [], diasSemSaida }
  const novo = [...linhas]
  for (const p of [...fora].sort((a, b) => b.inicio - a.inicio)) {
    // leva junto a linha em branco logo depois do bloco
    const ate = p.fim < novo.length && novo[p.fim].trim() === '' ? p.fim + 1 : p.fim
    novo.splice(p.inicio, ate - p.inicio)
  }
  return { texto: novo.join('\n'), tiradas: fora.map(p => `${p.nome.replace(/\*/g, '')} (${p.hora})`), diasSemSaida }
}
