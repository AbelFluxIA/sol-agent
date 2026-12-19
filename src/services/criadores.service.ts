// V2, área CRI: criadores e influencers (Sol_V2_Especificacao_Social, seção 7).
// O que está aqui: pedido para ser criador e aprovação (CRI-01), roteiros do criador na vitrine com selo e aviso
// de parceria paga (CRI-02), vitrine pública com o convite do criador (CRI-03 e 05), links de produtos de outros
// sites com verificação, aprovação, aviso de publicidade, contagem de cliques e retirada (CRI-06 a 08).
// Fica para depois: comissão por indicação e por venda de roteiro (RA-CRI-17 e subseção 7.1).
import { config } from '../config'
import prisma, { phoneVariants, getOrCreateConversation } from './database.service'

const limpo = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '')
const urlDaVitrine = (slug: string) => `${config.appPublicUrl}/c/${slug}`
const urlDoRoteiro = (codigo: string) => `${config.appPublicUrl}/roteiro/${codigo}`

// Encurtadores escondem o destino: não entram (RA-CRI-11). A lista de bloqueio extra vem do ambiente.
const ENCURTADORES = ['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'ow.ly', 'cutt.ly', 'rb.gy', 'tiny.cc', 'shre.ink', 'encurtador.com.br', 'abre.ai', 'lnkd.in', 'amzn.to', 'rebrand.ly', 'shorturl.at', 'linktr.ee']
const bloqueadosExtras = () => (process.env.CRIADOR_SITES_BLOQUEADOS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
export function conferirEndereco(bruto: unknown): { ok: true; url: string; site: string } | { ok: false; motivo: string } {
  const texto = limpo(bruto, 500)
  let u: URL
  try { u = new URL(texto) } catch { return { ok: false, motivo: 'Endereço inválido. Cole o endereço completo do produto, começando com https://.' } }
  if (u.protocol !== 'https:') return { ok: false, motivo: 'O endereço precisa ser seguro (começar com https://).' }
  const site = u.hostname.replace(/^www\./, '').toLowerCase()
  if (!site.includes('.') || /^[\d.]+$/.test(site) || u.username || u.password) return { ok: false, motivo: 'Endereço inválido.' }
  if (ENCURTADORES.some(e => site === e || site.endsWith(`.${e}`))) return { ok: false, motivo: 'Links encurtados não são aceitos, porque escondem o site de destino. Use o endereço completo do produto.' }
  if (bloqueadosExtras().some(b => site === b || site.endsWith(`.${b}`))) return { ok: false, motivo: 'Este endereço não pode ser usado na Sol.' }
  return { ok: true, url: u.toString(), site }
}
const siteDe = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' } }

const slugDe = (nome: string) => nome.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'criador'
const REDES = ['instagram', 'tiktok', 'youtube', 'site'] as const

interface LinhaCriador { phone: string; slug: string; nome_publico: string; bio: string | null; redes: Record<string, string>; especialidade: string | null; estado: string; motivo: string | null; pedido_em: Date }
async function criadorDe(phone: string): Promise<LinhaCriador | null> {
  const r = await prisma.$queryRaw<LinhaCriador[]>`select * from public.sol_criadores where phone = any(${phoneVariants(phone)}) limit 1`
  return r[0] ?? null
}

// Roteiro público é só de criador aprovado (RA-RPU-09, D-420)
export const ehCriadorAprovado = async (phone: string): Promise<boolean> => (await criadorDe(phone))?.estado === 'aprovado'

// CRI-01: pedir para ser criador (ou pedir de novo depois de uma recusa)
export async function pedirCriador(phone: string, d: { nomePublico?: unknown; bio?: unknown; especialidade?: unknown; redes?: unknown; aceitouTermos?: unknown }): Promise<{ ok: true } | { ok: false; motivo: string }> {
  const nome = limpo(d.nomePublico, 40)
  if (nome.length < 3) return { ok: false, motivo: 'Informe o nome público (pelo menos 3 letras).' }
  if (d.aceitouTermos !== true) return { ok: false, motivo: 'É preciso aceitar as regras de criador.' }
  const redes: Record<string, string> = {}
  if (d.redes && typeof d.redes === 'object') for (const k of REDES) { const v = limpo((d.redes as Record<string, unknown>)[k], 80); if (v) redes[k] = v }
  if (!Object.keys(redes).length) return { ok: false, motivo: 'Informe pelo menos uma rede (Instagram, TikTok, YouTube ou site).' }
  const conv = await getOrCreateConversation(phone)
  const ja = await criadorDe(conv.phone)
  if (ja?.estado === 'aprovado') return { ok: false, motivo: 'Você já é criador aprovado.' }
  let slug = ja?.slug ?? slugDe(nome)
  if (!ja) for (let i = 2; (await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from public.sol_criadores where slug = ${slug}`)[0].n > 0 && i < 50; i++) slug = `${slugDe(nome).slice(0, 26)}-${i}`
  await prisma.$executeRaw`insert into public.sol_criadores (phone, slug, nome_publico, bio, redes, especialidade, estado, termos_em)
    values (${conv.phone}, ${slug}, ${nome}, ${limpo(d.bio, 280) || null}, ${JSON.stringify(redes)}::jsonb, ${limpo(d.especialidade, 60) || null}, 'analise', now())
    on conflict (phone) do update set nome_publico = excluded.nome_publico, bio = excluded.bio, redes = excluded.redes, especialidade = excluded.especialidade,
      estado = 'analise', motivo = null, termos_em = now(), pedido_em = now(), decidido_em = null, decidido_por = null`
  return { ok: true }
}

// Painel do criador (CRI-04 e CRI-08): estado do pedido, link da vitrine, roteiros e produtos com os números
export async function painelDoCriador(phone: string) {
  const conv = await getOrCreateConversation(phone)
  const c = await criadorDe(conv.phone)
  if (!c) return { estado: 'nenhum' as const }
  const base = { estado: c.estado as 'analise' | 'aprovado' | 'recusado', motivo: c.motivo, nomePublico: c.nome_publico, bio: c.bio, redes: c.redes, especialidade: c.especialidade }
  if (c.estado !== 'aprovado') return base
  const roteiros = await prisma.$queryRaw<any[]>`select p.codigo, p.aberturas, p.usos, p.parceria_paga, p.vitrine, i.destination from public.sol_roteiros_publicos p left join "Itinerary" i on i.id = p.itinerary_id
    where p.phone = ${conv.phone} and p.despublicado_em is null order by p.publicado_em desc limit 100`
  const produtos = await prisma.$queryRaw<any[]>`select id, titulo, descricao, url, imagem, publicidade, estado, motivo, cliques from public.sol_criador_produtos where phone = ${conv.phone} and estado <> 'retirado' order by criado_em desc limit 100`
  const [ind] = await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from "Conversation" where "referredBy" = ${conv.referralCode ?? '-'}`.catch(() => [{ n: 0 }])
  return {
    ...base, vitrine: urlDaVitrine(c.slug), convite: conv.referralCode ?? null, cadastrosPeloLink: ind?.n ?? 0,
    roteiros: roteiros.map(r => ({ codigo: r.codigo as string, url: urlDoRoteiro(r.codigo), destino: (r.destination as string | null) ?? null, aberturas: Number(r.aberturas), usos: Number(r.usos), parceriaPaga: !!r.parceria_paga, vitrine: (r.vitrine as string | null) ?? null })),
    produtos: produtos.map(p => ({ id: Number(p.id), titulo: p.titulo as string, descricao: (p.descricao as string | null) ?? null, site: siteDe(p.url), imagem: (p.imagem as string | null) ?? null, publicidade: !!p.publicidade, estado: p.estado as string, motivo: (p.motivo as string | null) ?? null, cliques: Number(p.cliques) })),
  }
}

async function aprovado(phone: string): Promise<LinhaCriador | null> { const c = await criadorDe(phone); return c?.estado === 'aprovado' ? c : null }

// CRI-02: o criador põe um roteiro publicado na vitrine; a equipe aprova antes de aparecer lá
export async function roteiroNaVitrine(phone: string, codigo: string, d: { naVitrine?: unknown; parceriaPaga?: unknown }): Promise<boolean> {
  const c = await aprovado(phone)
  if (!c) return false
  const n = await prisma.$executeRaw`update public.sol_roteiros_publicos set parceria_paga = ${d.parceriaPaga === true},
      vitrine = case when ${d.naVitrine === true} then (case when vitrine = 'aprovado' and parceria_paga = ${d.parceriaPaga === true} then 'aprovado' else 'analise' end) else null end
    where codigo = ${codigo} and phone = ${c.phone} and despublicado_em is null`
  return n > 0
}

// CRI-06: novo link de produto, sempre "em análise" até a equipe aprovar
export async function adicionarProduto(phone: string, d: { titulo?: unknown; descricao?: unknown; url?: unknown; imagem?: unknown; publicidade?: unknown }): Promise<{ ok: true; id: number } | { ok: false; motivo: string }> {
  const c = await aprovado(phone)
  if (!c) return { ok: false, motivo: 'Só criadores aprovados adicionam produtos.' }
  const titulo = limpo(d.titulo, 80)
  if (titulo.length < 3) return { ok: false, motivo: 'Informe o título do produto.' }
  if (typeof d.publicidade !== 'boolean') return { ok: false, motivo: 'Diga se o link tem comissão ou parceria paga.' }
  const e = conferirEndereco(d.url)
  if (!e.ok) return { ok: false, motivo: e.motivo }
  let imagem: string | null = null
  if (limpo(d.imagem, 500)) { const i = conferirEndereco(d.imagem); if (!i.ok) return { ok: false, motivo: `Imagem: ${i.motivo}` }; imagem = i.url }
  const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from public.sol_criador_produtos where phone = ${c.phone} and estado in ('analise', 'aprovado')`
  if (n >= 40) return { ok: false, motivo: 'Limite de 40 produtos na vitrine. Retire algum antes de adicionar outro.' }
  const [l] = await prisma.$queryRaw<{ id: bigint }[]>`insert into public.sol_criador_produtos (phone, titulo, descricao, url, imagem, publicidade) values (${c.phone}, ${titulo}, ${limpo(d.descricao, 200) || null}, ${e.url}, ${imagem}, ${d.publicidade}) returning id`
  return { ok: true, id: Number(l.id) }
}
export async function retirarProduto(phone: string, id: number): Promise<boolean> {
  const n = await prisma.$executeRaw`update public.sol_criador_produtos set estado = 'retirado' where id = ${id} and phone = any(${phoneVariants(phone)}) and estado <> 'retirado'`
  return n > 0
}

// Vitrine pública (CRI-03, 05 e 07). `semProdutos`: conta de menor de idade não vê links de produtos (RA-CRI-14)
export async function vitrinePublica(slug: string, semProdutos = false) {
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) return null
  const [c] = await prisma.$queryRaw<LinhaCriador[]>`select * from public.sol_criadores where slug = ${slug} and estado = 'aprovado'`
  if (!c) return null
  const conv = await prisma.conversation.findUnique({ where: { phone: c.phone }, select: { referralCode: true } })
  const roteiros = await prisma.$queryRaw<any[]>`select p.codigo, p.parceria_paga, i.destination, i.days, i."createdAt" as criado from public.sol_roteiros_publicos p join "Itinerary" i on i.id = p.itinerary_id
    where p.phone = ${c.phone} and p.despublicado_em is null and p.vitrine = 'aprovado' order by p.publicado_em desc limit 60`
  const produtos = semProdutos ? [] : await prisma.$queryRaw<any[]>`select id, titulo, descricao, url, imagem, publicidade from public.sol_criador_produtos where phone = ${c.phone} and estado = 'aprovado' order by criado_em desc limit 40`
  // Vídeos do criador já aprovados (VID): os marcados com restrição de idade nunca entram na página aberta (RA-VID-09).
  // A tabela pode ainda não existir em um banco antigo: sem ela, a vitrine abre sem a parte de vídeos.
  const videos = await prisma.$queryRaw<any[]>`select id, youtube_id, titulo, canal, lugar, parceria_paga from public.sol_videos
    where phone = ${c.phone} and estado = 'aprovado' and not indisponivel and not restricao_idade order by ordem, decidido_em desc nulls last limit 12`.catch(() => [] as any[])
  return {
    slug: c.slug, nomePublico: c.nome_publico, bio: c.bio, redes: c.redes, especialidade: c.especialidade, convite: conv?.referralCode ?? null,
    roteiros: roteiros.map(r => ({ codigo: r.codigo as string, destino: (r.destination as string | null) ?? '', parceriaPaga: !!r.parceria_paga,
      dias: Number(r.days) || null, conferidoEm: r.criado instanceof Date ? r.criado.toISOString() : null })),
    videos: videos.map(v => ({ id: Number(v.id), youtubeId: v.youtube_id as string, titulo: v.titulo as string, canal: v.canal as string, lugar: v.lugar as string, parceriaPaga: !!v.parceria_paga })),
    produtos: produtos.map(p => ({ id: Number(p.id), titulo: p.titulo as string, descricao: (p.descricao as string | null) ?? null, url: p.url as string, site: siteDe(p.url), imagem: (p.imagem as string | null) ?? null, publicidade: !!p.publicidade })),
  }
}
export async function contarClique(id: number): Promise<void> {
  await prisma.$executeRaw`update public.sol_criador_produtos set cliques = cliques + 1 where id = ${id} and estado = 'aprovado'`.catch(() => {})
}

// Selo do criador num roteiro público (RA-CRI-02 e 05)
export async function seloDoRoteiro(codigo: string): Promise<{ criador: { nomePublico: string; slug: string } | null; parceriaPaga: boolean }> {
  const [l] = await prisma.$queryRaw<any[]>`select p.parceria_paga, c.nome_publico, c.slug from public.sol_roteiros_publicos p join public.sol_criadores c on c.phone = p.phone and c.estado = 'aprovado' where p.codigo = ${codigo}`.catch(() => [])
  return l ? { criador: { nomePublico: l.nome_publico, slug: l.slug }, parceriaPaga: !!l.parceria_paga } : { criador: null, parceriaPaga: false }
}

// Filas da equipe (RA-V2-05): pedidos de criador, roteiros para a vitrine e links de produtos
export async function filasDeCriadores() {
  const [criadores, roteiros, produtos] = await Promise.all([
    prisma.$queryRaw<any[]>`select phone, slug, nome_publico, bio, redes, especialidade, pedido_em from public.sol_criadores where estado = 'analise' order by pedido_em asc limit 100`,
    prisma.$queryRaw<any[]>`select p.codigo, p.parceria_paga, c.nome_publico, i.destination from public.sol_roteiros_publicos p join public.sol_criadores c on c.phone = p.phone left join "Itinerary" i on i.id = p.itinerary_id where p.vitrine = 'analise' and p.despublicado_em is null order by p.publicado_em asc limit 100`,
    prisma.$queryRaw<any[]>`select p.id, p.titulo, p.descricao, p.url, p.imagem, p.publicidade, c.nome_publico from public.sol_criador_produtos p join public.sol_criadores c on c.phone = p.phone where p.estado = 'analise' order by p.criado_em asc limit 100`,
  ])
  return {
    criadores: criadores.map(c => ({ phone: c.phone as string, slug: c.slug as string, nomePublico: c.nome_publico as string, bio: c.bio as string | null, redes: c.redes as Record<string, string>, especialidade: c.especialidade as string | null, pedidoEm: (c.pedido_em as Date).toISOString() })),
    roteiros: roteiros.map(r => ({ codigo: r.codigo as string, url: urlDoRoteiro(r.codigo), criador: r.nome_publico as string, destino: (r.destination as string | null) ?? null, parceriaPaga: !!r.parceria_paga })),
    produtos: produtos.map(p => ({ id: Number(p.id), titulo: p.titulo as string, descricao: p.descricao as string | null, url: p.url as string, site: siteDe(p.url), imagem: p.imagem as string | null, publicidade: !!p.publicidade, criador: p.nome_publico as string })),
  }
}
export async function decidirCriador(tipo: 'criador' | 'roteiro' | 'produto', alvo: string, aprovar: boolean, por: string, motivo: string): Promise<boolean> {
  const m = aprovar ? null : (motivo.slice(0, 300) || null)
  if (tipo === 'criador') return (await prisma.$executeRaw`update public.sol_criadores set estado = ${aprovar ? 'aprovado' : 'recusado'}, motivo = ${m}, decidido_em = now(), decidido_por = ${por} where phone = ${alvo} and estado = 'analise'`) > 0
  if (tipo === 'roteiro') return (await prisma.$executeRaw`update public.sol_roteiros_publicos set vitrine = ${aprovar ? 'aprovado' : 'recusado'} where codigo = ${alvo} and vitrine = 'analise'`) > 0
  return (await prisma.$executeRaw`update public.sol_criador_produtos set estado = ${aprovar ? 'aprovado' : 'recusado'}, motivo = ${m}, decidido_em = now(), decidido_por = ${por} where id = ${Number(alvo) || 0} and estado = 'analise'`) > 0
}

// A equipe tira do ar a vitrine de um criador aprovado (denúncia aceita, RA-V2-04): a página some na hora,
// os roteiros públicos dele saem do ar e ele deixa de poder publicar até um novo pedido ser aprovado
export async function retirarCriadorPelaEquipe(slug: string, por: string, motivo: string): Promise<boolean> {
  const linhas = await prisma.$queryRaw<{ phone: string }[]>`update public.sol_criadores set estado = 'recusado', motivo = ${motivo.slice(0, 300) || 'Página retirada pela equipe Sol.'}, decidido_em = now(), decidido_por = ${por}
    where slug = ${slug} and estado = 'aprovado' returning phone`
  if (!linhas.length) return false
  await prisma.$executeRaw`update public.sol_roteiros_publicos set despublicado_em = now(), vitrine = null where phone = ${linhas[0].phone} and despublicado_em is null`
  return true
}
