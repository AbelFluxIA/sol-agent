// Presença na viagem, consentimentos e cadastro do app.
// - Check-in: a pessoa marcou uma atividade como feita (sempre registrado).
// - Posição: só com o consentimento "localizacao_viagem" ativo, durante a viagem.
// Base dos dados agregados do TripGov (fluxo, locais visitados), que nunca
// identificam o viajante. Tabelas: sol_presenca, sol_consentimentos, sol_cadastro
// (RLS ligado, só o servidor acessa).

import prisma, { conversaPorTelefone } from './database.service'
import { excluidosDesde } from './viagens.service'

// 'ia_terceiros': aceite de envio do conteúdo da conversa e das fotos a OpenAI e Google (tela ConsentimentoIA, 26/11)
export type TipoConsentimento = 'termos' | 'sos' | 'localizacao_viagem' | 'ia_terceiros'
export const TIPOS_CONSENTIMENTO: TipoConsentimento[] = ['termos', 'sos', 'localizacao_viagem', 'ia_terceiros']

interface Consentimento { versao: string; aceito: boolean; em: string }

export async function consentimentos(phone: string): Promise<Record<TipoConsentimento, Consentimento | null>> {
  const linhas = await prisma.$queryRaw<{ tipo: TipoConsentimento; versao: string; aceito: boolean; criado_em: Date }[]>`
    select distinct on (tipo) tipo, versao, aceito, criado_em
    from public.sol_consentimentos where phone = ${phone}
    order by tipo, criado_em desc`
  const r = { termos: null, sos: null, localizacao_viagem: null, ia_terceiros: null } as Record<TipoConsentimento, Consentimento | null>
  for (const l of linhas) r[l.tipo] = { versao: l.versao, aceito: l.aceito, em: l.criado_em.toISOString() }
  return r
}

export async function registrarConsentimento(phone: string, tipo: TipoConsentimento, versao: string, aceito: boolean) {
  await prisma.$executeRaw`
    insert into public.sol_consentimentos (phone, tipo, versao, aceito) values (${phone}, ${tipo}, ${versao}, ${aceito})`
  if (tipo === 'ia_terceiros') aceitesDeIa.delete(phone)
}

// Aceite de IA de terceiros: sem ele, a conversa e os comentários de foto do app ficam desligados.
// Guardado por 1 minuto na memória (a conversa consulta a cada mensagem).
const aceitesDeIa = new Map<string, { aceito: boolean; ate: number }>()
export async function iaAutorizada(phone: string): Promise<boolean> {
  const g = aceitesDeIa.get(phone)
  if (g && g.ate > Date.now()) return g.aceito
  const [l] = await prisma.$queryRaw<{ aceito: boolean }[]>`select aceito from public.sol_consentimentos where phone = ${phone} and tipo = 'ia_terceiros' order by criado_em desc limit 1`
  const aceito = !!l?.aceito
  aceitesDeIa.set(phone, { aceito, ate: Date.now() + 60_000 })
  if (aceitesDeIa.size > 20_000) aceitesDeIa.clear()
  return aceito
}

export async function localizacaoAutorizada(phone: string): Promise<boolean> {
  return !!(await consentimentos(phone)).localizacao_viagem?.aceito
}

// Uma posição a cada 2 minutos por pessoa, no máximo (o app manda menos que isso)
const ultimaPosicao = new Map<string, number>()

export async function registrarPresenca(phone: string, p: {
  tipo: 'checkin' | 'posicao' | 'foto' | 'guia'
  itineraryId?: string | null
  lat?: number | null
  lng?: number | null
  precisao?: number | null
  atividade?: string | null
  localBusca?: string | null
  origem?: 'app' | 'whatsapp'
}): Promise<'ok' | 'sem_consentimento' | 'cedo_demais'> {
  if (p.tipo !== 'checkin') {
    if (!(await localizacaoAutorizada(phone))) return 'sem_consentimento'
    const antes = ultimaPosicao.get(phone) ?? 0
    if (p.tipo === 'posicao' && Date.now() - antes < 2 * 60 * 1000) return 'cedo_demais'
    ultimaPosicao.set(phone, Date.now())
  }
  await prisma.$executeRaw`
    insert into public.sol_presenca (phone, itinerary_id, tipo, lat, lng, precisao_m, atividade, local_busca, origem)
    values (${phone}, ${p.itineraryId ?? null}, ${p.tipo}, ${p.lat ?? null}, ${p.lng ?? null}, ${p.precisao ?? null},
            ${p.atividade ?? null}, ${p.localBusca ?? null}, ${p.origem ?? 'app'})`
  return 'ok'
}

export interface Cadastro {
  nascimento: string | null
  concluidoEm: string | null
  gostos: string[]                       // tipos de passeio que a pessoa mais gosta (onboarding)
  viagem: { destino: string; chegada: string | null; saida: string | null } | null // viagem em mente
  lugaresDesejados: string[]             // lugares que tem vontade de conhecer
  fotoUrl: string | null                 // foto de perfil (bucket público "perfis", nome aleatório)
  instagram: string | null               // só o usuário, sem @
}

const dia = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null)

export async function lerCadastro(phone: string): Promise<Cadastro> {
  const r = await prisma.$queryRaw<{
    nascimento: Date | null; cadastro_concluido_em: Date | null; gostos: string[] | null
    viagem_destino: string | null; viagem_chegada: Date | null; viagem_saida: Date | null; lugares_desejados: string[] | null
    foto_url: string | null; instagram: string | null
  }[]>`
    select nascimento, cadastro_concluido_em, gostos, viagem_destino, viagem_chegada, viagem_saida, lugares_desejados, foto_url, instagram
    from public.sol_cadastro where phone = ${phone}`
  const c = r[0]
  return {
    nascimento: dia(c?.nascimento),
    concluidoEm: c?.cadastro_concluido_em?.toISOString() ?? null,
    gostos: c?.gostos ?? [],
    viagem: c?.viagem_destino ? { destino: c.viagem_destino, chegada: dia(c.viagem_chegada), saida: dia(c.viagem_saida) } : null,
    lugaresDesejados: c?.lugares_desejados ?? [],
    fotoUrl: c?.foto_url ?? null,
    instagram: c?.instagram ?? null,
  }
}

export async function salvarCadastro(phone: string, dados: {
  nascimento?: string; concluir?: boolean; gostos?: string[]
  viagem?: { destino: string; chegada?: string; saida?: string } | null; lugaresDesejados?: string[]
  fotoUrl?: string | null; instagram?: string | null   // null apaga; undefined mantém
}) {
  await prisma.$executeRaw`
    insert into public.sol_cadastro (phone, nascimento, cadastro_concluido_em, gostos, viagem_destino, viagem_chegada, viagem_saida, lugares_desejados, foto_url, instagram, atualizado_em)
    values (${phone}, ${dados.nascimento ?? null}::date, ${dados.concluir ? new Date() : null},
            ${dados.gostos ?? null}::text[], ${dados.viagem?.destino ?? null}, ${dados.viagem?.chegada ?? null}::date, ${dados.viagem?.saida ?? null}::date,
            ${dados.lugaresDesejados ?? null}::text[], ${dados.fotoUrl ?? null}, ${dados.instagram ?? null}, now())
    on conflict (phone) do update set
      foto_url = case when ${dados.fotoUrl === undefined} then sol_cadastro.foto_url else excluded.foto_url end,
      instagram = case when ${dados.instagram === undefined} then sol_cadastro.instagram else excluded.instagram end,
      nascimento = coalesce(excluded.nascimento, sol_cadastro.nascimento),
      cadastro_concluido_em = coalesce(sol_cadastro.cadastro_concluido_em, excluded.cadastro_concluido_em),
      gostos = coalesce(excluded.gostos, sol_cadastro.gostos),
      viagem_destino = case when ${dados.viagem === null} then null else coalesce(excluded.viagem_destino, sol_cadastro.viagem_destino) end,
      viagem_chegada = case when ${dados.viagem === null} then null else coalesce(excluded.viagem_chegada, sol_cadastro.viagem_chegada) end,
      viagem_saida = case when ${dados.viagem === null} then null else coalesce(excluded.viagem_saida, sol_cadastro.viagem_saida) end,
      lugares_desejados = coalesce(excluded.lugares_desejados, sol_cadastro.lugares_desejados),
      atualizado_em = now()`
}

// Roteiros gerados na semana (segunda 00h UTC = domingo 21h de Brasília, RA-ROT-01)
export async function roteirosDaSemana(phone: string): Promise<{ usados: number; renovaEm: string }> {
  const agora = new Date()
  const diasDesdeSegunda = (agora.getUTCDay() + 6) % 7
  const inicio = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate() - diasDesdeSegunda))
  const renova = new Date(inicio.getTime() + 7 * 86400000)
  const conv = await conversaPorTelefone(phone)
  // Roteiro excluído pela pessoa continua contando: o limite é por roteiro GERADO (RA-VIA-05)
  const [vivos, excluidos] = await Promise.all([
    conv ? prisma.itinerary.count({ where: { conversationId: conv.id, rawItinerary: { not: null }, createdAt: { gte: inicio } } }) : 0,
    excluidosDesde(phone, inicio).catch(() => 0),
  ])
  return { usados: vivos + excluidos, renovaEm: renova.toISOString() }
}
