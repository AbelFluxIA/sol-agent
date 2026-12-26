import express, { Router, Request, Response, NextFunction } from 'express'
import { formatoDeConversa } from '../services/formato'
import { pegarBotoes, botoesDeEntrada } from '../services/botoes-prontos'
import jwt from 'jsonwebtoken'
import { getOrCreateConversation, getLatestItinerary, getAccountStats, getRecentMessages, updateConversation, resolvePhone, listItineraries, getItineraryForPhone, updateItinerary, phoneVariants } from '../services/database.service'
import { sendWithTyping } from '../services/whatsapp.service'
import { processMessage, responderOfertaGuia, receberFoto, criarRoteiroPeloApp, PedidoRoteiroApp, anotarPosicaoDoCelular, dicaParaTranscricao } from '../agents/sol.agent'
import { marcarUsoDaContaDasLojas } from '../services/conta-lojas.service'
import { appDeLojaDoPedido, marcarOrigemDoPedido, semVendaNaResposta } from '../services/app-loja'
import { traduzir, IDIOMAS } from '../services/traducao.service'
import { config } from '../config'
import { transcribeAudio } from '../services/media.service'
import { trackOperation } from '../shutdown'
import { cancelGuiaReminder } from '../services/guia-reminder.service'
import { estadoDoAlbum, apagarFotoDoAlbum, MENSAGEM_BLOQUEIO } from '../services/album.service'
import { listarViagens, criarViagem, definirPrincipal, removerViagem, excluirRoteiro, removerViagemVazia, viagemDaPessoa, ligarFotoAViagem, type DetalhesDaViagem } from '../services/viagens.service'
import { conferirPadroes, lerPadroes } from '../services/padroes.service'
import { estimarGastos, lerPessoas } from '../services/estimativa.service'
import { caronaDaViagem, cidadeDaCarona } from '../services/carona.service'
import { saveCustomerPhotoBuffer } from '../services/media.service'
import { estadoDaGuia } from '../services/guia-prazo.service'
import { guiaLiberadaAte, darGuiaLiberada } from '../services/guia-liberada.service'
import { Readable } from 'stream'
import { fotoOriginal, type TipoDePagina } from '../services/foto-publica.service'
import { cortar } from '../services/texto-seguro'
import { situacaoDaVoz, somDaSolPara, vozLigadaPara } from '../services/voz.service'
import { lerLink, lerVideo, videoOcupado, lugarIdentificado, lugaresConfirmados, nomeDeLugar, type Leitura } from '../services/importar.service'
import { lerTrabalhoDoPedido } from '../services/trabalho-viagem'
import { albumComLinks, criarLinkDaViagem, desativarLinkDaViagem, viagemPublica } from '../services/viagem-link.service'
import { criarPedido, textoDoPedido, gerarCodigo, conferirCodigoDetalhado, telefoneDoPedido, pedidoExiste, finalidadeDoPedido, bloqueadoAte } from '../services/login.service'
import { recomendarDestinos, cidadeDaPosicao } from '../services/sugestoes.service'
import { fotoDoLocal, fotosLigadas } from '../services/fotos-lugar.service'
import { trocarAtividade, avaliarAtividade, avaliacoesDoRoteiro, MOTIVOS_DE_TROCA } from '../services/troca.service'
import { lerLugar, podeConsultarGoogle } from '../services/verificacao.service'
import { pertoDeMim } from '../services/perto.service'
import { avisosPara, dispensarAviso, alertasUrgentesDaCidade, marcarNaoLido, marcarTodosLidos, centralDeAvisos, lerHorarioDosAvisos, gravarHorarioDosAvisos } from '../services/avisos.service'
import { pushLigado, chavePublica, inscricaoValida, inscrever, sair, enviarPush } from '../services/push.service'
import { nomesDasParadas } from '../services/roteiro-texto'
import {
  consentimentos, registrarConsentimento, registrarPresenca, lerCadastro, salvarCadastro, roteirosDaSemana,
  TIPOS_CONSENTIMENTO, type TipoConsentimento, iaAutorizada,
} from '../services/presenca.service'
import { criarReporte } from '../services/reportes.service'
import { DICA_MAX, apagarDica, dicasDoLugar, escreverDica, esteveNoLugar, ocultarDica, votarUtil } from '../services/dicas.service'
import { ErroDeVoos, apagarVoo, buscarAeroportos, buscarPassagens, conferirVoo, linksDeCompra, origemPadrao, passagensParaViagem, salvarVoo, validarBusca, voosDaPessoa, voosLigado } from '../services/voos.service'
import { confirmarPresenca, criarGrupo, encerrarGrupo, entrarNoGrupo, fecharGrupo, incluirSugestao, meusGrupos, removerDoGrupo, sairDoGrupo, sugerirParada, sugestaoParaDenuncia, tirarSugestao, verGrupo, votarSugestao } from '../services/grupos.service'
import { definirDesbloqueio, equipeDesbloqueada, estaDesbloqueado, veV2 } from '../services/equipe.service'
import { ehCriadorAprovado, pedirCriador, painelDoCriador, roteiroNaVitrine, adicionarProduto, retirarProduto, vitrinePublica, contarClique, seloDoRoteiro } from '../services/criadores.service'
import { meuDiario, salvarDiario, pedirPublicacao, despublicarDiario, diarioPublico } from '../services/diario.service'
import { contarAbertura, contarUso, despublicarRoteiro, meusRoteirosPublicados, paradasDoModelo, publicarRoteiro, roteiroPublico } from '../services/rpu.service'
import { pdfParaODono } from '../services/pdf-local.service'
import { contarAberturaPrivada, contarCadastroPrivado, desativarLinkPrivado, gerarLinkPrivado, meusLinksPrivados, previaDoEnvio, roteiroPorLinkPrivado } from '../services/link-privado.service'
import { log } from '../logger'
import { contar, excedeu, limitar, limiteGeral, limiteDeArquivos, marcar, podeHoje, segredoConfere } from '../middleware/limites'
import { pedirExclusao, cancelarExclusao, exclusaoPedidaEm, ESPERA_DIAS, PRAZO_DIAS } from '../services/exclusao.service'
import { criarCompra, gerarPix, gerarCheckout, lerPagamento, conferirNaAbacate, precoDoRoteiro, precoUnitario, diasDaViagem, type TipoCompra } from '../services/pagamento.service'
import { cotaDe } from '../services/cota.service'
import { lerPrimeirosPassos, mudarPrimeirosPassos } from '../services/primeiros-passos.service'
import { previsaoParaOApp } from '../services/previsao.service'
import { confirmarPagamento } from '../services/pagamento-entrega.service'
import { vincularConvite, resumoIndicacao, resgatarDiasGuia, limparPrazoGuia } from '../services/indicacao.service'
import prisma from '../services/database.service'
import { registrarAcesso, referenciaDaConta, ipDeQuemUsa } from '../services/acessos.service'
import { registrarEventoDoSite } from '../services/site-medicao.service'
import { excluirConta } from '../services/conta.service'
import { geocodeDestination, resolverDestinoDoPedido, rotuloDoDestino } from '../services/weather.service'
import { eventosProximos } from '../services/eventos.service'
import { salvarFotoPerfil } from '../services/perfil-foto.service'

const router = Router()

// Teto geral: 300 pedidos por minuto por sessão e 3000 por IP (muita gente pode dividir o mesmo IP)
router.use('/api/app', limiteGeral(300, 3000, 60_000))

const JWT_SECRET = config.jwtSecret

// Normaliza telefone brasileiro: aceita (11) 99999-9999, +5511..., 11999... → 5511999999999
function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  if (digits.startsWith('55') && digits.length >= 12) return digits
  if (digits.length === 11 || digits.length === 10) return `55${digits}`
  return digits
}

// Revisor das lojas: o número digitado é o da conta interna ou o número de entrada (com ou sem o 9)?
// Devolve o código fixo que vale para aquele número, ou null se não é o revisor.
function codigoDoRevisor(digitado: string): string | null {
  const r = config.revisor
  if (!r.phone) return null
  if (r.code && digitado === r.phone) return r.code
  if (r.loginPhone && r.loginCode && phoneVariants(r.loginPhone).includes(digitado)) return r.loginCode
  return null
}

// Número da sessão → número da conversa no banco (com ou sem o 9). Cache curto
// para não consultar o banco a cada requisição (o chat consulta a cada 5 s).
const phoneCache = new Map<string, { phone: string; at: number }>()
async function phoneDaConversa(phone: string): Promise<string> {
  const hit = phoneCache.get(phone)
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.phone
  const resolved = await resolvePhone(phone)
  phoneCache.set(phone, { phone: resolved, at: Date.now() })
  return resolved
}

// Middleware de autenticação JWT
// A pessoa logada é a dona deste conteúdo público? (o login é opcional nas páginas públicas)
function ehODono(req: Request, dono: string): boolean {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) return false
  try {
    const p = jwt.verify(auth.slice(7), JWT_SECRET, { algorithms: ['HS256'] }) as { phone?: string; uso?: string }
    return !p.uso && !!p.phone && phoneVariants(p.phone).includes(dono)
  } catch { return false }
}

// A mesma conferência do clientAuthMiddleware, para quem não passa pelo Express (a conversa por voz, V2 · VOZ)
export async function phoneDoToken(token: string): Promise<string | null> {
  let payload: { phone?: string; iat?: number; uso?: string }
  try { payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as typeof payload } catch { return null }
  if (payload.uso || !payload.phone) return null
  const phone = await phoneDaConversa(payload.phone)
  const pedida = exclusaoPedidaEm(phone)
  if (pedida && (payload.iat ?? 0) * 1000 < pedida) return null
  marcarUsoDaContaDasLojas(phone)
  return phone
}

export function clientAuthMiddleware(req: Request, res: Response, next: NextFunction) {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Não autenticado' })
    return
  }
  let payload: { phone: string; name: string; iat?: number; uso?: string }
  try {
    payload = jwt.verify(auth.slice(7), JWT_SECRET, { algorithms: ['HS256'] }) as typeof payload
  } catch {
    res.status(401).json({ error: 'Token inválido ou expirado' })
    return
  }
  // O token da página de exclusão serve só para confirmar o pedido, nunca como sessão do app
  if (payload.uso) { res.status(401).json({ error: 'Token inválido ou expirado' }); return }
  phoneDaConversa(payload.phone)
    .then(phone => {
      // Exclusão pedida depois desta sessão: ela deixa de valer. Entrar de novo cancela o pedido (RA-EXC-04).
      const pedida = exclusaoPedidaEm(phone)
      if (pedida && (payload.iat ?? 0) * 1000 < pedida) { res.status(401).json({ error: 'Há um pedido de exclusão desta conta. Entre de novo para cancelar o pedido.', exclusaoPedida: true }); return }
      ;(req as any).clientPhone = phone
      marcarUsoDaContaDasLojas(phone)
      marcarOrigemDoPedido(phone, req)
      ;(req as any).clientName = payload.name
      registrarAcesso(phone, req)
      next()
    })
    .catch(err => {
      log.error('erro ao conferir número da sessão', err, { step: 'app-auth' })
      res.status(503).json({ error: 'Tente de novo em instantes' })
    })
}

// RA-CAD-03: 5 códigos errados bloqueiam o número por 5 horas
const MENSAGEM_BLOQUEIO_CODIGO = (phone: string) => {
  const ate = bloqueadoAte(phone)
  const hora = ate ? new Date(ate).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }) : null
  return `O código foi digitado errado 5 vezes. Por segurança, este número fica bloqueado por 5 horas${hora ? ` (até as ${hora}, horário de Brasília)` : ''}.`
}

// ─── POST /api/app/auth/pedido ──────────────────────────────────────────────
// Primeiro login: o app abre o WhatsApp com a mensagem pronta para a Sol; ao
// receber, a Sol responde só com o código (ver login.service).
router.post('/api/app/auth/pedido', limitar('pedido-ip', 60, 600_000), (_req: Request, res: Response) => {
  if (!config.whatsappNumber) { res.status(503).json({ error: 'Número da Sol não configurado' }); return }
  const pedido = criarPedido()
  if (!pedido) { log.warn('login: pedidos demais em aberto (possível ataque)', { step: 'app-auth' }); res.status(503).json({ error: 'Muitos pedidos agora. Tente de novo em um minuto.' }); return }
  log.info('login: pedido criado no app', { step: 'app-auth', data: { pedido } })
  res.json({ pedido, whatsapp: config.whatsappNumber, texto: textoDoPedido(pedido) })
})

// ─── POST /api/app/auth/solicitar-otp ───────────────────────────────────────
// Envia o código pelo número digitado. Só chega se a pessoa falou com a Sol
// nas últimas 24 h (regra do WhatsApp); o caminho principal é o pedido acima.
router.post('/api/app/auth/solicitar-otp', limitar('otp-ip', 10, 3600_000), async (req: Request, res: Response) => {
  const { phone: rawPhone } = req.body
  if (typeof rawPhone !== 'string' || !rawPhone) { res.status(400).json({ error: 'Telefone obrigatório' }); return }

  const typed = normalizePhone(rawPhone)
  if (typed.length < 12) { res.status(400).json({ error: 'Telefone inválido' }); return }
  // Revisor das lojas: não manda WhatsApp, o código é fixo
  if (codigoDoRevisor(typed)) { res.json({ ok: true, hasName: true }); return }
  // Usa o número da conversa que já existe no WhatsApp (com ou sem o 9)
  const phone = await resolvePhone(typed)
  // No máximo 3 códigos por hora para o mesmo número (ninguém é bombardeado)
  if (excedeu('otp-fone', phone, 3, 3600_000)) { log.warn('login: pediu código vezes demais (3 por hora)', { phone, step: 'app-auth' }); res.status(429).json({ error: 'Já mandei o código. Espere um pouco antes de pedir outro.' }); return }
  const code = gerarCodigo(phone)

  try {
    await sendWithTyping(
      phone,
      `Seu código de acesso ao app Sol: *${code}*\n\nVálido por 10 minutos. Não compartilhe com ninguém.`,
      600
    )
    const conv = await getOrCreateConversation(phone)
    log.info('otp enviado', { phone, step: 'app-auth' })
    res.json({ ok: true, hasName: !!conv.name })
  } catch (err) {
    log.error('erro ao enviar otp', err, { phone, step: 'app-auth' })
    res.status(500).json({ error: 'Erro ao enviar código. Tente novamente.' })
  }
})

// ─── POST /api/app/auth/verificar-otp ───────────────────────────────────────
// Confere o código ({ pedido, code } ou { phone, code }) e devolve o JWT
router.post('/api/app/auth/verificar-otp', limitar('otp-verificar', 30, 600_000), async (req: Request, res: Response) => {
  const { phone: rawPhone, pedido, code } = req.body ?? {}
  if (!code || (!rawPhone && !pedido)) { res.status(400).json({ error: 'Código obrigatório' }); return }

  let phone: string | null = null
  let codigoRevisor: string | null = null
  if (typeof pedido === 'string' && pedido) {
    if (finalidadeDoPedido(pedido) === 'excluir') { res.status(401).json({ error: 'Este código é da página de exclusão de conta. Toque em "Receber código no WhatsApp" para entrar.' }); return }
    if (!pedidoExiste(pedido)) { log.warn('login: tentou entrar com pedido vencido', { step: 'app-auth', data: { pedido: String(pedido).slice(0, 8) } }); res.status(401).json({ error: 'O pedido expirou. Toque em "Receber código no WhatsApp" de novo.' }); return }
    phone = telefoneDoPedido(pedido)
    if (!phone) { log.warn('login: digitou código, mas a mensagem do WhatsApp ainda não chegou', { step: 'app-auth', data: { pedido: String(pedido).slice(0, 8) } }); res.status(401).json({ error: 'A Sol ainda não recebeu sua mensagem no WhatsApp. Envie a mensagem e espere o código.' }); return }
  } else {
    phone = normalizePhone(String(rawPhone))
    // O número de entrada do revisor nunca vira conta: cai sempre na conta interna do revisor
    codigoRevisor = codigoDoRevisor(phone)
    phone = codigoRevisor ? config.revisor.phone : await resolvePhone(phone)
  }

  // Conta do avaliador das lojas: o código é fixo, então a trava é por quem tenta. 5 erros do mesmo endereço fecham
  // a entrada dele por 5 horas; 2.000 erros no dia, somando todos os endereços, fecham a entrada até a janela andar
  // (adivinhar 1 em 1 milhão a 2.000 por dia leva mais de um ano; e fechar a entrada de propósito exige dezenas de endereços).
  if (codigoRevisor) {
    const ip = String(req.ip || 'ip')
    if (contar('revisor-erro-ip', ip, 5 * 3600_000) >= 5 || contar('revisor-erro', 'todos', 86400_000) >= 2000) {
      log.warn('login do avaliador: tentativas demais, entrada fechada por um tempo', { step: 'app-auth' })
      res.status(429).json({ error: 'Muitas tentativas. Espere um pouco e tente de novo.' })
      return
    }
    if (!segredoConfere(String(code), codigoRevisor)) { marcar('revisor-erro-ip', ip); marcar('revisor-erro', 'todos') }
  }
  const resultado = codigoRevisor ? (segredoConfere(String(code), codigoRevisor) ? 'ok' : 'errado') : conferirCodigoDetalhado(phone, String(code))
  if (resultado !== 'ok') {
    const MOTIVOS: Record<string, string> = { 'sem-codigo': 'não havia código ativo para o número', vencido: 'código vencido (10 min)', errado: 'código errado', bloqueado: 'código errado 5 vezes: código cancelado' }
    log.warn(`login: não entrou (${MOTIVOS[resultado] ?? resultado})`, { phone, step: 'app-auth', data: { motivo: resultado, porPedido: !!pedido } })
    res.status(401).json({ error: resultado === 'bloqueado' ? MENSAGEM_BLOQUEIO_CODIGO(phone) : 'Código incorreto ou vencido. Confira o código que a Sol mandou.' })
    return
  }

  const conv = await getOrCreateConversation(phone)
  // Entrar na conta durante os 7 dias de espera cancela o pedido de exclusão (RA-EXC-04)
  const exclusaoCancelada = await cancelarExclusao(phone).catch(() => false)
  const token = jwt.sign({ phone, name: conv.name || '' }, JWT_SECRET, { expiresIn: '30d' })

  registrarAcesso(phone, req, 'login')
  log.info('login app realizado', { phone, step: 'app-auth', data: { porPedido: !!pedido, exclusaoCancelada } })
  res.json({ token, name: conv.name || '', phone, exclusaoCancelada })
})

// ─── POST /api/app/erro-cliente ──────────────────────────────────────────────
// Erro que aconteceu no aparelho (tela que quebrou). Vai para os logs do painel.
// Aceita sem sessão (a tela de entrar também pode quebrar); com sessão, guarda o número.
router.post('/api/app/erro-cliente', limitar('erro-cliente', 20, 3600_000), (req: Request, res: Response) => {
  const b = req.body ?? {}
  const txt = (v: unknown, n: number) => (typeof v === 'string' ? cortar(v, n) : undefined)
  let phone: string | undefined
  try {
    const auth = req.headers.authorization
    if (auth?.startsWith('Bearer ')) phone = (jwt.verify(auth.slice(7), JWT_SECRET, { algorithms: ['HS256'] }) as { phone: string }).phone
  } catch { /* sem sessão válida: registra sem número */ }
  log.warn(`erro no app: ${txt(b.mensagem, 300) ?? 'sem mensagem'}`, {
    phone, step: 'app-cliente',
    data: { origem: txt(b.origem, 20), tela: txt(b.tela, 300), versao: txt(b.versao, 20), aparelho: txt(b.aparelho, 250), nativo: b.nativo === true, pilha: txt(b.pilha, 3000) },
  })
  res.status(204).end()
})

// ─── GET /api/app/perfil ─────────────────────────────────────────────────────
// Retorna todos os dados do cliente autenticado
router.get('/api/app/perfil', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const [conv, stats, itinerary, cota, cadastro, aceites] = await Promise.all([
      getOrCreateConversation(phone),
      getAccountStats(phone),
      getLatestItinerary(phone),
      roteirosDaSemana(phone),
      lerCadastro(phone),
      consentimentos(phone),
    ])
    // Guia liberada para todo mundo (dezembro de 2026): quem abre o app já entra com a Guia ligada
    if (!conv.hasCompanion && guiaLiberadaAte(phone) && (await darGuiaLiberada(phone)).length) conv.hasCompanion = true

    // Apps baixados da loja (D-393, D-403): sem preço, botão de compra nem Pix. As versões já publicadas escondem
    // a compra quando recebem a data da liberação; por isso ela vai também para a conta de demonstração das lojas.
    const loja = appDeLojaDoPedido(req)
    const guia = await estadoDaGuia(phone, conv.hasCompanion)
    if (loja && !guia.liberadaAte && guiaLiberadaAte()) guia.liberadaAte = guiaLiberadaAte()

    res.json({
      name: conv.name,
      phone: conv.phone,
      destination: conv.destination,
      arrivalDate: conv.arrivalDate,
      departureDate: conv.departureDate,
      arrivalTime: conv.arrivalTime,
      departureTime: conv.departureTime,
      originCity: conv.originCity,
      groupType: conv.groupType,
      touristProfile: conv.touristProfile,
      // Condições comerciais atuais (o app mostra; quem decide é o bot)
      ofertas: {
        gratisDuranteTeste: config.demoFreeMode,
        guiaPreco: guiaLiberadaAte(phone) ? 'Liberada por tempo limitado' : config.demoFreeMode ? (loja ? 'Sem cobrança até 31/12/2026' : 'Hoje com desconto: R$ 0,00') : loja ? 'Acompanhamento na viagem' : `A partir de R$ ${config.regras.guiaPrecoDia.toFixed(2).replace('.', ',')} por dia`,
        // semCompra: o app não mostra preço, botão de compra nem Pix (apps de loja)
        semCompra: !!loja,
      },
      regras: config.regras,
      recursos: { fotosLocais: fotosLigadas() },
      admin: ehAdmin(phone),
      // Recursos da V2 liberados para esta conta (todo mundo, quando V2_PARA_TODOS está ligado)
      v2: veV2(phone),
      // Conversa por voz (V2 · VOZ): o botão aparece; o tempo que sobra vem de GET /api/app/voz
      voz: vozLigadaPara(phone),
      // Som da Sol ao chegar mensagem na conversa (RA-SOL-14): por enquanto só a equipe (SOM_DA_SOL)
      somDaSol: somDaSolPara(phone),
      // Só para a equipe: recursos desbloqueados (sem limite e sem pagamento) e recursos da V2 visíveis
      equipe: ehAdmin(phone) ? { desbloqueado: estaDesbloqueado(phone), v2: veV2(phone) } : undefined,
      // Roteiros gerados nesta semana (RA-ROT-01) e cadastro/aceites do app
      // Com a Guia e a regra de 01/01/2027: vem também `mes` (usados, limite, renovaEm) e `acabou` (qual limite acabou)
      cota: await cotaDe(phone, !!conv.hasCompanion).catch(() => ({ ...cota, limite: conv.hasCompanion ? config.regras.guiaRoteirosSemana : config.regras.roteirosGratisSemana })),
      cadastro,
      consentimentos: aceites,
      hasPaid: conv.hasPaid,
      hasCompanion: conv.hasCompanion,
      freeCredits: conv.freeCredits,
      referralCode: conv.referralCode,
      referralStats: stats,
      // Prazo da Guia: ativa até quando, dias que faltam e, se acabou, quando (o app avisa e oferece renovar)
      guia,
      mural: null, // o link do mural inteiro deixou de existir (RA-FOT-05); o álbum traz o link de cada viagem
      itinerary: itinerary?.rawItinerary
        ? { id: itinerary.id, days: itinerary.days, status: itinerary.status, pdfUrl: pdfParaODono(itinerary.pdfUrl) }
        : null,
    })
  } catch (err) {
    log.error('erro ao buscar perfil do app', err, { phone, step: 'app-perfil' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

// ─── PATCH /api/app/perfil ───────────────────────────────────────────────────
// Atualiza dados editáveis do perfil do cliente
router.patch('/api/app/perfil', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const { name, destination, arrivalDate, departureDate, arrivalTime, originCity, instagram } = req.body

  // Instagram: aceita "@usuario", "usuario" ou o link do perfil; guarda só o usuário
  let instagramLimpo: string | null | undefined
  if (typeof instagram === 'string') {
    const u = instagram.trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '')
    if (u === '') instagramLimpo = null
    else if (/^[A-Za-z0-9._]{1,30}$/.test(u)) instagramLimpo = u
    else { res.status(400).json({ error: 'Instagram inválido: use só o nome de usuário (letras, números, ponto e sublinhado)' }); return }
  }

  const allowed: Record<string, any> = {}
  if (typeof name === 'string' && name.trim()) allowed.name = name.trim()
  if (typeof destination === 'string') allowed.destination = destination.trim() || null
  if (typeof arrivalDate === 'string') allowed.arrivalDate = arrivalDate || null
  if (typeof departureDate === 'string') allowed.departureDate = departureDate || null
  if (typeof arrivalTime === 'string') allowed.arrivalTime = arrivalTime || null
  if (typeof originCity === 'string') allowed.originCity = originCity.trim() || null

  if (Object.keys(allowed).length === 0 && instagramLimpo === undefined) {
    res.status(400).json({ error: 'Nenhum campo válido para atualizar' })
    return
  }

  try {
    if (Object.keys(allowed).length) await updateConversation(phone, allowed)
    if (instagramLimpo !== undefined) await salvarCadastro(phone, { instagram: instagramLimpo })
    res.json({ ok: true })
  } catch (err) {
    log.error('erro ao atualizar perfil', err, { phone, step: 'app-perfil-patch' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

// ─── GET /api/app/chat/historico ─────────────────────────────────────────────
// Retorna as últimas 50 mensagens da conversa (sem mensagens de sistema)
router.get('/api/app/chat/historico', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const messages = await getRecentMessages(phone, 50)
    const filtered = messages.filter((m: any) => m.role !== 'system')
    // Botões de entrada da conversa, pelo momento da pessoa (RA-SOL-10a)
    const entrada = await botoesDeEntrada(phone, typeof req.query.modo === 'string' ? req.query.modo : undefined)
    // No app baixado da loja, a conversa antiga também aparece sem preço, Pix e link de pagamento (D-393)
    if (appDeLojaDoPedido(req)) {
      res.json({ messages: filtered.map((m: any) => (m.role === 'assistant' ? { ...m, content: semVendaNaResposta(String(m.content ?? '')) } : m)).filter((m: any) => String(m.content ?? '').trim()) , entrada })
      return
    }
    res.json({ messages: filtered, entrada })
  } catch (err) {
    log.error('erro ao buscar histórico do chat', err, { phone, step: 'app-chat' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

// Aceite de IA de terceiros (tela ConsentimentoIA): sem ele, a conversa e os comentários de foto do app ficam
// desligados; o resto do app continua. O app mostra a tela de aceite quando recebe o código 'ia_terceiros'.
// Só vale para o app que já tem a tela de aceite (ele se identifica com o cabeçalho X-Sol-IA): o app instalado
// de uma versão anterior não teria como mostrar o pedido e ficaria sem conversa até ser atualizado.
async function exigirAceiteDeIa(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.headers['x-sol-ia'] || await iaAutorizada((req as any).clientPhone as string)) { next(); return }
    res.status(403).json({ error: 'Para usar a conversa e os comentários de foto, aceite a IA de terceiros em Perfil, IA de terceiros.', codigo: 'ia_terceiros' })
  } catch (err) {
    log.error('erro ao conferir o aceite de IA', err, { step: 'app-consentimento' })
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ─── POST /api/app/chat ───────────────────────────────────────────────────────
// Envia mensagem para a Sol e retorna a resposta (channel: app)
router.post('/api/app/chat', clientAuthMiddleware, exigirAceiteDeIa, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const { message } = req.body
  if (!message || typeof message !== 'string' || !message.trim()) {
    res.status(400).json({ error: 'Mensagem obrigatória' })
    return
  }
  if (message.length > 2000) { res.status(400).json({ error: 'Mensagem longa demais (máximo 2.000 caracteres)' }); return }
  if (excedeu('chat', phone, 20, 60_000)) { res.status(429).json({ error: 'Calma, uma mensagem de cada vez. Espere um minuto.' }); return }
  try {
    cancelGuiaReminder(phone)
    // Posição do celular (o app manda junto quando a pessoa já liberou a localização): não entra na conversa
    const lat = Number(req.body?.posicao?.lat), lng = Number(req.body?.posicao?.lng)
    const posicao = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0) ? { lat, lng } : undefined
    const reply = await processMessage(phone, message.trim(), 'app', { posicao })
    res.json({ reply: formatoDeConversa(reply ?? 'Tudo certo!'), botoes: pegarBotoes(phone) })
  } catch (err) {
    log.error('erro no chat do app', err, { phone, step: 'app-chat' })
    res.status(500).json({ error: 'Erro ao processar mensagem' })
  }
})

// ─── POST /api/app/chat/audio ────────────────────────────────────────────────
// Áudio gravado no chat do app (corpo = o arquivo; Content-Type = audio/webm,
// audio/mp4...). Vira texto e segue como mensagem normal para a Sol.
router.post(
  '/api/app/chat/audio',
  clientAuthMiddleware,
  exigirAceiteDeIa,
  limiteDeArquivos(),
  express.raw({ type: ['audio/*', 'video/webm', 'video/mp4', 'application/octet-stream'], limit: '15mb' }),
  async (req: Request, res: Response) => {
    const phone = (req as any).clientPhone as string
    const audio = req.body
    if (!Buffer.isBuffer(audio) || audio.length < 500) { res.status(400).json({ error: 'Áudio vazio' }); return }
    const mimeType = String(req.headers['content-type'] || 'audio/webm').split(';')[0]
    try {
      // Posição do celular (cabeçalho "lat,lng", mandado pelo app quando a pessoa já liberou a localização): sem ela,
      // um áudio dizendo "estou aqui na rodoviária" era respondido com a posição de meia hora antes (23/12)
      const [lat, lng] = String(req.headers['x-sol-posicao'] ?? '').split(',').map(Number)
      const posicao = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0) ? { lat, lng } : undefined
      if (posicao) await anotarPosicaoDoCelular(phone, posicao.lat, posicao.lng)
      const dica = await dicaParaTranscricao(phone)
      const texto = (await log.timed(phone, 'whisper-transcribe', () => transcribeAudio(audio, mimeType, dica))).trim()
      if (!texto) { res.json({ texto: '', reply: 'Não consegui entender o áudio. Pode gravar de novo?' }); return }
      cancelGuiaReminder(phone)
      const reply = await processMessage(phone, texto, 'app', { posicao })
      res.json({ texto, reply: formatoDeConversa(reply ?? 'Tudo certo!'), botoes: pegarBotoes(phone) })
    } catch (err) {
      log.error('erro no áudio do app', err, { phone, step: 'app-audio' })
      res.status(500).json({ error: 'Erro ao processar o áudio' })
    }
  },
)

// ─── POST /api/app/perfil/foto ───────────────────────────────────────────────
// Foto de perfil (corpo = a imagem). Devolve a URL pública já recortada.
router.post(
  '/api/app/perfil/foto',
  clientAuthMiddleware,
  limiteDeArquivos(),
  express.raw({ type: 'image/*', limit: '10mb' }),
  async (req: Request, res: Response) => {
    const phone = (req as any).clientPhone as string
    const foto = req.body
    if (!Buffer.isBuffer(foto) || foto.length < 500) { res.status(400).json({ error: 'Foto vazia' }); return }
    if (!podeHoje('perfil-foto', phone, 10)) { res.status(429).json({ error: 'Muitas trocas de foto hoje. Tente amanhã.' }); return }
    try {
      res.json({ ok: true, fotoUrl: await salvarFotoPerfil(phone, foto) })
    } catch (err) {
      log.error('erro ao salvar foto de perfil', err, { phone, step: 'perfil-foto' })
      res.status(500).json({ error: 'Não consegui salvar a foto. Tente outra imagem.' })
    }
  },
)

// ─── POST /api/app/chat/foto ─────────────────────────────────────────────────
// Foto enviada no chat do app (corpo = a imagem). Mesmo fluxo do WhatsApp:
// salva, vira imagem para os stories, entra no mural com a Sol Guia.
// Responde assim que a foto fica salva; o resto aparece no chat em seguida.
router.post(
  '/api/app/chat/foto',
  clientAuthMiddleware,
  exigirAceiteDeIa,
  limiteDeArquivos(),
  express.raw({ type: 'image/*', limit: '15mb' }),
  async (req: Request, res: Response) => {
    const phone = (req as any).clientPhone as string
    const foto = req.body
    if (!Buffer.isBuffer(foto) || foto.length < 500) { res.status(400).json({ error: 'Foto vazia' }); return }
    const mimeType = String(req.headers['content-type'] || 'image/jpeg').split(';')[0]
    // Regra do mural: foto só com a Guia e durante a viagem
    const estado = await estadoDoAlbum(phone)
    if (!estado.podeEnviar) { res.status(403).json({ error: MENSAGEM_BLOQUEIO[estado.motivo!], motivo: estado.motivo }); return }
    try {
      cancelGuiaReminder(phone)
      let avisarSalva: (url: string) => void = () => {}
      const salva = new Promise<string>((ok) => { avisarSalva = ok })
      const tudo = trackOperation('foto-app', () => receberFoto(phone, foto, mimeType, 'app', { aoSalvar: avisarSalva }))
      tudo.catch(err => log.error('erro no fluxo da foto do app', err, { phone, step: 'app-foto' }))
      const photoUrl = await Promise.race([salva, tudo.then(() => '')])
      res.json({ ok: true, photoUrl })
    } catch (err) {
      log.error('erro ao salvar foto do app', err, { phone, step: 'app-foto' })
      res.status(500).json({ error: 'Erro ao salvar a foto' })
    }
  },
)

// ─── GET /api/app/roteiro ────────────────────────────────────────────────────
// Retorna o texto completo do roteiro para renderização no app
// ?id=<roteiro> abre uma viagem específica (só se for desta pessoa); sem id, a mais recente
router.get('/api/app/roteiro', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const id = typeof req.query.id === 'string' ? req.query.id : ''
  try {
    const itinerary = id ? await getItineraryForPhone(phone, id) : await getLatestItinerary(phone)
    if (!itinerary) { res.status(404).json({ error: 'Roteiro não encontrado' }); return }
    res.json({
      id: itinerary.id,
      days: itinerary.days,
      status: itinerary.status,
      pdfUrl: pdfParaODono(itinerary.pdfUrl), // o dono abre o próprio PDF mesmo depois do prazo do link (RA-PRI-16)
      destination: itinerary.destination,
      arrivalDate: itinerary.arrivalDate,
      departureDate: itinerary.departureDate,
      rawItinerary: itinerary.rawItinerary ?? null,
      // V2 (IMP-03): "A partir de <origem>" quando o roteiro nasceu de um link ou vídeo importado
      importadoDe: await prisma.$queryRaw<{ o: string | null }[]>`select configuracao->>'importadoDe' as o from "Itinerary" where id = ${itinerary.id}`.then(r => r[0]?.o ?? null).catch(() => null),
      avaliacoes: await avaliacoesDoRoteiro(phone, itinerary.id).catch(() => ({})),
      // Vai de carona: atalho para a busca de caronas (só o link; a Sol não vende nem mostra preço de carona)
      carona: await prisma.$queryRaw<{ t: string | null; o: string | null }[]>`select configuracao->>'transporte' as t, configuracao->>'origem' as o from "Itinerary" where id = ${itinerary.id}`
        .then(async r => r[0]?.t === 'carona' ? caronaDaViagem({ origem: cidadeDaCarona(r[0].o) ? r[0].o : await lerPadroes(phone).then(p => p.origem).catch(() => null), destino: itinerary.destination, data: itinerary.arrivalDate, pessoas: lerPessoas(itinerary.groupType).total }) : null).catch(() => null),
      // Estimativa de gasto por dia, calculada do próprio texto (custos por parada e trechos de carro). Sempre estimativa.
      // Por pessoa e para o grupo; fora do Brasil, com a moeda de origem (cidade de origem dos padrões) e a do destino (RA-ROT-30 e 31).
      estimativa: await Promise.all([
        prisma.$queryRaw<{ t: string | null }[]>`select configuracao->>'transporte' as t from "Itinerary" where id = ${itinerary.id}`.then(r => r[0]?.t ?? null).catch(() => null),
        lerPadroes(phone).then(p => p.origem).catch(() => null),
      ]).then(([transporte, origem]) => { try { return estimarGastos(itinerary.rawItinerary, itinerary.groupType, transporte, { destino: itinerary.destination, origem, precosEm: itinerary.createdAt }) } catch (e) { log.warn('estimativa de gastos falhou', { phone, step: 'app-roteiro', data: { error: (e as Error).message } }); return null } }),
    })
  } catch (err) {
    log.error('erro ao buscar roteiro do app', err, { phone, step: 'app-roteiro' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

// ─── POST /api/app/roteiro/trocar ────────────────────────────────────────────
// Troca uma atividade do roteiro por outra (mesmo horário), conferida no Google Maps
router.post('/api/app/roteiro/trocar', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const b = req.body ?? {}
  const id = typeof b.id === 'string' ? cortar(b.id, 40) : ''
  const dia = Number(b.dia), indice = Number(b.indice)
  const nome = typeof b.nome === 'string' ? cortar(b.nome, 200) : ''
  const motivo = MOTIVOS_DE_TROCA.includes(b.motivo) ? b.motivo : 'outro'
  if (!id || !Number.isInteger(dia) || dia < 0 || dia > 30 || !Number.isInteger(indice) || indice < 0 || indice > 40) { res.status(400).json({ error: 'Informe a atividade' }); return }
  // Trocar atividade é recurso da Guia (RA-ROT-07)
  if (!(await getOrCreateConversation(phone)).hasCompanion) { res.status(403).json({ error: 'Trocar atividade é um recurso da Guia.' }); return }
  if (excedeu('troca-roteiro', phone, 3, 60_000)) { res.status(429).json({ error: 'Muitas trocas em seguida. Espere um minuto e tente de novo.' }); return }
  if (!podeHoje('troca-roteiro', `${phone}:${id}`, 12)) { res.status(429).json({ error: 'Muitas trocas neste roteiro por hoje. Tente amanhã ou peça pela conversa com a Sol.' }); return }
  try {
    const r = await trocarAtividade(phone, id, dia, indice, nome, motivo)
    if ('erro' in r) { res.status(r.status).json({ error: r.erro }); return }
    res.json({ ok: true, rawItinerary: r.texto, nova: r.nova })
  } catch (err) {
    log.error('erro ao trocar atividade', err, { phone, step: 'troca-atividade' })
    res.status(500).json({ error: 'Não consegui trocar agora. Tente de novo.' })
  }
})

// ─── POST /api/app/roteiro/avaliar ───────────────────────────────────────────
// "Gostei / não gostei" de uma atividade (nota 1, -1 ou 0 para tirar). Entra nos próximos roteiros.
router.post('/api/app/roteiro/avaliar', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const b = req.body ?? {}
  const id = typeof b.id === 'string' && b.id ? cortar(b.id, 40) : null
  const atividade = typeof b.atividade === 'string' ? b.atividade.trim() : ''
  const nota = Number(b.nota)
  if (atividade.length < 2 || ![1, -1, 0].includes(nota)) { res.status(400).json({ error: 'Informe a atividade e a nota' }); return }
  if (excedeu('avaliar', phone, 60, 600_000)) { res.status(429).json({ error: 'Espere um pouco.' }); return }
  try {
    // Só avalia roteiro que é da própria pessoa
    if (id && !(await getItineraryForPhone(phone, id))) { res.status(404).json({ error: 'Roteiro não encontrado' }); return }
    await avaliarAtividade(phone, id, atividade, nota as 1 | -1 | 0)
    res.json({ ok: true })
  } catch (err) {
    log.error('erro ao avaliar atividade', err, { phone, step: 'avaliar' })
    res.status(500).json({ error: 'Não consegui salvar agora' })
  }
})

// ─── GET /api/app/local-info ─────────────────────────────────────────────────
// "Aberto agora", horário de hoje e nota de um local, direto do Google Maps, na hora.
// Pelas regras do Google esses dados não são guardados: o app pede quando a pessoa abre a atividade.
router.get('/api/app/local-info', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const local = typeof req.query.local === 'string' ? cortar(req.query.local.trim(), 120) : ''
  const cidade = typeof req.query.cidade === 'string' ? cortar(req.query.cidade.trim(), 80) : ''
  if (local.length < 3 || !fotosLigadas() || !podeHoje('local-info', phone, config.googlePlaces.infoPorPessoaDia) || !podeConsultarGoogle()) { res.status(204).end(); return }
  try {
    const l = await lerLugar(cidade && !local.toLowerCase().includes(cidade.toLowerCase().split(/\s*-\s*/)[0]) ? `${local}, ${cidade}` : local, null,
      'id,businessStatus,currentOpeningHours.openNow,currentOpeningHours.weekdayDescriptions,regularOpeningHours.openNow,regularOpeningHours.weekdayDescriptions,rating,userRatingCount,googleMapsUri')
    if (!l) { res.status(204).end(); return }
    const hoje = new Date().toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'America/Sao_Paulo' }).toLowerCase()
    const linhaDeHoje = (l.horarios ?? []).find(h => h.toLowerCase().startsWith(hoje.split('-')[0])) ?? null
    res.set('Cache-Control', 'private, no-store').json({
      fechadoDeVez: l.estado === 'CLOSED_PERMANENTLY' || l.estado === 'CLOSED_TEMPORARILY',
      abertoAgora: typeof l.abertoAgora === 'boolean' ? l.abertoAgora : null,
      horarioHoje: linhaDeHoje ? linhaDeHoje.replace(/^[^:]+:\s*/, '') : null,
      nota: typeof l.nota === 'number' ? l.nota : null,
      avaliacoes: l.avaliacoes ?? null,
      mapsUrl: l.mapsUrl ?? null,
    })
  } catch (err) {
    log.warn('informação do local falhou', { phone, step: 'local-info', data: { error: (err as Error).message, status: (err as any)?.response?.status } })
    res.status(204).end()
  }
})

// ─── GET /api/app/perto ──────────────────────────────────────────────────────
const pertoRecente = new Map<string, { lugares: unknown; em: number }>()
// "Perto de você agora" (Guia): lugares abertos perto da pessoa, pelo perfil e pela hora.
// Direto do Google Maps, na hora, sem guardar. Sem a Guia responde 403 (o app mostra o cadeado).
router.get('/api/app/perto', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const lat = Number(req.query.lat), lng = Number(req.query.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) { res.status(400).json({ error: 'Informe a posição' }); return }
  try {
    const conv = await getOrCreateConversation(phone)
    if (!conv.hasCompanion) { res.status(403).json({ error: 'Recurso da Guia', motivo: 'sem_guia' }); return }
    // A tela pede a lista toda vez que abre: no mesmo ponto (uns 100 m), por 5 minutos, vale a resposta de antes
    // e a consulta não conta no limite do dia. (Em 20/12 uma cliente fez 5 consultas em 3 minutos só navegando.)
    const chavePerto = `${phone}|${lat.toFixed(3)}|${lng.toFixed(3)}`
    const jaVisto = pertoRecente.get(chavePerto)
    if (jaVisto && Date.now() - jaVisto.em < 5 * 60_000) { res.set('Cache-Control', 'private, no-store').json({ lugares: jaVisto.lugares }); return }
    if (!estaDesbloqueado(phone) && !podeHoje('perto', phone, 24)) { res.status(429).json({ error: 'Muitas consultas por hoje. Pergunte à Sol na conversa.' }); return }
    // Não repete o que já está no roteiro de hoje
    const it = await getLatestItinerary(phone)
    const evitar = it?.rawItinerary ? nomesDasParadas(it.rawItinerary) : []
    const cad = await lerCadastro(phone).catch(() => null)
    const perfil = [conv.touristProfile, conv.groupType, ...(cad?.gostos ?? [])].filter(Boolean).join(', ')
    void anotarPosicaoDoCelular(phone, lat, lng) // a conversa com a Sol passa a saber onde a pessoa está agora
    const lugares = await pertoDeMim(phone, { lat, lng }, perfil, evitar)
    if (!lugares) { res.status(204).end(); return }
    pertoRecente.set(chavePerto, { lugares, em: Date.now() })
    if (pertoRecente.size > 500) pertoRecente.delete(pertoRecente.keys().next().value as string)
    res.set('Cache-Control', 'private, no-store').json({ lugares })
  } catch (err) {
    log.warn('perto de você falhou', { phone, step: 'perto', data: { error: (err as Error).message, status: (err as any)?.response?.status } })
    res.status(204).end()
  }
})

// ─── GET /api/app/voz ────────────────────────────────────────────────────────
// Conversa por voz (V2 · VOZ): se a conta pode usar agora e quanto tempo sobra (mês sem a Guia, dia com a Guia)
router.get('/api/app/voz', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try { res.set('Cache-Control', 'private, no-store').json(await situacaoDaVoz(phone)) } catch (err) {
    log.error('erro ao ler o tempo de voz', err, { phone, step: 'voz' })
    res.status(500).json({ error: 'Não consegui ver agora' })
  }
})

// ─── GET /api/app/avisos ─────────────────────────────────────────────────────
// Comunicados da equipe (para a cidade da viagem ou onde a pessoa está) e avisos
// automáticos da Guia (tempo ruim hoje, evento hoje, parada do roteiro fechada).
router.get('/api/app/avisos', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const cidade = typeof req.query.cidade === 'string' ? cortar(req.query.cidade.trim(), 80) : null
  try {
    res.set('Cache-Control', 'private, no-store').json({ avisos: await avisosPara(phone, cidade) })
  } catch (err) {
    log.error('erro ao listar avisos', err, { phone, step: 'avisos' })
    res.json({ avisos: [] })
  }
})

// A pessoa dispensou um aviso
router.post('/api/app/avisos/lido', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const id = typeof req.body?.id === 'string' ? cortar(req.body.id, 20) : ''
  // Central de avisos: { todos: true } marca todos como lidos; { id, lido: false } volta para não lido
  if (req.body?.todos === true) {
    try { await marcarTodosLidos(phone, typeof req.body?.cidade === 'string' ? cortar(req.body.cidade.trim(), 80) : null); res.json({ ok: true }) } catch (err) {
      log.error('erro ao marcar avisos como lidos', err, { phone, step: 'avisos' })
      res.status(500).json({ error: 'Não consegui salvar agora' })
    }
    return
  }
  if (!/^[ac]\d+$/.test(id)) { res.status(400).json({ error: 'Informe o aviso' }); return }
  try { await (req.body?.lido === false ? marcarNaoLido(phone, id) : dispensarAviso(phone, id)); res.json({ ok: true }) } catch (err) {
    log.error('erro ao dispensar aviso', err, { phone, step: 'avisos' })
    res.status(500).json({ error: 'Não consegui salvar agora' })
  }
})

// Central de avisos (RA-ALE-06): últimos 30 dias, com lidos e encerrados, e a contagem para o sino
router.get('/api/app/avisos/central', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const cidade = typeof req.query.cidade === 'string' ? cortar(req.query.cidade.trim(), 80) : null
  try {
    res.set('Cache-Control', 'private, no-store').json(await centralDeAvisos(phone, cidade))
  } catch (err) {
    log.error('erro na central de avisos', err, { phone, step: 'avisos' })
    res.json({ avisos: [], naoLidos: 0, severoNaoLido: false })
  }
})

// Horário dos avisos no celular (RA-ALE-12): 'padrao' (7h às 22h) ou '24h'. O Alerta Severo sai sempre.
router.get('/api/app/avisos/horario', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try { res.json({ horario: await lerHorarioDosAvisos(phone) }) } catch (err) {
    log.error('erro ao ler o horário dos avisos', err, { phone, step: 'avisos' })
    res.status(500).json({ error: 'Erro interno' })
  }
})
router.post('/api/app/avisos/horario', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const horario = req.body?.horario
  if (horario !== 'padrao' && horario !== '24h') { res.status(400).json({ error: 'Escolha o horário' }); return }
  try { await gravarHorarioDosAvisos(phone, horario); res.json({ horario }) } catch (err) {
    log.error('erro ao gravar o horário dos avisos', err, { phone, step: 'avisos' })
    res.status(500).json({ error: 'Não consegui salvar agora' })
  }
})

// "Primeiros passos" do Início (RA-NAV-10): o que foi feito ou tirado fica na conta
router.get('/api/app/primeiros-passos', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try { res.set('Cache-Control', 'private, no-store').json(await lerPrimeirosPassos(phone)) } catch (err) {
    log.error('erro nos primeiros passos', err, { phone, step: 'primeiros-passos' })
    res.status(500).json({ error: 'Erro interno' })
  }
})
router.post('/api/app/primeiros-passos', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const b = req.body ?? {}
  try { res.json(await mudarPrimeirosPassos(phone, { feito: b.feito, tirado: b.tirado, desfazer: b.desfazer, encerrar: b.encerrar })) } catch (err) {
    log.error('erro ao gravar os primeiros passos', err, { phone, step: 'primeiros-passos' })
    res.status(500).json({ error: 'Não consegui salvar agora' })
  }
})

// Previsão do tempo pelo servidor: a resposta é a do Open-Meteo, guardada por 20 minutos por lugar.
// tipo=dias (previsão de até 16 dias) ou tipo=agora (agora e próximas horas).
router.get('/api/app/previsao', clientAuthMiddleware, limitar('previsao', 240, 3600_000), async (req: Request, res: Response) => {
  const lat = Number(req.query.lat), lon = Number(req.query.lon)
  const tipo = req.query.tipo === 'agora' ? 'agora' : 'dias'
  const dias = Math.min(16, Math.max(1, Math.round(Number(req.query.dias) || 7)))
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) { res.status(400).json({ error: 'Informe o lugar' }); return }
  const dados = await previsaoParaOApp(lat, lon, tipo, dias)
  if (!dados) { res.status(502).json({ error: 'Previsão indisponível agora' }); return }
  res.set('Cache-Control', 'private, max-age=600').json(dados)
})

// ─── GET /api/app/eventos-proximos ───────────────────────────────────────────
// Eventos dos próximos 15 dias numa cidade (D-553), com a fonte de cada um. Usado pelo widget da tela inicial
// (até 2 eventos) e pela tela "Eventos próximos" do app. A busca de uma cidade serve para todo mundo
// por 24 horas; cada pessoa só dispara poucas buscas novas por dia. Conta de menor não recebe eventos
// (a Sol ainda não sabe a classificação etária de cada evento).
router.get('/api/app/eventos-proximos', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const pedida = typeof req.query.cidade === 'string' ? cortar(req.query.cidade.replace(/\s+/g, ' ').trim(), 80) : ''
  if (!/\p{L}{2}/u.test(pedida) || /[<>{}`\\]|https?:/i.test(pedida)) { res.status(400).json({ error: 'Informe a cidade' }); return }
  try {
    const nascimento = (await lerCadastro(phone).catch(() => null))?.nascimento
    if (nascimento && Date.now() - Date.parse(`${nascimento}T12:00:00Z`) < 18 * 365.25 * 86400_000) { res.set('Cache-Control', 'private, no-store').json({ cidade: pedida, eventos: [] }); return }
    // "Maceió" e "Maceió - AL" viram o mesmo nome, para a busca guardada servir aos dois
    const cidade = await rotuloDoDestino(pedida).catch(() => pedida)
    const r = await eventosProximos(cidade || pedida, phone, () => podeHoje('eventos-proximos', phone, 6))
    res.set('Cache-Control', 'private, no-store').json(r)
  } catch (err) {
    log.error('erro ao listar eventos próximos', err, { phone, step: 'eventos' })
    res.json({ cidade: pedida, eventos: [] })
  }
})

// ─── Notificações do app (PWA) ───────────────────────────────────────────────
// Chave pública para o navegador se inscrever, e guarda/retira a inscrição do aparelho
router.get('/api/app/push/chave', clientAuthMiddleware, (_req: Request, res: Response) => {
  if (!pushLigado()) { res.status(204).end(); return }
  res.json({ chave: chavePublica() })
})
router.post('/api/app/push/inscrever', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  if (!pushLigado()) { res.status(503).json({ error: 'Notificações indisponíveis' }); return }
  const s = req.body?.inscricao
  if (!inscricaoValida(s)) { res.status(400).json({ error: 'Inscrição inválida' }); return }
  if (excedeu('push-inscrever', phone, 10, 3600_000)) { res.status(429).json({ error: 'Espere um pouco.' }); return }
  try {
    await inscrever(phone, s, String(req.headers['user-agent'] || ''))
    log.info('notificações do app ligadas', { phone, step: 'push' })
    // Confirma na hora que funciona (e a pessoa vê como é o aviso)
    if (req.body?.testar === true) await enviarPush(phone, { titulo: 'Avisos da Sol ligados', texto: 'É assim que os avisos da sua viagem vão chegar.', link: '/app', tag: 'teste' })
    res.json({ ok: true })
  } catch (err) {
    log.error('erro ao ligar notificações', err, { phone, step: 'push' })
    res.status(500).json({ error: 'Não consegui ligar agora' })
  }
})
router.post('/api/app/push/sair', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const endpoint = typeof req.body?.endpoint === 'string' ? cortar(req.body.endpoint, 1000) : ''
  if (!endpoint) { res.status(400).json({ error: 'Informe o aparelho' }); return }
  try { await sair(phone, endpoint); res.json({ ok: true }) } catch (err) {
    log.error('erro ao desligar notificações', err, { phone, step: 'push' })
    res.status(500).json({ error: 'Não consegui desligar agora' })
  }
})

// ─── GET /api/app/roteiros ───────────────────────────────────────────────────
// Lista as viagens com roteiro gerado (mais recente primeiro)
router.get('/api/app/roteiros', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    // viagens: a viagem é independente do roteiro (RA-VIA); o app antigo ignora este campo
    const [roteiros, viagens] = await Promise.all([listItineraries(phone), listarViagens(phone).catch(() => [])])
    res.json({ roteiros, viagens })
  } catch (err) {
    log.error('erro ao listar roteiros do app', err, { phone, step: 'app-roteiros' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

// ─── Viagens (RA-VIA-01 a 07) e excluir roteiro ──────────────────────────────
const ehContaDasLojas = (phone: string) => !!config.revisor.phone && phone === config.revisor.phone

// Exclui um roteiro. As fotos ficam (o álbum é da viagem), a compra fica registrada e o limite da semana não volta.
router.post('/api/app/roteiros/excluir', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const id = typeof req.body?.id === 'string' ? cortar(req.body.id, 40) : ''
  if (!id) { res.status(400).json({ error: 'Roteiro inválido' }); return }
  if (excedeu('excluir-roteiro', phone, 30, 3600_000)) { res.status(429).json({ error: 'Muitas exclusões seguidas. Espere um pouco.' }); return }
  try {
    // Conta de teste das lojas: o roteiro de exemplo precisa continuar lá para o próximo revisor
    if (ehContaDasLojas(phone)) { res.json({ ok: true, viagemFicou: true }); return }
    const r = await excluirRoteiro(phone, id)
    if (r === 'nao-achei') { res.status(404).json({ error: 'Roteiro não encontrado' }); return }
    if (r === 'gerando') { res.status(409).json({ error: 'Este roteiro ainda está sendo montado. Espere ficar pronto para excluir.' }); return }
    // Viagem criada só por causa deste roteiro, sem outro roteiro e sem fotos: sai junto
    let viagemFicou = !!r.viagemId
    if (r.viagemId && r.roteirosQueFicaram === 0 && r.viagemAutomatica) {
      const v = await viagemDaPessoa(phone, r.viagemId)
      const album = v ? await albumComLinks(phone).catch(() => null) : null
      const de = v ? new Date(`${v.chegada.toISOString().slice(0, 10)}T00:00:00-03:00`).getTime() - 86400000 : 0
      const ate = v ? new Date(`${v.saida.toISOString().slice(0, 10)}T23:59:59-03:00`).getTime() + 86400000 : 0
      const temFotos = !album || album.grupos.some(g => Date.parse(g.inicio) <= ate && Date.parse(g.fim) >= de)
      if (!temFotos) { await removerViagemVazia(r.viagemId); viagemFicou = false }
    }
    res.json({ ok: true, viagemFicou })
  } catch (err) {
    log.error('erro ao excluir roteiro', err, { phone, step: 'app-excluir-roteiro' })
    res.status(500).json({ error: 'Não consegui excluir agora. Tente de novo.' })
  }
})

// "Nova viagem": cidade e datas, sem roteiro. Com jaAconteceu, serve para montar o álbum de uma viagem passada (RA-VIA-06).
router.post('/api/app/viagens', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const b = req.body ?? {}
  if (typeof b.destino !== 'string' || typeof b.chegada !== 'string' || typeof b.saida !== 'string') { res.status(400).json({ error: 'Confira destino e datas' }); return }
  if (excedeu('criar-viagem', phone, 20, 3600_000)) { res.status(429).json({ error: 'Muitas viagens criadas em pouco tempo. Espere um pouco.' }); return }
  try {
    const barreira = await barreiraDeConta(phone)
    if (barreira) { res.status(403).json({ error: barreira }); return }
    // "Detalhes da viagem" (V2): opcionais; app antigo não manda nenhum e nada muda para ele
    let detalhes: DetalhesDaViagem | undefined
    if (veV2(phone) && ['origem', 'horaChegada', 'horaPartida', 'quemVai'].some(c => typeof b[c] === 'string' && b[c].trim())) {
      const c = conferirPadroes(b)
      if (!c.ok) { res.status(400).json({ error: c.motivo }); return }
      detalhes = c.padroes
    }
    const r = await criarViagem(phone, { destino: b.destino, chegada: b.chegada, saida: b.saida, jaAconteceu: b.jaAconteceu === true, detalhes })
    if ('erro' in r) { res.status(400).json({ error: r.erro }); return }
    res.json({ ok: true, id: r.id, nova: r.nova })
  } catch (err) {
    log.error('erro ao criar viagem', err, { phone, step: 'app-viagens' })
    res.status(500).json({ error: 'Não consegui criar a viagem agora' })
  }
})

// Roteiro principal de uma viagem com mais de um roteiro (RA-VIA-03)
router.post('/api/app/viagens/principal', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const viagemId = Number(req.body?.viagemId)
  const itineraryId = typeof req.body?.itineraryId === 'string' ? cortar(req.body.itineraryId, 40) : ''
  try {
    if (!itineraryId || !(await definirPrincipal(phone, viagemId, itineraryId))) { res.status(404).json({ error: 'Viagem ou roteiro não encontrado' }); return }
    res.json({ ok: true })
  } catch (err) {
    log.error('erro ao definir roteiro principal', err, { phone, step: 'app-viagens' })
    res.status(500).json({ error: 'Não consegui salvar agora' })
  }
})

// Tira uma viagem sem roteiro. As fotos não são apagadas: continuam no álbum.
router.post('/api/app/viagens/remover', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const r = await removerViagem(phone, Number(req.body?.viagemId))
    if (r === 'nao-achei') { res.status(404).json({ error: 'Viagem não encontrada' }); return }
    if (r === 'tem-roteiro') { res.status(409).json({ error: 'Esta viagem tem roteiro. Exclua o roteiro primeiro.' }); return }
    res.json({ ok: true })
  } catch (err) {
    log.error('erro ao remover viagem', err, { phone, step: 'app-viagens' })
    res.status(500).json({ error: 'Não consegui remover agora' })
  }
})

// Foto de uma viagem que já aconteceu (corpo = a imagem). Vai direto para o álbum daquela viagem:
// não passa pela conversa, não vira story e não entra no mural.
router.post(
  '/api/app/viagens/foto',
  clientAuthMiddleware,
  limiteDeArquivos(),
  express.raw({ type: 'image/*', limit: '15mb' }),
  async (req: Request, res: Response) => {
    const phone = (req as any).clientPhone as string
    const foto = req.body
    if (!Buffer.isBuffer(foto) || foto.length < 500) { res.status(400).json({ error: 'Foto vazia' }); return }
    const mimeType = String(req.headers['content-type'] || 'image/jpeg').split(';')[0]
    try {
      const v = await viagemDaPessoa(phone, Number(req.query.viagem))
      if (!v) { res.status(404).json({ error: 'Viagem não encontrada' }); return }
      if (!v.ja_aconteceu) { res.status(409).json({ error: 'Nesta viagem as fotos entram pelo álbum, durante a viagem.' }); return }
      // Mesma regra do álbum: guardar fotos é recurso da Guia
      const conv = await getOrCreateConversation(phone)
      if (!conv.hasCompanion) { res.status(403).json({ error: MENSAGEM_BLOQUEIO.sem_guia, motivo: 'sem_guia' }); return }
      if (!podeHoje('foto-viagem', phone, 80)) { res.status(429).json({ error: 'Você chegou ao limite de fotos de hoje. Amanhã libera de novo.' }); return }
      // A data na marca d'água é a da foto (lida pelo app), se cair dentro da viagem; senão, a foto sai sem data
      const data = typeof req.query.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.data) ? req.query.data : ''
      const chegada = v.chegada.toISOString().slice(0, 10), saida = v.saida.toISOString().slice(0, 10)
      const marca = data && data >= chegada && data <= saida ? `${data.slice(8, 10)}/${data.slice(5, 7)}/${data.slice(0, 4)}` : null
      const { photoUrl } = await saveCustomerPhotoBuffer(conv.phone, foto, mimeType, undefined, marca)
      await ligarFotoAViagem(conv.phone, v.id, photoUrl)
      res.json({ ok: true, photoUrl })
    } catch (err) {
      log.error('erro ao salvar foto de viagem passada', err, { phone, step: 'app-viagens-foto' })
      res.status(500).json({ error: 'Erro ao salvar a foto' })
    }
  },
)

// Datas de nascimento recusadas por idade nas últimas 24 h, por referência anônima da conta (não guarda o telefone)
const tentativasDeIdade = new Map<string, number[]>()
// Conta que ainda não pode usar roteiros e compras: sem aceite dos termos, ou menor de 18 anos (RA-CAD).
// Devolve a mensagem para a pessoa, ou null se está tudo certo.
const idadeEm = (nasc: string) => { const h = new Date(); const n = new Date(`${nasc}T12:00:00Z`); let i = h.getUTCFullYear() - n.getUTCFullYear(); if (h.getUTCMonth() < n.getUTCMonth() || (h.getUTCMonth() === n.getUTCMonth() && h.getUTCDate() < n.getUTCDate())) i--; return i }
export async function barreiraDeConta(phone: string): Promise<string | null> {
  if (config.revisor.phone && phone === config.revisor.phone) return null
  const [aceites, cadastro] = await Promise.all([consentimentos(phone), lerCadastro(phone)])
  if (!aceites.termos?.aceito) return 'Para continuar, aceite os termos de uso no cadastro do app.'
  if (cadastro.nascimento && idadeEm(cadastro.nascimento) < 18) return 'Conta de menor de 18 anos: roteiros e compras ficam liberados com o cadastro de um responsável.'
  return null
}

// ─── POST /api/app/roteiros/criar ────────────────────────────────────────────
// Tela "Criar roteiro": gera um roteiro a partir do formulário. A geração roda
// em segundo plano; o app acompanha pela lista de roteiros.
router.post('/api/app/roteiros/criar', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const b = req.body ?? {}
  const data = /^\d{4}-\d{2}-\d{2}$/
  const hora = /^\d{2}:\d{2}$/
  if (typeof b.destino !== 'string' || b.destino.trim().length < 2 || !data.test(b.chegada) || !data.test(b.saida) || b.saida < b.chegada) {
    res.status(400).json({ error: 'Confira destino e datas' }); return
  }
  // Data no passado (com 1 dia de folga para fusos a oeste de Brasília): recusa aqui, senão o app ficaria esperando um roteiro que não vem
  const ontem = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
  if (b.chegada < ontem) { res.status(400).json({ error: 'A data de chegada já passou. Escolha uma data a partir de hoje.' }); return }
  // Datas absurdas: mais de 2 anos à frente, ou voltar antes de chegar no mesmo dia
  const limiteFuturo = new Date(Date.now() + 730 * 86400000).toISOString().slice(0, 10)
  if (b.chegada > limiteFuturo) { res.status(400).json({ error: 'A data está longe demais. Escolha uma viagem nos próximos 2 anos.' }); return }
  if (b.chegada === b.saida && hora.test(b.horaChegada) && hora.test(b.horaVolta) && b.horaVolta <= b.horaChegada) { res.status(400).json({ error: 'No mesmo dia, a hora da volta precisa ser depois da hora da chegada.' }); return }
  // RA-ROT-29 (viagem a trabalho): "motivo: negocios" com o horário de trabalho e os dias sem trabalho. São campos
  // opcionais: sem eles (versões antigas do app, viagem de lazer) ou fora do formato esperado, o pedido segue como sempre.
  // Só é recusado o horário que a pessoa informou e não serve (hora inválida, ou terminar antes de começar).
  const trabalho = lerTrabalhoDoPedido(b.motivo, b.trabalho, b.chegada, b.saida)
  if (trabalho === 'invalido') { res.status(400).json({ error: 'Confira o horário de trabalho: a hora de terminar precisa ser depois da hora de começar.' }); return }
  // Termos aceitos e maioridade valem no servidor, não só na tela (uma falha de carregamento do perfil deixava passar)
  const barreira = await barreiraDeConta(phone)
  if (barreira) { res.status(403).json({ error: barreira }); return }
  // O destino precisa existir no mapa ("asdfgh" gerava uma viagem fantasma que não abria). Falha de rede não barra.
  // Endereço no lugar da cidade (rua, hotel, CEP): a Sol acha a cidade e usa o que foi escrito como hospedagem.
  // (Em 20/12 isso recusou duas vezes o primeiro roteiro de uma cliente, que desistiu do app.)
  const resolvido = await resolverDestinoDoPedido(b.destino)
  // RA-ROT-15: o app abre a tela de "destino sem dados" (com um destino para usar no lugar); nada é descontado
  if (!resolvido) { res.status(400).json({ error: 'Não encontrei esse destino. Aqui vai só a cidade (ex.: "Maceió - AL"). O endereço de onde você vai ficar vai no campo da hospedagem.', motivo: 'destino_sem_dados' }); return }
  const destinoDoPedido = resolvido.destino
  const hospedagemDoDestino = resolvido.hospedagem
  if (destinoDoPedido !== b.destino.trim()) log.info('roteiro pelo app: destino veio como endereço', { phone, step: 'app-criar-roteiro', data: { cidade: destinoDoPedido, virouHospedagem: !!hospedagemDoDestino } })
  // Duração máxima: 5 dias sem a Guia, 7 com a Guia (RA-ROT-24)
  const conv = await getOrCreateConversation(phone)
  const maxDias = conv.hasCompanion ? config.regras.maxDiasComGuia : config.regras.maxDiasSemGuia
  const dias = diasDaViagem(b.chegada, b.saida) // sair hoje e voltar amanhã = 1 dia
  if (dias > maxDias) {
    res.status(400).json({ error: conv.hasCompanion ? `Com a Guia, o roteiro pode ter até ${maxDias} dias` : `Sem a Guia, o roteiro pode ter até ${maxDias} dias. Com a Guia, até 7.` }); return
  }
  // RA-ROT-02: sem a Guia, dias além do grátis são pagos. O app mostra o valor e abre o pagamento.
  const preco = await precoDoRoteiro(phone, dias)
  if (preco.diasPagos > 0) {
    res.status(402).json({ error: 'Pagamento necessário', pagamento: { tipo: 'roteiro', dias, diasPagos: preco.diasPagos, valorCentavos: preco.valorCentavos, temGratis: preco.temGratis, cotaDaGuia: preco.cotaDaGuia ?? null, usaCredito: !!preco.usaCredito } }); return
  }
  if (!estaDesbloqueado(phone) && excedeu('criar-roteiro', phone, 3, 600_000)) { res.status(429).json({ error: 'Espere alguns minutos antes de pedir outro roteiro.' }); return }
  // V2 (RPU-03): "Usar este roteiro" leva as paradas do roteiro público; a conferência é refeita para as datas novas
  // O roteiro-modelo só vale se o pedido for para o mesmo destino dele (quem troca o destino começa do zero)
  const modelo = veV2(phone) && typeof b.modelo === 'string' ? await paradasDoModelo(b.modelo, destinoDoPedido).catch(() => []) : []
  // V2 (IMP-03): lugares importados de um link ou vídeo e confirmados pela pessoa entram como lugares desejados;
  // a Sol organiza e confere cada um para as datas do pedido. Conta na cota como qualquer roteiro (RA-IMP-06).
  const importacao = veV2(phone) ? lugaresConfirmados(b.importacao) : null
  const pedido: PedidoRoteiroApp = {
    destino: cortar(destinoDoPedido, 80),
    chegada: b.chegada,
    saida: b.saida,
    horaChegada: hora.test(b.horaChegada) ? b.horaChegada : undefined,
    horaVolta: hora.test(b.horaVolta) ? b.horaVolta : undefined,
    quemVai: ['sozinho', 'casal', 'família'].includes(b.quemVai) ? b.quemVai : 'sozinho',
    adultos: Number.isInteger(b.adultos) ? Math.min(Math.max(b.adultos, 1), 6) : undefined,
    criancas: Number.isInteger(b.criancas) ? Math.min(Math.max(b.criancas, 0), 6) : undefined,
    pet: b.pet && typeof b.pet.tipo === 'string' && typeof b.pet.porte === 'string'
      ? { tipo: cortar(b.pet.tipo, 20), porte: cortar(b.pet.porte, 20) }
      : undefined,
    tipos: Array.isArray(b.tipos) ? b.tipos.filter((t: unknown) => typeof t === 'string').slice(0, 3).map((t: string) => cortar(t, 40)) : [],
    custos: ['econômico', 'melhor custo-benefício', 'conforto'].includes(b.custos) ? b.custos : 'melhor custo-benefício',
    hospedagem: typeof b.hospedagem === 'string' && b.hospedagem.trim() ? cortar(b.hospedagem.trim(), 120) : hospedagemDoDestino,
    origem: typeof b.origem === 'string' && b.origem.trim() ? cortar(b.origem.trim(), 80) : undefined,
    transporte: (['aviao', 'carro', 'onibus', 'carona', 'local'] as const).find(t => t === b.transporte),
    partida: b.partida && Number.isFinite(Number(b.partida.lat)) && Number.isFinite(Number(b.partida.lng)) && Math.abs(Number(b.partida.lat)) <= 90 && Math.abs(Number(b.partida.lng)) <= 180
      ? { lat: Number(b.partida.lat), lng: Number(b.partida.lng) } : undefined,
    paradasDoModelo: importacao ? importacao.lugares : modelo.length ? modelo : undefined,
    importadoDe: importacao?.origem,
    ...(trabalho ? { motivo: 'negocios', trabalho: { inicio: trabalho.inicio, fim: trabalho.fim, diasLivres: trabalho.diasLivres } } : {}),
  }
  try {
    const antes = (await listItineraries(phone)).length
    const reply = await criarRoteiroPeloApp(phone, pedido)
    res.json({ reply, roteirosAntes: antes })
  } catch (err) {
    log.error('erro ao criar roteiro pelo app', err, { phone, step: 'app-criar-roteiro' })
    res.status(500).json({ error: 'Não consegui pedir o roteiro agora' })
  }
})

// ─── POST /api/app/traduzir ──────────────────────────────────────────────────
router.post('/api/app/traduzir', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const { texto, para, de } = req.body ?? {}
  if (typeof texto !== 'string' || !texto.trim() || texto.length > 2000) { res.status(400).json({ error: 'Texto vazio ou longo demais' }); return }
  if (typeof para !== 'string' || !IDIOMAS[para]) { res.status(400).json({ error: 'Idioma não suportado' }); return }
  // RA-TRA-01: o tradutor é recurso da Guia. A regra vale aqui, não só na tela do app.
  if (!(await getOrCreateConversation(phone)).hasCompanion) { res.status(403).json({ error: 'O tradutor é um recurso da Guia.', motivo: 'sem_guia' }); return }
  if (!podeHoje('traduzir', phone, config.regras.tradutorMensagensDia)) { res.status(429).json({ error: `Limite de ${config.regras.tradutorMensagensDia} traduções por dia. Amanhã libera de novo.` }); return }
  try {
    res.json(await traduzir(texto.trim(), para, typeof de === 'string' ? de : undefined))
  } catch (err) {
    log.error('erro ao traduzir', err, { phone, step: 'app-traduzir' })
    res.status(500).json({ error: 'Não consegui traduzir agora' })
  }
})

// ─── POST /api/app/transcrever ───────────────────────────────────────────────
// Só transcreve (tradutor e "falar o pedido"); não manda nada para a Sol
router.post(
  '/api/app/transcrever',
  clientAuthMiddleware,
  limiteDeArquivos(),
  express.raw({ type: ['audio/*', 'video/webm', 'video/mp4', 'application/octet-stream'], limit: '15mb' }),
  async (req: Request, res: Response) => {
    const phone = (req as any).clientPhone as string
    const audio = req.body
    if (!Buffer.isBuffer(audio) || audio.length < 500) { res.status(400).json({ error: 'Áudio vazio' }); return }
    const mimeType = String(req.headers['content-type'] || 'audio/webm').split(';')[0]
    if (!podeHoje('transcrever', phone, 80)) { res.status(429).json({ error: 'Limite de áudios por hoje. Escreva o texto, por favor.' }); return }
    try {
      res.json({ texto: (await transcribeAudio(audio, mimeType)).trim() })
    } catch (err) {
      log.error('erro ao transcrever', err, { phone, step: 'app-transcrever' })
      res.status(500).json({ error: 'Não consegui entender o áudio' })
    }
  },
)

// ─── GET /api/app/sugestoes ──────────────────────────────────────────────────
// "Para onde ir": destinos recomendados para a pessoa, perto de onde ela está
// (?lat=&lng=), da cidade informada (?cidade=) ou da última viagem.
router.get('/api/app/sugestoes', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const lat = Number(req.query.lat)
  const lng = Number(req.query.lng)
  // Cada cidade nova custa uma chamada à IA com busca: teto por pessoa e por dia
  if (!podeHoje('sugestoes', phone, 30)) { res.status(429).json({ error: 'Sugestões indisponíveis agora' }); return }
  try {
    let base: string | null = null
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) base = await cidadeDaPosicao(lat, lng)
    if (!base && typeof req.query.cidade === 'string' && req.query.cidade.trim()) base = cortar(req.query.cidade.trim(), 80)
    if (!base) base = (await getOrCreateConversation(phone)).destination || 'João Pessoa - PB'
    res.json({ base, sugestoes: await recomendarDestinos(phone, base) })
  } catch (err) {
    log.error('erro nas sugestões de destino', err, { phone, step: 'app-sugestoes' })
    res.status(503).json({ error: 'Sugestões indisponíveis agora' })
  }
})

// ─── GET /api/app/foto-local ─────────────────────────────────────────────────
// Foto de um local do roteiro (Google Maps). 204 quando não há foto ou está desligado.
router.get('/api/app/foto-local', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const local = typeof req.query.local === 'string' ? cortar(req.query.local.trim(), 120) : ''
  const cidade = typeof req.query.cidade === 'string' ? cortar(req.query.cidade.trim(), 80) : ''
  const lat = Number(req.query.lat)
  const lng = Number(req.query.lng)
  const perto = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0) ? { lat, lng } : null
  if (local.length < 3 || !fotosLigadas()) { res.status(204).end(); return }
  try {
    const foto = await fotoDoLocal(phone, local, cidade, perto)
    if (!foto) { res.status(204).end(); return }
    res.set('Cache-Control', 'private, no-store').json(foto)
  } catch (err) {
    log.warn('foto do local falhou', { phone, step: 'foto-local', data: { error: (err as Error).message, status: (err as any)?.response?.status } })
    res.status(204).end()
  }
})

// ─── POST /api/app/cadastro ──────────────────────────────────────────────────
// Etapas do cadastro (RA-CAD-04/05): nome confirmado, data de nascimento e fim
router.post('/api/app/cadastro', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const { nome, nascimento, concluir, gostos, viagem, lugaresDesejados, convite } = req.body ?? {}
  if (nascimento !== undefined && (typeof nascimento !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(nascimento) || nascimento > new Date().toISOString().slice(0, 10) || nascimento < '1900-01-01')) {
    res.status(400).json({ error: 'Data de nascimento inválida' }); return
  }
  // Menor de 13 anos (LGPD art. 14, TODO-469): o cadastro não conclui, a conta é apagada na hora e nada dela fica
  // guardado. Para não virar tentativa e erro com outras datas: no máximo 3 datas por número em 24 horas.
  if (nascimento !== undefined && !(config.revisor.phone && phone === config.revisor.phone)) {
    const ref = referenciaDaConta(phone)
    const agora = Date.now()
    const anteriores = (tentativasDeIdade.get(ref) ?? []).filter(t => agora - t < 24 * 3600_000)
    if (anteriores.length >= 3) { res.status(429).json({ error: 'Muitas tentativas com datas diferentes. Tente de novo amanhã ou fale com o suporte da Sol.', bloqueioIdade: true }); return }
    if (idadeEm(nascimento) < 13) {
      tentativasDeIdade.set(ref, [...anteriores, agora])
      await excluirConta(phone).catch(err => log.error('erro ao apagar conta de menor de 13 anos', err, { step: 'app-cadastro' }))
      log.warn('cadastro recusado: menor de 13 anos (conta apagada, nada guardado)', { step: 'app-cadastro' })
      res.status(403).json({ error: 'Você ainda não pode usar a Sol. Quando puder, a gente te espera por aqui.', bloqueioIdade: true })
      return
    }
    // Trocar a data depois de uma recusa também conta como tentativa
    if (anteriores.length) tentativasDeIdade.set(ref, [...anteriores, agora])
  }
  // Quem informou uma data de menor de idade não troca a data sozinho (a tela restrita deixava refazer o
  // cadastro com outro ano e virar conta completa): a correção passa pelo suporte
  if (nascimento !== undefined) {
    const atual = (await lerCadastro(phone)).nascimento
    if (atual && atual !== nascimento && idadeEm(atual) < 18) { res.status(409).json({ error: 'A data de nascimento já foi informada. Se estiver errada, fale com o suporte da Sol para corrigir.' }); return }
  }
  // Onboarding: gostos (tipos de passeio), viagem em mente e lugares que quer conhecer
  const textos = (v: unknown, max: number, tam: number) =>
    Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map(t => cortar(t.trim(), tam)).slice(0, max) : undefined
  const data = /^\d{4}-\d{2}-\d{2}$/
  let viagemLimpa: { destino: string; chegada?: string; saida?: string } | null | undefined
  if (viagem === null) viagemLimpa = null
  else if (viagem && typeof viagem === 'object' && typeof viagem.destino === 'string' && viagem.destino.trim()) {
    viagemLimpa = {
      destino: cortar(viagem.destino.trim(), 80),
      chegada: data.test(viagem.chegada) ? viagem.chegada : undefined,
      saida: data.test(viagem.saida) ? viagem.saida : undefined,
    }
  }
  const gostosLimpos = textos(gostos, 6, 40)
  try {
    // Os gostos viram o perfil do turista usado pela Sol nos roteiros (se ainda não houver um)
    if (gostosLimpos?.length) {
      const conv = await getOrCreateConversation(phone)
      if (!conv.touristProfile) await updateConversation(phone, { touristProfile: `foco em ${gostosLimpos.join(', ')}` })
    }
    if (typeof nome === 'string' && nome.trim().length >= 2) { await getOrCreateConversation(phone); await updateConversation(phone, { name: cortar(nome.trim(), 60) }) }
    // Menor de 18 não conclui o cadastro (conta restrita, RA-MEN-01): fica só com SOS e telefones úteis
    if (concluir === true) {
      const nasc = typeof nascimento === 'string' ? nascimento : (await lerCadastro(phone)).nascimento
      if (nasc) {
        const n = new Date(`${nasc}T12:00:00Z`); const hoje = new Date()
        let idade = hoje.getUTCFullYear() - n.getUTCFullYear()
        if (hoje.getUTCMonth() < n.getUTCMonth() || (hoje.getUTCMonth() === n.getUTCMonth() && hoje.getUTCDate() < n.getUTCDate())) idade--
        if (idade < 18) {
          await salvarCadastro(phone, { nascimento, concluir: false })
          res.status(403).json({ error: 'Conta restrita: o cadastro de menor de 18 anos precisa do responsável', cadastro: await lerCadastro(phone) }); return
        }
      }
    }
    const jaConcluido = concluir === true ? !!(await lerCadastro(phone)).concluidoEm : true
    await salvarCadastro(phone, { nascimento, concluir: concluir === true, gostos: gostosLimpos, viagem: viagemLimpa, lugaresDesejados: textos(lugaresDesejados, 15, 60) })
    // Cadastro concluído com um convite guardado pelo app: liga a quem convidou (RA-IND-02)
    if (concluir === true && typeof convite === 'string' && convite) {
      await vincularConvite(phone, convite).catch(err => log.error('erro ao vincular convite', err, { phone, step: 'indicacao' }))
    }
    // Cadastro de quem chegou por um link privado de roteiro: o dono vê o número em "Meus roteiros" (RPU-05.9)
    if (concluir === true && !jaConcluido && typeof req.body?.viaLink === 'string' && !excedeu('rpu-p-cadastro', phone, 1, 30 * 86_400_000)) void contarCadastroPrivado(req.body.viaLink.slice(0, 30), phone)
    res.json({ ok: true, cadastro: await lerCadastro(phone) })
  } catch (err) {
    log.error('erro ao salvar cadastro', err, { phone, step: 'app-cadastro' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

// ─── Exclusão de conta (RA-EXC-01 a 12) ───────────────────────────────────────
// O pedido vem do app (logado) ou da página pública /sol/excluir-conta (com o código do WhatsApp).
// Fica 7 dias em espera; entrar na conta cancela; a conta é apagada em até 15 dias desde o pedido.
// (POST, e não DELETE: a reescrita da Vercel e o Traefik tratam POST sem surpresas.)
const resumoDaExclusao = async (phone: string) => {
  const conv = await prisma.conversation.findUnique({ where: { phone }, select: { hasCompanion: true } })
  const guia = conv ? await estadoDaGuia(phone, conv.hasCompanion) : null
  return { temConta: !!conv, acessoPago: !!guia?.ativa && !(guia.liberadaAte && !guia.ate), acessoPagoAte: guia?.ate ?? null, esperaDias: ESPERA_DIAS, prazoDias: PRAZO_DIAS }
}

router.get('/api/app/conta/exclusao', clientAuthMiddleware, async (req: Request, res: Response) => {
  try { res.json(await resumoDaExclusao((req as any).clientPhone as string)) }
  catch (err) { log.error('erro no resumo da exclusão', err, { step: 'excluir-conta' }); res.status(500).json({ error: 'Erro interno' }) }
})

router.post('/api/app/conta/excluir', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  if (req.body?.confirmo !== true) { res.status(400).json({ error: 'Confirmação obrigatória' }); return }
  if (excedeu('excluir-conta', phone, 5, 3600_000)) { res.status(429).json({ error: 'Espere um pouco e tente de novo.' }); return }
  try {
    res.json({ ok: true, pedido: await pedirExclusao(phone, 'app') })
  } catch (err) {
    log.error('erro ao registrar o pedido de exclusão', err, { phone, step: 'excluir-conta' })
    res.status(500).json({ error: 'O pedido NÃO foi registrado. Tente de novo em instantes.' })
  }
})

// Página pública: 1) cria o pedido e devolve a mensagem pronta para a pessoa mandar à Sol no WhatsApp
// (é ela que começa a conversa, então o código sempre chega e o número fica provado);
router.post('/api/app/publico/exclusao/pedido', limitar('exclusao-pedido-ip', 20, 3600_000), (_req: Request, res: Response) => {
  if (!config.whatsappNumber) { res.status(503).json({ error: 'Número da Sol não configurado' }); return }
  const pedido = criarPedido('excluir')
  if (!pedido) { res.status(503).json({ error: 'Muitos pedidos agora. Tente de novo em um minuto.' }); return }
  res.json({ pedido, whatsapp: config.whatsappNumber, texto: textoDoPedido(pedido, 'excluir') })
})

// 2) confere o código que a Sol respondeu e mostra o resumo (o que tem de acesso pago);
router.post('/api/app/publico/exclusao/validar', limitar('exclusao-validar-ip', 30, 600_000), async (req: Request, res: Response) => {
  const { pedido, codigo } = req.body ?? {}
  if (typeof pedido !== 'string' || typeof codigo !== 'string' || pedido.length > 12 || codigo.length > 12) { res.status(400).json({ error: 'Informe o código de 6 dígitos.' }); return }
  try {
    if (!pedidoExiste(pedido) || finalidadeDoPedido(pedido) !== 'excluir') { res.status(401).json({ error: 'Este pedido expirou. Comece de novo.', motivo: 'expirou' }); return }
    const phone = telefoneDoPedido(pedido)
    if (!phone) { res.status(409).json({ error: 'A Sol ainda não recebeu a sua mensagem no WhatsApp. Envie a mensagem e espere o código chegar.', motivo: 'aguardando' }); return }
    const resultado = conferirCodigoDetalhado(phone, codigo)
    if (resultado !== 'ok') {
      log.warn(`exclusão pela página: código não conferiu (${resultado})`, { phone, step: 'excluir-conta' })
      res.status(401).json({ error: resultado === 'bloqueado' ? MENSAGEM_BLOQUEIO_CODIGO(phone) : 'Código incorreto ou vencido. Confira o código que a Sol mandou.', motivo: resultado })
      return
    }
    const token = jwt.sign({ phone, uso: 'exclusao' }, JWT_SECRET, { expiresIn: '20m' })
    res.json({ token, ...(await resumoDaExclusao(phone)) })
  } catch (err) {
    log.error('erro ao validar o código da exclusão', err, { step: 'excluir-conta' })
    res.status(500).json({ error: 'Não consegui conferir agora. Tente de novo.' })
  }
})

// 3) registra o pedido.
router.post('/api/app/publico/exclusao/confirmar', limitar('exclusao-confirmar-ip', 20, 3600_000), async (req: Request, res: Response) => {
  let phone: string
  try {
    const p = jwt.verify(String(req.body?.token ?? ''), JWT_SECRET, { algorithms: ['HS256'] }) as { phone: string; uso?: string }
    if (p.uso !== 'exclusao') throw new Error('uso')
    phone = p.phone
  } catch { res.status(401).json({ error: 'A confirmação expirou. Comece de novo.' }); return }
  try {
    const conv = await prisma.conversation.findUnique({ where: { phone }, select: { id: true } })
    // Sem conta: nada a apagar. Quem recebe esta resposta provou que é dono do número.
    if (!conv) { res.json({ ok: true, temConta: false }); return }
    res.json({ ok: true, temConta: true, pedido: await pedirExclusao(phone, 'site') })
  } catch (err) {
    log.error('erro ao registrar o pedido de exclusão (página)', err, { phone, step: 'excluir-conta' })
    res.status(500).json({ error: 'O pedido NÃO foi registrado. Tente de novo em instantes.' })
  }
})

// ─── Pagamentos (AbacatePay v2) ──────────────────────────────────────────────
// Cria a compra e já devolve o Pix (QR Code e copia e cola) para pagar na própria tela.
const PEDIDO_CAMPOS = ['destino', 'chegada', 'saida', 'horaChegada', 'horaVolta', 'quemVai', 'adultos', 'criancas', 'pet', 'tipos', 'custos', 'hospedagem', 'origem', 'transporte', 'partida', 'motivo', 'trabalho']
const visao = (p: any) => ({
  ref: p.ref, tipo: p.tipo, dias: p.dias, valorCentavos: p.valor_centavos, status: p.status,
  brCode: p.status === 'pago' ? null : p.br_code, qr: p.status === 'pago' ? null : p.qr_base64,
  expiraEm: p.expira_em?.toISOString() ?? null, cartaoUrl: null, // sem cartão (D-554)
})

router.get('/api/app/precos', clientAuthMiddleware, (_req: Request, res: Response) => {
  res.json({ roteiroDia: precoUnitario('roteiro'), guiaDia: precoUnitario('guia_dia'), guiaMes: precoUnitario('guia_mes') })
})

router.post('/api/app/pagamento', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const b = req.body ?? {}
  const tipo = b.tipo as TipoCompra
  if (!['roteiro', 'guia_dia', 'guia_mes'].includes(tipo)) { res.status(400).json({ error: 'Tipo de compra inválido' }); return }
  // Nos apps baixados da loja não há Pix nem cartão por fora da loja (D-403)
  if (appDeLojaDoPedido(req)) { res.status(403).json({ error: 'A compra não está disponível neste app.' }); return }
  if (excedeu('pagamento', phone, 8, 600_000)) { res.status(429).json({ error: 'Muitas tentativas. Espere um pouco.' }); return }
  { const barreira = await barreiraDeConta(phone); if (barreira) { res.status(403).json({ error: barreira }); return } }
  try {
    let dias = 1
    let pedido: unknown
    if (tipo === 'guia_dia') {
      dias = Number(b.dias)
      if (!Number.isInteger(dias) || dias < 1 || dias > 7) { res.status(400).json({ error: 'Escolha de 1 a 7 dias' }); return }
    }
    if (tipo === 'roteiro') {
      const r = b.pedido ?? {}
      const data = /^\d{4}-\d{2}-\d{2}$/
      if (typeof r.destino !== 'string' || r.destino.trim().length < 2 || !data.test(r.chegada) || !data.test(r.saida) || r.saida < r.chegada) { res.status(400).json({ error: 'Confira destino e datas' }); return }
      const total = diasDaViagem(r.chegada, r.saida)
      const maxDias = (await getOrCreateConversation(phone)).hasCompanion ? config.regras.maxDiasComGuia : config.regras.maxDiasSemGuia
      if (total > maxDias) { res.status(400).json({ error: `O roteiro pode ter até ${maxDias} dias` }); return }
      const preco = await precoDoRoteiro(phone, total)
      if (preco.diasPagos < 1) { res.status(400).json({ error: 'Este roteiro não precisa de pagamento' }); return }
      dias = preco.diasPagos
      pedido = { app: Object.fromEntries(PEDIDO_CAMPOS.filter(k => r[k] !== undefined && r[k] !== null).map(k => [k, r[k]])) }
    }
    const compra = await criarCompra(phone, tipo, dias, 'app', pedido)
    res.json(visao(await gerarPix(compra.ref)))
  } catch (err) {
    log.error('erro ao criar pagamento', err, { phone, step: 'pagamento' })
    res.status(502).json({ error: 'Não consegui gerar o pagamento agora. Tente de novo em instantes.' })
  }
})

// Situação do pagamento (o app consulta a cada poucos segundos). Se o aviso da AbacatePay
// atrasar, confere direto lá e libera.
router.get('/api/app/pagamento/:ref', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    let p = await lerPagamento(String(req.params.ref))
    if (!p || p.phone !== phone) { res.status(404).json({ error: 'Pagamento não encontrado' }); return }
    if (p.status === 'pendente' && !excedeu(`conferir:${p.ref}`, phone, 1, 12_000) && await conferirNaAbacate(p)) {
      await confirmarPagamento(p.ref, 'consulta')
      p = (await lerPagamento(p.ref))!
    }
    res.json(visao(p))
  } catch (err) {
    log.error('erro ao consultar pagamento', err, { phone, step: 'pagamento' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

// Novo QR Code (o anterior venceu). "cartao" ficou só para apps antigos: responde que o pagamento é pelo Pix (D-554)
router.post('/api/app/pagamento/:ref/:acao', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const p = await lerPagamento(String(req.params.ref))
    if (!p || p.phone !== phone) { res.status(404).json({ error: 'Pagamento não encontrado' }); return }
    if (p.status === 'pago') { res.json(visao(p)); return }
    if (req.params.acao === 'pix') { res.json(visao(await gerarPix(p.ref))); return }
    if (req.params.acao === 'cartao') {
      const url = await gerarCheckout(p.ref, true)
      // Cartão digitado não entra no lançamento (D-554): o app novo nem mostra o botão; o antigo recebe este aviso
      if (!url) { res.status(409).json({ error: 'Por enquanto o pagamento é só pelo Pix.' }); return }
      res.json(visao((await lerPagamento(p.ref))!)); return
    }
    res.status(400).json({ error: 'Ação inválida' })
  } catch (err) {
    log.error('erro na ação do pagamento', err, { phone, step: 'pagamento' })
    res.status(502).json({ error: 'Não consegui gerar o pagamento agora. Tente de novo em instantes.' })
  }
})

// ─── Indicação de amigos (RA-IND) ────────────────────────────────────────────
router.get('/api/app/indicacao', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    res.json(await resumoIndicacao(phone))
  } catch (err) {
    log.error('erro no resumo de indicação', err, { phone, step: 'indicacao' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

router.post('/api/app/indicacao/resgatar', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const r = await resgatarDiasGuia(phone, Number(req.body?.dias))
    if (!r.ok) { res.status(400).json({ error: r.erro }); return }
    res.json(r)
  } catch (err) {
    log.error('erro ao resgatar dias de Guia', err, { phone, step: 'indicacao' })
    res.status(500).json({ error: 'Não consegui usar o crédito agora' })
  }
})

// ─── POST /api/app/consentimento ─────────────────────────────────────────────
// Aceite dos termos, do SOS e da localização durante a viagem (cada mudança é
// uma linha nova; o mais recente vale)
router.post('/api/app/consentimento', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const { tipo, versao, aceito } = req.body ?? {}
  if (!TIPOS_CONSENTIMENTO.includes(tipo) || typeof versao !== 'string' || !versao.trim() || typeof aceito !== 'boolean') {
    res.status(400).json({ error: 'Consentimento inválido' }); return
  }
  try {
    await registrarConsentimento(phone, tipo as TipoConsentimento, cortar(versao.trim(), 40), aceito)
    res.json({ ok: true, consentimentos: await consentimentos(phone) })
  } catch (err) {
    log.error('erro ao registrar consentimento', err, { phone, step: 'app-consentimento' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

// ─── Equipe: desbloquear recursos ───────────────────────────────────────────
// Botão das contas de administração: ligado = tudo sem limite e sem pagamento, mais os recursos da V2;
// desligado = a conta volta a ser de usuário comum.
router.post('/api/app/equipe/desbloqueio', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  if (!ehAdmin(phone)) { res.status(403).json({ error: 'Sem permissão' }); return }
  if (typeof req.body?.ligado !== 'boolean') { res.status(400).json({ error: 'Informe ligado: true ou false' }); return }
  try {
    const r = await definirDesbloqueio(phone, req.body.ligado)
    res.json({ ok: true, ...r, v2: veV2(phone) })
  } catch (err) {
    log.error('erro ao mudar o modo da equipe', err, { phone, step: 'equipe' })
    res.status(500).json({ error: 'Não consegui mudar agora' })
  }
})

// ─── V2 · RPU: roteiro público compartilhável (só criador aprovado publica, RA-RPU-09) ───
export function exigirV2(req: Request, res: Response, next: NextFunction) {
  if (veV2((req as any).clientPhone as string)) { next(); return }
  res.status(403).json({ error: 'Este recurso ainda não está disponível para a sua conta.' })
}
router.post('/api/app/v2/roteiro/publicar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    // RA-RPU-01: só maior de idade com os termos aceitos publica
    const barreira = await barreiraDeConta(phone)
    if (barreira) { res.status(403).json({ error: barreira }); return }
    // RA-RPU-09 (D-420): roteiro público é só de criador aprovado. Quem não é criador envia o roteiro pelo link de sempre.
    if (!equipeDesbloqueada(phone) && !(await ehCriadorAprovado(phone))) { res.status(403).json({ error: 'Publicar o roteiro numa página aberta é para criadores aprovados. Peça para ser criador na área do criador.', motivo: 'criador' }); return }
    const r = typeof req.body?.itineraryId === 'string' ? await publicarRoteiro(phone, req.body.itineraryId, req.body?.parceriaPaga === true) : null
    if (!r) { res.status(404).json({ error: 'Roteiro não encontrado ou ainda não está pronto.' }); return }
    res.json({ ok: true, ...r })
  } catch (err) {
    log.error('erro ao publicar roteiro', err, { phone, step: 'v2-rpu' })
    res.status(500).json({ error: 'Não consegui publicar agora' })
  }
})
router.post('/api/app/v2/roteiro/despublicar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const ok = typeof req.body?.codigo === 'string' && await despublicarRoteiro(phone, req.body.codigo)
    if (!ok) { res.status(404).json({ error: 'Link não encontrado ou já despublicado.' }); return }
    res.json({ ok: true })
  } catch (err) {
    log.error('erro ao despublicar roteiro', err, { phone, step: 'v2-rpu' })
    res.status(500).json({ error: 'Não consegui despublicar agora' })
  }
})
router.get('/api/app/v2/roteiros-publicados', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    res.json({ publicados: await meusRoteirosPublicados((req as any).clientPhone as string) })
  } catch (err) {
    log.error('erro ao listar roteiros publicados', err, { step: 'v2-rpu' })
    res.status(500).json({ error: 'Erro interno' })
  }
})
// ─── V2 · RPU-05 (D-488): enviar o roteiro por link privado (conta comum) ───────────
router.get('/api/app/v2/roteiro/link-privado', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const id = typeof req.query.id === 'string' ? req.query.id.slice(0, 60) : ''
    const p = id ? await previaDoEnvio(phone, id) : null
    if (!p) { res.status(404).json({ error: 'Roteiro não encontrado ou ainda não está pronto.' }); return }
    res.json(p)
  } catch (err) { log.error('erro ao ler link privado', err, { phone, step: 'v2-rpu' }); res.status(500).json({ error: 'Erro interno' }) }
})
router.get('/api/app/v2/roteiros-links', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try { res.json({ links: await meusLinksPrivados((req as any).clientPhone as string) }) }
  catch (err) { log.error('erro ao listar links privados', err, { step: 'v2-rpu' }); res.status(500).json({ error: 'Erro interno' }) }
})
router.post('/api/app/v2/roteiro/link-privado', clientAuthMiddleware, exigirV2, limitar('rpu-link', 20, 3600_000), async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    // RPU-05.11: menor de idade não envia sem o responsável; termos aceitos como nas outras áreas
    const barreira = await barreiraDeConta(phone)
    if (barreira) { res.status(403).json({ error: barreira }); return }
    const link = typeof req.body?.itineraryId === 'string' ? await gerarLinkPrivado(phone, req.body.itineraryId.slice(0, 60)) : null
    if (link === 'vencido') { res.status(409).json({ error: 'Esta viagem terminou há mais de 3 dias. O link de envio vale até 3 dias depois do fim da viagem.', motivo: 'vencido' }); return }
    if (!link) { res.status(404).json({ error: 'Roteiro não encontrado ou ainda não está pronto.' }); return }
    res.json({ ok: true, link })
  } catch (err) { log.error('erro ao gerar link privado', err, { phone, step: 'v2-rpu' }); res.status(500).json({ error: 'Não consegui gerar o link agora' }) }
})
router.post('/api/app/v2/roteiro/link-privado/desativar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const ok = typeof req.body?.codigo === 'string' && await desativarLinkPrivado(phone, req.body.codigo.slice(0, 30))
    if (!ok) { res.status(404).json({ error: 'Link não encontrado ou já desativado.' }); return }
    res.json({ ok: true })
  } catch (err) { log.error('erro ao desativar link privado', err, { phone, step: 'v2-rpu' }); res.status(500).json({ error: 'Não consegui desativar agora' }) }
})
// ─── V2 · CRI: criadores e influencers ───────────
router.get('/api/app/v2/criador', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try { res.json(await painelDoCriador((req as any).clientPhone as string)) } catch (err) { log.error('erro no painel do criador', err, { step: 'v2-cri' }); res.status(500).json({ error: 'Erro interno' }) }
})
router.post('/api/app/v2/criador/pedir', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const barreira = await barreiraDeConta(phone) // criador é conta de maior de idade (RA-CRI-01)
    if (barreira) { res.status(403).json({ error: barreira }); return }
    const r = await pedirCriador(phone, req.body ?? {})
    if (!r.ok) { res.status(400).json({ error: r.motivo }); return }
    res.json({ ok: true })
  } catch (err) { log.error('erro no pedido de criador', err, { phone, step: 'v2-cri' }); res.status(500).json({ error: 'Não consegui enviar agora' }) }
})
router.post('/api/app/v2/criador/roteiro', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    const ok = await roteiroNaVitrine((req as any).clientPhone as string, String(req.body?.codigo || ''), { naVitrine: req.body?.naVitrine, parceriaPaga: req.body?.parceriaPaga })
    res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'Roteiro publicado não encontrado, ou você ainda não é criador aprovado.' })
  } catch (err) { log.error('erro ao pôr roteiro na vitrine', err, { step: 'v2-cri' }); res.status(500).json({ error: 'Erro interno' }) }
})
router.post('/api/app/v2/criador/produto', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    const r = await adicionarProduto((req as any).clientPhone as string, req.body ?? {})
    if (!r.ok) { res.status(400).json({ error: r.motivo }); return }
    res.json({ ok: true, id: r.id })
  } catch (err) { log.error('erro ao adicionar produto', err, { step: 'v2-cri' }); res.status(500).json({ error: 'Não consegui salvar agora' }) }
})
router.post('/api/app/v2/criador/produto/retirar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    const ok = await retirarProduto((req as any).clientPhone as string, Number(req.body?.id) || 0)
    res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'Produto não encontrado.' })
  } catch (err) { log.error('erro ao retirar produto', err, { step: 'v2-cri' }); res.status(500).json({ error: 'Erro interno' }) }
})
// Vitrine pública do criador. Quem está logado como menor de idade não recebe os links de produtos (RA-CRI-14).
router.get('/api/app/publico/criador/:slug', limitar('cri-abrir', 120, 60_000), async (req: Request, res: Response) => {
  try {
    let menor = false
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
    if (token) { try { const { phone } = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as { phone?: string }; if (phone) { const c = await lerCadastro(phone); menor = !!c.nascimento && idadeEm(c.nascimento) < 18 } } catch { /* visitante sem sessão válida */ } }
    const v = await vitrinePublica(String(req.params.slug || '').slice(0, 40), menor)
    if (!v) { res.status(404).json({ error: 'Página não encontrada' }); return }
    res.set('X-Robots-Tag', 'noindex, nofollow').json(v)
  } catch (err) { log.error('erro ao abrir vitrine', err, { step: 'v2-cri' }); res.status(500).json({ error: 'Erro interno' }) }
})
router.post('/api/app/publico/produto/:id/clique', limitar('cri-clique', 60, 3600_000), async (req: Request, res: Response) => {
  await contarClique(Number(req.params.id) || 0)
  res.json({ ok: true })
})

// ─── V2 · IMP: importar de vídeo ou link ─────────
const FALHA_AO_IMPORTAR: Record<string, { status: number; error: string }> = {
  link: { status: 400, error: 'Não reconheci esse link. Confira e cole de novo.' },
  origem: { status: 422, error: 'Ainda não lemos esse tipo de link.' },
  leitura: { status: 422, error: 'Não consegui abrir essa página. Ela pode exigir login ou estar fora do ar.' },
  video: { status: 422, error: 'Não consegui ler esse vídeo. Tente um vídeo menor, em MP4.' },
}
const limiteDeImportacao = (phone: string) => !estaDesbloqueado(phone) && excedeu('importar', phone, 10, 86400_000)
function responderLeitura(res: Response, r: Leitura) {
  if (!r.ok) { const f = FALHA_AO_IMPORTAR[r.motivo]; res.status(f.status).json({ error: f.error, motivo: r.motivo }); return }
  res.json(r)
}
router.post('/api/app/v2/importar/link', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  if (limiteDeImportacao(phone)) { res.status(429).json({ error: 'Você já importou 10 conteúdos hoje. Tente amanhã ou crie o roteiro do zero.', motivo: 'limite' }); return }
  try { responderLeitura(res, await lerLink(req.body?.link, phone)) }
  catch (err) { log.error('erro ao importar link', err, { phone, step: 'v2-imp' }); res.status(500).json({ error: 'Não consegui ler agora. Tente de novo em instantes.' }) }
})
router.post('/api/app/v2/importar/video', clientAuthMiddleware, exigirV2, limiteDeArquivos(),
  express.raw({ type: ['video/*', 'application/octet-stream'], limit: '40mb' }),
  async (req: Request, res: Response) => {
    const phone = (req as any).clientPhone as string
    if (!Buffer.isBuffer(req.body) || req.body.length < 2000) { res.status(400).json({ error: 'Vídeo vazio.', motivo: 'video' }); return }
    if (videoOcupado()) { res.status(429).json({ error: 'Estou lendo outro vídeo agora. Tente de novo em um minuto.', motivo: 'ocupado' }); return }
    if (limiteDeImportacao(phone)) { res.status(429).json({ error: 'Você já importou 10 conteúdos hoje. Tente amanhã ou crie o roteiro do zero.', motivo: 'limite' }); return }
    try { responderLeitura(res, await lerVideo(req.body, phone)) }
    catch (err) { log.error('erro ao importar vídeo', err, { phone, step: 'v2-imp' }); res.status(500).json({ error: 'Não consegui ler agora. Tente de novo em instantes.' }) }
  })
// "Não identificado": a pessoa corrige o nome ou a cidade e a Sol confere de novo (IMP-02)
router.post('/api/app/v2/importar/conferir', clientAuthMiddleware, exigirV2, limitar('importar-conferir', 40, 600_000, true), async (req: Request, res: Response) => {
  try {
    const nome = nomeDeLugar(req.body?.nome), cidade = nomeDeLugar(req.body?.cidade, 60)
    if (!nome) { res.status(400).json({ error: 'Escreva o nome do lugar.' }); return }
    res.json({ nome, cidade, identificado: await lugarIdentificado(nome, cidade) })
  } catch (err) { log.error('erro ao conferir lugar importado', err, { step: 'v2-imp' }); res.status(500).json({ error: 'Não consegui conferir agora' }) }
})

// ─── V2 · DIA: diário da viagem ───
router.get('/api/app/v2/diario', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    const d = await meuDiario((req as any).clientPhone as string, String(req.query.id || ''))
    if (!d) { res.status(404).json({ error: 'Roteiro não encontrado ou ainda não está pronto.' }); return }
    res.json(d)
  } catch (err) { log.error('erro ao montar o diário', err, { step: 'v2-dia' }); res.status(500).json({ error: 'Não consegui montar o diário agora' }) }
})
router.post('/api/app/v2/diario/salvar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    const ok = await salvarDiario((req as any).clientPhone as string, String(req.body?.itineraryId || ''), { notas: req.body?.notas, ocultas: req.body?.ocultas })
    if (!ok) { res.status(404).json({ error: 'Roteiro não encontrado.' }); return }
    res.json({ ok: true })
  } catch (err) { log.error('erro ao salvar o diário', err, { step: 'v2-dia' }); res.status(500).json({ error: 'Não consegui salvar agora' }) }
})
router.post('/api/app/v2/diario/publicar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const barreira = await barreiraDeConta(phone) // menor não publica diário (RA-DIA-03)
    if (barreira) { res.status(403).json({ error: barreira }); return }
    const r = await pedirPublicacao(phone, String(req.body?.itineraryId || ''))
    if (!r) { res.status(404).json({ error: 'Roteiro não encontrado.' }); return }
    res.json({ ok: true, ...r })
  } catch (err) { log.error('erro ao pedir a publicação do diário', err, { phone, step: 'v2-dia' }); res.status(500).json({ error: 'Não consegui publicar agora' }) }
})
router.post('/api/app/v2/diario/despublicar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    const ok = await despublicarDiario((req as any).clientPhone as string, String(req.body?.itineraryId || ''))
    res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'Diário não está publicado.' })
  } catch (err) { log.error('erro ao despublicar o diário', err, { step: 'v2-dia' }); res.status(500).json({ error: 'Não consegui despublicar agora' }) }
})
// ─── V2 · DIC: dicas dos viajantes por lugar ───
router.get('/api/app/v2/dicas', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const lugar = nomeDeLugar(req.query.lugar), cidade = nomeDeLugar(req.query.cidade, 80)
    if (!lugar || !cidade) { res.status(400).json({ error: 'Lugar não informado.' }); return }
    const [d, barreira, esteve] = await Promise.all([dicasDoLugar(phone, lugar, cidade), barreiraDeConta(phone), esteveNoLugar(phone, lugar)])
    // RA-DIC-05: menor lê e vota, não escreve; RA-DIC-04: só escreve quem esteve no lugar
    res.json({ ...d, limite: DICA_MAX, podeEscrever: !barreira && esteve, porque: barreira ? 'conta' : esteve ? null : 'nao-esteve' })
  } catch (err) { log.error('erro ao listar dicas', err, { step: 'v2-dic' }); res.status(500).json({ error: 'Não consegui carregar as dicas agora' }) }
})
router.post('/api/app/v2/dicas', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const barreira = await barreiraDeConta(phone) // dica é de maior de idade com os termos aceitos (RA-DIC-01)
    if (barreira) { res.status(403).json({ error: 'Dicas são escritas por contas de maiores de 18 anos, com o cadastro concluído.' }); return }
    const r = await escreverDica(phone, req.body ?? {})
    if (!r.ok) { res.status(400).json({ error: r.motivo }); return }
    res.json({ ok: true, estado: 'analise' })
  } catch (err) { log.error('erro ao gravar dica', err, { phone, step: 'v2-dic' }); res.status(500).json({ error: 'Não consegui enviar agora' }) }
})
router.post('/api/app/v2/dicas/apagar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    const ok = await apagarDica((req as any).clientPhone as string, Number(req.body?.id) || 0)
    res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'Dica não encontrada.' })
  } catch (err) { log.error('erro ao apagar dica', err, { step: 'v2-dic' }); res.status(500).json({ error: 'Não consegui apagar agora' }) }
})
router.post('/api/app/v2/dicas/util', clientAuthMiddleware, exigirV2, limitar('dica-util', 60, 600_000, true), async (req: Request, res: Response) => {
  try {
    const r = await votarUtil((req as any).clientPhone as string, Number(req.body?.id) || 0)
    if (!r) { res.status(404).json({ error: 'Dica não encontrada.' }); return }
    res.json({ ok: true, ...r })
  } catch (err) { log.error('erro ao votar em dica', err, { step: 'v2-dic' }); res.status(500).json({ error: 'Não consegui registrar agora' }) }
})
router.post('/api/app/v2/dicas/denunciar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  if (excedeu('reportar', phone, 10, 3600_000)) { res.status(429).json({ error: 'Muitas denúncias em pouco tempo. Tente de novo mais tarde.' }); return }
  try {
    const id = Number(req.body?.id) || 0
    const d = await ocultarDica(phone, id)
    if (!d) { res.status(404).json({ error: 'Dica não encontrada.' }); return }
    const numero = await criarReporte(phone, 'app', { alvo: 'dica', motivo: 'Dica ofensiva, enganosa ou com contato', detalhe: req.body?.detalhe, referencia: { texto: d.texto, dica: String(id), onde: `dica em ${d.lugar}, ${d.cidade}`.slice(0, 60) } })
    res.json({ ok: true, numero })
  } catch (err) { log.error('erro ao denunciar dica', err, { phone, step: 'v2-dic' }); res.status(500).json({ error: 'Não consegui enviar agora' }) }
})

// ─── V2 · GRU: roteiro em grupo (convite por link, sugestões com voto, presença) ───
const codigoDeGrupo = (v: unknown) => String(v ?? '').slice(0, 30)
function grupo(nome: string, acao: (phone: string, b: any) => Promise<{ ok: true; nova?: string } | { ok: false; status: number; motivo: string }>, opcoes: { conta?: boolean } = {}) {
  router.post(`/api/app/v2/grupo/${nome}`, clientAuthMiddleware, exigirV2, limitar(`grupo-${nome}`, 60, 600_000, true), async (req: Request, res: Response) => {
    const phone = (req as any).clientPhone as string
    try {
      // RA-GRU-01 e RA-GRU-07: quem edita ou vota tem conta de maior de idade com os termos aceitos
      if (opcoes.conta) { const barreira = await barreiraDeConta(phone); if (barreira) { res.status(403).json({ error: 'Grupos são para contas de maiores de 18 anos, com o cadastro concluído.' }); return } }
      const r = await acao(phone, req.body ?? {})
      if (!r.ok) { res.status(r.status).json({ error: r.motivo }); return }
      res.json(r)
    } catch (err) { log.error(`erro no grupo (${nome})`, err, { phone, step: 'v2-gru' }); res.status(500).json({ error: 'Não consegui fazer isso agora' }) }
  })
}
router.post('/api/app/v2/grupo/criar', clientAuthMiddleware, exigirV2, limitar('grupo-criar', 20, 3600_000, true), async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const barreira = await barreiraDeConta(phone)
    if (barreira) { res.status(403).json({ error: 'Grupos são para contas de maiores de 18 anos, com o cadastro concluído.' }); return }
    const g = await criarGrupo(phone, String(req.body?.itineraryId ?? '').slice(0, 40))
    if (!g) { res.status(404).json({ error: 'Roteiro não encontrado.' }); return }
    res.json({ ok: true, ...g })
  } catch (err) { log.error('erro ao criar grupo', err, { phone, step: 'v2-gru' }); res.status(500).json({ error: 'Não consegui criar o grupo agora' }) }
})
router.get('/api/app/v2/grupos', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try { res.json({ grupos: await meusGrupos((req as any).clientPhone as string) }) }
  catch (err) { log.error('erro ao listar grupos', err, { step: 'v2-gru' }); res.status(500).json({ error: 'Não consegui carregar agora' }) }
})
router.get('/api/app/v2/grupo', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    const codigo = codigoDeGrupo(req.query.codigo), itineraryId = String(req.query.id ?? '').slice(0, 40)
    const g = await verGrupo((req as any).clientPhone as string, codigo ? { codigo } : { itineraryId })
    if (!g) { res.status(404).json({ error: 'Grupo não encontrado.' }); return }
    res.json(g)
  } catch (err) { log.error('erro ao abrir grupo', err, { step: 'v2-gru' }); res.status(500).json({ error: 'Não consegui carregar agora' }) }
})
grupo('entrar', (phone, b) => entrarNoGrupo(phone, codigoDeGrupo(b.codigo)), { conta: true })
grupo('sair', (phone, b) => sairDoGrupo(phone, codigoDeGrupo(b.codigo)))
grupo('remover', (phone, b) => removerDoGrupo(phone, codigoDeGrupo(b.codigo), Number(b.membro) || 0))
grupo('sugerir', (phone, b) => sugerirParada(phone, codigoDeGrupo(b.codigo), b.nome), { conta: true })
grupo('votar', (phone, b) => votarSugestao(phone, Number(b.id) || 0, b.voto), { conta: true })
grupo('sugestao/apagar', (phone, b) => tirarSugestao(phone, Number(b.id) || 0))
// RA-GRU-06: incluir usa a cota do dono. É a mesma troca de atividade do roteiro (recurso da Guia, com os mesmos limites)
grupo('incluir', async (phone, b) => {
  if (!(await getOrCreateConversation(phone)).hasCompanion) return { ok: false, status: 403, motivo: 'Incluir a parada no roteiro usa a troca de atividade, que é um recurso da Guia.' }
  if (excedeu('troca-roteiro', phone, 3, 60_000)) return { ok: false, status: 429, motivo: 'Muitas trocas em seguida. Espere um minuto e tente de novo.' }
  if (!podeHoje('troca-roteiro', `${phone}:grupo`, 12)) return { ok: false, status: 429, motivo: 'Muitas trocas por hoje. Tente amanhã.' }
  return incluirSugestao(phone, Number(b.id) || 0, Number(b.dia) || 0, Number.isInteger(b.indice) ? b.indice : -1, String(b.parada ?? '').slice(0, 160))
}, { conta: true })
grupo('fechar', (phone, b) => fecharGrupo(phone, codigoDeGrupo(b.codigo), b.fechar !== false))
grupo('presenca', (phone, b) => confirmarPresenca(phone, codigoDeGrupo(b.codigo), b.presenca))
grupo('encerrar', (phone, b) => encerrarGrupo(phone, codigoDeGrupo(b.codigo)))
router.post('/api/app/v2/grupo/denunciar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  if (excedeu('reportar', phone, 10, 3600_000)) { res.status(429).json({ error: 'Muitas denúncias em pouco tempo. Tente de novo mais tarde.' }); return }
  try {
    const s = await sugestaoParaDenuncia(phone, Number(req.body?.id) || 0)
    if (!s) { res.status(404).json({ error: 'Sugestão não encontrada.' }); return }
    const numero = await criarReporte(phone, 'app', { alvo: 'grupo', motivo: 'Sugestão ofensiva ou imprópria no grupo', detalhe: req.body?.detalhe, referencia: { texto: s.nome, onde: `sugestão em grupo, ${s.destino}`.slice(0, 60) } })
    res.json({ ok: true, numero })
  } catch (err) { log.error('erro ao denunciar sugestão de grupo', err, { phone, step: 'v2-gru' }); res.status(500).json({ error: 'Não consegui enviar agora' }) }
})
// Quem recebe o convite vê o roteiro (sem a hospedagem) e quantas pessoas já estão, sem precisar de conta
router.get('/api/app/publico/grupo/:codigo', limitar('grupo-abrir', 120, 60_000), async (req: Request, res: Response) => {
  try {
    const g = await verGrupo(null, { codigo: codigoDeGrupo(req.params.codigo) })
    if (!g) { res.status(404).json({ error: 'Este convite não existe mais.' }); return }
    res.set('X-Robots-Tag', 'noindex, nofollow').json(g)
  } catch (err) { log.error('erro ao abrir convite de grupo', err, { step: 'v2-gru' }); res.status(500).json({ error: 'Erro interno' }) }
})

// ─── V2 · VOO: voos da viagem (buscar passagem, meu voo, sugestão para viagem sem voo) ───
// A Sol não vende passagem: mostra as opções e abre o site da companhia (RA-VOO-08).
function erroDeVoos(res: Response, err: unknown, phone: string, onde: string) {
  if (err instanceof ErroDeVoos) { res.status(err.status).json({ error: err.message, ...(err.status === 503 ? { ligado: false } : {}) }); return }
  log.error(`erro em voos (${onde})`, err, { phone, step: 'v2-voo' }); res.status(500).json({ error: 'Não consegui fazer isso agora' })
}
// RA-VOO-12: conta de menor vê os próprios voos, mas não busca passagem nem recebe oferta
async function podeBuscarVoos(phone: string, res: Response): Promise<boolean> {
  if (!voosLigado()) { res.status(503).json({ error: 'A busca de voos ainda não está ligada.', ligado: false }); return false }
  if (await barreiraDeConta(phone)) { res.status(403).json({ error: 'A busca de passagens é para contas de maiores de 18 anos, com o cadastro concluído.' }); return false }
  return true
}
router.get('/api/app/v2/voos', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const [voos, barreira, origem] = await Promise.all([voosDaPessoa(phone), barreiraDeConta(phone), origemPadrao(phone).catch(() => null)])
    res.json({ ligado: voosLigado(), podeBuscar: voosLigado() && !barreira, origemPadrao: barreira ? null : origem, voos })
  } catch (err) { erroDeVoos(res, err, phone, 'listar') }
})
router.get('/api/app/v2/voos/aeroportos', clientAuthMiddleware, exigirV2, limitar('voos-aeroportos', 40, 60_000, true), async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    if (!voosLigado()) { res.status(503).json({ error: 'A busca de voos ainda não está ligada.', ligado: false }); return }
    const q = String(req.query.q ?? '').slice(0, 40)
    if (q.trim().length < 2) { res.status(400).json({ error: 'Escreva pelo menos 2 letras.' }); return }
    if (!podeHoje('voos-aeroportos', phone, 150)) { res.status(429).json({ error: 'Muitas buscas por hoje. Tente amanhã.' }); return }
    res.json({ aeroportos: await buscarAeroportos(q) })
  } catch (err) { erroDeVoos(res, err, phone, 'aeroportos') }
})
router.post('/api/app/v2/voos/buscar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    if (!(await podeBuscarVoos(phone, res))) return
    const pedido = validarBusca(req.body ?? {})
    if (typeof pedido === 'string') { res.status(400).json({ error: pedido }); return }
    if (excedeu('voos-buscar', phone, 6, 60_000)) { res.status(429).json({ error: 'Muitas buscas em seguida. Espere um minuto e tente de novo.' }); return }
    if (!podeHoje('voos-buscar', phone, 40)) { res.status(429).json({ error: 'Muitas buscas de passagem por hoje. Tente amanhã.' }); return }
    const { daGuarda: _, ...busca } = await buscarPassagens(pedido)
    res.json(busca)
  } catch (err) { erroDeVoos(res, err, phone, 'buscar') }
})
router.post('/api/app/v2/voos/link', clientAuthMiddleware, exigirV2, limitar('voos-link', 30, 600_000, true), async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    if (!(await podeBuscarVoos(phone, res))) return
    const links = await linksDeCompra(req.body?.id)
    if (links === null) { res.status(404).json({ error: 'Esta opção já saiu da lista. Busque de novo para ver o preço de agora.' }); return }
    if (!links.length) { res.status(404).json({ error: 'Não achei o link de compra desta opção. Procure o voo no site da companhia.' }); return }
    res.json({ links })
  } catch (err) { erroDeVoos(res, err, phone, 'link') }
})
router.get('/api/app/v2/voos/para-viagem', clientAuthMiddleware, exigirV2, limitar('voos-viagem', 20, 60_000, true), async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    if (!(await podeBuscarVoos(phone, res))) return
    if (!podeHoje('voos-viagem', phone, 60)) { res.status(429).json({ error: 'Muitas buscas de passagem por hoje. Tente amanhã.' }); return }
    const r = await passagensParaViagem(phone, Number(req.query.viagem) || 0, req.query.origem)
    if (!r) { res.status(404).json({ error: 'Viagem não encontrada.' }); return }
    if (r.estado === 'ok') { const { daGuarda: _, ...resto } = r; res.json(resto); return }
    res.json(r)
  } catch (err) { erroDeVoos(res, err, phone, 'para-viagem') }
})
router.post('/api/app/v2/voos/conferir', clientAuthMiddleware, exigirV2, limitar('voos-conferir', 10, 600_000, true), async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    if (!voosLigado()) { res.json({ achou: false }); return }
    if (!podeHoje('voos-conferir', phone, 30)) { res.status(429).json({ error: 'Muitas conferências por hoje. Tente amanhã.' }); return }
    const r = await conferirVoo(req.body ?? {})
    if ('erro' in r) { res.status(400).json({ error: r.erro }); return }
    res.json(r)
  } catch (err) { erroDeVoos(res, err, phone, 'conferir') }
})
router.post('/api/app/v2/voos/salvar', clientAuthMiddleware, exigirV2, limitar('voos-salvar', 20, 600_000, true), async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const r = await salvarVoo(phone, req.body ?? {})
    if ('erro' in r) { res.status(r.status).json({ error: r.erro }); return }
    res.json({ ok: true, id: r.id })
  } catch (err) { erroDeVoos(res, err, phone, 'salvar') }
})
router.post('/api/app/v2/voos/apagar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const ok = await apagarVoo(phone, Number(req.body?.id) || 0)
    res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'Voo não encontrado.' })
  } catch (err) { erroDeVoos(res, err, phone, 'apagar') }
})

router.get('/api/app/publico/diario/:codigo', limitar('dia-abrir', 120, 60_000), async (req: Request, res: Response) => {
  try {
    const d = await diarioPublico(String(req.params.codigo || '').slice(0, 30))
    if (!d) { res.status(404).json({ error: 'Diário não encontrado' }); return }
    if (d === 'analise') { res.status(202).json({ estado: 'analise' }); return }
    if (d === 'fora') { res.status(410).json({ error: 'Este diário não está mais disponível' }); return }
    res.set('X-Robots-Tag', 'noindex, nofollow').json(d)
  } catch (err) { log.error('erro ao abrir diário público', err, { step: 'v2-dia' }); res.status(500).json({ error: 'Erro interno' }) }
})

// Página pública do roteiro (quem recebe o link não precisa de conta)
router.get('/api/app/publico/roteiro/:codigo', limitar('rpu-abrir', 120, 60_000), async (req: Request, res: Response) => {
  try {
    const { ip, via } = ipDeQuemUsa(req)
    const codigo = String(req.params.codigo || '').slice(0, 30)
    const r = await roteiroPublico(codigo)
    if (!r) { res.status(404).json({ error: 'Roteiro não encontrado' }); return }
    if (r === 'despublicado') { res.status(410).json({ error: 'Este roteiro não está mais disponível' }); return }
    // Conta uma abertura por pessoa por dia; o dono vendo o próprio link não conta. O teto por conexão segura
    // quem tenta inflar o número trocando o endereço informado.
    if (!ehODono(req, r.dono) && !excedeu(`rpu-visto:${codigo}`, String(ip || 'ip'), 1, 86_400_000) && !excedeu(`rpu-via:${codigo}`, String(via || 'via'), 200, 3600_000)) contarAbertura(codigo)
    const [alertas, selo] = await Promise.all([alertasUrgentesDaCidade(r.destino).catch(() => []), seloDoRoteiro(codigo)])
    const { dono: _dono, ...publico } = r
    res.set('X-Robots-Tag', 'noindex, nofollow').set('Cache-Control', 'no-store').json({ ...publico, alertas, ...selo })
  } catch (err) {
    log.error('erro ao abrir roteiro público', err, { step: 'v2-rpu' })
    res.status(500).json({ error: 'Erro interno' })
  }
})
// Roteiro por link privado (RPU-05.5 a 05.8 e 05.10): quem recebeu o link vê sem conta; buscador não indexa
router.get('/api/app/publico/p/:codigo', limitar('rpu-privado', 120, 60_000), async (req: Request, res: Response) => {
  try {
    const { ip, via } = ipDeQuemUsa(req)
    const codigo = String(req.params.codigo || '').slice(0, 30)
    const r = await roteiroPorLinkPrivado(codigo)
    res.set('X-Robots-Tag', 'noindex, nofollow').set('Cache-Control', 'no-store')
    if (!r) { res.status(404).json({ error: 'Roteiro não encontrado' }); return }
    if (r === 'desativado' || r === 'vencido') { res.status(410).json({ error: 'Este roteiro não está mais disponível', motivo: r }); return }
    if (!ehODono(req, r.dono) && !excedeu(`rpu-p-visto:${codigo}`, String(ip || 'ip'), 1, 86_400_000) && !excedeu(`rpu-p-via:${codigo}`, String(via || 'via'), 200, 3600_000)) void contarAberturaPrivada(codigo)
    const alertas = await alertasUrgentesDaCidade(r.destino).catch(() => [])
    const { dono: _dono, ...publico } = r
    res.json({ ...publico, alertas })
  } catch (err) { log.error('erro ao abrir link privado', err, { step: 'v2-rpu' }); res.status(500).json({ error: 'Erro interno' }) }
})
router.post('/api/app/publico/roteiro/:codigo/usar', limitar('rpu-usar', 30, 3600_000), async (req: Request, res: Response) => {
  try {
    const codigo = String(req.params.codigo || '').slice(0, 30)
    const r = await roteiroPublico(codigo)
    // só conta para roteiro que está no ar, uma vez por pessoa por dia, e nunca o próprio dono
    if (r && r !== 'despublicado' && !ehODono(req, r.dono) && !excedeu(`rpu-usou:${codigo}`, String(ipDeQuemUsa(req).ip || 'ip'), 1, 86_400_000)) await contarUso(codigo)
  } catch { /* contar nunca atrapalha quem está usando */ }
  res.json({ ok: true })
})

// Foto de página pública (viagem compartilhada ou diário) cujo endereço guardado leva o telefone do dono:
// a Sol busca e entrega, e o telefone nunca aparece para quem vê a página.
router.get('/api/app/publico/foto/:tipo/:codigo/:id', limitar('foto-publica', 900, 60_000), async (req: Request, res: Response) => {
  try {
    const tipo = String(req.params.tipo) as TipoDePagina
    const codigo = String(req.params.codigo || '').slice(0, 40)
    const id = String(req.params.id || '').slice(0, 30)
    if ((tipo !== 'viagem' && tipo !== 'diario') || !/^[a-f0-9]{24}$/.test(id)) { res.status(404).end(); return }
    let url = fotoOriginal(tipo, codigo, id)
    if (!url) { // a página não foi aberta há pouco: monta de novo para saber o que ela mostra hoje
      if (tipo === 'viagem') await viagemPublica(codigo); else await diarioPublico(codigo)
      url = fotoOriginal(tipo, codigo, id)
    }
    if (!url) { res.status(404).end(); return }
    const r = await fetch(url)
    if (!r.ok || !r.body) { res.status(404).end(); return }
    res.set('Content-Type', r.headers.get('content-type') || 'image/jpeg').set('Cache-Control', 'private, max-age=3600').set('X-Robots-Tag', 'noindex, nofollow')
    const tamanho = r.headers.get('content-length'); if (tamanho) res.set('Content-Length', tamanho)
    Readable.fromWeb(r.body as any).on('error', () => res.end()).pipe(res)
  } catch (err) {
    log.error('erro ao entregar foto pública', err, { step: 'foto-publica' })
    if (!res.headersSent) res.status(500).end()
  }
})

// ─── POST /api/app/reportar ──────────────────────────────────────────────────
// "Reportar conteúdo": comentário da Sol (IA) ou foto. A equipe vê no painel (aba Reportes).
router.post('/api/app/reportar', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  if (excedeu('reportar', phone, 10, 3600_000)) { res.status(429).json({ error: 'Muitos reportes em pouco tempo. Tente de novo mais tarde.' }); return }
  try {
    const numero = await criarReporte(phone, 'app', req.body ?? {})
    if (!numero) { res.status(400).json({ error: 'Escolha o que há de errado.' }); return }
    res.json({ ok: true, numero })
  } catch (err) {
    log.error('erro ao registrar reporte', err, { phone, step: 'reportes' })
    res.status(500).json({ error: 'Não consegui enviar agora. Tente de novo.' })
  }
})

// Reporte vindo da página pública de uma viagem compartilhada (quem vê não tem conta): vale só com um link ativo
router.post('/api/app/publico/reportar', limitar('reportar-publico', 5, 3600_000), async (req: Request, res: Response) => {
  try {
    const b = req.body ?? {}
    // vale para uma viagem compartilhada ou para um diário público que esteja no ar
    const viagem = typeof b.referencia?.viagem === 'string' ? await viagemPublica(b.referencia.viagem) : null
    const diario = !viagem && typeof b.referencia?.diario === 'string' ? await diarioPublico(b.referencia.diario) : null
    // ...ou para uma página pública da V2 que esteja no ar: roteiro público ou vitrine de criador (RA-V2-04)
    const achou = viagem || diario
    const roteiro = !achou && typeof b.referencia?.roteiro === 'string' ? await roteiroPublico(b.referencia.roteiro.slice(0, 30)) : null
    const criador = !achou && !roteiro && typeof b.referencia?.criador === 'string' ? await vitrinePublica(b.referencia.criador.slice(0, 40), true) : null
    // a denúncia do diário inteiro (não de uma foto) também é de página
    const pagina = (roteiro && roteiro !== 'despublicado') || !!criador || (!!diario && typeof diario === 'object' && b.alvo === 'pagina_publica')
    if (!(viagem && viagem !== 'encerrado') && !(diario && typeof diario === 'object') && !pagina) { res.status(404).json({ error: 'Este link não está mais ativo.' }); return }
    const numero = await criarReporte(null, 'publico', { ...b, alvo: pagina ? 'pagina_publica' : 'foto_compartilhada' })
    if (!numero) { res.status(400).json({ error: 'Escolha o que há de errado.' }); return }
    res.json({ ok: true, numero })
  } catch (err) {
    log.error('erro ao registrar reporte público', err, { step: 'reportes' })
    res.status(500).json({ error: 'Não consegui enviar agora. Tente de novo.' })
  }
})

// ─── POST /api/app/presenca ──────────────────────────────────────────────────
// Check-in de atividade (sempre) e posição durante a viagem (só com consentimento)
router.post('/api/app/presenca', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const b = req.body ?? {}
  if (!['checkin', 'posicao'].includes(b.tipo)) { res.status(400).json({ error: 'Tipo inválido' }); return }
  const num = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null)
  const lat = num(b.lat, -90, 90)
  const lng = num(b.lng, -180, 180)
  if (b.tipo === 'posicao' && (lat === null || lng === null)) { res.status(400).json({ error: 'Posição inválida' }); return }
  const texto = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? cortar(v.trim(), n) : null)
  try {
    const r = await registrarPresenca(phone, {
      tipo: b.tipo, itineraryId: texto(b.itineraryId, 60), lat, lng, precisao: num(b.precisao, 0, 100000),
      atividade: texto(b.atividade, 160), localBusca: texto(b.localBusca, 200),
    })
    res.json({ resultado: r })
  } catch (err) {
    log.error('erro ao registrar presença', err, { phone, step: 'app-presenca' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

// ─── GET /api/app/album ──────────────────────────────────────────────────────
// Todas as fotos da pessoa, por viagem, com o comentário da Sol quando houver
router.get('/api/app/album', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  try {
    const [album, envio] = await Promise.all([albumComLinks(phone), estadoDoAlbum(phone)])
    res.json({ ...album, envio })
  } catch (err) {
    log.error('erro ao montar o álbum do app', err, { phone, step: 'app-album' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

// ─── Link por viagem (RA-FOT-05) ─────────────────────────────────────────────
// Cada link abre as fotos de UMA viagem, vale 30 dias e o dono pode desligar.
router.post('/api/app/viagem/link', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const { inicio, itineraryId } = req.body ?? {}
  try {
    const link = await criarLinkDaViagem(phone, {
      inicio: typeof inicio === 'string' && inicio.length <= 40 ? inicio : undefined,
      itineraryId: typeof itineraryId === 'string' && itineraryId.length <= 40 ? itineraryId : undefined,
    })
    if (!link) { res.status(404).json({ error: 'Viagem não encontrada' }); return }
    log.info('link de viagem criado', { phone, step: 'viagem-link' })
    res.json(link)
  } catch (err) {
    log.error('erro ao criar link da viagem', err, { phone, step: 'viagem-link' })
    res.status(500).json({ error: 'Não consegui criar o link agora' })
  }
})

router.post('/api/app/viagem/link/desativar', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const { codigo } = req.body ?? {}
  if (typeof codigo !== 'string' || codigo.length > 40) { res.status(400).json({ error: 'Link inválido' }); return }
  try {
    const ok = await desativarLinkDaViagem(phone, codigo)
    if (!ok) { res.status(404).json({ error: 'Link não encontrado' }); return }
    log.info('link de viagem desligado', { phone, step: 'viagem-link' })
    res.json({ ok: true })
  } catch (err) {
    log.error('erro ao desligar link da viagem', err, { phone, step: 'viagem-link' })
    res.status(500).json({ error: 'Não consegui desligar agora' })
  }
})

// Página pública da viagem (sem login): só quem tem o link secreto. Fica em /api/app porque
// é o único caminho que o site (Vercel) e o proxy repassam para o bot.
// Medição do site (visitas e cliques): pública, sem cookie e sem identificar ninguém. O site manda o evento
// como texto (sendBeacon); o limite é pelo endereço de quem visita, não pelo do intermediário.
router.post('/api/app/publico/site/evento', express.text({ type: ['text/plain', 'application/octet-stream'], limit: '2kb' }), (req: Request, res: Response) => {
  res.status(204).end()
  try {
    const { ip } = ipDeQuemUsa(req)
    if (excedeu('site-evento', String(ip || 'ip'), 90, 60_000)) return
    const corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body
    if (corpo && typeof corpo === 'object') registrarEventoDoSite(req, corpo)
  } catch { /* evento malformado: ignora */ }
})

router.get('/api/app/publico/viagem/:codigo', limitar('via-abrir', 120, 60_000), async (req: Request, res: Response) => {
  try {
    const v = await viagemPublica(String(req.params.codigo))
    if (!v) { res.status(404).json({ error: 'Link não encontrado' }); return }
    if (v === 'encerrado') { res.status(410).json({ error: 'Este link não está mais ativo' }); return }
    res.set('Cache-Control', 'no-store').json(v)
  } catch (err) {
    log.error('erro ao abrir viagem pública', err, { step: 'viagem-link' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

// ─── POST /api/app/album/apagar ──────────────────────────────────────────────
// Apaga uma foto da própria pessoa (vale sempre, inclusive depois da viagem)
router.post('/api/app/album/apagar', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const { url } = req.body ?? {}
  if (typeof url !== 'string' || !/^https:\/\//.test(url)) { res.status(400).json({ error: 'Foto inválida' }); return }
  try {
    const ok = await apagarFotoDoAlbum(phone, url)
    if (!ok) { res.status(404).json({ error: 'Foto não encontrada' }); return }
    res.json({ ok: true })
  } catch (err) {
    log.error('erro ao apagar foto do álbum', err, { phone, step: 'app-album-apagar' })
    res.status(500).json({ error: 'Não consegui apagar agora' })
  }
})

// ─── Administração (telefones em ADMIN_PHONES): liberar recursos para testes ──
// Compara nas duas formas do número brasileiro (com e sem o 9), dos dois lados
export const ehAdmin = (phone: string) => {
  const meus = new Set(phoneVariants(phone.replace(/\D/g, '')))
  return config.adminPhones.some(a => phoneVariants(a).some(v => meus.has(v)))
}
export function adminAppAuth(req: Request, res: Response, next: NextFunction) {
  clientAuthMiddleware(req, res, () => {
    if (!ehAdmin((req as any).clientPhone)) { res.status(403).json({ error: 'Sem permissão' }); return }
    next()
  })
}
const normalizarAlvo = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '') : '')

router.get('/api/app/admin/cliente', adminAppAuth, async (req: Request, res: Response) => {
  const alvo = normalizarAlvo(req.query.phone)
  if (alvo.length < 12) { res.status(400).json({ error: 'Telefone inválido' }); return }
  try {
    const phone = await resolvePhone(alvo)
    const conv = await prisma.conversation.findUnique({ where: { phone }, select: { name: true, phone: true, hasCompanion: true, hasPaid: true, freeCredits: true, destination: true, arrivalDate: true, departureDate: true } })
    if (!conv) { res.status(404).json({ error: 'Cliente não encontrado' }); return }
    const [cota, cadastro, ultimo, album] = await Promise.all([roteirosDaSemana(phone), lerCadastro(phone), getLatestItinerary(phone), estadoDoAlbum(phone)])
    res.json({ ...conv, cota, cadastro: { concluidoEm: cadastro.concluidoEm, gostos: cadastro.gostos }, ultimoRoteiro: ultimo ? { id: ultimo.id, destino: ultimo.destination, chegada: ultimo.arrivalDate, saida: ultimo.departureDate, status: ultimo.status, pdf: !!ultimo.pdfUrl } : null, album })
  } catch (err) {
    log.error('erro na consulta admin', err, { step: 'admin' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

router.post('/api/app/admin/cliente/guia', adminAppAuth, async (req: Request, res: Response) => {
  const alvo = normalizarAlvo(req.body?.phone)
  if (alvo.length < 12 || typeof req.body?.ativa !== 'boolean') { res.status(400).json({ error: 'Informe phone e ativa' }); return }
  const phone = await resolvePhone(alvo)
  await getOrCreateConversation(phone)
  await updateConversation(phone, { hasCompanion: req.body.ativa })
  await limparPrazoGuia(phone) // ligada pela administração: sem prazo de crédito
  log.info('admin: guia alterada', { phone, step: 'admin', data: { por: (req as any).clientPhone, ativa: req.body.ativa } })
  res.json({ ok: true })
})

router.post('/api/app/admin/cliente/credito', adminAppAuth, async (req: Request, res: Response) => {
  const alvo = normalizarAlvo(req.body?.phone)
  const n = Number(req.body?.quantidade)
  if (alvo.length < 12 || !Number.isInteger(n) || n < -10 || n > 10 || n === 0) { res.status(400).json({ error: 'Informe phone e quantidade (-10 a 10)' }); return }
  const phone = await resolvePhone(alvo)
  await getOrCreateConversation(phone)
  await prisma.conversation.update({ where: { phone }, data: { freeCredits: { increment: n } } })
  log.info('admin: créditos alterados', { phone, step: 'admin', data: { por: (req as any).clientPhone, n } })
  res.json({ ok: true })
})

router.post('/api/app/admin/cliente/pago', adminAppAuth, async (req: Request, res: Response) => {
  const alvo = normalizarAlvo(req.body?.phone)
  if (alvo.length < 12) { res.status(400).json({ error: 'Telefone inválido' }); return }
  const phone = await resolvePhone(alvo)
  await getOrCreateConversation(phone)
  await updateConversation(phone, { hasPaid: true })
  const ultimo = await getLatestItinerary(phone)
  if (ultimo && ultimo.status === 'pending') await updateItinerary(ultimo.id, { status: 'paid' })
  log.info('admin: marcado como pago', { phone, step: 'admin', data: { por: (req as any).clientPhone } })
  res.json({ ok: true })
})

// ─── POST /api/app/guia ──────────────────────────────────────────────────────
// Botões "Sim / Agora não" da pergunta "Quer ativar a Sol Guia?" no chat do app.
// Mesmo efeito dos botões do WhatsApp; a resposta fica só no app.
router.post('/api/app/guia', clientAuthMiddleware, async (req: Request, res: Response) => {
  const phone = (req as any).clientPhone as string
  const { aceitar } = req.body
  if (typeof aceitar !== 'boolean') { res.status(400).json({ error: 'Informe aceitar: true ou false' }); return }
  try {
    const { resultado, textos } = await responderOfertaGuia(phone, aceitar, 'app', aceitar ? 'Sim, quero ativar' : 'Agora não')
    res.json({ resultado, reply: textos.join('\n\n') })
  } catch (err) {
    log.error('erro ao responder Sol Guia pelo app', err, { phone, step: 'app-guia' })
    res.status(500).json({ error: 'Erro interno' })
  }
})

export default router
