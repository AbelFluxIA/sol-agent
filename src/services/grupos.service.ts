// V2, área GRU: roteiro em grupo (Sol_V2_Especificacao_Social, seção 9.1).
// O dono convida por link; participantes sugerem paradas, votam ("Quero" / "Prefiro outra") e confirmam
// presença. Só o dono inclui uma sugestão no roteiro, fecha o roteiro, remove gente e encerra o grupo.
// Os participantes veem o roteiro sem a hospedagem e nunca veem o telefone uns dos outros.
import crypto from 'crypto'
import { config } from '../config'
import prisma, { phoneVariants, getOrCreateConversation, getItineraryForPhone } from './database.service'
import { paradasPublicas, hospedagemDe, type DiaPublico } from './rpu.service'
import { apelidoPublico, limpo } from './texto-seguro'
import { lugarIdentificado } from './importar.service'
import { trocarAtividade } from './troca.service'
import { criarAviso } from './avisos.service'

// GROUP_MAX_MEMBERS está vazio na especificação (TODO-132): valor provisório, trocável pelo ambiente. Conta o dono.
export const GRUPO_MAX = Math.min(50, Math.max(2, Number(process.env.GROUP_MAX_MEMBERS) || 10))
const SUGESTOES_MAX = 40
const urlDoGrupo = (codigo: string) => `${config.appPublicUrl}/grupo/${codigo}`

interface LinhaGrupo { id: bigint; itinerary_id: string; phone: string; codigo: string; fechado_em: Date | null }
type Papel = 'dono' | 'participante' | 'visitante'

async function grupoPorCodigo(codigo: string): Promise<LinhaGrupo | null> {
  if (!/^[A-Za-z0-9_-]{8,30}$/.test(codigo)) return null
  return (await prisma.$queryRaw<LinhaGrupo[]>`select * from public.sol_grupos where codigo = ${codigo}`)[0] ?? null
}
async function papelDe(g: LinhaGrupo, phone: string | null): Promise<Papel> {
  if (!phone) return 'visitante'
  const v = phoneVariants(phone)
  if (v.includes(g.phone)) return 'dono'
  const [m] = await prisma.$queryRaw<{ id: bigint }[]>`select id from public.sol_grupo_membros where grupo_id = ${g.id} and phone = any(${v})`
  return m ? 'participante' : 'visitante'
}
const contarMembros = async (g: LinhaGrupo) => (await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from public.sol_grupo_membros where grupo_id = ${g.id}`)[0].n + 1

/** O dono cria (ou reabre) o grupo de um roteiro pronto e recebe o link do convite (GRU-01.1) */
export async function criarGrupo(phone: string, itineraryId: string): Promise<{ codigo: string; url: string } | null> {
  const it = await getItineraryForPhone(phone, itineraryId)
  if (!it?.rawItinerary) return null
  const conv = await getOrCreateConversation(phone)
  const codigo = crypto.randomBytes(9).toString('base64url')
  await prisma.$executeRaw`insert into public.sol_grupos (itinerary_id, phone, codigo) values (${it.id}, ${conv.phone}, ${codigo}) on conflict (itinerary_id) do nothing`
  const [g] = await prisma.$queryRaw<{ codigo: string }[]>`select codigo from public.sol_grupos where itinerary_id = ${it.id}`
  return { codigo: g.codigo, url: urlDoGrupo(g.codigo) }
}

export interface GrupoVisto {
  codigo: string; url: string; papel: Papel; itineraryId: string | null; destino: string; chegada: string | null; saida: string | null
  dono: string | null; fechado: boolean; cheio: boolean; max: number; roteiro: DiaPublico[]
  membros: { id: number | null; apelido: string; dono: boolean; eu: boolean; presenca: 'vou' | 'nao_vou' | null }[]
  sugestoes: { id: number; nome: string; apelido: string; identificado: boolean; estado: 'sugestao' | 'incluida' | 'recusada'; quero: number; outra: number; meuVoto: 'quero' | 'outra' | null; minha: boolean }[]
}

/** O grupo como a pessoa pode ver: visitante sem conta (ou fora do grupo) vê o roteiro e quantos são; quem é do grupo vê tudo */
export async function verGrupo(phone: string | null, ref: { codigo?: string; itineraryId?: string }): Promise<GrupoVisto | null> {
  let g: LinhaGrupo | null = null
  if (ref.codigo) g = await grupoPorCodigo(ref.codigo)
  else if (ref.itineraryId && phone) g = (await prisma.$queryRaw<LinhaGrupo[]>`select * from public.sol_grupos where itinerary_id = ${ref.itineraryId} and phone = any(${phoneVariants(phone)})`)[0] ?? null
  if (!g) return null
  const it = await prisma.itinerary.findUnique({ where: { id: g.itinerary_id }, include: { conversation: { select: { name: true } } } })
  if (!it?.rawItinerary) return null
  const papel = await papelDe(g, phone)
  const v = phone ? phoneVariants(phone) : []
  const membros = await prisma.$queryRaw<any[]>`select id, phone, apelido, presenca from public.sol_grupo_membros where grupo_id = ${g.id} order by entrou_em asc`
  const dentro = papel !== 'visitante'
  const sugestoes = dentro ? await prisma.$queryRaw<any[]>`
    select s.id, s.nome, s.apelido, s.identificado, s.estado, s.phone,
           (select count(*)::int from public.sol_grupo_votos x where x.sugestao_id = s.id and x.voto = 'quero') as quero,
           (select count(*)::int from public.sol_grupo_votos x where x.sugestao_id = s.id and x.voto = 'outra') as outra,
           (select voto from public.sol_grupo_votos x where x.sugestao_id = s.id and x.phone = any(${v}) limit 1) as meu
      from public.sol_grupo_sugestoes s where s.grupo_id = ${g.id} order by (s.estado = 'sugestao') desc, s.criado_em asc` : []
  const nomeDono = apelidoPublico(it.conversation?.name) ?? 'Dono do roteiro'
  return {
    codigo: g.codigo, url: urlDoGrupo(g.codigo), papel, itineraryId: papel === 'dono' ? g.itinerary_id : null,
    destino: it.destination || '',
    // As datas da viagem são só para quem já está no grupo
    chegada: dentro ? it.arrivalDate ?? null : null, saida: dentro ? it.departureDate ?? null : null,
    dono: nomeDono, fechado: !!g.fechado_em, cheio: membros.length + 1 >= GRUPO_MAX, max: GRUPO_MAX,
    roteiro: paradasPublicas(it.rawItinerary, await hospedagemDe(it.id)),
    // Quem não é do grupo vê só quantas pessoas são, sem nomes
    membros: dentro
      ? [{ id: null, apelido: nomeDono, dono: true, eu: papel === 'dono', presenca: null }, ...membros.map(m => ({ id: papel === 'dono' ? Number(m.id) : null, apelido: (m.apelido as string | null) ?? 'Participante', dono: false, eu: v.includes(m.phone), presenca: (m.presenca as 'vou' | 'nao_vou' | null) ?? null }))]
      : Array.from({ length: membros.length + 1 }, (_, i) => ({ id: null, apelido: i === 0 ? nomeDono : 'Participante', dono: i === 0, eu: false, presenca: null })),
    sugestoes: sugestoes.map(s => ({ id: Number(s.id), nome: s.nome as string, apelido: (s.apelido as string | null) ?? 'Participante', identificado: !!s.identificado, estado: s.estado, quero: Number(s.quero), outra: Number(s.outra), meuVoto: (s.meu as 'quero' | 'outra' | null) ?? null, minha: v.includes(s.phone) })),
  }
}

/** Grupos de que a pessoa é dona ou participante (para a lista do app) */
export async function meusGrupos(phone: string) {
  const v = phoneVariants(phone)
  const linhas = await prisma.$queryRaw<any[]>`
    select g.codigo, g.itinerary_id, g.phone = any(${v}) as dono, g.fechado_em, i.destination, i."arrivalDate" as chegada,
           (select count(*)::int from public.sol_grupo_membros m where m.grupo_id = g.id) + 1 as pessoas
      from public.sol_grupos g join "Itinerary" i on i.id = g.itinerary_id
     where g.phone = any(${v}) or exists (select 1 from public.sol_grupo_membros m where m.grupo_id = g.id and m.phone = any(${v}))
     order by g.criado_em desc limit 30`
  return linhas.map(l => ({ codigo: l.codigo as string, itineraryId: l.dono ? (l.itinerary_id as string) : null, dono: !!l.dono, fechado: !!l.fechado_em, destino: (l.destination as string | null) ?? '', chegada: (l.chegada as string | null) ?? null, pessoas: Number(l.pessoas) }))
}

type Resultado = { ok: true } | { ok: false; status: number; motivo: string }
const nao = (status: number, motivo: string): Resultado => ({ ok: false, status, motivo })

/** GRU-01.2 e 01.3: entrar pelo link. Quem já é do grupo entra de novo sem erro. */
export async function entrarNoGrupo(phone: string, codigo: string): Promise<Resultado> {
  const g = await grupoPorCodigo(codigo)
  if (!g) return nao(404, 'Este convite não existe mais.')
  if ((await papelDe(g, phone)) !== 'visitante') return { ok: true }
  if ((await contarMembros(g)) >= GRUPO_MAX) return nao(409, 'Grupo cheio.')
  const conv = await getOrCreateConversation(phone)
  await prisma.$executeRaw`insert into public.sol_grupo_membros (grupo_id, phone, apelido) values (${g.id}, ${conv.phone}, ${apelidoPublico(conv.name)}) on conflict (grupo_id, phone) do nothing`
  await criarAviso(g.phone, { tipo: 'roteiro', nivel: 'info', titulo: 'Mais uma pessoa no seu grupo', texto: `${apelidoPublico(conv.name) ?? 'Um participante'} entrou no roteiro em grupo.`, link: `/app/v2/grupo/${g.codigo}`, chave: `grupo-entrou:${g.id}:${conv.phone}` }).catch(() => { /* o aviso é um extra */ })
  return { ok: true }
}

export async function sairDoGrupo(phone: string, codigo: string): Promise<Resultado> {
  const g = await grupoPorCodigo(codigo)
  if (!g) return nao(404, 'Grupo não encontrado.')
  const n = await prisma.$executeRaw`delete from public.sol_grupo_membros where grupo_id = ${g.id} and phone = any(${phoneVariants(phone)})`
  return n > 0 ? { ok: true } : nao(404, 'Você não está neste grupo.')
}

/** GRU-01.4: o dono remove um participante; a pessoa perde o acesso na hora (as sugestões dela ficam, sem os votos) */
export async function removerDoGrupo(phone: string, codigo: string, membroId: number): Promise<Resultado> {
  const g = await grupoPorCodigo(codigo)
  if (!g || (await papelDe(g, phone)) !== 'dono') return nao(403, 'Só o dono do roteiro remove participantes.')
  const [m] = await prisma.$queryRaw<{ phone: string }[]>`delete from public.sol_grupo_membros where id = ${membroId} and grupo_id = ${g.id} returning phone`
  if (!m) return nao(404, 'Participante não encontrado.')
  await prisma.$executeRaw`delete from public.sol_grupo_votos where phone = ${m.phone} and sugestao_id in (select id from public.sol_grupo_sugestoes where grupo_id = ${g.id})`
  return { ok: true }
}

/** GRU-02.1: sugerir uma parada. A Sol confere se o lugar existe no mapa, na cidade do roteiro. */
export async function sugerirParada(phone: string, codigo: string, nomeBruto: unknown): Promise<Resultado> {
  const g = await grupoPorCodigo(codigo)
  if (!g) return nao(404, 'Grupo não encontrado.')
  if ((await papelDe(g, phone)) === 'visitante') return nao(403, 'Entre no grupo para sugerir paradas.')
  if (g.fechado_em) return nao(409, 'O roteiro já foi fechado pelo dono.')
  const nome = limpo(nomeBruto, 80).replace(/\s+/g, ' ')
  if (nome.length < 3 || /(https?:\/\/|www\.)/i.test(nome)) return nao(400, 'Escreva o nome do lugar (sem link).')
  const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from public.sol_grupo_sugestoes where grupo_id = ${g.id} and estado = 'sugestao'`
  if (n >= SUGESTOES_MAX) return nao(409, 'Este grupo já tem muitas sugestões abertas. Peça ao dono para decidir algumas.')
  const it = await prisma.itinerary.findUnique({ where: { id: g.itinerary_id }, select: { destination: true } })
  const conv = await getOrCreateConversation(phone)
  const identificado = await lugarIdentificado(nome, it?.destination || '').catch(() => false)
  await prisma.$executeRaw`insert into public.sol_grupo_sugestoes (grupo_id, phone, apelido, nome, identificado) values (${g.id}, ${conv.phone}, ${apelidoPublico(conv.name)}, ${nome}, ${identificado})`
  return { ok: true }
}

async function sugestaoDoGrupo(id: number) {
  const [s] = await prisma.$queryRaw<any[]>`select s.id, s.grupo_id, s.phone, s.nome, s.estado, g.codigo from public.sol_grupo_sugestoes s join public.sol_grupos g on g.id = s.grupo_id where s.id = ${id}`
  return s ? { id: Number(s.id), phone: s.phone as string, nome: s.nome as string, estado: s.estado as string, codigo: s.codigo as string } : null
}

/** Texto de uma sugestão, para quem é do grupo denunciar à equipe (RA-V2-04) */
export async function sugestaoParaDenuncia(phone: string, id: number): Promise<{ nome: string; destino: string } | null> {
  const s = await sugestaoDoGrupo(id)
  const g = s ? await grupoPorCodigo(s.codigo) : null
  if (!s || !g || (await papelDe(g, phone)) === 'visitante') return null
  const it = await prisma.itinerary.findUnique({ where: { id: g.itinerary_id }, select: { destination: true } })
  return { nome: s.nome, destino: it?.destination || '' }
}

/** GRU-02.2: votar ("quero" / "outra") ou tirar o voto (null). Um voto por pessoa, que pode mudar. */
export async function votarSugestao(phone: string, id: number, voto: unknown): Promise<Resultado> {
  const s = await sugestaoDoGrupo(id)
  const g = s ? await grupoPorCodigo(s.codigo) : null
  if (!s || !g || (await papelDe(g, phone)) === 'visitante') return nao(404, 'Sugestão não encontrada.')
  if (s.estado !== 'sugestao') return nao(409, 'Esta sugestão já foi decidida.')
  const conv = await getOrCreateConversation(phone)
  if (voto === 'quero' || voto === 'outra') await prisma.$executeRaw`insert into public.sol_grupo_votos (sugestao_id, phone, voto) values (${id}, ${conv.phone}, ${voto}) on conflict (sugestao_id, phone) do update set voto = excluded.voto`
  else await prisma.$executeRaw`delete from public.sol_grupo_votos where sugestao_id = ${id} and phone = any(${phoneVariants(phone)})`
  return { ok: true }
}

/** GRU-02.3: cada um apaga só a própria sugestão; o dono pode dispensar qualquer uma ("recusada") */
export async function tirarSugestao(phone: string, id: number): Promise<Resultado> {
  const s = await sugestaoDoGrupo(id)
  const g = s ? await grupoPorCodigo(s.codigo) : null
  if (!s || !g) return nao(404, 'Sugestão não encontrada.')
  const papel = await papelDe(g, phone)
  if (papel === 'visitante') return nao(404, 'Sugestão não encontrada.')
  if (phoneVariants(phone).includes(s.phone)) { await prisma.$executeRaw`delete from public.sol_grupo_sugestoes where id = ${id}`; return { ok: true } }
  if (papel !== 'dono') return nao(403, 'Você só apaga as paradas que você sugeriu.')
  await prisma.$executeRaw`update public.sol_grupo_sugestoes set estado = 'recusada', decidido_em = now() where id = ${id} and estado = 'sugestao'`
  return { ok: true }
}

/** GRU-03.1: o dono inclui a sugestão no lugar de uma parada do roteiro; a Sol confere o lugar e refaz os deslocamentos */
export async function incluirSugestao(phone: string, id: number, dia: number, indice: number, nomeDaParada: string): Promise<Resultado & { nova?: string }> {
  const s = await sugestaoDoGrupo(id)
  const g = s ? await grupoPorCodigo(s.codigo) : null
  if (!s || !g || (await papelDe(g, phone)) !== 'dono') return nao(403, 'Só o dono do roteiro inclui paradas.')
  if (s.estado !== 'sugestao') return nao(409, 'Esta sugestão já foi decidida.')
  if (g.fechado_em) return nao(409, 'O roteiro está fechado. Reabra para mudar as paradas.')
  const r = await trocarAtividade(phone, g.itinerary_id, dia, indice, nomeDaParada, 'outro', `exatamente este lugar, sugerido pelo grupo: ${s.nome}`)
  if ('erro' in r) return nao(r.status, r.erro)
  await prisma.$executeRaw`update public.sol_grupo_sugestoes set estado = 'incluida', decidido_em = now() where id = ${id}`
  return { ok: true, nova: r.nova }
}

/** GRU-03: o dono fecha (ou reabre) o roteiro. Fechado: ninguém sugere mais e cada um marca "Eu vou" ou "Não vou". */
export async function fecharGrupo(phone: string, codigo: string, fechar: boolean): Promise<Resultado> {
  const g = await grupoPorCodigo(codigo)
  if (!g || (await papelDe(g, phone)) !== 'dono') return nao(403, 'Só o dono do roteiro fecha a versão final.')
  await prisma.$executeRaw`update public.sol_grupos set fechado_em = ${fechar ? new Date() : null} where id = ${g.id}`
  if (!fechar) await prisma.$executeRaw`update public.sol_grupo_membros set presenca = null, presenca_em = null where grupo_id = ${g.id}`
  else {
    const membros = await prisma.$queryRaw<{ phone: string }[]>`select phone from public.sol_grupo_membros where grupo_id = ${g.id}`
    for (const m of membros) await criarAviso(m.phone, { tipo: 'roteiro', nivel: 'info', titulo: 'O roteiro do grupo foi fechado', texto: 'Veja a versão final e diga se você vai.', link: `/app/v2/grupo/${g.codigo}`, chave: `grupo-fechado:${g.id}:${Date.now()}` }).catch(() => { /* extra */ })
  }
  return { ok: true }
}

/** GRU-03.2 e 03.3: participante confirma presença; o dono recebe aviso no app */
export async function confirmarPresenca(phone: string, codigo: string, presenca: unknown): Promise<Resultado> {
  const g = await grupoPorCodigo(codigo)
  if (!g || (await papelDe(g, phone)) !== 'participante') return nao(404, 'Você não está neste grupo.')
  if (!g.fechado_em) return nao(409, 'A confirmação abre quando o dono fechar o roteiro.')
  if (presenca !== 'vou' && presenca !== 'nao_vou') return nao(400, 'Escolha "Eu vou" ou "Não vou".')
  const [m] = await prisma.$queryRaw<{ apelido: string | null; phone: string }[]>`update public.sol_grupo_membros set presenca = ${presenca}, presenca_em = now() where grupo_id = ${g.id} and phone = any(${phoneVariants(phone)}) returning apelido, phone`
  await criarAviso(g.phone, { tipo: 'roteiro', nivel: 'info', titulo: presenca === 'vou' ? 'Confirmação no seu grupo' : 'Mudança no seu grupo', texto: `${m?.apelido ?? 'Um participante'} marcou "${presenca === 'vou' ? 'Eu vou' : 'Não vou'}".`, link: `/app/v2/grupo/${g.codigo}`, chave: `grupo-presenca:${g.id}:${m?.phone}:${presenca}:${Date.now()}` }).catch(() => { /* extra */ })
  return { ok: true }
}

/** Só o dono encerra o grupo (o roteiro dele continua; o link do convite para de funcionar) */
export async function encerrarGrupo(phone: string, codigo: string): Promise<Resultado> {
  const g = await grupoPorCodigo(codigo)
  if (!g || (await papelDe(g, phone)) !== 'dono') return nao(403, 'Só o dono do roteiro encerra o grupo.')
  await prisma.$executeRaw`delete from public.sol_grupos where id = ${g.id}`
  return { ok: true }
}
