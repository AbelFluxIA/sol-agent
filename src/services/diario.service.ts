// V2, área DIA: diário da viagem (Sol_V2_Especificacao_Social, seção 6).
// O diário junta o roteiro (dias e paradas) com as fotos do álbum daquela viagem e uma nota curta por parada.
// Nasce privado; publicar é escolha do dono e passa pela aprovação da equipe antes de o link funcionar.
import crypto from 'crypto'
import { config } from '../config'
import prisma, { phoneVariants, getOrCreateConversation } from './database.service'
import { getAlbum } from './album.service'
import { paradasPublicas } from './rpu.service'
import { apelidoPublico, limpo } from './texto-seguro'
import { enderecosPublicos, esquecerFotos } from './foto-publica.service'

const DIA_MS = 86400000
type Estado = 'privado' | 'analise' | 'publico' | 'recusado'
// Versão do diário que pode ir a público: só paradas com foto ou nota, sem as fotos ocultas
interface Versao { destino: string; apelido: string | null; dias: { numero: number; paradas: { hora: string; nome: string; nota: string; fotos: { url: string; legenda: string | null }[] }[] }[] }
interface Linha { id: bigint; phone: string; itinerary_id: string; notas: Record<string, string>; ocultas: string[]; estado: Estado; codigo: string | null; apelido: string | null; pedido_em: Date | null; decidido_em: Date | null; motivo: string | null; em_analise: Versao | null; publicado: Versao | null }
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

type Roteiro = { id: string; destination: string | null; rawItinerary: string | null; arrivalDate: string | null; departureDate: string | null }
// A versão que iria a público se o dono enviasse agora
async function versaoDeAgora(phone: string, it: Roteiro, l: Linha | null, apelido: string | null): Promise<Versao> {
  const dias = await montar(phone, it, l, true)
  return {
    destino: it.destination || '', apelido,
    dias: dias.map(d => ({ numero: d.numero, paradas: d.paradas.filter(p => p.fotos.length || p.nota).map(p => ({ hora: p.hora, nome: p.nome, nota: p.nota, fotos: p.fotos.map(f => ({ url: f.url, legenda: f.legenda })) })) })).filter(d => d.paradas.length),
  }
}
const mesmaVersao = (a: Versao | null, b: Versao | null) => JSON.stringify(a?.dias ?? null) === JSON.stringify(b?.dias ?? null)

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
  const estado = (l?.estado ?? 'privado') as Estado
  // Mudou alguma coisa depois de enviar? A página pública segue com a versão enviada até o dono enviar de novo.
  const enviada = l?.em_analise ?? l?.publicado ?? null
  const desatualizado = (estado === 'publico' || estado === 'analise') && !!enviada && !mesmaVersao(enviada, await versaoDeAgora(conv.phone, it, l, l?.apelido ?? null))
  return {
    itineraryId: it.id, destino: it.destination, chegada: it.arrivalDate, saida: it.departureDate,
    estado, url: l?.codigo ? urlDoDiario(l.codigo) : null, motivo: l?.motivo ?? null, desatualizado,
    // true = já existe uma versão aprovada no ar (mesmo que outra esteja em análise)
    noAr: !!l?.publicado && (estado === 'publico' || estado === 'analise'),
    totalFotos: dias.reduce((s, d) => s + d.paradas.reduce((x, p) => x + p.fotos.length, 0), 0), dias,
  }
}

// Salva as notas e as fotos ocultas (só o que foi enviado: quem manda só as fotos não apaga as notas).
// A página pública não muda com isso: ela mostra a versão aprovada. Só esconder foto vale na hora.
export async function salvarDiario(phone: string, itineraryId: string, dados: { notas?: unknown; ocultas?: unknown }): Promise<boolean> {
  const { conv, it } = await roteiroDoDono(phone, itineraryId)
  if (!it) return false
  const atual = await linhaDe(conv.phone, it.id)
  let notas: Record<string, string> = atual?.notas ?? {}
  if (dados.notas && typeof dados.notas === 'object') {
    notas = {}
    for (const [k, v] of Object.entries(dados.notas as Record<string, unknown>).slice(0, 80)) { const t = limpo(v, 300); if (/^d\d{1,2}-\d{1,2}$/.test(k) && t) notas[k] = t }
  }
  const ocultas = Array.isArray(dados.ocultas) ? dados.ocultas.filter((u): u is string => typeof u === 'string' && /^https:\/\//.test(u)).slice(0, 300) : (atual?.ocultas ?? [])
  await prisma.$executeRaw`insert into public.sol_diarios (phone, itinerary_id, notas, ocultas) values (${conv.phone}, ${it.id}, ${JSON.stringify(notas)}::jsonb, ${JSON.stringify(ocultas)}::jsonb)
    on conflict (phone, itinerary_id) do update set notas = excluded.notas, ocultas = excluded.ocultas, atualizado_em = now()`
  if (atual?.codigo) { vistos.delete(atual.codigo); esquecerFotos('diario', atual.codigo) }
  return true
}

// Pedir para publicar: guarda a versão de agora para a equipe analisar. O link é criado na hora, mas mostra
// "Em análise" até a equipe aprovar (DIA-02). Se já havia uma versão aprovada, ela segue no ar até a nova ser aprovada.
export async function pedirPublicacao(phone: string, itineraryId: string): Promise<{ url: string; estado: Estado } | null> {
  const { conv, it } = await roteiroDoDono(phone, itineraryId)
  if (!it) return null
  const l = (await linhaDe(conv.phone, it.id)) ?? null
  const codigo = l?.codigo ?? crypto.randomBytes(9).toString('base64url')
  const apelido = apelidoPublico(conv.name)
  const versao = JSON.stringify(await versaoDeAgora(conv.phone, it, l, apelido))
  await prisma.$executeRaw`insert into public.sol_diarios (phone, itinerary_id, estado, codigo, apelido, pedido_em, em_analise) values (${conv.phone}, ${it.id}, 'analise', ${codigo}, ${apelido}, now(), ${versao}::jsonb)
    on conflict (phone, itinerary_id) do update set estado = 'analise', codigo = coalesce(public.sol_diarios.codigo, excluded.codigo), apelido = excluded.apelido,
      pedido_em = now(), motivo = null, em_analise = excluded.em_analise,
      publicado = case when public.sol_diarios.estado in ('publico', 'analise') then public.sol_diarios.publicado else null end`
  const depois = await linhaDe(conv.phone, it.id)
  vistos.delete(depois!.codigo!)
  return { url: urlDoDiario(depois!.codigo!), estado: depois!.estado }
}

export async function despublicarDiario(phone: string, itineraryId: string): Promise<boolean> {
  const antes = await prisma.$queryRaw<{ codigo: string | null }[]>`select codigo from public.sol_diarios where phone = any(${phoneVariants(phone)}) and itinerary_id = ${itineraryId}`
  const n = await prisma.$executeRaw`update public.sol_diarios set estado = 'privado', em_analise = null, publicado = null, atualizado_em = now() where phone = any(${phoneVariants(phone)}) and itinerary_id = ${itineraryId} and estado <> 'privado'`
  for (const a of antes) if (a.codigo) { vistos.delete(a.codigo); esquecerFotos('diario', a.codigo) }
  return n > 0
}

// Página pública por alguns segundos na memória: uma rajada de aberturas do mesmo link não vira uma rajada no banco
const vistos = new Map<string, { ate: number; valor: Awaited<ReturnType<typeof montarPublico>> }>()

// Página pública. null = não existe; 'fora' = despublicado ou recusado; 'analise' = esperando a equipe
export async function diarioPublico(codigo: string) {
  if (!/^[A-Za-z0-9_-]{8,24}$/.test(codigo)) return null
  const guardado = vistos.get(codigo)
  if (guardado && guardado.ate > Date.now()) return guardado.valor
  const valor = await montarPublico(codigo)
  vistos.set(codigo, { ate: Date.now() + 20_000, valor })
  if (vistos.size > 500) { const agora = Date.now(); for (const [k, v] of vistos) if (v.ate < agora) vistos.delete(k) }
  return valor
}
function dataDoDia(chegada: string | null | undefined, numero: number): string | null {
  const iso = String(chegada ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(numero)) return null
  const d = new Date(Date.parse(`${iso}T12:00:00Z`) + (numero - 1) * 86_400_000)
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
}
async function montarPublico(codigo: string) {
  const [l] = await prisma.$queryRaw<Linha[]>`select * from public.sol_diarios where codigo = ${codigo}`
  if (!l) return null
  if (l.estado !== 'publico' && l.estado !== 'analise') return 'fora' as const
  const it = await prisma.itinerary.findUnique({ where: { id: l.itinerary_id }, include: { conversation: { select: { referralCode: true } } } })
  if (!it) return null
  let versao = l.publicado
  // Diário aprovado antes de existir a versão guardada: guarda agora o que estava no ar
  if (!versao && l.estado === 'publico') {
    versao = await versaoDeAgora(l.phone, it, l, l.apelido)
    await prisma.$executeRaw`update public.sol_diarios set publicado = ${JSON.stringify(versao)}::jsonb where id = ${l.id} and publicado is null`.catch(() => {})
  }
  if (!versao) return 'analise' as const
  // Da versão aprovada só saem fotos (as que o dono escondeu ou apagou depois); nunca entra nada novo
  const ocultas = new Set(l.ocultas ?? [])
  const album = await getAlbum(l.phone).catch(() => null)
  const existentes = album ? new Set(album.grupos.flatMap(g => g.fotos.map(f => f.url))) : null
  const dias = versao.dias.map(d => ({
    numero: d.numero,
    paradas: d.paradas.map(p => ({ ...p, fotos: p.fotos.filter(f => !ocultas.has(f.url) && (!existentes || existentes.has(f.url))) })).filter(p => p.fotos.length || p.nota),
  })).filter(d => d.paradas.length)
  const publico = enderecosPublicos('diario', codigo, dias.flatMap(d => d.paradas.flatMap(p => p.fotos.map(f => f.url))))
  return {
    destino: versao.destino || it.destination || '', apelido: versao.apelido ?? null,
    // Data de cada dia (protótipo v2: "Domingo, 04/10"): só o dia do calendário, sem hora
    dias: dias.map(d => ({ numero: d.numero, data: dataDoDia(it.arrivalDate, d.numero), paradas: d.paradas.map(p => ({ hora: p.hora, nome: p.nome, nota: p.nota, fotos: p.fotos.map(f => ({ url: publico(f.url), legenda: f.legenda })) })) })),
    convite: it.conversation?.referralCode ?? null,
  }
}

// Fila da equipe (RA-V2-05): a equipe vê exatamente a versão que será publicada se aprovar
export async function diariosEmAnalise() {
  const linhas = await prisma.$queryRaw<(Linha & { destination: string | null })[]>`select d.*, i.destination, i."rawItinerary", i."arrivalDate", i."departureDate" from public.sol_diarios d left join "Itinerary" i on i.id = d.itinerary_id where d.estado = 'analise' order by d.pedido_em asc limit 100`
  const fila = []
  for (const l of linhas) {
    let versao = l.em_analise
    // Pedido feito antes de existir a versão guardada: guarda agora, para a aprovação valer para o que foi visto
    if (!versao && l.destination != null) {
      const it = l as unknown as { destination: string | null; rawItinerary: string | null; arrivalDate: string | null; departureDate: string | null }
      versao = await versaoDeAgora(l.phone, { id: l.itinerary_id, ...it }, l, l.apelido).catch(() => null)
      if (versao) await prisma.$executeRaw`update public.sol_diarios set em_analise = ${JSON.stringify(versao)}::jsonb where id = ${l.id} and em_analise is null`.catch(() => {})
    }
    fila.push({
      id: Number(l.id), phone: l.phone, codigo: l.codigo as string, destino: l.destination ?? null, pedidoEm: l.pedido_em ? l.pedido_em.toISOString() : null,
      atualizacao: !!l.publicado, // já existe uma versão aprovada no ar; esta é a nova
      conteudo: versao ? { destino: versao.destino, apelido: versao.apelido, dias: versao.dias, convite: null } : null,
    })
  }
  return fila
}
// `pedidoEm` é o que a equipe viu na fila: se o dono enviou outra versão nesse meio-tempo, a decisão não vale.
// Recusar exige motivo (o dono vê). Recusar uma atualização mantém no ar a versão aprovada antes.
export async function decidirDiario(id: number, aprovar: boolean, por: string, motivo: string, pedidoEm: string): Promise<boolean> {
  const quando = new Date(pedidoEm)
  if (Number.isNaN(quando.getTime()) || (!aprovar && !motivo.trim())) return false
  const n = aprovar
    ? await prisma.$executeRaw`update public.sol_diarios set estado = 'publico', publicado = em_analise, em_analise = null, decidido_em = now(), decidido_por = ${por}, motivo = null
        where id = ${id} and estado = 'analise' and em_analise is not null and date_trunc('milliseconds', pedido_em) = ${quando}`
    : await prisma.$executeRaw`update public.sol_diarios set estado = case when publicado is not null then 'publico' else 'recusado' end, em_analise = null, decidido_em = now(), decidido_por = ${por}, motivo = ${limpo(motivo, 300)}
        where id = ${id} and estado = 'analise' and date_trunc('milliseconds', pedido_em) = ${quando}`
  if (n > 0) { const [l] = await prisma.$queryRaw<{ codigo: string | null }[]>`select codigo from public.sol_diarios where id = ${id}`; if (l?.codigo) vistos.delete(l.codigo) }
  return n > 0
}

// A equipe tira do ar um diário já publicado (denúncia aceita, RA-V2-04): sai na hora e o dono vê o motivo
export async function retirarDiarioPelaEquipe(codigo: string, por: string, motivo: string): Promise<boolean> {
  const n = await prisma.$executeRaw`update public.sol_diarios set estado = 'recusado', publicado = null, em_analise = null, decidido_em = now(), decidido_por = ${por}, motivo = ${limpo(motivo, 300) || 'Retirado pela equipe Sol.'}
    where codigo = ${codigo} and estado in ('publico', 'analise')`
  vistos.delete(codigo); esquecerFotos('diario', codigo)
  return n > 0
}
