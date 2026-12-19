// V2, área VID: vídeos do YouTube nos lugares (Sol_V2_Especificacao_Social, seção 13).
// A Sol guarda só o código de 11 letras do vídeo; nunca um endereço livre. Título e canal são digitados por
// quem cadastra: o servidor não consulta o YouTube. O vídeo só aparece para os outros depois da aprovação
// da equipe (RA-VID-07, RA-V2-05). O player é o oficial e só carrega no toque em "Assistir" (RA-VID-04).
import prisma, { phoneVariants, getOrCreateConversation } from './database.service'
import { limpo, semAcento } from './texto-seguro'
import { chaveDoLugar } from './dicas.service'
import { ehCriadorAprovado } from './criadores.service'
import { lerCadastro } from './presenca.service'

const numeroDoAmbiente = (nome: string, padrao: number, min: number, max: number) => {
  const n = Number(process.env[nome])
  return Number.isFinite(n) && process.env[nome] !== undefined && process.env[nome] !== '' ? Math.min(max, Math.max(min, Math.round(n))) : padrao
}
// VIDEO_MAX_PER_PLACE está vazio na especificação (seção 14): valor provisório, trocável pelo ambiente
export const VIDEO_MAX_POR_LUGAR = numeroDoAmbiente('VIDEO_MAX_PER_PLACE', 6, 1, 30)
// VIDEO_RECHECK_DAYS está vazio na especificação (RA-VID-06): valor provisório, trocável pelo ambiente.
// O servidor não consulta o YouTube: passado este prazo, o vídeo aparece para a equipe conferir à mão.
export const VIDEO_CONFERIR_A_CADA_DIAS = numeroDoAmbiente('VIDEO_RECHECK_DAYS', 30, 1, 365)
// VID-03.2: vídeo denunciado sai do ar até a análise. A especificação não diz quantas denúncias; o texto fala
// em uma. Provisório, trocável pelo ambiente (0 = denúncia não tira do ar, só esconde para quem denunciou).
export const VIDEO_DENUNCIAS_PARA_SUSPENDER = numeroDoAmbiente('VIDEO_DENUNCIAS_PARA_SUSPENDER', 1, 0, 50)
// Freio de abuso (não é regra da especificação): envios de um criador por dia
const VIDEOS_POR_DIA = 10

export type EstadoDoVideo = 'analise' | 'aprovado' | 'recusado' | 'retirado'
type Resultado<T = object> = ({ ok: true } & T) | { ok: false; motivo: string }

// RA-VID-11: o idioma aparece quando o curador informar
export const IDIOMAS: Record<string, string> = { pt: 'português', en: 'inglês', es: 'espanhol', fr: 'francês', it: 'italiano', de: 'alemão', outro: 'outro idioma' }
const idiomaValido = (v: unknown): string | null => (typeof v === 'string' && Object.prototype.hasOwnProperty.call(IDIOMAS, v) ? v : null)

const ID_DO_YOUTUBE = /^[A-Za-z0-9_-]{11}$/
/** Só aceita youtube.com/watch?v=, youtu.be/ e youtube.com/shorts/. Devolve o código de 11 letras, ou null. */
export function idDoYouTube(bruto: unknown): string | null {
  const t = limpo(bruto, 300)
  if (!t || /\s/.test(t)) return null
  let u: URL
  try { u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`) } catch { return null }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || u.port) return null
  const site = u.hostname.toLowerCase().replace(/^(www|m)\./, '')
  const partes = u.pathname.split('/').filter(Boolean)
  let id = ''
  if (site === 'youtu.be' && partes.length === 1) id = partes[0]
  else if (site === 'youtube.com' && partes.length === 1 && partes[0] === 'watch') id = u.searchParams.get('v') ?? ''
  else if (site === 'youtube.com' && partes.length === 2 && partes[0] === 'shorts') id = partes[1]
  return ID_DO_YOUTUBE.test(id) ? id : null
}

const norm = (s: string) => semAcento(s).replace(/[^a-z0-9]+/g, ' ').trim()
const idadeEm = (nasc: string) => { const h = new Date(); const n = new Date(`${nasc}T12:00:00Z`); let i = h.getUTCFullYear() - n.getUTCFullYear(); if (h.getUTCMonth() < n.getUTCMonth() || (h.getUTCMonth() === n.getUTCMonth() && h.getUTCDate() < n.getUTCDate())) i--; return i }
async function ehMenor(phone: string): Promise<boolean> {
  const c = await lerCadastro(phone)
  return !!c.nascimento && idadeEm(c.nascimento) < 18
}

/** Título e canal são texto simples: sem link nem e-mail (a equipe confere o resto na aprovação) */
function textoInvalido(t: string): boolean {
  return /(https?:\/\/|www\.|[<>{}`\\])/i.test(t) || /[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(t)
}

interface Campos { youtubeId: string; lugar: string; cidade: string; chave: string; titulo: string; canal: string }
function lerCampos(d: { url?: unknown; lugar?: unknown; cidade?: unknown; titulo?: unknown; canal?: unknown }): ({ ok: true } & Campos) | { ok: false; motivo: string } {
  const youtubeId = idDoYouTube(d.url)
  if (!youtubeId) return { ok: false, motivo: 'Este endereço não é de um vídeo do YouTube. Cole o endereço do vídeo, como youtube.com/watch?v=... ou youtu.be/...' }
  const lugar = limpo(d.lugar, 120), cidade = limpo(d.cidade, 80)
  if (!lugar || !cidade) return { ok: false, motivo: 'Lugar não informado.' }
  const titulo = limpo(d.titulo, 120).replace(/\s+/g, ' '), canal = limpo(d.canal, 60).replace(/\s+/g, ' ')
  if (titulo.length < 3) return { ok: false, motivo: 'Escreva o título do vídeo, como aparece no YouTube.' }
  if (canal.length < 2) return { ok: false, motivo: 'Escreva o nome do canal, como aparece no YouTube.' }
  if (textoInvalido(titulo) || textoInvalido(canal)) return { ok: false, motivo: 'O título e o canal não podem ter link nem e-mail.' }
  return { ok: true, youtubeId, lugar, cidade, chave: chaveDoLugar(lugar, cidade), titulo, canal }
}

/** RA-VID-02: o influencer liga vídeos nos lugares dele: o lugar precisa ser parada de um roteiro da conta */
async function lugarEhDaConta(phone: string, lugar: string): Promise<boolean> {
  const alvo = norm(lugar)
  if (alvo.length < 3) return false
  const roteiros = await prisma.itinerary.findMany({
    where: { conversation: { phone: { in: phoneVariants(phone) } }, rawItinerary: { not: null } },
    select: { rawItinerary: true }, orderBy: { createdAt: 'desc' }, take: 60,
  })
  return roteiros.some(r => norm(r.rawItinerary || '').includes(alvo))
}

/** Por que esta conta não adiciona vídeo neste lugar (a barreira de menor e de termos é conferida na rota). null = pode. */
export async function porQueNaoAdiciona(phone: string, lugar: string): Promise<'nao-criador' | 'lugar' | null> {
  if (!(await ehCriadorAprovado(phone))) return 'nao-criador'
  return (await lugarEhDaConta(phone, lugar)) ? null : 'lugar'
}

export interface VideoPublico { id: number; youtubeId: string; titulo: string; canal: string; idioma: string | null; parceriaPaga: boolean; indisponivel: boolean; meu: boolean; toques?: number }
export interface MeuVideo { id: number; youtubeId: string; titulo: string; canal: string; lugar: string; cidade: string; estado: EstadoDoVideo; motivo: string | null; parceriaPaga: boolean; toques: number }
export interface VideoAberto extends VideoPublico { lugar: string; cidade: string; estado: EstadoDoVideo; motivo: string | null }

// O telefone de quem cadastrou nunca sai daqui para outras pessoas; "toques" só vai para o dono do vídeo
const publico = (l: any): VideoPublico => ({
  id: Number(l.id), youtubeId: l.youtube_id as string, titulo: l.titulo as string, canal: l.canal as string,
  idioma: l.idioma ? IDIOMAS[l.idioma as string] ?? null : null, parceriaPaga: !!l.parceria_paga, indisponivel: !!l.indisponivel, meu: !!l.meu,
  ...(l.meu ? { toques: Number(l.toques) } : {}),
})
const meu = (l: any): MeuVideo => ({
  id: Number(l.id), youtubeId: l.youtube_id as string, titulo: l.titulo as string, canal: l.canal as string, lugar: l.lugar as string, cidade: l.cidade as string,
  estado: l.estado as EstadoDoVideo, motivo: (l.motivo as string | null) ?? null, parceriaPaga: !!l.parceria_paga, toques: Number(l.toques),
})

/** Vídeos no ar do lugar (VID-01.1) e, para o criador, os dele que ainda não estão no ar (VID-02.3) */
export async function videosDoLugar(phone: string, lugar: string, cidade: string): Promise<{ videos: VideoPublico[]; meus: MeuVideo[] }> {
  const chave = chaveDoLugar(lugar, cidade)
  const variantes = phoneVariants(phone)
  const menor = await ehMenor(phone)
  // RA-VID-09: menor vê só vídeo aprovado pela equipe e sem restrição de idade. Indisponível vai para o fim.
  const linhas = await prisma.$queryRaw<any[]>`
    select v.id, v.youtube_id, v.titulo, v.canal, v.idioma, v.parceria_paga, v.indisponivel, v.toques,
           coalesce(v.phone = any(${variantes}), false) as meu
      from public.sol_videos v
     where v.lugar_chave = ${chave} and v.estado = 'aprovado'
       and (${menor} = false or v.restricao_idade = false)
       and not exists (select 1 from public.sol_videos_ocultos o where o.video_id = v.id and o.phone = any(${variantes}))
     order by v.indisponivel asc, v.ordem asc, v.decidido_em desc nulls last limit ${VIDEO_MAX_POR_LUGAR}`
  const meus = await prisma.$queryRaw<any[]>`
    select id, youtube_id, titulo, canal, lugar, cidade, estado, motivo, parceria_paga, toques
      from public.sol_videos where lugar_chave = ${chave} and phone = any(${variantes}) and estado <> 'aprovado'
     order by criado_em desc limit 10`
  return { videos: linhas.map(publico), meus: meus.map(meu) }
}

/** Um vídeo para a tela do player: no ar (e não escondido para a conta), ou da própria conta em qualquer estado */
export async function videoParaAssistir(phone: string, id: number): Promise<VideoAberto | null> {
  const variantes = phoneVariants(phone)
  const [l] = await prisma.$queryRaw<any[]>`
    select v.id, v.youtube_id, v.titulo, v.canal, v.idioma, v.parceria_paga, v.restricao_idade, v.indisponivel, v.toques, v.lugar, v.cidade, v.estado, v.motivo,
           coalesce(v.phone = any(${variantes}), false) as meu,
           exists (select 1 from public.sol_videos_ocultos o where o.video_id = v.id and o.phone = any(${variantes})) as oculto
      from public.sol_videos v where v.id = ${id}`
  if (!l) return null
  if (!l.meu) {
    if (l.estado !== 'aprovado' || l.oculto) return null
    if (l.restricao_idade && (await ehMenor(phone))) return null
  }
  return { ...publico(l), lugar: l.lugar as string, cidade: l.cidade as string, estado: l.estado as EstadoDoVideo, motivo: l.meu ? ((l.motivo as string | null) ?? null) : null }
}

/** VID-02: o criador liga um vídeo a um lugar dele. Entra na fila da equipe; até lá só ele vê, como "Em análise". */
export async function adicionarVideo(phone: string, d: { url?: unknown; lugar?: unknown; cidade?: unknown; titulo?: unknown; canal?: unknown; parceriaPaga?: unknown }): Promise<Resultado<{ id: number }>> {
  const c = lerCampos(d)
  if (!c.ok) return c
  const porque = await porQueNaoAdiciona(phone, c.lugar)
  if (porque === 'nao-criador') return { ok: false, motivo: 'Só criadores aprovados pela equipe Sol adicionam vídeos.' }
  if (porque === 'lugar') return { ok: false, motivo: 'Você adiciona vídeos nos lugares dos seus roteiros: este lugar precisa ser uma parada de um roteiro seu.' }
  const conv = await getOrCreateConversation(phone)
  const variantes = phoneVariants(phone)
  const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from public.sol_videos where phone = any(${variantes}) and criado_em > now() - interval '1 day'`
  if (n >= VIDEOS_POR_DIA) return { ok: false, motivo: `Você já enviou ${VIDEOS_POR_DIA} vídeos hoje. Volte amanhã.` }
  const parceria = d.parceriaPaga === true
  const [existente] = await prisma.$queryRaw<{ id: bigint; estado: string; meu: boolean }[]>`
    select id, estado, coalesce(phone = any(${variantes}), false) as meu from public.sol_videos where youtube_id = ${c.youtubeId} and lugar_chave = ${c.chave}`
  if (existente) {
    if (existente.estado === 'retirado') return { ok: false, motivo: 'Este vídeo foi retirado deste lugar pela equipe Sol.' }
    if (!existente.meu || existente.estado === 'aprovado') return { ok: false, motivo: 'Este vídeo já está neste lugar.' }
    // o próprio vídeo, recusado ou ainda na fila: troca os dados e volta para a análise
    await prisma.$executeRaw`update public.sol_videos set titulo = ${c.titulo}, canal = ${c.canal}, lugar = ${c.lugar}, cidade = ${c.cidade}, parceria_paga = ${parceria},
      estado = 'analise', motivo = null, criado_em = now(), decidido_em = null, decidido_por = null where id = ${existente.id} and estado in ('analise', 'recusado')`
    return { ok: true, id: Number(existente.id) }
  }
  const novo = await prisma.$queryRaw<{ id: bigint }[]>`
    insert into public.sol_videos (phone, origem, youtube_id, lugar_chave, lugar, cidade, titulo, canal, parceria_paga)
    values (${conv.phone}, 'criador', ${c.youtubeId}, ${c.chave}, ${c.lugar}, ${c.cidade}, ${c.titulo}, ${c.canal}, ${parceria})
    on conflict (youtube_id, lugar_chave) do nothing returning id`
  if (!novo[0]) return { ok: false, motivo: 'Este vídeo já está neste lugar.' }
  return { ok: true, id: Number(novo[0].id) }
}

/** O criador apaga um vídeo dele (some na hora). Vídeo retirado pela equipe fica guardado para não voltar ao lugar. */
export async function apagarVideo(phone: string, id: number): Promise<boolean> {
  return (await prisma.$executeRaw`delete from public.sol_videos where id = ${id} and phone = any(${phoneVariants(phone)}) and estado <> 'retirado'`) > 0
}

/** RA-VID-10: conta um toque em "Assistir". Só o número; não guarda quem tocou. O toque do dono não conta. */
export async function contarToque(phone: string, id: number): Promise<boolean> {
  return (await prisma.$executeRaw`update public.sol_videos set toques = toques + 1
    where id = ${id} and estado = 'aprovado' and indisponivel = false and (phone is null or not (phone = any(${phoneVariants(phone)})))`) > 0
}

/** Denúncia: o vídeo some para quem denunciou e, pela VID-03.2, sai do ar até a análise da equipe. */
export async function denunciarVideo(phone: string, id: number): Promise<{ titulo: string; canal: string; youtubeId: string; lugar: string; cidade: string; suspenso: boolean } | null> {
  const conv = await getOrCreateConversation(phone)
  const variantes = phoneVariants(phone)
  const [v] = await prisma.$queryRaw<{ titulo: string; canal: string; youtube_id: string; lugar: string; cidade: string; meu: boolean }[]>`
    select titulo, canal, youtube_id, lugar, cidade, coalesce(phone = any(${variantes}), false) as meu from public.sol_videos where id = ${id} and estado = 'aprovado'`
  if (!v || v.meu) return null
  await prisma.$executeRaw`insert into public.sol_videos_ocultos (video_id, phone) values (${id}, ${conv.phone}) on conflict do nothing`
  let suspenso = false
  if (VIDEO_DENUNCIAS_PARA_SUSPENDER > 0) {
    suspenso = (await prisma.$executeRaw`update public.sol_videos set estado = 'analise', denunciado_em = now()
      where id = ${id} and estado = 'aprovado' and (select count(*) from public.sol_videos_ocultos o where o.video_id = ${id}) >= ${VIDEO_DENUNCIAS_PARA_SUSPENDER}`) > 0
  }
  return { titulo: v.titulo, canal: v.canal, youtubeId: v.youtube_id, lugar: v.lugar, cidade: v.cidade, suspenso }
}

/** VID-02.5: os vídeos do criador, com os toques em "Assistir" de cada um (para o painel dele) */
export async function meusVideos(phone: string): Promise<MeuVideo[]> {
  const linhas = await prisma.$queryRaw<any[]>`
    select id, youtube_id, titulo, canal, lugar, cidade, estado, motivo, parceria_paga, toques
      from public.sol_videos where phone = any(${phoneVariants(phone)}) order by criado_em desc limit 100`
  return linhas.map(meu)
}

/** Exclusão de conta: apaga os vídeos e as denúncias da pessoa e tira o número dela das decisões */
export async function apagarVideosDaConta(phone: string): Promise<void> {
  const variantes = phoneVariants(phone)
  await prisma.$executeRaw`delete from public.sol_videos where phone = any(${variantes})`
  await prisma.$executeRaw`delete from public.sol_videos_ocultos where phone = any(${variantes})`
  await prisma.$executeRaw`update public.sol_videos set decidido_por = null where decidido_por = any(${variantes})`
}

// ─── Equipe ───
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)
const noAr = async (chave: string, menosId = 0): Promise<number> =>
  (await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from public.sol_videos where lugar_chave = ${chave} and estado = 'aprovado' and id <> ${menosId}`)[0].n

/** Fila de aprovação (denunciados primeiro) e os vídeos no ar, com o aviso de quais estão na hora de conferir */
export async function videosDaEquipe() {
  const fila = await prisma.$queryRaw<any[]>`
    select v.id, v.phone, v.origem, v.youtube_id, v.lugar, v.cidade, v.titulo, v.canal, v.idioma, v.parceria_paga, v.restricao_idade, v.criado_em, v.denunciado_em,
           (select count(*)::int from public.sol_videos_ocultos o where o.video_id = v.id) as denuncias,
           (select count(*)::int from public.sol_videos a where a.lugar_chave = v.lugar_chave and a.estado = 'aprovado') as no_ar
      from public.sol_videos v where v.estado = 'analise' order by v.denunciado_em asc nulls last, v.criado_em asc limit 200`
  const ar = await prisma.$queryRaw<any[]>`
    select id, origem, youtube_id, lugar, cidade, titulo, canal, idioma, parceria_paga, restricao_idade, ordem, toques, indisponivel, conferido_em, decidido_em,
           (conferido_em is null or conferido_em < now() - (${VIDEO_CONFERIR_A_CADA_DIAS}::int * interval '1 day')) as conferir
      from public.sol_videos where estado = 'aprovado' order by lugar_chave asc, ordem asc, decidido_em desc nulls last limit 300`
  return {
    fila: fila.map(l => ({
      id: Number(l.id), phone: (l.phone as string | null) ?? null, origem: l.origem as string, youtubeId: l.youtube_id as string, lugar: l.lugar as string, cidade: l.cidade as string,
      titulo: l.titulo as string, canal: l.canal as string, idioma: (l.idioma as string | null) ?? null, parceriaPaga: !!l.parceria_paga, restricaoIdade: !!l.restricao_idade,
      criadoEm: (l.criado_em as Date).toISOString(), denunciadoEm: iso(l.denunciado_em), denuncias: Number(l.denuncias), noArNoLugar: Number(l.no_ar),
    })),
    noAr: ar.map(l => ({
      id: Number(l.id), origem: l.origem as string, youtubeId: l.youtube_id as string, lugar: l.lugar as string, cidade: l.cidade as string, titulo: l.titulo as string, canal: l.canal as string,
      idioma: (l.idioma as string | null) ?? null, parceriaPaga: !!l.parceria_paga, restricaoIdade: !!l.restricao_idade, ordem: Number(l.ordem), toques: Number(l.toques),
      indisponivel: !!l.indisponivel, conferidoEm: iso(l.conferido_em), aprovadoEm: iso(l.decidido_em), conferir: !!l.conferir,
    })),
    idiomas: Object.entries(IDIOMAS),
    maximoPorLugar: VIDEO_MAX_POR_LUGAR,
    conferirACadaDias: VIDEO_CONFERIR_A_CADA_DIAS,
  }
}

/** Aprova ou recusa um vídeo da fila. Na aprovação a equipe informa idioma, restrição de idade e confere a parceria paga. */
export async function decidirVideo(id: number, aprovar: boolean, por: string, motivo: string, extra: { idioma?: unknown; restricaoIdade?: unknown; parceriaPaga?: unknown } = {}): Promise<Resultado> {
  const [v] = await prisma.$queryRaw<{ lugar_chave: string; parceria_paga: boolean }[]>`select lugar_chave, parceria_paga from public.sol_videos where id = ${id} and estado = 'analise'`
  if (!v) return { ok: false, motivo: 'Vídeo não encontrado ou já decidido.' }
  if (!aprovar) {
    const texto = limpo(motivo, 300)
    if (!texto) return { ok: false, motivo: 'Escreva o motivo da recusa: a pessoa vai ver.' }
    const n = await prisma.$executeRaw`update public.sol_videos set estado = 'recusado', motivo = ${texto}, decidido_em = now(), decidido_por = ${por} where id = ${id} and estado = 'analise'`
    return n > 0 ? { ok: true } : { ok: false, motivo: 'Vídeo não encontrado ou já decidido.' }
  }
  if ((await noAr(v.lugar_chave, id)) >= VIDEO_MAX_POR_LUGAR) return { ok: false, motivo: `Este lugar já tem ${VIDEO_MAX_POR_LUGAR} vídeos no ar. Retire um antes de aprovar outro.` }
  const parceria = typeof extra.parceriaPaga === 'boolean' ? extra.parceriaPaga : v.parceria_paga
  const n = await prisma.$executeRaw`update public.sol_videos set estado = 'aprovado', motivo = null, idioma = ${idiomaValido(extra.idioma)}, restricao_idade = ${extra.restricaoIdade === true},
    parceria_paga = ${parceria}, indisponivel = false, denunciado_em = null, conferido_em = now(), decidido_em = now(), decidido_por = ${por} where id = ${id} and estado = 'analise'`
  return n > 0 ? { ok: true } : { ok: false, motivo: 'Vídeo não encontrado ou já decidido.' }
}

/** VID-03.1: a equipe escolhe um vídeo para um lugar (curadoria). Já entra no ar: quem cadastra é quem aprova. */
export async function adicionarVideoPelaEquipe(por: string, d: { url?: unknown; lugar?: unknown; cidade?: unknown; titulo?: unknown; canal?: unknown; idioma?: unknown; restricaoIdade?: unknown }): Promise<Resultado<{ id: number }>> {
  const c = lerCampos(d)
  if (!c.ok) return c
  const idioma = idiomaValido(d.idioma), restricao = d.restricaoIdade === true
  const [existente] = await prisma.$queryRaw<{ id: bigint; estado: string }[]>`select id, estado from public.sol_videos where youtube_id = ${c.youtubeId} and lugar_chave = ${c.chave}`
  if (existente?.estado === 'aprovado') return { ok: false, motivo: 'Este vídeo já está no ar neste lugar.' }
  if (existente?.estado === 'analise') return { ok: false, motivo: 'Este vídeo já está na fila de aprovação deste lugar.' }
  if ((await noAr(c.chave)) >= VIDEO_MAX_POR_LUGAR) return { ok: false, motivo: `Este lugar já tem ${VIDEO_MAX_POR_LUGAR} vídeos no ar. Retire um antes de adicionar outro.` }
  if (existente) {
    // já foi recusado ou retirado: volta como escolha da equipe
    await prisma.$executeRaw`update public.sol_videos set phone = null, origem = 'equipe', titulo = ${c.titulo}, canal = ${c.canal}, lugar = ${c.lugar}, cidade = ${c.cidade}, idioma = ${idioma},
      restricao_idade = ${restricao}, parceria_paga = false, estado = 'aprovado', motivo = null, indisponivel = false, denunciado_em = null, toques = 0, conferido_em = now(), decidido_em = now(), decidido_por = ${por}
      where id = ${existente.id} and estado in ('recusado', 'retirado')`
    await prisma.$executeRaw`delete from public.sol_videos_ocultos where video_id = ${existente.id}`
    return { ok: true, id: Number(existente.id) }
  }
  const novo = await prisma.$queryRaw<{ id: bigint }[]>`
    insert into public.sol_videos (phone, origem, youtube_id, lugar_chave, lugar, cidade, titulo, canal, idioma, restricao_idade, estado, conferido_em, decidido_em, decidido_por)
    values (null, 'equipe', ${c.youtubeId}, ${c.chave}, ${c.lugar}, ${c.cidade}, ${c.titulo}, ${c.canal}, ${idioma}, ${restricao}, 'aprovado', now(), now(), ${por})
    on conflict (youtube_id, lugar_chave) do nothing returning id`
  if (!novo[0]) return { ok: false, motivo: 'Este vídeo já está cadastrado neste lugar.' }
  return { ok: true, id: Number(novo[0].id) }
}

/** A equipe tira o vídeo do ar na hora (RA-VID-07, RA-V2-04). Vale para vídeo no ar e para denunciado esperando análise. */
export async function retirarVideoPelaEquipe(id: number, por: string, motivo: string): Promise<boolean> {
  return (await prisma.$executeRaw`update public.sol_videos set estado = 'retirado', motivo = ${limpo(motivo, 300) || 'Retirado pela equipe Sol.'}, decidido_em = now(), decidido_por = ${por}
    where id = ${id} and estado in ('aprovado', 'analise')`) > 0
}

/** VID-03.1: ordem dos vídeos no lugar (número menor aparece primeiro) */
export async function ordenarVideo(id: number, ordem: number): Promise<boolean> {
  return (await prisma.$executeRaw`update public.sol_videos set ordem = ${ordem}::int where id = ${id} and estado = 'aprovado'`) > 0
}

/** RA-VID-06 e VID-03.3: a equipe confere o vídeo. Fora do ar no YouTube = marcado para retirada ("Vídeo indisponível"). */
export async function conferirVideo(id: number, disponivel: boolean): Promise<boolean> {
  return (await prisma.$executeRaw`update public.sol_videos set indisponivel = ${!disponivel}, conferido_em = now() where id = ${id} and estado = 'aprovado'`) > 0
}
