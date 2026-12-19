// V2 · RPU: "Usar este roteiro" (tela do protótipo). Antes de montar o roteiro novo, a pessoa escolhe as datas dela
// e a Sol confere, parada por parada, se o lugar abre naquele dia e horário. É só uma conferência de leitura:
// não gasta roteiro, não grava nada e não substitui a conferência completa feita quando o roteiro é montado.
// Horário de funcionamento é dado do Google de uso imediato: fica só alguns minutos na memória, nunca no banco.
import { log } from '../logger'
import { roteiroPublico } from './rpu.service'
import { abertoEm, lerLugar, podeConsultarGoogle } from './verificacao.service'
import { geocodeDestination } from './weather.service'
import { minutos } from './roteiro-texto'

export interface ParadaConferida { dia: number; nome: string; estado: 'aberto' | 'fechado' | 'sem-dados'; texto: string }
export type Conferencia = { paradas: ParadaConferida[]; aviso?: string } | { erro: string } | 'nao-achei' | 'fora-do-ar'

const DATA = /^\d{4}-\d{2}-\d{2}$/
const MAX_PARADAS = 24
const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const somar = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const diaDaSemana = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay()
const dataCurta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

// Mesma pessoa mexendo nas datas várias vezes: o horário do lugar é lido uma vez e vale por 10 minutos
interface Lido { ate: number; achou: boolean; fechadoDeVez: boolean; periodos: Parameters<typeof abertoEm>[0] | null }
const lidos = new Map<string, Lido>()
async function lerHorario(nome: string, destino: string, centro: { lat: number; lng: number } | null): Promise<Lido | null> {
  const chave = `${destino}|${nome}`.toLowerCase()
  const g = lidos.get(chave)
  if (g && g.ate > Date.now()) return g
  if (!podeConsultarGoogle()) return null
  const lugar = await lerLugar(`${nome}, ${destino}`, centro, 'id,businessStatus,regularOpeningHours.periods').catch(() => null)
  const lido: Lido = { ate: Date.now() + 600_000, achou: !!lugar, fechadoDeVez: lugar?.estado === 'CLOSED_PERMANENTLY' || lugar?.estado === 'CLOSED_TEMPORARILY', periodos: lugar?.periodos ?? null }
  lidos.set(chave, lido)
  if (lidos.size > 800) { const agora = Date.now(); for (const [k, v] of lidos) if (v.ate < agora) lidos.delete(k) }
  return lido
}

export async function conferirParaDatas(codigo: string, chegada: string, saida: string): Promise<Conferencia> {
  const r = await roteiroPublico(codigo)
  if (!r) return 'nao-achei'
  if (r === 'despublicado') return 'fora-do-ar'
  if (!DATA.test(chegada) || !DATA.test(saida) || Number.isNaN(Date.parse(chegada)) || Number.isNaN(Date.parse(saida))) return { erro: 'Confira as datas da viagem.' }
  if (chegada < hojeBR()) return { erro: 'A data de ida já passou. Escolha uma data a partir de hoje.' }
  if (saida < chegada) return { erro: 'A data de volta precisa ser depois da ida.' }
  if ((Date.parse(saida) - Date.parse(chegada)) / 86400000 > 30) return { erro: 'Escolha um período de até 30 dias.' }

  let centro: { lat: number; lng: number } | null = null
  try { const c = await geocodeDestination(r.destino); centro = { lat: c.lat, lng: c.lon } } catch { /* sem o centro a busca segue só pelo nome */ }

  const todas = r.roteiro.flatMap(d => d.paradas.map(p => ({ dia: d.numero, nome: p.nome, hora: p.hora })))
  const diasEscolhidos = Math.round((Date.parse(saida) - Date.parse(chegada)) / 86400000) + 1
  const resultado: ParadaConferida[] = new Array(todas.length)
  let semConferencia = 0

  const conferir = async (i: number) => {
    const p = todas[i]
    const data = somar(chegada, p.dia - 1)
    if (data > saida) { resultado[i] = { dia: p.dia, nome: p.nome, estado: 'sem-dados', texto: 'Fica fora das suas datas' }; return }
    if (i >= MAX_PARADAS) { semConferencia++; resultado[i] = { dia: p.dia, nome: p.nome, estado: 'sem-dados', texto: 'A Sol confere quando montar o roteiro' }; return }
    const lido = await lerHorario(p.nome, r.destino, centro)
    if (!lido || !lido.achou) { semConferencia++; resultado[i] = { dia: p.dia, nome: p.nome, estado: 'sem-dados', texto: 'A Sol confere quando montar o roteiro' }; return }
    if (lido.fechadoDeVez) { resultado[i] = { dia: p.dia, nome: p.nome, estado: 'fechado', texto: 'Consta como fechado no Google' }; return }
    const min = minutos(p.hora)
    const aberto = min == null ? null : abertoEm(lido.periodos ?? undefined, diaDaSemana(data), min)
    resultado[i] = aberto === true
      ? { dia: p.dia, nome: p.nome, estado: 'aberto', texto: `Aberto em ${dataCurta(data)} às ${p.hora}` }
      : aberto === false
        ? { dia: p.dia, nome: p.nome, estado: 'fechado', texto: `Fechado em ${dataCurta(data)} às ${p.hora} (horário do Google)` }
        : { dia: p.dia, nome: p.nome, estado: 'sem-dados', texto: 'Sem horário cadastrado no Google' }
  }
  // Poucas consultas de cada vez, para não disparar uma rajada no Google
  let proxima = 0
  const fila = async () => { while (proxima < todas.length) { const i = proxima++; try { await conferir(i) } catch (err) { semConferencia++; resultado[i] = { dia: todas[i].dia, nome: todas[i].nome, estado: 'sem-dados', texto: 'A Sol confere quando montar o roteiro' }; log.warn('usar roteiro: parada sem conferência', { step: 'v2-usar', data: { error: (err as Error).message } }) } } }
  await Promise.all([fila(), fila(), fila(), fila()])

  const avisos: string[] = []
  if (diasEscolhidos < r.dias) avisos.push(`Este roteiro tem ${r.dias} dias e você escolheu ${diasEscolhidos}. A Sol monta com o que couber nas suas datas.`)
  else if (diasEscolhidos > r.dias) avisos.push(`Este roteiro tem ${r.dias} ${r.dias === 1 ? 'dia' : 'dias'} e você escolheu ${diasEscolhidos}. A Sol completa os outros dias.`)
  if (semConferencia) avisos.push('Algumas paradas não puderam ser conferidas agora. A Sol confere todas ao montar o roteiro.')
  return { paradas: resultado, ...(avisos.length ? { aviso: avisos.join(' ') } : {}) }
}
