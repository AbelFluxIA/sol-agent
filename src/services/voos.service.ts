// V2, área VOO: voos da viagem (Sol_V2_Especificacao_Social, seção 26).
// Busca de passagens e conferência de um voo pelo número usam a Ignav (RA-VOO-14): ela devolve preço,
// horários e o link de compra. A Sol não vende, não cobra e não emite passagem (RA-VOO-08).
// Para o fornecedor vão só aeroportos, datas, companhia e número do voo: nada da pessoa (RA-VOO-13).
// A Ignav não informa situação do voo (atraso, portão, cancelamento): isso depende de outro fornecedor (RA-VOO-03).
import prisma, { phoneVariants, getOrCreateConversation } from './database.service'
import { viagemDaPessoa } from './viagens.service'
import { log } from '../logger'
import { lerPadroes } from './padroes.service'

const BASE = 'https://ignav.com'
const chave = () => (process.env.IGNAV_API_KEY || '').trim()
export const voosLigado = () => chave().length > 10
const FONTE = 'Ignav'
// Teto geral de consultas pagas por dia (cada busca, aeroporto ou link é uma consulta); zera ao reiniciar
const TETO_DIA = Math.max(50, Number(process.env.VOOS_MAX_DIA) || 1500)
let usoDoDia = { dia: '', n: 0 }

export class ErroDeVoos extends Error { constructor(public status: number, mensagem: string) { super(mensagem) } }

async function ignav<T>(metodo: 'GET' | 'POST', caminho: string, corpo?: Record<string, unknown>): Promise<{ status: number; dados: T | null; codigo: string | null }> {
  if (!voosLigado()) throw new ErroDeVoos(503, 'A busca de voos ainda não está ligada.')
  const dia = new Date().toISOString().slice(0, 10)
  if (usoDoDia.dia !== dia) usoDoDia = { dia, n: 0 }
  if (usoDoDia.n >= TETO_DIA) { log.warn('teto diário de consultas de voo atingido', { step: 'voos' }); throw new ErroDeVoos(429, 'Muitas buscas de voo por hoje. Tente de novo amanhã.') }
  usoDoDia.n++
  for (let tentativa = 1; ; tentativa++) {
    const corte = new AbortController(); const relogio = setTimeout(() => corte.abort(), 45_000)
    try {
      const r = await fetch(BASE + caminho, { method: metodo, signal: corte.signal, headers: { 'X-Api-Key': chave(), ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined })
      const dados = (await r.json().catch(() => null)) as any
      const codigo: string | null = dados?.error?.code ?? null
      // 424 "unable_to_complete_request" e 503 "server_busy": a própria Ignav manda tentar de novo
      if ((r.status === 424 && codigo === 'unable_to_complete_request') || r.status === 503) { if (tentativa < 2) { await new Promise(ok => setTimeout(ok, 1500)); continue } }
      if (r.status === 401 || r.status === 402 || r.status === 403 || (r.status === 429)) log.error('a Ignav recusou a consulta (chave, cobrança ou teto do mês)', new Error(codigo ?? String(r.status)), { step: 'voos' })
      return { status: r.status, dados: r.ok ? (dados as T) : null, codigo }
    } catch (err) {
      if (tentativa < 2) continue
      log.warn('a Ignav não respondeu', { step: 'voos', data: { caminho, erro: String((err as Error)?.message).slice(0, 80) } })
      throw new ErroDeVoos(502, 'Não consegui consultar os voos agora. Tente de novo em instantes.')
    } finally { clearTimeout(relogio) }
  }
}

// ─── Guarda curta em memória (a Ignav permite reaproveitar uma busca por até 30 minutos) ───
class Guarda<T> {
  private m = new Map<string, { ate: number; v: T }>()
  constructor(private ms: number, private max: number) {}
  ler(k: string): T | undefined { const x = this.m.get(k); if (!x) return undefined; if (x.ate < Date.now()) { this.m.delete(k); return undefined } return x.v }
  por(k: string, v: T): T { if (this.m.size >= this.max) { const primeiro = this.m.keys().next().value; if (primeiro !== undefined) this.m.delete(primeiro) } this.m.set(k, { ate: Date.now() + this.ms, v }); return v }
}

// ─── Aeroportos ───
export interface Aeroporto { codigo: string; nome: string; cidade: string; pais: string }
const IATA = /^[A-Z]{3}$/
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
const aeroportos = new Guarda<Aeroporto[]>(7 * 86400_000, 3000)

export async function buscarAeroportos(texto: unknown): Promise<Aeroporto[]> {
  const q = semAcento(String(texto ?? '')).slice(0, 40)
  if (q.length < 2) return []
  const guardado = aeroportos.ler(q)
  if (guardado) return guardado
  const r = await ignav<any[]>('GET', `/api/airports?q=${encodeURIComponent(q)}&limit=8`)
  if (!Array.isArray(r.dados)) { if (r.status >= 500 || r.status === 424) throw new ErroDeVoos(502, 'Não consegui buscar aeroportos agora.'); return [] }
  const lista = r.dados.filter(a => a && IATA.test(String(a.code))).map((a): Aeroporto => ({ codigo: String(a.code), nome: String(a.name ?? '').slice(0, 80), cidade: String(a.city ?? '').slice(0, 60), pais: String(a.country ?? '').slice(0, 2) }))
  return aeroportos.por(q, lista)
}

/** Aeroporto de uma cidade escrita como no roteiro ("João Pessoa - PB"). Sem resultado, não chuta o mais perto. */
export async function aeroportoDaCidade(cidadeBruta: string | null | undefined): Promise<{ codigo: string; cidade: string } | null> {
  const partes = String(cidadeBruta ?? '').split(/\s*[-,/]\s*/)
  const nome = semAcento(partes[0] ?? '')
  if (nome.length < 3) return null
  const brasil = /^[A-Za-z]{2}$/.test((partes[1] ?? '').trim())
  const lista = await buscarAeroportos(nome)
  const mesma = lista.filter(a => semAcento(a.cidade) === nome)
  const escolhido = (brasil ? mesma.find(a => a.pais === 'BR') : undefined) ?? mesma[0] ?? null
  return escolhido ? { codigo: escolhido.codigo, cidade: (partes[0] ?? '').trim() || escolhido.cidade } : null
}

// ─── Busca de passagens (RA-VOO-08) ───
export interface Segmento { companhia: string | null; numero: string | null; operadora: string | null; origem: string; destino: string; partida: string; chegada: string; duracaoMin: number; aeronave: string | null }
export interface Trecho { companhia: string | null; duracaoMin: number; escalas: number; origem: string; destino: string; partida: string; chegada: string; segmentos: Segmento[] }
export interface Opcao { id: string; preco: number; moeda: string; mista: boolean; ida: Trecho; volta: Trecho | null }
export interface Busca { consultadoEm: string; fonte: string; opcoes: Opcao[] }

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
function trecho(t: any): Trecho | null {
  const segs: Segmento[] = (Array.isArray(t?.segments) ? t.segments : []).map((s: any): Segmento => ({
    companhia: typeof s?.marketing_carrier_code === 'string' ? s.marketing_carrier_code.slice(0, 3) : null,
    numero: typeof s?.flight_number === 'string' ? s.flight_number.slice(0, 6) : null,
    operadora: typeof s?.operating_carrier_name === 'string' ? s.operating_carrier_name.slice(0, 60) : null,
    origem: String(s?.departure_airport ?? '').slice(0, 3), destino: String(s?.arrival_airport ?? '').slice(0, 3),
    partida: String(s?.departure_time_local ?? '').slice(0, 19), chegada: String(s?.arrival_time_local ?? '').slice(0, 19),
    duracaoMin: Math.max(0, Math.round(Number(s?.duration_minutes) || 0)), aeronave: typeof s?.aircraft === 'string' ? s.aircraft.slice(0, 40) : null,
  })).filter((s: Segmento) => IATA.test(s.origem) && IATA.test(s.destino) && LOCAL.test(s.partida) && LOCAL.test(s.chegada))
  if (!segs.length) return null
  return { companhia: typeof t?.carrier === 'string' ? t.carrier.slice(0, 60) : null, duracaoMin: Math.max(0, Math.round(Number(t?.duration_minutes) || 0)), escalas: segs.length - 1,
    origem: segs[0].origem, destino: segs[segs.length - 1].destino, partida: segs[0].partida, chegada: segs[segs.length - 1].chegada, segmentos: segs }
}
const assinatura = (t: Trecho | null) => (t ? t.segmentos.map(s => `${s.companhia}${s.numero}@${s.partida}`).join('>') : '')

const DATA = /^\d{4}-\d{2}-\d{2}$/
const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const maisDias = (iso: string, n: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + n * 86400_000).toISOString().slice(0, 10)
const dataValida = (d: unknown): d is string => typeof d === 'string' && DATA.test(d) && !Number.isNaN(new Date(`${d}T12:00:00Z`).getTime())

const buscas = new Guarda<Busca>(30 * 60_000, 800)
// Só dá link de compra para uma opção que a própria Sol mostrou há pouco
const idsMostrados = new Guarda<true>(3 * 3600_000, 20_000)

export interface PedidoDeBusca { origem?: unknown; destino?: unknown; ida?: unknown; volta?: unknown; adultos?: unknown }
export function validarBusca(p: PedidoDeBusca): { origem: string; destino: string; ida: string; volta: string | null; adultos: number } | string {
  const origem = String(p.origem ?? '').toUpperCase().trim(), destino = String(p.destino ?? '').toUpperCase().trim()
  if (!IATA.test(origem) || !IATA.test(destino)) return 'Escolha o aeroporto de saída e o de chegada.'
  if (origem === destino) return 'A saída e a chegada são o mesmo aeroporto.'
  if (!dataValida(p.ida)) return 'Informe a data da ida.'
  const hoje = hojeBR()
  if (p.ida < hoje) return 'A data da ida já passou.'
  if (p.ida > maisDias(hoje, 330)) return 'As companhias ainda não vendem passagem para essa data. Escolha uma data mais próxima.'
  const volta = p.volta == null || p.volta === '' ? null : p.volta
  if (volta !== null && (!dataValida(volta) || volta < p.ida)) return 'A volta precisa ser no mesmo dia da ida ou depois.'
  if (volta !== null && volta > maisDias(hoje, 330)) return 'As companhias ainda não vendem passagem para a data da volta.'
  const adultos = Math.min(9, Math.max(1, Math.round(Number(p.adultos) || 1)))
  return { origem, destino, ida: p.ida, volta, adultos }
}

/** Até 5 opções, da mais barata para a mais cara (sem opção paga nem patrocinada: RA-VOO-09) */
export async function buscarPassagens(pedido: { origem: string; destino: string; ida: string; volta: string | null; adultos: number }): Promise<Busca & { daGuarda: boolean }> {
  const k = `${pedido.origem}|${pedido.destino}|${pedido.ida}|${pedido.volta ?? ''}|${pedido.adultos}`
  const guardada = buscas.ler(k)
  if (guardada) return { ...guardada, daGuarda: true }
  const corpo: Record<string, unknown> = { origin: pedido.origem, destination: pedido.destino, departure_date: pedido.ida, adults: pedido.adultos, market: 'BR' }
  if (pedido.volta) corpo.return_date = pedido.volta
  const r = await ignav<any>('POST', pedido.volta ? '/api/fares/round-trip' : '/api/fares/one-way', corpo)
  if (!r.dados) {
    if (r.status === 404 || r.codigo === 'unsupported_search') return { consultadoEm: new Date().toISOString(), fonte: FONTE, opcoes: [], daGuarda: false }
    if (r.status === 400) throw new ErroDeVoos(400, r.codigo === 'invalid_airport_code' ? 'Não reconheci um dos aeroportos. Escolha de novo na lista.' : 'Não consegui buscar com esses dados. Confira os aeroportos e as datas.')
    throw new ErroDeVoos(r.status === 429 || r.status === 402 ? 503 : 502, 'Não consegui consultar os voos agora. Tente de novo em instantes.')
  }
  const vistos = new Set<string>()
  const opcoes: Opcao[] = []
  for (const it of Array.isArray(r.dados.itineraries) ? r.dados.itineraries : []) {
    const preco = Number(it?.price?.amount), ida = trecho(it?.outbound), volta = pedido.volta ? trecho(it?.inbound) : null
    if (!(preco > 0) || !ida || (pedido.volta && !volta) || typeof it?.ignav_id !== 'string') continue
    const marca = `${assinatura(ida)}|${assinatura(volta)}`
    if (vistos.has(marca)) continue
    vistos.add(marca)
    opcoes.push({ id: it.ignav_id.slice(0, 80), preco, moeda: String(it.price.currency ?? 'BRL').slice(0, 3), mista: !!it.has_mixed_carriers, ida, volta })
  }
  opcoes.sort((a, b) => a.preco - b.preco || (a.ida.duracaoMin + (a.volta?.duracaoMin ?? 0)) - (b.ida.duracaoMin + (b.volta?.duracaoMin ?? 0)))
  const cinco = opcoes.slice(0, 5)
  for (const o of cinco) idsMostrados.por(o.id, true)
  const observado = typeof r.dados.observed_at === 'string' && !Number.isNaN(Date.parse(r.dados.observed_at)) ? new Date(r.dados.observed_at).toISOString() : new Date().toISOString()
  return { ...buscas.por(k, { consultadoEm: observado, fonte: FONTE, opcoes: cinco }), daGuarda: false }
}

export interface LinkDeCompra { parceiro: string; tipo: 'companhia' | 'agencia' | null; tarifa: string | null; preco: number | null; moeda: string | null; trechos: ('ida' | 'volta')[]; url: string }
function linksDe(dados: any): LinkDeCompra[] {
  const links: LinkDeCompra[] = []
  const vistos = new Set<string>()
  for (const grupo of Array.isArray(dados?.booking_options) ? dados.booking_options : []) {
    const trechos = (Array.isArray(grupo?.legs) ? grupo.legs : []).map((l: unknown) => (l === 'inbound' ? 'volta' : 'ida')) as ('ida' | 'volta')[]
    for (const l of Array.isArray(grupo?.links) ? grupo.links : []) {
      let u: URL
      try { u = new URL(String(l?.url ?? '')) } catch { continue }
      if (u.protocol !== 'https:') continue
      const marca = `${u.hostname}|${trechos.join('+')}`
      if (vistos.has(marca)) continue
      vistos.add(marca)
      const preco = Number(l?.price?.amount)
      links.push({ parceiro: String(l?.provider_name ?? u.hostname).slice(0, 60), tipo: l?.provider_type === 'airline' ? 'companhia' : l?.provider_type === 'third_party' ? 'agencia' : null,
        tarifa: typeof l?.fare_name === 'string' ? l.fare_name.slice(0, 60) : null, preco: preco > 0 ? preco : null, moeda: preco > 0 ? String(l.price.currency ?? 'BRL').slice(0, 3) : null, trechos, url: u.toString() })
    }
  }
  return links.slice(0, 8)
}
const links = new Guarda<LinkDeCompra[]>(20 * 60_000, 2000)
export async function linksDeCompra(id: unknown): Promise<LinkDeCompra[] | null> {
  const ignavId = String(id ?? '')
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(ignavId) || !idsMostrados.ler(ignavId)) return null
  const guardado = links.ler(ignavId)
  if (guardado) return guardado
  const r = await ignav<any>('POST', '/api/fares/booking-links', { ignav_id: ignavId })
  if (!r.dados) { if (r.status === 404) return []; throw new ErroDeVoos(502, 'Não consegui abrir o link de compra agora. Tente de novo em instantes.') }
  return links.por(ignavId, linksDe(r.dados))
}

// ─── Meu voo (RA-VOO-01, 02, 07, 13) ───
export interface Voo { id: number; viagemId: number | null; companhia: string; companhiaNome: string | null; numero: string; data: string; origem: string; destino: string; partida: string | null; chegada: string | null; fonte: 'ignav' | 'pessoa' }
const VOOS_MAX = 30

export async function voosDaPessoa(phone: string): Promise<Voo[]> {
  const linhas = await prisma.$queryRaw<any[]>`
    select id::int as id, viagem_id::int as viagem_id, companhia, companhia_nome, numero, to_char(data, 'YYYY-MM-DD') as data, origem, destino, partida, chegada, fonte
      from public.sol_voos where phone = any(${phoneVariants(phone)}) order by data asc, partida asc nulls last limit 60`
  return linhas.map(l => ({ id: l.id, viagemId: l.viagem_id ?? null, companhia: l.companhia, companhiaNome: l.companhia_nome ?? null, numero: l.numero, data: l.data, origem: l.origem, destino: l.destino, partida: l.partida ?? null, chegada: l.chegada ?? null, fonte: l.fonte === 'ignav' ? 'ignav' : 'pessoa' }))
}

export interface PedidoDeVoo { viagemId?: unknown; companhia?: unknown; numero?: unknown; data?: unknown; origem?: unknown; destino?: unknown; partida?: unknown; chegada?: unknown }
function validarVoo(p: PedidoDeVoo): { companhia: string; numero: string; data: string; origem: string; destino: string } | string {
  const companhia = String(p.companhia ?? '').toUpperCase().trim(), numero = String(p.numero ?? '').toUpperCase().replace(/\s+/g, '').replace(/^0+(?=\d)/, '')
  const origem = String(p.origem ?? '').toUpperCase().trim(), destino = String(p.destino ?? '').toUpperCase().trim()
  if (!/^[A-Z0-9]{2}$/.test(companhia) || /^\d{2}$/.test(companhia)) return 'O código da companhia tem 2 letras. Ex.: LA, G3, AD.'
  if (!/^\d{1,4}[A-Z]?$/.test(numero)) return 'Confira o número do voo (só os números, até 4).'
  if (!IATA.test(origem) || !IATA.test(destino) || origem === destino) return 'Escolha o aeroporto de saída e o de chegada.'
  if (!dataValida(p.data)) return 'Informe a data do voo.'
  if (p.data < maisDias(hojeBR(), -1) || p.data > maisDias(hojeBR(), 365)) return 'A data do voo precisa ser de hoje até um ano à frente.'
  return { companhia, numero, data: p.data, origem, destino }
}

interface Conferido { companhiaNome: string | null; partida: string; chegada: string; duracaoMin: number }
const conferidos = new Guarda<Conferido | null>(60 * 60_000, 3000)
/** Procura o voo na Ignav pelo número e pela data. null = não achou (a Sol nunca inventa horário: RA-VOO-04). */
export async function conferirVoo(p: PedidoDeVoo): Promise<{ achou: true; voo: Conferido } | { achou: false } | { erro: string }> {
  const v = validarVoo(p)
  if (typeof v === 'string') return { erro: v }
  const k = `${v.companhia}|${v.numero}|${v.data}|${v.origem}|${v.destino}`
  let achado = conferidos.ler(k)
  if (achado === undefined) {
    const r = await ignav<any>('POST', '/api/fares/booking-links', { origin: v.origem, destination: v.destino, departure_date: v.data, outbound_carrier_code: v.companhia, outbound_flight_number: v.numero, market: 'BR' })
    if (!r.dados && r.status !== 404 && r.status !== 400 && r.codigo !== 'unsupported_search') throw new ErroDeVoos(502, 'Não consegui conferir o voo agora. Tente de novo em instantes.')
    const t = trecho(r.dados?.itinerary?.outbound)
    // Só vale quando a resposta traz exatamente o voo pedido, direto
    const confere = !!t && t.segmentos.length === 1 && t.segmentos[0].companhia === v.companhia && String(t.segmentos[0].numero ?? '').replace(/^0+(?=\d)/, '') === v.numero
    achado = conferidos.por(k, confere ? { companhiaNome: t!.companhia ?? t!.segmentos[0].operadora, partida: t!.partida, chegada: t!.chegada, duracaoMin: t!.duracaoMin } : null)
  }
  return achado ? { achou: true, voo: achado } : { achou: false }
}

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/
export async function salvarVoo(phone: string, p: PedidoDeVoo): Promise<{ id: number } | { erro: string; status: number }> {
  const v = validarVoo(p)
  if (typeof v === 'string') return { erro: v, status: 400 }
  const conv = await getOrCreateConversation(phone)
  let viagemId: number | null = null
  if (p.viagemId != null && p.viagemId !== '') {
    const viagem = await viagemDaPessoa(phone, Number(p.viagemId))
    if (!viagem) return { erro: 'Viagem não encontrada.', status: 404 }
    viagemId = viagem.id
  }
  const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from public.sol_voos where phone = any(${phoneVariants(phone)})`
  if (n >= VOOS_MAX) return { erro: 'Você já tem muitos voos guardados. Apague os que já passaram.', status: 409 }
  // O horário conferido vale mais do que o digitado; sem conferência, fica o que a pessoa informou (ou nada)
  const conferido = voosLigado() ? await conferirVoo(p).catch(() => null) : null
  let partida: string | null = null, chegada: string | null = null, nome: string | null = null, fonte: 'ignav' | 'pessoa' = 'pessoa'
  if (conferido && 'achou' in conferido && conferido.achou) { partida = conferido.voo.partida; chegada = conferido.voo.chegada; nome = conferido.voo.companhiaNome; fonte = 'ignav' }
  else {
    const hp = typeof p.partida === 'string' && HORA.test(p.partida) ? p.partida : null, hc = typeof p.chegada === 'string' && HORA.test(p.chegada) ? p.chegada : null
    if (hp) partida = `${v.data}T${hp}:00`
    // chegada antes da partida no relógio = chega no dia seguinte
    if (hc) chegada = `${hp && hc < hp ? maisDias(v.data, 1) : v.data}T${hc}:00`
  }
  const [linha] = await prisma.$queryRaw<{ id: number }[]>`
    insert into public.sol_voos (phone, viagem_id, companhia, companhia_nome, numero, data, origem, destino, partida, chegada, fonte)
    values (${conv.phone}, ${viagemId}, ${v.companhia}, ${nome}, ${v.numero}, ${v.data}::date, ${v.origem}, ${v.destino}, ${partida}, ${chegada}, ${fonte})
    on conflict (phone, companhia, numero, data) do update set viagem_id = excluded.viagem_id, companhia_nome = excluded.companhia_nome, origem = excluded.origem, destino = excluded.destino, partida = excluded.partida, chegada = excluded.chegada, fonte = excluded.fonte
    returning id::int as id`
  return { id: linha.id }
}

export async function apagarVoo(phone: string, id: number): Promise<boolean> {
  if (!Number.isInteger(id) || id <= 0) return false
  return (await prisma.$executeRaw`delete from public.sol_voos where id = ${id} and phone = any(${phoneVariants(phone)})`) > 0
}

/** Cidade de onde a pessoa costuma sair (a que ela informou ao montar roteiro), já como aeroporto */
export async function origemPadrao(phone: string): Promise<{ codigo: string; cidade: string } | null> {
  if (!voosLigado()) return null
  // 1º a cidade de origem dos "Padrões da viagem" (a pessoa escolheu); depois a que ela disse ao montar roteiro
  const padrao = await lerPadroes(phone).then(p => p.origem).catch(() => null)
  const doPadrao = padrao ? await aeroportoDaCidade(padrao).catch(() => null) : null
  if (doPadrao) return doPadrao
  const conv = await getOrCreateConversation(phone)
  return conv.originCity ? aeroportoDaCidade(conv.originCity).catch(() => null) : null
}

// ─── Viagem sem voo: a Sol já traz opções (pedido do Abel, 19/12/2026) ───
export type ParaViagem =
  | { estado: 'tem-voo' | 'passou' | 'sem-aeroporto' | 'mesma-cidade' }
  | { estado: 'sem-origem'; destino: { codigo: string; cidade: string } | null }
  | ({ estado: 'ok'; origem: { codigo: string; cidade: string }; destino: { codigo: string; cidade: string }; ida: string; volta: string | null } & Busca & { daGuarda: boolean })

export async function passagensParaViagem(phone: string, viagemId: number, origemPedida: unknown): Promise<ParaViagem | null> {
  const viagem = await viagemDaPessoa(phone, viagemId)
  if (!viagem) return null
  const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from public.sol_voos where viagem_id = ${viagem.id}`
  if (n > 0) return { estado: 'tem-voo' }
  const ida = viagem.chegada.toISOString().slice(0, 10), fim = viagem.saida.toISOString().slice(0, 10), hoje = hojeBR()
  if (viagem.ja_aconteceu || ida < hoje || ida > maisDias(hoje, 330)) return { estado: 'passou' }
  const destino = await aeroportoDaCidade(viagem.destino)
  if (!destino) return { estado: 'sem-aeroporto' }
  let origem: { codigo: string; cidade: string } | null = null
  const pedida = String(origemPedida ?? '').toUpperCase().trim()
  if (IATA.test(pedida)) {
    const achados = await buscarAeroportos(pedida)
    const a = achados.find(x => x.codigo === pedida)
    origem = { codigo: pedida, cidade: a?.cidade || pedida }
  } else origem = await origemPadrao(phone)
  if (!origem) return { estado: 'sem-origem', destino }
  if (origem.codigo === destino.codigo) return { estado: 'mesma-cidade' }
  const volta = fim > ida && fim <= maisDias(hoje, 330) ? fim : null
  const busca = await buscarPassagens({ origem: origem.codigo, destino: destino.codigo, ida, volta, adultos: 1 })
  return { estado: 'ok', origem, destino, ida, volta, ...busca }
}
