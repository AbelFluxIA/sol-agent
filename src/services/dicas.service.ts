// V2, área DIC: dicas dos viajantes por lugar (Sol_V2_Especificacao_Social, seção 9.2).
// Texto curto de quem esteve no lugar, sem foto, link nem contato. Só aparece para os outros depois
// da aprovação da equipe (RA-V2-05). "Útil" é um voto por conta; denunciar esconde a dica para quem denunciou.
import prisma, { phoneVariants, getOrCreateConversation } from './database.service'
import { apelidoPublico, limpo, semAcento } from './texto-seguro'

// TIP_MAX_CHARS está vazio na especificação (TODO-133): valor provisório, trocável pelo ambiente
export const DICA_MAX = Math.min(1000, Math.max(80, Number(process.env.TIP_MAX_CHARS) || 280))
const DICA_MIN = 20
type Estado = 'analise' | 'aprovado' | 'recusado' | 'retirado'

const norm = (s: string) => semAcento(s).replace(/[^a-z0-9]+/g, ' ').trim()
/** "João Pessoa - PB" → "joao pessoa" (a UF e o país não entram na chave) */
const cidadeBase = (c: string) => norm(c.split(/\s+-\s+|,|\//)[0] || '')
export const chaveDoLugar = (lugar: string, cidade: string) => `${norm(lugar)}|${cidadeBase(cidade)}`.slice(0, 200)

/** RA-DIC-03: a dica não carrega link, telefone, e-mail nem @ de rede social. Devolve o motivo, ou null se pode. */
export function contatoNaDica(texto: string): string | null {
  if (/(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|br|io|app|me|ly)\b)/i.test(texto)) return 'A dica não pode ter link.'
  if (/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(texto)) return 'A dica não pode ter e-mail.'
  if (/(^|\s)@[\w.]{2,}/.test(texto)) return 'A dica não pode ter @ de rede social.'
  if ((texto.replace(/[^\d]/g, '').length >= 8 && /(\(?\d{2}\)?[\s.-]?)?\d{4,5}[\s.-]?\d{4}/.test(texto)) || /whats\s*app|zap\b/i.test(texto)) return 'A dica não pode ter telefone nem contato.'
  return null
}

/** RA-DIC-04: só escreve quem esteve no lugar: ele é parada de um roteiro da pessoa cuja viagem já começou */
export async function esteveNoLugar(phone: string, lugar: string): Promise<boolean> {
  const alvo = norm(lugar)
  if (alvo.length < 3) return false
  const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10) // dia de Brasília
  const roteiros = await prisma.itinerary.findMany({
    where: { conversation: { phone: { in: phoneVariants(phone) } }, rawItinerary: { not: null }, arrivalDate: { not: null, lte: hoje } },
    select: { rawItinerary: true }, orderBy: { createdAt: 'desc' }, take: 40,
  })
  return roteiros.some(r => norm(r.rawItinerary || '').includes(alvo))
}

export interface DicaPublica { id: number; texto: string; apelido: string | null; uteis: number; votei: boolean; minha: boolean; quando: string }
export interface MinhaDica { id: number; texto: string; estado: Estado; motivo: string | null }

export async function dicasDoLugar(phone: string, lugar: string, cidade: string): Promise<{ dicas: DicaPublica[]; minha: MinhaDica | null }> {
  const chave = chaveDoLugar(lugar, cidade)
  const variantes = phoneVariants(phone)
  // Ordem: mais úteis primeiro, depois as mais recentes (RA-DIC-02)
  const linhas = await prisma.$queryRaw<any[]>`
    select d.id, d.texto, d.apelido, d.uteis, d.criado_em, d.phone = any(${variantes}) as minha,
           exists (select 1 from public.sol_dicas_votos v where v.dica_id = d.id and v.phone = any(${variantes})) as votei
      from public.sol_dicas d
     where d.lugar_chave = ${chave} and d.estado = 'aprovado'
       and not exists (select 1 from public.sol_dicas_ocultas o where o.dica_id = d.id and o.phone = any(${variantes}))
     order by d.uteis desc, d.criado_em desc limit 30`
  const [m] = await prisma.$queryRaw<any[]>`select id, texto, estado, motivo from public.sol_dicas where lugar_chave = ${chave} and phone = any(${variantes}) and estado <> 'retirado' limit 1`
  return {
    dicas: linhas.map(l => ({ id: Number(l.id), texto: l.texto as string, apelido: (l.apelido as string | null) ?? null, uteis: Number(l.uteis), votei: !!l.votei, minha: !!l.minha, quando: (l.criado_em as Date).toISOString() })),
    minha: m ? { id: Number(m.id), texto: m.texto as string, estado: m.estado as Estado, motivo: (m.motivo as string | null) ?? null } : null,
  }
}

/** Grava (ou troca) a dica da pessoa para o lugar; volta para a fila de aprovação. */
export async function escreverDica(phone: string, d: { lugar?: unknown; cidade?: unknown; texto?: unknown }): Promise<{ ok: true } | { ok: false; motivo: string }> {
  const lugar = limpo(d.lugar, 120), cidade = limpo(d.cidade, 80)
  const texto = limpo(d.texto, DICA_MAX + 50).replace(/\s*\n+\s*/g, ' ')
  if (!lugar || !cidade) return { ok: false, motivo: 'Lugar não informado.' }
  if (texto.length < DICA_MIN) return { ok: false, motivo: `Escreva pelo menos ${DICA_MIN} letras.` }
  if (texto.length > DICA_MAX) return { ok: false, motivo: `A dica tem no máximo ${DICA_MAX} letras.` }
  const contato = contatoNaDica(texto)
  if (contato) return { ok: false, motivo: `${contato} Conte só a sua experiência no lugar.` }
  if (!(await esteveNoLugar(phone, lugar))) return { ok: false, motivo: 'Só escreve dica quem esteve no lugar: ele precisa ser uma parada de um roteiro seu que já começou.' }
  const conv = await getOrCreateConversation(phone)
  const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from public.sol_dicas where phone = ${conv.phone} and criado_em > now() - interval '1 day'`
  if (n >= 10) return { ok: false, motivo: 'Você já escreveu 10 dicas hoje. Volte amanhã.' }
  await prisma.$executeRaw`insert into public.sol_dicas (phone, lugar_chave, lugar, cidade, texto, apelido) values (${conv.phone}, ${chaveDoLugar(lugar, cidade)}, ${lugar}, ${cidade}, ${texto}, ${apelidoPublico(conv.name)})
    on conflict (phone, lugar_chave) do update set texto = excluded.texto, lugar = excluded.lugar, cidade = excluded.cidade, apelido = excluded.apelido,
      estado = 'analise', motivo = null, uteis = 0, criado_em = now(), decidido_em = null, decidido_por = null`
  // dica reescrita começa de novo: os votos e as denúncias eram do texto antigo
  await prisma.$executeRaw`delete from public.sol_dicas_votos where dica_id in (select id from public.sol_dicas where phone = ${conv.phone} and lugar_chave = ${chaveDoLugar(lugar, cidade)})`
  return { ok: true }
}

export async function apagarDica(phone: string, id: number): Promise<boolean> {
  return (await prisma.$executeRaw`delete from public.sol_dicas where id = ${id} and phone = any(${phoneVariants(phone)})`) > 0
}

/** "Útil": liga ou desliga o voto da conta (um por conta, nunca na própria dica). Devolve o total novo. */
export async function votarUtil(phone: string, id: number): Promise<{ uteis: number; votei: boolean } | null> {
  const conv = await getOrCreateConversation(phone)
  const [d] = await prisma.$queryRaw<{ phone: string }[]>`select phone from public.sol_dicas where id = ${id} and estado = 'aprovado'`
  if (!d || phoneVariants(phone).includes(d.phone)) return null
  const tirou = await prisma.$executeRaw`delete from public.sol_dicas_votos where dica_id = ${id} and phone = ${conv.phone}`
  if (!tirou) await prisma.$executeRaw`insert into public.sol_dicas_votos (dica_id, phone) values (${id}, ${conv.phone}) on conflict do nothing`
  const [l] = await prisma.$queryRaw<{ uteis: number }[]>`update public.sol_dicas set uteis = (select count(*)::int from public.sol_dicas_votos where dica_id = ${id}) where id = ${id} returning uteis`
  return { uteis: Number(l?.uteis ?? 0), votei: !tirou }
}

/** Denúncia: a dica some para quem denunciou; devolve o texto e o lugar para o reporte da equipe. */
export async function ocultarDica(phone: string, id: number): Promise<{ texto: string; lugar: string; cidade: string } | null> {
  const conv = await getOrCreateConversation(phone)
  const [d] = await prisma.$queryRaw<{ texto: string; lugar: string; cidade: string }[]>`select texto, lugar, cidade from public.sol_dicas where id = ${id} and estado = 'aprovado'`
  if (!d) return null
  await prisma.$executeRaw`insert into public.sol_dicas_ocultas (dica_id, phone) values (${id}, ${conv.phone}) on conflict do nothing`
  return d
}

// ─── Equipe ───
export async function dicasEmAnalise() {
  const linhas = await prisma.$queryRaw<any[]>`select id, phone, lugar, cidade, texto, apelido, criado_em from public.sol_dicas where estado = 'analise' order by criado_em asc limit 200`
  return linhas.map(l => ({ id: Number(l.id), phone: l.phone as string, lugar: l.lugar as string, cidade: l.cidade as string, texto: l.texto as string, apelido: (l.apelido as string | null) ?? null, criadoEm: (l.criado_em as Date).toISOString() }))
}
export async function decidirDica(id: number, aprovar: boolean, por: string, motivo: string): Promise<boolean> {
  if (!aprovar && !motivo.trim()) return false
  return (await prisma.$executeRaw`update public.sol_dicas set estado = ${aprovar ? 'aprovado' : 'recusado'}, motivo = ${aprovar ? null : limpo(motivo, 300)}, decidido_em = now(), decidido_por = ${por} where id = ${id} and estado = 'analise'`) > 0
}
/** A equipe tira do ar uma dica já aprovada (denúncia aceita, RA-V2-04) */
export async function retirarDicaPelaEquipe(id: number, por: string, motivo: string): Promise<boolean> {
  return (await prisma.$executeRaw`update public.sol_dicas set estado = 'recusado', motivo = ${limpo(motivo, 300) || 'Retirada pela equipe Sol.'}, decidido_em = now(), decidido_por = ${por} where id = ${id} and estado = 'aprovado'`) > 0
}
