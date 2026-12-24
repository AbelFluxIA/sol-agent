// Conversa por voz em tempo real (V2 · VOZ-01 a 03): o app abre um WebSocket em /api/app/voz/ws e o servidor liga
// esse canal ao Gemini Live (Google). A chave do Google fica só aqui no servidor.
//
// O Gemini Live cuida de ouvir e falar (com interrupção: RA-VOZ-02). O que a Sol responde vem do mesmo "cérebro" da
// conversa escrita (processMessage): as mesmas regras, os lugares conferidos no mapa, os botões prontos e o histórico.
// A voz chama a função perguntar_a_sol e depois conta, curto, a resposta; a resposta completa aparece na tela.
//
// Do app para o servidor: 1ª mensagem {tipo:'inicio', token, idioma, posicao?}; depois o áudio do microfone em
// pedaços binários (PCM de 16 bits, 16 kHz, mono) e {tipo:'fim'} | {tipo:'continuo'} | {tipo:'mudo', ligado} | {tipo:'texto', texto}.
// Do servidor para o app: o áudio da Sol em pedaços binários (PCM de 16 bits, 24 kHz, mono) e mensagens
// {tipo:'pronto'|'voce'|'sol'|'interrompido'|'fim_da_vez'|'pensando'|'resposta'|'silencio'|'restante'|'encerrado'|'limite'|'indisponivel'}.
import type { Server, IncomingMessage } from 'http'
import type { Duplex } from 'stream'
import WebSocket, { WebSocketServer } from 'ws'
import { config } from '../config'
import { log } from '../logger'
import { phoneDoToken } from './app.routes'
import { processMessage } from '../agents/sol.agent'
import { nomePrivadoDaConta } from '../services/nome-da-conta'
import { revelarNome } from '../services/nome-privado'
import { pegarBotoes } from '../services/botoes-prontos'
import { formatoDeConversa } from '../services/formato'
import { saveMessage } from '../services/database.service'
import { iaAutorizada } from '../services/presenca.service'
import { logApiUsage } from '../services/usage.service'
import { excedeu, podeHoje } from '../middleware/limites'
import { ipDeQuemUsa } from '../services/acessos.service'
import { situacaoDaVoz, somarUsoDaVoz, instrucoesDaVoz, idiomaDaVoz, textoParaFalar, type SituacaoDaVoz } from '../services/voz.service'

const CAMINHO = '/api/app/voz/ws'
const GEMINI_WS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'
const SILENCIO_PERGUNTA_MS = 30_000 // VOZ-01, critério 10: 30 s sem falar, a Sol pergunta se continua
const SILENCIO_FIM_MS = 60_000 //       sem resposta em mais 30 s, encerra
const RESPOSTA_MAX_MS = 45_000

// Mesmas origens do CORS do servidor (site do app e WebView do Android e do iPhone)
const ORIGENS = new Set([
  'https://painel.tripsol.com.br', 'https://iaturismo.vercel.app', 'https://iaturismo-two.vercel.app',
  'https://localhost', 'capacitor://localhost', 'http://localhost:8080', 'http://localhost:5173',
  ...(process.env.APP_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean),
])
const origemPermitida = (o: string | undefined) => !o || ORIGENS.has(o) || (process.env.MODO_CARGA === '1' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(o))

const abertas = new Map<string, WebSocket>() // uma conversa por voz por conta

const DECLARACAO = {
  functionDeclarations: [{
    name: 'perguntar_a_sol',
    description: 'Pergunta ao sistema da Sol, que conhece o roteiro e a viagem da pessoa, confere lugares no mapa (aberto agora, distância), aplica ajustes no roteiro com confirmação e segue as regras do app. Use para tudo que não for só cumprimento ou agradecimento.',
    parameters: {
      type: 'object',
      properties: { pedido: { type: 'string', description: 'O pedido da pessoa, completo, com as palavras dela (inclusive "sim" ou "não" quando ela confirma ou recusa algo).' } },
      required: ['pedido'],
    },
  }],
}

export function ligarConversaPorVoz(servidor: Server): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 })
  servidor.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const caminho = (req.url ?? '').split('?')[0]
    if (caminho !== CAMINHO) { socket.destroy(); return }
    const { ip } = ipDeQuemUsa(req as any)
    if (!origemPermitida(req.headers.origin as string | undefined) || excedeu('voz-ws', String(ip || 'ip'), 20, 60_000)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return
    }
    wss.handleUpgrade(req, socket, head, (ws) => { void atender(ws) })
  })
}

function enviar(ws: WebSocket, msg: Record<string, unknown>) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)) }

async function atender(app: WebSocket): Promise<void> {
  // Primeira mensagem: quem é e de onde fala. Sem ela em 8 s, fecha.
  const inicio = await new Promise<any>((resolve) => {
    const t = setTimeout(() => resolve(null), 8000)
    app.once('message', (dado, binario) => { clearTimeout(t); try { resolve(binario ? null : JSON.parse(String(dado))) } catch { resolve(null) } })
    app.once('close', () => { clearTimeout(t); resolve(null) })
  })
  if (!inicio || inicio.tipo !== 'inicio' || typeof inicio.token !== 'string') { app.close(4400, 'inicio'); return }
  const phone = await phoneDoToken(inicio.token).catch(() => null)
  if (!phone) { enviar(app, { tipo: 'encerrado', motivo: 'login' }); app.close(4401, 'token'); return }
  try {
    if (!(await iaAutorizada(phone))) { enviar(app, { tipo: 'encerrado', motivo: 'ia_terceiros' }); app.close(4403, 'ia'); return }
    const situacao = await situacaoDaVoz(phone)
    if (!situacao.disponivel) { enviar(app, { tipo: 'limite', ...situacao }); app.close(1000, 'limite'); return }
    if (!podeHoje('voz-sessoes', phone, 60)) { enviar(app, { tipo: 'limite', ...situacao, motivo: 'sessoes' }); app.close(1000, 'sessoes'); return }
    // Abriu de novo (outra aba, outro aparelho): a conversa antiga fecha
    const antiga = abertas.get(phone)
    if (antiga && antiga !== app) { enviar(antiga, { tipo: 'encerrado', motivo: 'outra' }); antiga.close(1000, 'outra') }
    abertas.set(phone, app)
    await conversar(app, phone, situacao, inicio)
  } catch (err) {
    log.error('erro ao abrir a conversa por voz', err, { phone, step: 'voz' })
    enviar(app, { tipo: 'indisponivel' }); app.close(1011, 'erro')
  }
}

async function conversar(app: WebSocket, phone: string, situacao: SituacaoDaVoz, inicio: any): Promise<void> {
  const idioma = idiomaDaVoz(inicio.idioma)
  const lat = Number(inicio.posicao?.lat), lng = Number(inicio.posicao?.lng)
  const posicao = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0) ? { lat, lng } : undefined
  const instrucoes = await instrucoesDaVoz(phone, idioma)
  const limiteMs = Math.min(situacao.restanteSeg * 1000, config.voz.sessaoMaxMin * 60_000)
  const google = new WebSocket(`${GEMINI_WS}?key=${encodeURIComponent(config.google.apiKey)}`)

  let pronto = false, fechado = false, comecouEm = 0, contadoAte = 0
  let ultimaFala = Date.now(), perguntouSilencio = false, solFalandoAte = 0
  let falaDaPessoa = '', falaDaSol = '', vezComFerramenta = false, vezDoSilencio = false, resumoPendente = false
  let vezes = 0, perguntas = 0
  const uso = { entrada: 0, saida: 0 }
  const canceladas = new Set<string>()
  let relogio: NodeJS.Timeout | undefined

  // Conta o tempo desde que a voz ficou pronta; guarda de 30 em 30 segundos e no fim
  const contar = async (fim = false) => {
    if (!comecouEm) return
    const agora = Date.now()
    const novo = agora - Math.max(comecouEm, contadoAte)
    if (novo < (fim ? 1 : 30_000)) return
    contadoAte = agora
    await somarUsoDaVoz(phone, Math.ceil(novo / 1000), false).catch(err => log.warn('não consegui somar o tempo de voz', { phone, step: 'voz', data: { error: (err as Error).message } }))
  }

  const encerrar = (motivo: string) => {
    if (fechado) return
    fechado = true
    if (relogio) clearInterval(relogio)
    enviar(app, { tipo: 'encerrado', motivo })
    try { google.close(1000) } catch { /* já fechou */ }
    try { app.close(1000, motivo) } catch { /* já fechou */ }
    if (abertas.get(phone) === app) abertas.delete(phone)
    void contar(true)
    const segundos = comecouEm ? Math.round((Date.now() - comecouEm) / 1000) : 0
    log.info('conversa por voz', { phone, step: 'voz', data: { motivo, segundos, vezes, perguntas, periodo: situacao.periodo } })
    if (uso.entrada || uso.saida) void logApiUsage({ phone, provider: 'google', model: config.voz.modelo, callType: 'voz', inputTokens: uso.entrada, outputTokens: uso.saida })
  }

  // O que foi dito numa vez sem a função (cumprimento, conversa) vai para o histórico como texto (RA-VOZ-03).
  // Quando a função foi chamada, a conversa escrita já guardou o pedido e a resposta completa; o resumo falado
  // logo depois (vez sem fala da pessoa) também não entra, para não repetir a resposta.
  const guardarVez = () => {
    const pessoa = falaDaPessoa.trim(), sol = falaDaSol.trim()
    const ehResumo = resumoPendente && !vezComFerramenta && !pessoa
    // A pergunta do silêncio não vai para o histórico
    if (!vezComFerramenta && !ehResumo && !(vezDoSilencio && !pessoa)) {
      if (pessoa) void saveMessage(phone, 'user', pessoa.slice(0, 2000), 'app').catch(() => {})
      if (sol) void saveMessage(phone, 'assistant', sol.slice(0, 2000), 'app').catch(() => {})
    }
    if (ehResumo || pessoa) resumoPendente = false
    falaDaPessoa = ''; falaDaSol = ''; vezComFerramenta = false; vezDoSilencio = false
  }

  const responderFerramenta = async (chamada: { id: string; name: string; args?: any }) => {
    perguntas++
    vezComFerramenta = true
    enviar(app, { tipo: 'pensando' })
    const pedido = (falaDaPessoa.trim() || String(chamada.args?.pedido ?? '')).trim().slice(0, 2000)
    let resposta = 'Não consegui ver isso agora. Pode tentar de novo daqui a pouco?'
    let botoes: unknown[] = []
    if (chamada.name === 'perguntar_a_sol' && pedido) {
      try {
        const r = await Promise.race([
          processMessage(phone, pedido, 'app', { posicao }),
          new Promise<null>((_, rej) => setTimeout(() => rej(new Error('demorou')), RESPOSTA_MAX_MS)),
        ])
        resposta = formatoDeConversa(r ?? 'Tudo certo!')
        botoes = pegarBotoes(phone)
      } catch (err) {
        log.warn('a voz não conseguiu a resposta da Sol', { phone, step: 'voz', data: { error: (err as Error).message } })
      }
    }
    ultimaFala = Date.now()
    if (fechado || canceladas.has(chamada.id)) return
    enviar(app, { tipo: 'resposta', texto: resposta, botoes })
    // RA-PRI-09 / RA-VOZ-07: a tela mostra a resposta com o nome; para o provedor de voz ela segue sem o nome
    const privado = await nomePrivadoDaConta(phone)
    const semNome = (t: string) => revelarNome(privado.esconder(t), null)
    resumoPendente = true
    if (google.readyState === WebSocket.OPEN) google.send(JSON.stringify({ toolResponse: { functionResponses: [{ id: chamada.id, name: chamada.name, response: { resposta: textoParaFalar(semNome(resposta)) } }] } }))
  }

  google.on('open', () => {
    google.send(JSON.stringify({ setup: {
      model: `models/${config.voz.modelo}`,
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { languageCode: idioma.codigo, voiceConfig: { prebuiltVoiceConfig: { voiceName: config.voz.nomeDaVoz } } } },
      systemInstruction: { parts: [{ text: instrucoes }] },
      tools: [DECLARACAO],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      contextWindowCompression: { slidingWindow: {} },
    } }))
  })

  google.on('message', (dado) => {
    let m: any
    try { m = JSON.parse(String(dado)) } catch { return }
    if (m.setupComplete) {
      pronto = true; comecouEm = Date.now(); ultimaFala = comecouEm
      void somarUsoDaVoz(phone, 0, true).catch(() => {})
      enviar(app, { tipo: 'pronto', restanteSeg: Math.floor(limiteMs / 1000), periodo: situacao.periodo, comGuia: situacao.comGuia })
      return
    }
    if (m.usageMetadata) { uso.entrada += Number(m.usageMetadata.promptTokenCount ?? 0); uso.saida += Number(m.usageMetadata.responseTokenCount ?? 0) + Number(m.usageMetadata.thoughtsTokenCount ?? 0) }
    const sc = m.serverContent
    if (sc) {
      for (const p of sc.modelTurn?.parts ?? []) {
        if (p.inlineData?.data && app.readyState === WebSocket.OPEN) {
          const audio = Buffer.from(p.inlineData.data, 'base64')
          app.send(audio)
          // O áudio chega mais rápido do que toca: o fim da fala é a soma das durações (24 kHz × 2 bytes = 48 bytes por ms)
          solFalandoAte = Math.max(solFalandoAte, Date.now()) + Math.round(audio.length / 48)
        }
      }
      if (sc.inputTranscription?.text) { falaDaPessoa += sc.inputTranscription.text; ultimaFala = Date.now(); perguntouSilencio = false; enviar(app, { tipo: 'voce', texto: sc.inputTranscription.text }) }
      if (sc.outputTranscription?.text) { falaDaSol += sc.outputTranscription.text; enviar(app, { tipo: 'sol', texto: sc.outputTranscription.text }) }
      if (sc.interrupted) enviar(app, { tipo: 'interrompido' })
      if (sc.turnComplete) { vezes++; guardarVez(); enviar(app, { tipo: 'fim_da_vez' }) }
    }
    if (m.toolCall?.functionCalls) for (const c of m.toolCall.functionCalls) void responderFerramenta(c)
    if (m.toolCallCancellation?.ids) for (const id of m.toolCallCancellation.ids) canceladas.add(String(id))
    if (m.goAway) encerrar('tempo')
  })

  google.on('close', (codigo, motivo) => {
    if (fechado) return
    if (!pronto || codigo !== 1000) log.warn('o Gemini Live fechou a conversa por voz', { phone, step: 'voz', data: { codigo, motivo: String(motivo).slice(0, 200) } })
    if (!pronto) { enviar(app, { tipo: 'indisponivel' }); fechado = true; try { app.close(1011, 'indisponivel') } catch { /* já fechou */ } ; if (abertas.get(phone) === app) abertas.delete(phone); return }
    encerrar('falha')
  })
  google.on('error', (err) => log.warn('erro no Gemini Live', { phone, step: 'voz', data: { error: err.message.replace(/key=[^&\s]+/g, 'key=…') } }))

  app.on('message', (dado, binario) => {
    if (binario) {
      if (!pronto || google.readyState !== WebSocket.OPEN) return
      const pedaco = dado as Buffer
      if (pedaco.length < 2 || pedaco.length > 64_000) return
      google.send(JSON.stringify({ realtimeInput: { audio: { data: pedaco.toString('base64'), mimeType: 'audio/pcm;rate=16000' } } }))
      return
    }
    let m: any
    try { m = JSON.parse(String(dado)) } catch { return }
    if (m?.tipo === 'fim') encerrar('fim')
    else if (m?.tipo === 'continuo') { ultimaFala = Date.now(); perguntouSilencio = false }
    // Botão pronto tocado na tela: vai para a voz como se a pessoa tivesse falado
    else if (m?.tipo === 'texto' && typeof m.texto === 'string' && m.texto.trim() && pronto && google.readyState === WebSocket.OPEN) {
      const texto = m.texto.trim().slice(0, 300)
      falaDaPessoa = texto; ultimaFala = Date.now(); perguntouSilencio = false
      google.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: texto }] }], turnComplete: true } }))
    }
    else if (m?.tipo === 'mudo' && m.ligado === true && pronto && google.readyState === WebSocket.OPEN) google.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }))
  })
  app.on('close', () => encerrar('saiu'))
  app.on('error', () => encerrar('saiu'))

  // Uma vez por segundo: tempo que sobra, silêncio e o fim do tempo
  relogio = setInterval(() => {
    if (!pronto || fechado) return
    const agora = Date.now()
    const passou = agora - comecouEm
    if (passou >= limiteMs) { encerrar(situacao.restanteSeg * 1000 <= limiteMs ? situacao.periodo : 'sessao'); return }
    if (Math.floor(passou / 1000) % 15 === 0) enviar(app, { tipo: 'restante', seg: Math.max(0, Math.floor((limiteMs - passou) / 1000)) })
    const quieto = agora - Math.max(ultimaFala, solFalandoAte)
    // Já perguntou: mais 30 s sem resposta (contados do fim da pergunta), encerra
    if (perguntouSilencio && quieto >= SILENCIO_FIM_MS - SILENCIO_PERGUNTA_MS) { encerrar('silencio'); return }
    if (quieto >= SILENCIO_PERGUNTA_MS && !perguntouSilencio) {
      perguntouSilencio = true
      vezDoSilencio = true
      enviar(app, { tipo: 'silencio' })
      if (google.readyState === WebSocket.OPEN) google.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: '[Aviso do sistema: a pessoa está em silêncio há 30 segundos. Pergunte, em uma frase curta, se ela quer continuar a conversa.]' }] }], turnComplete: true } }))
    }
    void contar()
  }, 1000)
}
