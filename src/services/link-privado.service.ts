// V2, área RPU-05 (D-488): roteiro enviado por link privado, para conta comum.
// Só abre quem recebeu o link. A página mostra o mesmo que a página pública (destino, dias, paradas, tempo de
// deslocamento, "conferido em" e o dono pelo apelido) e NÃO mostra hospedagem, nome completo nem contato.
// Não entra em vitrine nem em busca, não tem "Usar este roteiro", e o dono desativa quando quiser.
import crypto from 'crypto'
import { config } from '../config'
import prisma, { phoneVariants, getOrCreateConversation } from './database.service'
import { hospedagemDe, paradasPublicas, type DiaPublico } from './rpu.service'
import { apelidoPublico } from './texto-seguro'

export interface LinkPrivado { codigo: string; url: string; criadoEm: string; aberturas: number; cadastros: number }
export interface RoteiroPorLink {
  codigo: string; destino: string; dias: number; apelido: string | null; conferidoEm: string
  chegada: string | null; roteiro: DiaPublico[]; convite: string | null
  /** telefone do dono: só para o servidor saber quem é (não sai na resposta) */
  dono: string
}

const CODIGO = /^[A-Za-z0-9_-]{12,24}$/
const urlDoLink = (codigo: string) => `${config.appPublicUrl}/p/${codigo}`
const paraFora = (l: any): LinkPrivado => ({
  codigo: l.codigo as string, url: urlDoLink(l.codigo), criadoEm: (l.criado_em as Date).toISOString(),
  aberturas: Number(l.aberturas), cadastros: Number(l.cadastros),
})

async function roteiroDoDono(phone: string, itineraryId: string) {
  const conv = await getOrCreateConversation(phone)
  const it = await prisma.itinerary.findFirst({ where: { id: itineraryId, conversationId: conv.id } })
  return { conv, it }
}

/** O que a pessoa vai enviar: serve de prévia na tela "Enviar roteiro" */
export async function previaDoEnvio(phone: string, itineraryId: string): Promise<{ destino: string; dias: number; paradas: number; link: LinkPrivado | null } | null> {
  const { it } = await roteiroDoDono(phone, itineraryId)
  if (!it || !it.rawItinerary) return null
  const roteiro = paradasPublicas(it.rawItinerary, await hospedagemDe(it.id))
  const [l] = await prisma.$queryRaw<any[]>`select * from public.sol_links_privados where itinerary_id = ${it.id} and phone = any(${phoneVariants(phone)}) and desativado_em is null limit 1`
  return { destino: it.destination || '', dias: roteiro.length, paradas: roteiro.reduce((n, d) => n + d.paradas.length, 0), link: l ? paraFora(l) : null }
}

/** Gera o link (ou devolve o que já está ativo). null = roteiro não é da pessoa, não está pronto ou não sobra parada para mostrar */
export async function gerarLinkPrivado(phone: string, itineraryId: string): Promise<LinkPrivado | null> {
  const { conv, it } = await roteiroDoDono(phone, itineraryId)
  if (!it || !it.rawItinerary) return null
  if (paradasPublicas(it.rawItinerary, await hospedagemDe(it.id)).length === 0) return null
  const [ja] = await prisma.$queryRaw<any[]>`select * from public.sol_links_privados where itinerary_id = ${it.id} and desativado_em is null limit 1`
  if (ja) return paraFora(ja)
  const codigo = crypto.randomBytes(12).toString('base64url')
  const [novo] = await prisma.$queryRaw<any[]>`insert into public.sol_links_privados (codigo, itinerary_id, phone) values (${codigo}, ${it.id}, ${conv.phone}) returning *`
  return paraFora(novo)
}

/** Desativa: o link para de abrir na hora (RPU-05.7) */
export async function desativarLinkPrivado(phone: string, codigo: string): Promise<boolean> {
  if (!CODIGO.test(codigo)) return false
  const n = await prisma.$executeRaw`update public.sol_links_privados set desativado_em = now() where codigo = ${codigo} and phone = any(${phoneVariants(phone)}) and desativado_em is null`
  return n > 0
}

/** Links ativos da pessoa, por roteiro: é o que "Meus roteiros" mostra (RPU-05.9) */
export async function meusLinksPrivados(phone: string): Promise<Record<string, LinkPrivado>> {
  const linhas = await prisma.$queryRaw<any[]>`select * from public.sol_links_privados where phone = any(${phoneVariants(phone)}) and desativado_em is null order by criado_em desc limit 200`
  const saida: Record<string, LinkPrivado> = {}
  for (const l of linhas) if (!saida[l.itinerary_id]) saida[l.itinerary_id] = paraFora(l)
  return saida
}

/** null = link que nunca existiu, roteiro apagado ou conta excluída; 'desativado' = o dono desativou */
export async function roteiroPorLinkPrivado(codigo: string): Promise<RoteiroPorLink | 'desativado' | null> {
  if (!CODIGO.test(codigo)) return null
  const [l] = await prisma.$queryRaw<any[]>`select * from public.sol_links_privados where codigo = ${codigo}`
  if (!l) return null
  const it = await prisma.itinerary.findUnique({ where: { id: l.itinerary_id }, include: { conversation: { select: { referralCode: true, name: true } } } })
  if (!it || !it.rawItinerary) return null
  if (l.desativado_em) return 'desativado'
  const roteiro = paradasPublicas(it.rawItinerary, await hospedagemDe(it.id))
  if (!roteiro.length) return null
  return {
    codigo, destino: it.destination || '', dias: roteiro.length, apelido: apelidoPublico(it.conversation?.name) ?? null,
    conferidoEm: it.createdAt.toISOString(), chegada: it.arrivalDate ?? null,
    roteiro, convite: it.conversation?.referralCode ?? null, dono: l.phone as string,
  }
}

export async function contarAberturaPrivada(codigo: string): Promise<void> {
  await prisma.$executeRaw`update public.sol_links_privados set aberturas = aberturas + 1 where codigo = ${codigo} and desativado_em is null`.catch(() => {})
}

/** Cadastro concluído por quem chegou pelo link (o app manda o código junto com o convite) */
export async function contarCadastroPrivado(codigo: string, phoneNovo: string): Promise<void> {
  if (!CODIGO.test(codigo)) return
  // o próprio dono se recadastrando não conta
  await prisma.$executeRaw`update public.sol_links_privados set cadastros = cadastros + 1 where codigo = ${codigo} and desativado_em is null and not (phone = any(${phoneVariants(phoneNovo)}))`.catch(() => {})
}
