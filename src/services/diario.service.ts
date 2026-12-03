// V2, área DIA: diário da viagem (Sol_V2_Especificacao_Social, seção 6).
// O diário junta o roteiro (dias e paradas) com as fotos do álbum daquela viagem e uma nota curta por parada.
// Nasce privado; publicar é escolha do dono e passa pela aprovação da equipe antes de o link funcionar.
import crypto from 'crypto'
import { config } from '../config'
import prisma, { phoneVariants, getOrCreateConversation } from './database.service'
import { getAlbum } from './album.service'
import { paradasPublicas } from './rpu.service'

const DIA_MS = 86400000
type Estado = 'privado' | 'analise' | 'publico' | 'recusado'
interface Linha { id: bigint; phone: string; itinerary_id: string; notas: Record<string, string>; ocultas: string[]; estado: Estado; codigo: string | null; apelido: string | null; pedido_em: Date | null; decidido_em: Date | null; motivo: string | null }
export interface FotoDoDiario { url: string; legenda: string | null; oculta: boolean }
export interface ParadaDoDiario { chave: string; hora: string; nome: string; nota: string; fotos: FotoDoDiario[] }
export interface DiaDoDiario { numero: number; data: string | null; paradas: ParadaDoDiario[] }

const urlDoDiario = (codigo: string) => `${config.appPublicUrl}/diario/${codigo}`
const minutos = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + (m || 0) }
// Dia (AAAA-MM-DD) e minuto do dia no horário de Brasília, que é o dos roteiros
function quandoBR(iso: string): { dia: string; min: number } {
  const d = new Date(new Date(iso).getTime() - 3 * 3600_000)
  return { dia: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() }
}
const somarDias = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

async function linhaDe(phone: string, itineraryId: string): Promise<Linha | null> {
  const r = await prisma.$queryRaw<Linha[]>`select * from public.sol_diarios where phone = any(${phoneVariants(phone)}) and itinerary_id = ${itineraryId} limit 1`
  return r[0] ?? null
}

// Monta os dias e as paradas na ordem do roteiro e encaixa cada foto no dia dela e na parada mais próxima
// (a última parada que já tinha começado na hora da foto). `soVisiveis`: versão pública, sem as fotos ocultas.
async function montar(phone: string, it: { id: string; rawItinerary: string | null; arrivalDate: string | null; departureDate: string | null }, l: Linha | null, soVisiveis: boolean): Promise<DiaDoDiario[]> {
  const hosp = await prisma.$queryRaw<{ h: string | null }[]>`select configuracao->>'hospedagem' as h from "Itinerary" where id = ${it.id}`.catch(() => [])
  const base = paradasPublicas(it.rawItinerary || '', hosp[0]?.h)
  const ocultas = new Set(l?.ocultas ?? [])
  const dias: DiaDoDiario[] = base.map(d => ({
    numero: d.numero,
    data: it.arrivalDate ? somarDias(it.arrivalDate, d.numero - 1) : null,
    paradas: d.paradas.map((p, i) => ({ chave: `d${d.numero}-${i}`, hora: p.hora, nome: p.nome, nota: String(l?.notas?.[`d${d.numero}-${i}`] ?? ''), fotos: [] })),
  }))
  if (!it.arrivalDate || !dias.length) return dias
  const de = new Date(`${it.arrivalDate}T00:00:00-03:00`).getTime() - DIA_MS
  const ate = new Date(`${it.departureDate || it.arrivalDate}T23:59:59-03:00`).getTime() + DIA_MS
  const album = await getAlbum(phone).catch(() => ({ grupos: [] as { fotos: { url: string; legenda: string | null; data: string }[] }[] }))
  const fotos = album.grupos.flatMap(g => g.fotos).filter(f => { const t = Date.parse(f.data); return t >= de && t <= ate }).sort((a, b) => a.data.localeCompare(b.data))
  for (const f of fotos) {
    const oculta = ocultas.has(f.url)
    if (soVisiveis && oculta) continue
    const q = quandoBR(f.data)
    // foto de véspera ou do dia seguinte ao fim cai no primeiro ou no último dia
    const dia = dias.find(d => d.data === q.dia) ?? (q.dia < (dias[0].data ?? '') ? dias[0] : dias[dias.length - 1])
    if (!dia.paradas.length) continue
    const naData = dia.data === q.dia
    let alvo = dia.paradas[0]
    if (naData) for (const p of dia.paradas) if (minutos(p.hora) <= q.min) alvo = p
    alvo.fotos.push({ url: f.url, legenda: f.legenda, oculta })
  }
  return dias
}

async function roteiroDoDono(phone: string, itineraryId: string) {
  const conv = await getOrCreateConversation(phone)
  const it = await prisma.itinerary.findFirst({ where: { id: itineraryId, conversationId: conv.id } })
  return { conv, it }
}

// Diário do dono (privado): cria na primeira vez que a pessoa abre
export async function meuDiario(phone: string, itineraryId: string) {
  const { conv, it } = await roteiroDoDono(phone, itineraryId)
  if (!it || !it.rawItinerary) return null
  let l = await linhaDe(conv.phone, it.id)
  if (!l) {
    await prisma.$executeRaw`insert into public.sol_diarios (phone, itinerary_id) values (${conv.phone}, ${it.id}) on conflict (phone, itinerary_id) do nothing`
    l = await linhaDe(conv.phone, it.id)
  }
  const dias = await montar(conv.phone, it, l, false)
  return {
    itineraryId: it.id, destino: it.destination, chegada: it.arrivalDate, saida: it.departureDate,
    estado: (l?.estado ?? 'privado') as Estado, url: l?.codigo ? urlDoDiario(l.codigo) : null, motivo: l?.motivo ?? null,
    totalFotos: dias.reduce((s, d) => s + d.paradas.reduce((x, p) => x + p.fotos.length, 0), 0), dias,
  }
}

const limpo = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max) : '')

// Salva as notas e as fotos ocultas. Mudar um diário já público ou em análise devolve o diário para a análise.
export async function salvarDiario(phone: string, itineraryId: string, dados: { notas?: unknown; ocultas?: unknown }): Promise<boolean> {
  const { conv, it } = await roteiroDoDono(phone, itineraryId)
  if (!it) return false
  const notas: Record<string, string> = {}
  if (dados.notas && typeof dados.notas === 'object') for (const [k, v] of Object.entries(dados.notas as Record<string, unknown>).slice(0, 80)) { const t = limpo(v, 300); if (/^d\d{1,2}-\d{1,2}$/.test(k) && t) notas[k] = t }
  const ocultas = Array.isArray(dados.ocultas) ? dados.ocultas.filter((u): u is string => typeof u === 'string' && /^https:\/\//.test(u)).slice(0, 300) : []
  await prisma.$executeRaw`insert into public.sol_diarios (phone, itinerary_id, notas, ocultas) values (${conv.phone}, ${it.id}, ${JSON.stringify(notas)}::jsonb, ${JSON.stringify(ocultas)}::jsonb)
    on conflict (phone, itinerary_id) do update set notas = excluded.notas, ocultas = excluded.ocultas, atualizado_em = now(),
      estado = case when public.sol_diarios.estado = 'publico' then 'analise' else public.sol_diarios.estado end,
      pedido_em = case when public.sol_diarios.estado = 'publico' then now() else public.sol_diarios.pedido_em end`
  return true
}

// Pedir para publicar: o link é criado, mas mostra "Em análise" até a equipe aprovar (DIA-02)
export async function pedirPublicacao(phone: string, itineraryId: string): Promise<{ url: string; estado: Estado } | null> {
  const { conv, it } = await roteiroDoDono(phone, itineraryId)
  if (!it) return null
  const l = (await linhaDe(conv.phone, it.id)) ?? null
  const codigo = l?.codigo ?? crypto.randomBytes(9).toString('base64url')
  const apelido = (conv.name || '').trim().split(/\s+/)[0] || null
  await prisma.$executeRaw`insert into public.sol_diarios (phone, itinerary_id, estado, codigo, apelido, pedido_em) values (${conv.phone}, ${it.id}, 'analise', ${codigo}, ${apelido}, now())
    on conflict (phone, itinerary_id) do update set estado = case when public.sol_diarios.estado = 'publico' then 'publico' else 'analise' end,
      codigo = coalesce(public.sol_diarios.codigo, excluded.codigo), apelido = excluded.apelido, pedido_em = now(), motivo = null`
  const depois = await linhaDe(conv.phone, it.id)
  return { url: urlDoDiario(depois!.codigo!), estado: depois!.estado }
}

export async function despublicarDiario(phone: string, itineraryId: string): Promise<boolean> {
  const n = await prisma.$executeRaw`update public.sol_diarios set estado = 'privado', atualizado_em = now() where phone = any(${phoneVariants(phone)}) and itinerary_id = ${itineraryId} and estado <> 'privado'`
  return n > 0
}

// Página pública. null = não existe; 'fora' = despublicado ou recusado; 'analise' = esperando a equipe
export async function diarioPublico(codigo: string, paraAEquipe = false) {
  if (!/^[A-Za-z0-9_-]{8,24}$/.test(codigo)) return null
  const [l] = await prisma.$queryRaw<Linha[]>`select * from public.sol_diarios where codigo = ${codigo}`
  if (!l) return null
  if (!paraAEquipe) {
    if (l.estado === 'analise') return 'analise' as const
    if (l.estado !== 'publico') return 'fora' as const
  }
  const it = await prisma.itinerary.findUnique({ where: { id: l.itinerary_id }, include: { conversation: { select: { referralCode: true } } } })
  if (!it) return null
  const dias = await montar(l.phone, it, l, true)
  return {
    destino: it.destination || '', apelido: l.apelido, dias: dias.map(d => ({ numero: d.numero, paradas: d.paradas.filter(p => p.fotos.length || p.nota).map(p => ({ hora: p.hora, nome: p.nome, nota: p.nota, fotos: p.fotos.map(f => ({ url: f.url, legenda: f.legenda })) })) })).filter(d => d.paradas.length),
    convite: it.conversation?.referralCode ?? null,
  }
}

// Fila da equipe (RA-V2-05)
export async function diariosEmAnalise() {
  const linhas = await prisma.$queryRaw<any[]>`select d.id, d.phone, d.codigo, d.apelido, d.pedido_em, i.destination from public.sol_diarios d left join "Itinerary" i on i.id = d.itinerary_id where d.estado = 'analise' order by d.pedido_em asc limit 100`
  const fila = []
  for (const l of linhas) {
    const conteudo = await diarioPublico(l.codigo, true).catch(() => null)
    fila.push({ id: Number(l.id), phone: l.phone as string, codigo: l.codigo as string, destino: (l.destination as string | null) ?? null, pedidoEm: l.pedido_em ? (l.pedido_em as Date).toISOString() : null, conteudo: conteudo && typeof conteudo === 'object' ? conteudo : null })
  }
  return fila
}
export async function decidirDiario(id: number, aprovar: boolean, por: string, motivo: string): Promise<boolean> {
  const n = await prisma.$executeRaw`update public.sol_diarios set estado = ${aprovar ? 'publico' : 'recusado'}, decidido_em = now(), decidido_por = ${por}, motivo = ${aprovar ? null : (motivo.slice(0, 300) || null)} where id = ${id} and estado = 'analise'`
  return n > 0
}
