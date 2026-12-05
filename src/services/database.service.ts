// src/services/database.service.ts
import { PrismaClient } from '@prisma/client'
import { formatoDeConversa } from './formato'
import { log } from '../logger'
import { canalAtual, type Canal } from './canal.service'
import { guiaLiberadaAte, liberacaoParada } from './guia-liberada'

// Singleton do Prisma — uma única conexão para toda a aplicação
// Conexões com o banco: o padrão do Prisma (3 neste servidor de 1 núcleo) virava fila
// com 50+ pessoas ao mesmo tempo (teste de carga de 13/11: telas de 3 s com 50 usuários
// e 16 s com 200, com o processador folgado). DB_CONEXOES ajusta; o banco aceita 60.
function urlDoBanco(): string | undefined {
  const url = process.env.DATABASE_URL
  if (!url || /[?&]connection_limit=/.test(url)) return url
  const n = Math.min(40, Math.max(3, Number(process.env.DB_CONEXOES) || 12))
  return `${url}${url.includes('?') ? '&' : '?'}connection_limit=${n}&pool_timeout=20`
}
const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['query', 'error'] : ['error'],
  datasources: { db: { url: urlDoBanco() } },
})

// Id da conversa de um telefone, guardado por 2 minutos em memória.
// O banco fica longe do servidor (cada consulta custa ~80 ms só de viagem) e quase toda
// tela começava buscando a conversa só para pegar o id: lista de roteiros, roteiro,
// histórico da conversa (que o app consulta a cada 5 s). Com isso, essas telas fazem
// 1 consulta em vez de 2. Só leitura usa este atalho; gravação continua conferindo no banco.
const idsDeConversa = new Map<string, { id: string; em: number }>()
export async function conversaPorTelefone(phone: string): Promise<{ id: string } | null> {
  const guardado = idsDeConversa.get(phone)
  if (guardado && Date.now() - guardado.em < 120_000) return { id: guardado.id }
  const c = await prisma.conversation.findUnique({ where: { phone }, select: { id: true } })
  if (!c) { idsDeConversa.delete(phone); return null }
  if (idsDeConversa.size > 20000) idsDeConversa.clear()
  idsDeConversa.set(phone, { id: c.id, em: Date.now() })
  return c
}
export function esquecerConversa(phone: string): void { idsDeConversa.delete(phone) }

// Gera código de 6 chars alfanumérico sem caracteres ambíguos
export function generateReferralCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
}

export default prisma

// ----------------------------------------------------------------
// Sync de nome para o Zynk Chat
// ----------------------------------------------------------------

function syncContactNameToZynk(phone: string, name: string): void {
  const url = process.env.ZYNK_SUPABASE_URL
  const key = process.env.ZYNK_SUPABASE_SERVICE_KEY
  const orgId = process.env.ZYNK_ORG_ID
  if (!url || !key || !orgId || !name) return

  fetch(`${url}/rest/v1/whatsapp_conversations?contact_phone=eq.${encodeURIComponent(phone)}&organization_id=eq.${orgId}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${key}`,
      'apikey': key,
      'Prefer': 'return=minimal',
    },
    body: JSON.stringify({ contact_name: name }),
  }).catch(err => log.warn('sync zynk contact_name falhou', { phone, data: { error: err.message } }))
}

// ----------------------------------------------------------------
// Funções de conversa
// ----------------------------------------------------------------

// Busca ou cria conversa pelo telefone
export async function getOrCreateConversation(phone: string, name?: string) {
  let conversation = await prisma.conversation.findUnique({
    where: { phone },
  })

  if (!conversation) {
    // Guia liberada para todo mundo (guia-liberada.service.ts): a conta nova já nasce com a Guia, anotada como cortesia
    const liberada = liberacaoParada() ? null : guiaLiberadaAte(phone)
    if (liberada) await prisma.$executeRaw`insert into public.sol_guia_cortesia (phone, ate) values (${phone}, ${liberada}::date) on conflict (phone) do update set ate = excluded.ate`
    conversation = await prisma.conversation.create({
      data: {
        phone,
        name: name || null,
        phase: 1,
        onboardingStep: 0,
        freeCredits: 2,
        hasCompanion: !!liberada,
        referralCode: generateReferralCode(),
      },
    })
    log.info('nova conversa criada', { phone, step: 'get-or-create-conversation', data: { freeCredits: 2 } })
  }

  return conversation
}

// Atualiza dados da conversa e sincroniza perfil com tabela customers
export async function updateConversation(
  phone: string,
  data: Partial<{
    name: string
    phase: number
    onboardingStep: number
    arrivalDate: string
    departureDate: string
    arrivalTime: string
    departureTime: string
    originCity: string
    transportMode: string
    interests: string
    travelStyle: string
    groupType: string
    touristProfile: string
    destination: string
    hasPaid: boolean
    hasCompanion: boolean
    freeCredits: number
    referredBy: string
  }>
) {
  const result = await prisma.conversation.update({ where: { phone }, data })

  // Sincroniza nome com o Zynk Chat
  if (data.name) syncContactNameToZynk(phone, data.name)

  // Sincroniza campos de perfil com a tabela customers
  const profileFields: Record<string, string> = {}
  if (data.name)          profileFields.name           = data.name
  if (data.destination)   profileFields.destination    = data.destination
  if (data.arrivalDate)   profileFields.arrival_date   = data.arrivalDate
  if (data.departureDate) profileFields.departure_date = data.departureDate
  if (data.arrivalTime)   profileFields.arrival_time   = data.arrivalTime
  if (data.groupType)     profileFields.group_type     = data.groupType
  if (data.touristProfile) {
    // separa hotel do perfil: "perfil | hospedagem: hotel"
    const parts = data.touristProfile.split('| hospedagem:')
    profileFields.tourist_profile = parts[0].trim()
    if (parts[1]) profileFields.hotel = parts[1].trim()
  }

  if (Object.keys(profileFields).length > 0) {
    const supabaseUrl = process.env.SUPABASE_URL!
    const serviceKey  = process.env.SUPABASE_SERVICE_KEY!
    fetch(`${supabaseUrl}/rest/v1/customers?phone=eq.${encodeURIComponent(phone)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${serviceKey}`,
        'apikey': serviceKey,
        'Prefer': 'return=minimal',
      },
      body: JSON.stringify(profileFields),
    }).catch(err => log.warn('sync customers falhou', { phone, step: 'update-conversation', data: { error: err.message } }))
  }

  return result
}

// ----------------------------------------------------------------
// Funções de mensagens (memória de curto prazo)
// ----------------------------------------------------------------

// Salva mensagem no histórico
export async function saveMessage(
  phone: string,
  role: 'user' | 'assistant' | 'system',
  content: string,
  canal: Canal = canalAtual(phone), // onde a conversa está acontecendo (para o painel de administração)
) {
  const conversation = await prisma.conversation.findUnique({ where: { phone } })
  if (!conversation) return

  return prisma.message.create({
    data: {
      conversationId: conversation.id,
      role,
      // resposta da Sol sempre no formato da conversa (sem Markdown sobrando), venha de qual agente vier
      content: role === 'assistant' ? formatoDeConversa(content) : content,
      canal,
    },
  })
}

// Mensagens que a pessoa mandou hoje (dia de Brasília), somando app e WhatsApp
export async function contarMensagensDeHoje(phone: string): Promise<number> {
  const conversation = await conversaPorTelefone(phone)
  if (!conversation) return 0
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
  const inicio = new Date(`${hoje}T00:00:00-03:00`)
  return prisma.message.count({ where: { conversationId: conversation.id, role: 'user', createdAt: { gte: inicio } } })
}

// Busca as últimas N mensagens (para o contexto do LLM)
// Padrão: 20 mensagens — suficiente para contexto sem gastar tokens demais
export async function getRecentMessages(phone: string, limit = 20) {
  const conversation = await conversaPorTelefone(phone)
  if (!conversation) return []

  const messages = await prisma.message.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: 'asc' },
    take: -limit, // últimas N mensagens
  })

  return messages.map(m => ({
    role: m.role as 'user' | 'assistant' | 'system',
    content: m.content,
  }))
}

// ----------------------------------------------------------------
// Funções de roteiro
// ----------------------------------------------------------------

export async function createItinerary(phone: string, days: number, paymentId?: string) {
  const conversation = await prisma.conversation.findUnique({ where: { phone } })
  if (!conversation) throw new Error('Conversa não encontrada')

  return prisma.itinerary.create({
    data: {
      conversationId: conversation.id,
      days,
      paymentId,
      status: 'pending',
      destination: conversation.destination,
      arrivalDate: conversation.arrivalDate,
      departureDate: conversation.departureDate,
      groupType: conversation.groupType,
      touristProfile: conversation.touristProfile,
    },
  })
}

export async function updateItinerary(
  id: string,
  data: Partial<{
    status: string
    pdfUrl: string
    rawItinerary: string
    paymentId: string
    storyPhotoUrl: string
    visitedNotes: string
  }>
) {
  return prisma.itinerary.update({ where: { id }, data })
}

// Retorna as últimas N viagens do cliente (mais recente primeiro) — histórico multi-viagem
export async function getTripHistory(phone: string, limit = 5) {
  const conversation = await prisma.conversation.findUnique({ where: { phone } })
  if (!conversation) return []

  return prisma.itinerary.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { destination: true, arrivalDate: true, departureDate: true, status: true, createdAt: true },
  })
}

// Viagens com roteiro já gerado, para a lista do app (mais recente primeiro)
export async function listItineraries(phone: string, limit = 30) {
  const conversation = await conversaPorTelefone(phone)
  if (!conversation) return []

  return prisma.itinerary.findMany({
    where: { conversationId: conversation.id, rawItinerary: { not: null } },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: {
      id: true, days: true, status: true, pdfUrl: true,
      destination: true, arrivalDate: true, departureDate: true, createdAt: true, groupType: true,
    },
  })
}

// Um roteiro específico, só se for desta pessoa
export async function getItineraryForPhone(phone: string, id: string) {
  const conversation = await conversaPorTelefone(phone)
  if (!conversation) return null
  return prisma.itinerary.findFirst({ where: { id, conversationId: conversation.id } })
}

// Celular brasileiro aparece com ou sem o 9 depois do DDD (o WhatsApp às vezes
// manda o número antigo, sem o 9). Devolve as duas formas.
export function phoneVariants(phone: string): string[] {
  const d = phone.replace(/\D/g, '')
  if (!d.startsWith('55')) return [d]
  if (d.length === 13 && d[4] === '9') return [d, d.slice(0, 4) + d.slice(5)]
  if (d.length === 12 && /[6-9]/.test(d[4])) return [d, d.slice(0, 4) + '9' + d.slice(4)]
  return [d]
}

// Número que já tem conversa (com ou sem o 9). Assim o app entra na mesma
// conversa do WhatsApp em vez de abrir outra vazia. Sem conversa: o próprio número.
export async function resolvePhone(phone: string): Promise<string> {
  const variants = phoneVariants(phone)
  if (variants.length === 1) return variants[0]
  // Se existirem as duas, fica a sem o 9: o app sempre grava com o 9, então a
  // forma sem o 9 só pode ter vindo do próprio WhatsApp (é o número que ele usa).
  const found = await prisma.conversation.findMany({
    where: { phone: { in: variants } },
    select: { phone: true },
  })
  found.sort((a, b) => a.phone.length - b.phone.length)
  return found[0]?.phone ?? variants[0]
}

// Reseta a conversa: apaga mensagens e volta para fase 1
export async function resetConversation(phone: string): Promise<void> {
  const conversation = await prisma.conversation.findUnique({ where: { phone } })
  if (!conversation) return

  // Apaga todo o histórico de mensagens
  await prisma.message.deleteMany({ where: { conversationId: conversation.id } })

  // Volta ao estado inicial
  await prisma.conversation.update({
    where: { phone },
    data: {
      phase: 1,
      onboardingStep: 0,
      arrivalDate: null,
      departureDate: null,
      arrivalTime: null,
      interests: null,
      travelStyle: null,
      groupType: null,
      touristProfile: null,
      destination: null,
      hasPaid: false,
    },
  })

  log.info('conversa resetada', { phone, step: 'reset-conversation' })
}

export async function getLatestItinerary(phone: string) {
  const conversation = await conversaPorTelefone(phone)
  if (!conversation) return null

  return prisma.itinerary.findFirst({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: 'desc' },
  })
}

// ----------------------------------------------------------------
// Funções de afiliação / indicação
// ----------------------------------------------------------------

// Busca o telefone de quem tem esse referralCode
export async function getReferrerPhone(refCode: string): Promise<string | null> {
  const conv = await prisma.conversation.findUnique({ where: { referralCode: refCode } })
  return conv?.phone ?? null
}

// Adiciona 1 crédito grátis ao usuário
export async function addFreeCredit(phone: string): Promise<void> {
  await prisma.conversation.update({
    where: { phone },
    data: { freeCredits: { increment: 1 } },
  })
  log.info('crédito grátis adicionado', { phone, step: 'add-free-credit' })
}

// Desativa a Guia 1 dia depois do fim da viagem (RA-GUI-04), MENOS de quem tem prazo comprado
// ainda valendo (sol_cadastro.guia_ate): Guia de 30 dias vale os 30 dias, com ou sem viagem.
// (Em 16/11/2026 esta rotina desligou uma Guia de 30 dias paga dois dias antes.)
// Só consulta (não muda nada): quem a rotina desligaria agora
export async function guiasParaDesligarPorFimDeViagem(): Promise<string[]> {
  // Só desativa se departureDate < ontem (1 dia de buffer)
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const cutoff = yesterday.toISOString().split('T')[0]
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
  const comPrazo = (await prisma.$queryRaw<{ phone: string }[]>`select phone from public.sol_cadastro where guia_ate >= ${hoje}::date`).map(r => r.phone)
  const lista = await prisma.conversation.findMany({ where: { hasCompanion: true, departureDate: { lt: cutoff }, phone: { notIn: comPrazo } }, select: { phone: true } })
  return lista.map(c => c.phone)
}

export async function deactivateExpiredCompanions(): Promise<number> {
  if (guiaLiberadaAte()) return 0 // Guia liberada para todo mundo: ninguém é desligado por fim de viagem
  const phones = await guiasParaDesligarPorFimDeViagem()
  if (phones.length === 0) return 0
  await prisma.conversation.updateMany({ where: { phone: { in: phones }, hasCompanion: true }, data: { hasCompanion: false } })
  return phones.length
}

// Retorna usuários cuja viagem encerrou ontem (para survey pós-viagem)
export async function getYesterdayDepartures(): Promise<{ phone: string; name: string | null; destination: string | null; referralCode: string | null; hasCompanion: boolean }[]> {
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const yesterdayStr = yesterday.toISOString().split('T')[0]

  return prisma.conversation.findMany({
    where: {
      departureDate: yesterdayStr,
      hasPaid: true,
    },
    select: { phone: true, name: true, destination: true, referralCode: true, hasCompanion: true },
  })
}

// Retorna usuários que chegam amanhã (para checklist pré-viagem)
export async function getTomorrowArrivals(): Promise<{ phone: string; name: string | null; destination: string | null }[]> {
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  const tomorrowStr = tomorrow.toISOString().split('T')[0]

  return prisma.conversation.findMany({
    where: {
      arrivalDate: tomorrowStr,
      hasPaid: true,
      phase: { gte: 5 },
    },
    select: { phone: true, name: true, destination: true },
  })
}

// Retorna companions ativos hoje (para pings de inatividade)
export async function getActiveCompanions(): Promise<{ phone: string; name: string | null }[]> {
  const today = new Date().toISOString().split('T')[0]
  return prisma.conversation.findMany({
    where: {
      hasCompanion: true,
      departureDate: { gte: today },
    },
    select: { phone: true, name: true },
  })
}

// Retorna o timestamp da última mensagem do usuário (para checar inatividade)
export async function getLastUserMessageAt(phone: string): Promise<Date | null> {
  const conv = await conversaPorTelefone(phone)
  if (!conv) return null
  const msg = await prisma.message.findFirst({
    where: { conversationId: conv.id, role: 'user' },
    orderBy: { createdAt: 'desc' },
  })
  return msg?.createdAt ?? null
}

// Retorna estatísticas de créditos e indicações do usuário
export async function getAccountStats(phone: string) {
  const conv = await prisma.conversation.findUnique({ where: { phone } })
  if (!conv?.referralCode) return null

  const referrals = await prisma.conversation.findMany({
    where: { referredBy: conv.referralCode },
    select: { hasPaid: true },
  })

  return {
    name: conv.name,
    freeCredits: conv.freeCredits,
    referralCode: conv.referralCode,
    totalReferrals: referrals.length,
    convertedReferrals: referrals.filter(r => r.hasPaid).length,
  }
}

// Último roteiro com PDF pronto (ignora os "pending" sem texto)
export async function getLatestReadyItinerary(phone: string) {
  const conversation = await conversaPorTelefone(phone)
  if (!conversation) return null
  return prisma.itinerary.findFirst({
    where: { conversationId: conversation.id, pdfUrl: { not: null } },
    orderBy: { createdAt: 'desc' },
  })
}

// Código do link /r/<code> do roteiro: só pelo PDF exato (sem isso, poderia casar outra viagem)
export async function shareCodeDoRoteiro(pdfUrl: string): Promise<string | null> {
  const porPdf = await prisma.$queryRaw<{ code: string }[]>`
    select share_code::text as code from public.generated_itineraries where pdf_url = ${pdfUrl} and share_code is not null limit 1`
  return porPdf[0]?.code ?? null
}
