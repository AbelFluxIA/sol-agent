// Modo da equipe (pedido de 03/12/2026): cada conta de administração tem um botão "Desbloquear recursos".
// Ligado: roteiros sem limite e sem cobrança, Guia ativa sem pagamento, conversa sem limite diário e os
// recursos da V2 visíveis. Desligado: a conta volta a ser de usuário comum (a Guia só fica se houver prazo pago).
import { config } from '../config'
import { log } from '../logger'
import prisma, { phoneVariants, getOrCreateConversation } from './database.service'
import { estaDesbloqueado, limparDesbloqueados, marcarDesbloqueado } from './equipe-estado'

export { estaDesbloqueado }

export const ehDaEquipe = (phone: string) => {
  const meus = new Set(phoneVariants(phone))
  return config.adminPhones.some(a => phoneVariants(a).some(v => meus.has(v)))
}
// Equipe com o modo desbloqueado ligado
export const equipeDesbloqueada = (phone: string) => ehDaEquipe(phone) && estaDesbloqueado(phone)
// Recursos da V2: todo mundo quando V2_PARA_TODOS está ligado; senão, só a equipe desbloqueada
export const veV2 = (phone: string) => config.v2ParaTodos || equipeDesbloqueada(phone)

export async function carregarEquipe(): Promise<void> {
  const linhas = await prisma.$queryRaw<{ phone: string }[]>`select phone from public.sol_equipe where desbloqueado`
  limparDesbloqueados()
  // Quem saiu de ADMIN_PHONES perde o desbloqueio mesmo que a linha continue na tabela
  for (const { phone } of linhas) if (ehDaEquipe(phone)) marcarDesbloqueado(phone, true)
}

const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
async function temGuiaPaga(phone: string): Promise<boolean> {
  const r = await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from public.sol_cadastro where phone = any(${phoneVariants(phone)}) and guia_ate >= ${hojeBR()}::date`
  return (r[0]?.n ?? 0) > 0
}

export async function definirDesbloqueio(phone: string, ligado: boolean): Promise<{ desbloqueado: boolean; guia: boolean }> {
  if (!ehDaEquipe(phone)) throw new Error('só a equipe')
  const conv = await getOrCreateConversation(phone)
  await prisma.$executeRaw`insert into public.sol_equipe (phone, desbloqueado) values (${conv.phone}, ${ligado})
    on conflict (phone) do update set desbloqueado = ${ligado}, atualizado_em = now()`
  marcarDesbloqueado(conv.phone, ligado)
  // Guia: ligada sem pagamento no modo desbloqueado; ao bloquear, só continua se houver prazo pago valendo
  const guia = ligado ? true : await temGuiaPaga(conv.phone)
  if (conv.hasCompanion !== guia) await prisma.conversation.update({ where: { phone: conv.phone }, data: { hasCompanion: guia } })
  log.info(`equipe: recursos ${ligado ? 'desbloqueados' : 'bloqueados (modo de usuário comum)'}`, { phone: conv.phone, step: 'equipe' })
  return { desbloqueado: ligado, guia }
}

// Roda junto com a rotina do prazo da Guia: quem está desbloqueado não perde a Guia por outra rotina
export async function manterGuiaDaEquipe(): Promise<void> {
  const linhas = await prisma.$queryRaw<{ phone: string }[]>`select e.phone from public.sol_equipe e join "Conversation" c on c.phone = e.phone where e.desbloqueado and c."hasCompanion" = false`
  for (const { phone } of linhas) if (ehDaEquipe(phone)) await prisma.conversation.update({ where: { phone }, data: { hasCompanion: true } }).catch(() => {})
}
