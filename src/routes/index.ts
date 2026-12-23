import { Router, Request, Response } from 'express'
import { pastaDaConta } from '../services/foto-publica.service'
import { processMessage, generateAndSendItinerary, responderOfertaGuia, receberFoto, dicaParaTranscricao } from '../agents/sol.agent'
import { canalAtual } from '../services/canal.service'
import { tratarMensagemDeLogin } from '../services/login.service'
import { registrarPresenca } from '../services/presenca.service'
import { trackOperation } from '../shutdown'
import fs from 'fs'
import path from 'path'
import { getOrCreateConversation, updateConversation, updateItinerary, getLatestItinerary, resetConversation, getReferrerPhone, addFreeCredit, saveMessage, resolvePhone } from '../services/database.service'
import { markAsRead, downloadMedia, sendWithTyping, sendHuman, sendCtaButton, sendInteractiveButtons, sendImage } from '../services/whatsapp.service'
import { watermarkVideo } from '../services/watermark.service'
import { transcribeAudio } from '../services/media.service'
import { generateStoryImage, uploadStoryImage } from '../services/story.service'
import { buildGuiaActivatedMessage, buildTripShareMessage } from '../prompts/sol.prompts'
import { criarLinkDaViagem } from '../services/viagem-link.service'
import { log } from '../logger'
import { marcarWebhookWhatsapp } from '../services/logs.service'
import { config } from '../config'
import { assinaturaAbacateConfere } from '../services/pagamento.service'
import { confirmarPagamento } from '../services/pagamento-entrega.service'
import { limparPrazoGuia } from '../services/indicacao.service'
import { adminAuth, assinaturaMetaConfere, segredoPagamentoConfere } from '../middleware/limites'

const escaparHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

const router = Router()

// Map de timers de story — se o usuário não mandar foto em 10 min, gera sem foto
const storyTimers = new Map<string, NodeJS.Timeout>()

async function runAutoStory(phone: string): Promise<void> {
  storyTimers.delete(phone)
  try {
    const conv = await getOrCreateConversation(phone)
    if (!conv.hasPaid) return
    const latestIt = await getLatestItinerary(phone)
    if (!latestIt || latestIt.storyPhotoUrl) return

    const name = conv.name || 'Viajante'
    const destination = conv.destination || ''
    const storyBuffer = await generateStoryImage(name, destination, null)
    if (!storyBuffer) return

    const storyUrl = await uploadStoryImage(phone, storyBuffer)
    if (!storyUrl) return

    await updateItinerary(latestIt.id, { storyPhotoUrl: storyUrl })
    await sendImage(phone, storyUrl, `Roteiro para ${destination}, ${name} ✈️`)

    const link = await criarLinkDaViagem(phone, { itineraryId: latestIt.id }).catch(() => null)
    if (link) {
      await sendHuman(phone, buildTripShareMessage(name, destination))
      try {
        await sendCtaButton(phone, 'Página da sua viagem:', 'Abrir e compartilhar', link.url)
      } catch {
        await sendWithTyping(phone, `🔗 ${link.url}`, 400)
      }
    }
  } catch (err) {
    log.error('erro no auto-story', err, { phone, step: 'story' })
  }
}

async function sendPhotoRequest(phone: string): Promise<void> {
  const msg = `📸 Uma última coisa: me manda uma foto sua e eu crio uma imagem personalizada da sua viagem pra você compartilhar nos stories!`
  await saveMessage(phone, 'assistant', msg)
  await sendWithTyping(phone, msg, 2000)

  // Após 10 min sem foto, gera com destino apenas
  const existing = storyTimers.get(phone)
  if (existing) clearTimeout(existing)
  storyTimers.set(phone, setTimeout(() => runAutoStory(phone), 10 * 60 * 1000))
}

// ----------------------------------------------------------------
// Buffer de mensagens — acumula por 10s antes de processar
// Garante que mensagens quebradas chegam juntas ao agente
// ----------------------------------------------------------------
const messageBuffer = new Map<string, string[]>()
const messageTimers = new Map<string, NodeJS.Timeout>()
const BUFFER_DELAY_MS = 8_000
const emAtendimento = new Map<string, Promise<void>>()

import { scheduleGuiaReminder, cancelGuiaReminder } from '../services/guia-reminder.service'

function scheduleProcess(phone: string): void {
  const existing = messageTimers.get(phone)
  if (existing) clearTimeout(existing)

  const timer = setTimeout(async () => {
    const messages = messageBuffer.get(phone) ?? []
    messageBuffer.delete(phone)
    messageTimers.delete(phone)

    if (messages.length === 0) return

    const combined = messages.join('\n')
    log.info('processando buffer', { phone, data: { count: messages.length } })

    // Uma mensagem da mesma pessoa de cada vez: a seguinte espera a resposta da anterior
    // (no máximo 90 s), para a Sol ler a conversa já com o que acabou de responder.
    // Antes, duas mensagens com mais de 8 s de intervalo eram atendidas ao mesmo tempo
    // e podiam gerar a mesma coisa duas vezes (dois roteiros iguais em 14/12).
    const anterior = emAtendimento.get(phone)
    const espera = anterior ? Promise.race([anterior, new Promise<void>(ok => setTimeout(ok, 90_000))]) : Promise.resolve()
    const atual: Promise<void> = espera
      .then(() => processMessage(phone, combined))
      .then(() => undefined, err => { log.error('erro ao processar mensagem', err, { phone }) })
      .finally(() => { if (emAtendimento.get(phone) === atual) emAtendimento.delete(phone) })
    emAtendimento.set(phone, atual)
  }, BUFFER_DELAY_MS)

  messageTimers.set(phone, timer)
}

// ----------------------------------------------------------------
// GET /webhook/whatsapp — verificação inicial da Meta
// ----------------------------------------------------------------
router.get('/webhook/whatsapp', (req: Request, res: Response) => {
  const mode      = req.query['hub.mode']
  const token     = req.query['hub.verify_token']
  const challenge = req.query['hub.challenge']

  if (mode === 'subscribe' && token === config.meta.verifyToken) {
    log.info('webhook meta verificado', { step: 'webhook-verify' })
    res.status(200).send(challenge)
  } else {
    log.warn('verificação meta falhou — token incorreto', { step: 'webhook-verify' })
    res.status(403).json({ error: 'Forbidden' })
  }
})

// ----------------------------------------------------------------
// POST /webhook/whatsapp — recebe mensagens reais
// ----------------------------------------------------------------
router.post('/webhook/whatsapp', async (req: Request, res: Response) => {
  try {
    // Só a Meta assina com o App Secret: sem assinatura válida, nada é processado
    if (!assinaturaMetaConfere(req)) {
      log.warn('webhook whatsapp com assinatura inválida', { step: 'webhook' })
      res.status(401).json({ error: 'Unauthorized' })
      return
    }
    const body = req.body
    res.status(200).json({ ok: true })
    marcarWebhookWhatsapp() // painel de administração: último sinal da Meta

    if (body?.object !== 'whatsapp_business_account') return

    const value = body?.entry?.[0]?.changes?.[0]?.value
    if (!value) return
    if (value?.statuses) return

    const messageObj = value?.messages?.[0]
    if (!messageObj) return

    const phone     = messageObj.from
    const messageId = messageObj.id
    const type      = messageObj.type

    markAsRead(messageId).catch(() => {})

    let text: string | null = null

    if (type === 'text') {
      text = messageObj.text?.body ?? null
    } else if (type === 'audio') {
      const mediaId = messageObj.audio?.id
      if (!mediaId) return
      log.info('áudio recebido', { phone, step: 'whisper-transcribe' })
      try {
        const { buffer, mimeType } = await log.timed(phone, 'whisper-transcribe', () => downloadMedia(mediaId))
        const dica = await dicaParaTranscricao(phone)
        text = await log.timed(phone, 'whisper-transcribe', () => transcribeAudio(buffer, mimeType, dica))
        log.info('transcrição concluída', { phone, step: 'whisper-transcribe', data: { preview: text?.substring(0, 60) } })
      } catch (err) {
        log.error('erro ao transcrever áudio', err, { phone, step: 'whisper-transcribe' })
        return
      }
    } else if (type === 'image') {
      const mediaId = messageObj.image?.id
      if (!mediaId) return
      log.info('foto recebida', { phone, step: 'save-photo' })
      try {
        const { buffer, mimeType } = await downloadMedia(mediaId)
        await receberFoto(phone, buffer, mimeType, 'whatsapp', {
          mediaId,
          // Cancela o timer de auto-story pois o usuário mandou a foto a tempo
          aoComecarStory: () => {
            const pendingTimer = storyTimers.get(phone)
            if (pendingTimer) { clearTimeout(pendingTimer); storyTimers.delete(phone) }
          },
        })
      } catch (err) {
        log.error('erro ao receber foto', err, { phone, step: 'save-photo' })
      }
      return
    } else if (type === 'video') {
      const mediaId = messageObj.video?.id
      if (!mediaId) return
      log.info('vídeo recebido', { phone, step: 'watermark-video' })
      const conv = await getOrCreateConversation(phone)
      if (conv.hasPaid || conv.hasCompanion) {
        ;(async () => {
          try {
            const { buffer: rawBuffer, mimeType } = await downloadMedia(mediaId)
            const { buffer: wmBuffer } = await watermarkVideo(rawBuffer, mimeType)
            const fileName = `customer-photos/${pastaDaConta(phone)}/${Date.now()}.mp4`
            const supabaseUrl = config.supabase?.url || process.env.SUPABASE_URL!
            const serviceKey  = (config.supabase as any)?.serviceKey || process.env.SUPABASE_SERVICE_KEY!
            const uploadRes = await fetch(`${supabaseUrl}/storage/v1/object/${fileName}`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'video/mp4' },
              body: wmBuffer,
            })
            if (uploadRes.ok) {
              log.info('vídeo com marca d\'água salvo', { phone, step: 'watermark-video', data: { fileName } })
            }
          } catch (err) {
            log.error('erro ao aplicar marca d\'água no vídeo', err, { phone, step: 'watermark-video' })
          }
        })()
      }
      return
    } else if (type === 'location') {
      const lat = messageObj.location?.latitude
      const lng = messageObj.location?.longitude
      if (!lat || !lng) return
      log.info('localização recebida', { phone, data: { lat, lng } })
      // Entra nos dados de presença só com o consentimento de localização ativo
      resolvePhone(phone)
        .then((p) => registrarPresenca(p, { tipo: 'guia', lat, lng, origem: 'whatsapp' }))
        .catch((err) => log.warn('presença do WhatsApp não registrada', { phone, data: { error: (err as Error).message } }))
      text = `[LOCALIZAÇÃO: lat=${lat}, lng=${lng}]`
    } else if (type === 'interactive') {
      const buttonReply = messageObj.interactive?.button_reply
      if (!buttonReply) return
      const { id: buttonId } = buttonReply
      log.info('botão clicado', { phone, data: { buttonId } })

      if (buttonId === 'guia_yes' || buttonId === 'guia_no') {
        const aceitou = buttonId === 'guia_yes'
        const titulo = buttonReply.title || (aceitou ? 'Sim, quero! 🚀' : 'Não, eu me viro')
        const { resultado } = await responderOfertaGuia(phone, aceitou, 'whatsapp', titulo)
        if (resultado !== 'ja_ativa') await sendPhotoRequest(phone)
        return
      }
      // Botão pronto da conversa (RA-SOL-10): o texto do botão entra como mensagem da pessoa
      const titulo = typeof buttonReply.title === 'string' ? buttonReply.title.trim() : ''
      if (typeof buttonId !== 'string' || !buttonId.startsWith('bp_') || !titulo) return
      text = titulo
    } else {
      log.warn('tipo de mensagem não suportado', { phone, data: { type } })
      return
    }

    if (!text?.trim()) return

    log.info('texto recebido', { phone, data: { preview: text.substring(0, 80) } })

    // Pedido de código para entrar no app: a Sol responde só com o código
    if (type === 'text' && await tratarMensagemDeLogin(phone, text)) return

    cancelGuiaReminder(phone) // qualquer mensagem cancela o lembrete pendente

    // Comando /new — apaga histórico e reinicia do zero
    if (text.trim().toLowerCase() === '/new') {
      const timer = messageTimers.get(phone)
      if (timer) clearTimeout(timer)
      messageTimers.delete(phone)
      messageBuffer.delete(phone)
      await resetConversation(phone)
      log.info('conversa reiniciada via /new', { phone })
      processMessage(phone, 'oi').catch(err =>
        log.error('erro ao reiniciar conversa via /new', err, { phone })
      )
      return
    }

    // Acumula no buffer e reinicia o timer de 10s
    const buffer = messageBuffer.get(phone) ?? []
    buffer.push(text)
    messageBuffer.set(phone, buffer)
    scheduleProcess(phone)

  } catch (error) {
    log.error('erro no webhook whatsapp', error, {})
  }
})

// ----------------------------------------------------------------
// POST /webhook/abacatepay — avisos da AbacatePay (API v2)
// Confere o segredo (na URL ou no header) e a assinatura do corpo; libera pela referência.
// ----------------------------------------------------------------
router.post('/webhook/abacatepay', async (req: Request, res: Response) => {
  if (!segredoPagamentoConfere(req) || !assinaturaAbacateConfere((req as any).rawBody, String(req.headers['x-webhook-signature'] || ''))) {
    log.warn('webhook abacatepay recusado (segredo ou assinatura)', { step: 'webhook-abacatepay' })
    res.status(401).json({ error: 'Unauthorized' })
    return
  }
  const body = req.body ?? {}
  const evento = String(body.event || '')
  const obj = body.data?.transparent ?? body.data?.checkout ?? {}
  const ref = obj.metadata?.ref || (typeof obj.externalId === 'string' ? obj.externalId.slice(0, 36) : '')
  log.info('webhook abacatepay recebido', { step: 'webhook-abacatepay', data: { evento, id: obj.id, status: obj.status, ref: ref || null } })
  res.status(200).json({ ok: true })
  if (!['checkout.completed', 'transparent.completed'].includes(evento) || !ref) return
  if (!['PAID', 'APPROVED'].includes(String(obj.status))) return
  confirmarPagamento(ref, body.data?.payerInformation?.method ?? null)
    .catch(err => log.error('erro ao confirmar pagamento', err, { step: 'webhook-abacatepay', data: { ref } }))
})

// ----------------------------------------------------------------
// POST /webhook/payment — confirmação de pagamento (Abacate Pay)
// ----------------------------------------------------------------
router.post('/webhook/payment', async (req: Request, res: Response) => {
  try {
    if (!segredoPagamentoConfere(req)) {
      log.warn('webhook pagamento sem segredo válido', { step: 'webhook-payment' })
      res.status(401).json({ error: 'Unauthorized' })
      return
    }
    const body = req.body
    log.info('webhook pagamento recebido', { data: { id: body?.payment?.id || body?.id, status: body?.payment?.status || body?.status } })
    res.status(200).json({ ok: true })

    const status = body?.payment?.status || body?.status
    if (status !== 'PAID' && status !== 'approved' && status !== 'paid') {
      log.info('pagamento ignorado', { data: { status } })
      return
    }

    const phone =
      body?.payment?.metadata?.phone ||
      body?.metadata?.phone ||
      body?.customer?.phone

    const paymentId = body?.payment?.id || body?.id

    if (!phone) {
      log.error('telefone não encontrado no webhook de pagamento', new Error('missing phone'), { data: { paymentId } })
      return
    }

    log.info('pagamento confirmado', { phone, data: { paymentId } })

    const itinerary = await getLatestItinerary(phone)
    if (itinerary) {
      await updateItinerary(itinerary.id, { status: 'paid', paymentId })
    }

    // Credita o referrer se este usuário foi indicado
    const conv = await getOrCreateConversation(phone)
    if (conv.referredBy) {
      const referrerPhone = await getReferrerPhone(conv.referredBy)
      if (referrerPhone) {
        await addFreeCredit(referrerPhone)
        const { sendWithTyping } = await import('../services/whatsapp.service')
        sendWithTyping(referrerPhone, 'Alguém usou seu link de indicação e acabou de pagar! 🎉 Você ganhou 1 roteiro grátis. É só usar quando quiser.', 500)
          .catch(err => log.warn('notificação de referral falhou', { phone: referrerPhone, data: { msg: err.message } }))
        log.info('crédito grátis enviado ao referrer', { phone: referrerPhone })
      }
    }

    trackOperation('generate-itinerary', () => generateAndSendItinerary(phone, undefined, canalAtual(phone))).catch(err => {
      log.error('erro ao gerar roteiro pós-pagamento', err, { phone })
    })
  } catch (error) {
    log.error('erro no webhook de pagamento', error, {})
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ----------------------------------------------------------------
// POST /webhook/payment-guia — confirmação de pagamento da Sol Guia
// ----------------------------------------------------------------
router.post('/webhook/payment-guia', async (req: Request, res: Response) => {
  try {
    if (!segredoPagamentoConfere(req)) {
      log.warn('webhook pagamento guia sem segredo válido', { step: 'webhook-payment-guia' })
      res.status(401).json({ error: 'Unauthorized' })
      return
    }
    const body = req.body
    log.info('webhook pagamento guia recebido', { data: { id: body?.payment?.id || body?.id, status: body?.payment?.status || body?.status } })
    res.status(200).json({ ok: true })

    const status = body?.payment?.status || body?.status
    if (status !== 'PAID' && status !== 'approved' && status !== 'paid') {
      log.info('guia payment ignorado', { data: { status } })
      return
    }

    const phone =
      body?.payment?.metadata?.phone ||
      body?.metadata?.phone ||
      body?.customer?.phone

    if (!phone) {
      log.error('telefone não encontrado no webhook guia', new Error('missing phone'))
      return
    }

    log.info('guia payment confirmado', { phone })

    await updateConversation(phone, { hasCompanion: true })
    await limparPrazoGuia(phone, true) // Guia paga pelo link antigo: sem prazo, mas sem apagar prazo comprado que ainda vale

    const conv = await getOrCreateConversation(phone)
    const name = conv.name || 'você'
    const msg = buildGuiaActivatedMessage(name)
    await saveMessage(phone, 'assistant', msg)
    if (canalAtual(phone) === 'whatsapp') await sendHuman(phone, msg)

  } catch (error) {
    log.error('erro no webhook guia', error, {})
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ----------------------------------------------------------------
// POST /internal/reset-session — chamado pelo Zynk ao reiniciar conversa
// ----------------------------------------------------------------
router.post('/internal/reset-session', adminAuth, async (req: Request, res: Response) => {
  const { phone } = req.body
  if (!phone) return res.status(400).json({ error: 'phone obrigatório' })

  try {
    // Limpa buffer em memória
    const timer = messageTimers.get(phone)
    if (timer) clearTimeout(timer)
    messageTimers.delete(phone)
    messageBuffer.delete(phone)

    // Reseta conversa no banco
    await resetConversation(phone)

    log.info('sessão reiniciada pelo zynk', { phone })
    res.json({ success: true })
  } catch (err: any) {
    log.error('erro ao resetar sessão', err, { phone: req.body?.phone })
    res.status(500).json({ error: 'Erro ao reiniciar sessão' })
  }
})

// ----------------------------------------------------------------
// GET /health
// ----------------------------------------------------------------
router.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'Sol Agent', timestamp: new Date().toISOString() })
})

// ----------------------------------------------------------------
// GET /internal/logs — visualizador de logs JSON estruturado
// ----------------------------------------------------------------
router.get('/internal/logs', adminAuth, (req: Request, res: Response) => {
  const lines   = Math.min(Number(req.query.lines) || 200, 2000)
  const phone   = escaparHtml(String(req.query.phone || '')).slice(0, 20)
  const level   = ['error', 'warn', 'info'].includes(String(req.query.level)) ? String(req.query.level) : ''
  const outFile = '/root/.pm2/logs/sol-agent-out.log'
  const errFile = '/root/.pm2/logs/sol-agent-error.log'

  function readTail(filePath: string, n: number): string[] {
    try {
      const content = fs.readFileSync(filePath, 'utf8')
      return content.split('\n').filter(Boolean).slice(-n)
    } catch { return [] }
  }

  const raw = [...readTail(errFile, lines), ...readTail(outFile, lines)]
  const parsed = raw.flatMap(line => {
    try { return [JSON.parse(line)] } catch { return [] }
  })

  let filtered = parsed
  if (phone) filtered = filtered.filter((e: any) => e.phone === phone)
  if (level) filtered = filtered.filter((e: any) => e.level === level)
  filtered.sort((a: any, b: any) => (a.ts > b.ts ? 1 : -1))

  if (req.headers.accept?.includes('text/html')) {
    const rows = filtered.slice(-lines).map((e: any) => {
      const color = e.level === 'error' ? '#ff6b6b' : e.level === 'warn' ? '#ffd93d' : '#6bcb77'
      const dur = e.durationMs ? ` <span style="color:#aaa">${e.durationMs}ms</span>` : ''
      const errDetail = e.error ? `<br><small style="color:#ff9999">${e.error.message}</small>` : ''
      return `<tr><td style="color:#aaa;white-space:nowrap">${e.ts?.substring(11,19)||''}</td><td style="color:${color}">${e.level}</td><td style="color:#88c">${e.phone||''}</td><td style="color:#8cf">${e.step||''}</td><td>${e.msg}${dur}${errDetail}</td></tr>`
    }).join('')
    res.setHeader('Content-Type', 'text/html')
    return res.send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Sol Logs</title>
<meta http-equiv="refresh" content="15">
<style>body{background:#111;color:#ddd;font-family:monospace;font-size:13px;padding:8px}
table{width:100%;border-collapse:collapse}td{padding:3px 8px;border-bottom:1px solid #222}
input{background:#222;color:#ddd;border:1px solid #444;padding:4px 8px;border-radius:4px;margin-right:8px}
a{color:#88c;text-decoration:none}.hdr{display:flex;gap:8px;margin-bottom:12px;align-items:center}
</style></head><body>
<div class="hdr">
  <b style="color:#ffd93d">☀️ Sol Logs</b>
  <form method="get" style="display:flex;gap:6px">
    <input name="phone" placeholder="filtrar por telefone" value="${phone}">
    <select name="level" style="background:#222;color:#ddd;border:1px solid #444;padding:4px">
      <option value="">todos</option>
      <option value="error" ${level==='error'?'selected':''}>error</option>
      <option value="warn" ${level==='warn'?'selected':''}>warn</option>
      <option value="info" ${level==='info'?'selected':''}>info</option>
    </select>
    <input name="lines" placeholder="linhas" value="${lines}" style="width:60px">
    <button style="background:#333;color:#ddd;border:1px solid #555;padding:4px 10px;border-radius:4px;cursor:pointer">Filtrar</button>
  </form>
  <small style="color:#666">auto-refresh 15s | ${filtered.length} entradas</small>
</div>
<table><thead><tr><th>hora</th><th>nível</th><th>telefone</th><th>step</th><th>mensagem</th></tr></thead>
<tbody>${rows}</tbody></table></body></html>`)
  }

  res.json(filtered.slice(-lines))
})

// ----------------------------------------------------------------
// POST /test/message (remover em produção)
// ----------------------------------------------------------------
router.post('/test/message', adminAuth, async (req: Request, res: Response) => {
  const { phone, message } = req.body
  if (!phone || !message) {
    return res.status(400).json({ error: 'phone e message são obrigatórios' })
  }
  try {
    await processMessage(phone, message)
    res.json({ ok: true, message: 'Mensagem processada' })
  } catch (error: any) {
    log.error('erro na mensagem de teste', error, { phone })
    res.status(500).json({ error: 'Erro ao processar' })
  }
})

// ----------------------------------------------------------------
// POST /internal/generate-itinerary — dispara geração sem verificar crédito
// ----------------------------------------------------------------
router.post('/internal/generate-itinerary', adminAuth, async (req: Request, res: Response) => {
  const { phone } = req.body
  if (!phone) return res.status(400).json({ error: 'phone obrigatório' })
  res.json({ ok: true, message: 'Geração iniciada' })
  trackOperation('generate-itinerary', () => generateAndSendItinerary(phone)).catch(err => {
    log.error('erro ao gerar roteiro manual', err, { phone })
  })
})

export default router
