// V2 · VID: vídeos do YouTube nos lugares (Sol_V2_Especificacao_Social, seção 13).
// Rotas da pessoa em /api/app/v2/videos... e da equipe em /api/app/admin/videos...
import { Router, Request, Response } from 'express'
import { clientAuthMiddleware, exigirV2, barreiraDeConta, adminAppAuth } from './app.routes'
import { limitar, excedeu } from '../middleware/limites'
import { log } from '../logger'
import { nomeDeLugar } from '../services/importar.service'
import { criarReporte } from '../services/reportes.service'
import {
  videosDoLugar, videoParaAssistir, adicionarVideo, apagarVideo, contarToque, denunciarVideo, meusVideos, porQueNaoAdiciona,
  videosDaEquipe, decidirVideo, adicionarVideoPelaEquipe, retirarVideoPelaEquipe, ordenarVideo, conferirVideo, VIDEO_MAX_POR_LUGAR,
} from '../services/videos.service'

const router = Router()
const V = '/api/app/v2/videos'
const A = '/api/app/admin/videos'
const quem = (req: Request) => (req as any).clientPhone as string
const numero = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 2_000_000_000 ? n : 0 }
const texto = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const registrar = (req: Request, oQue: string, extra?: Record<string, unknown>) => log.info(`admin: ${oQue}`, { step: 'admin', data: { por: quem(req), ...extra } })

// ─── Pessoa ───
// Vídeos no ar do lugar; para o criador, também os dele que ainda esperam a equipe (VID-01.1, VID-02.3)
router.get(V, clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = quem(req)
  try {
    const lugar = nomeDeLugar(req.query.lugar, 120), cidade = nomeDeLugar(req.query.cidade, 80)
    if (!lugar || !cidade) { res.status(400).json({ error: 'Lugar não informado.' }); return }
    const [d, barreira, porque] = await Promise.all([videosDoLugar(phone, lugar, cidade), barreiraDeConta(phone), porQueNaoAdiciona(phone, lugar)])
    // RA-V2-02: menor não publica; RA-VID-02: só criador aprovado adiciona, nos lugares dos roteiros dele
    const motivo = barreira ? 'conta' : porque
    res.json({ ...d, podeAdicionar: !motivo, porque: motivo, maximoPorLugar: VIDEO_MAX_POR_LUGAR })
  } catch (err) { log.error('erro ao listar vídeos do lugar', err, { step: 'v2-vid' }); res.status(500).json({ error: 'Não consegui carregar os vídeos agora' }) }
})

// Os vídeos do criador, com os toques em "Assistir" (VID-02.5)
router.get(`${V}/meus`, clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try { res.json({ videos: await meusVideos(quem(req)) }) } catch (err) { log.error('erro ao listar os vídeos da conta', err, { step: 'v2-vid' }); res.status(500).json({ error: 'Não consegui carregar os vídeos agora' }) }
})

// Um vídeo, para a tela do player
router.get('/api/app/v2/video/:id', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    const id = numero(req.params.id)
    const video = id ? await videoParaAssistir(quem(req), id) : null
    if (!video) { res.status(404).json({ error: 'Vídeo não encontrado. Ele pode ter sido retirado.' }); return }
    res.json({ video })
  } catch (err) { log.error('erro ao abrir vídeo', err, { step: 'v2-vid' }); res.status(500).json({ error: 'Não consegui carregar o vídeo agora' }) }
})

// VID-02: o criador liga um vídeo a um lugar; vai para a fila da equipe
router.post(V, clientAuthMiddleware, exigirV2, limitar('video-adicionar', 20, 3600_000, true), async (req: Request, res: Response) => {
  const phone = quem(req)
  try {
    if (await barreiraDeConta(phone)) { res.status(403).json({ error: 'Vídeos são adicionados por contas de maiores de 18 anos, com o cadastro concluído.' }); return }
    const r = await adicionarVideo(phone, req.body ?? {})
    if (!r.ok) { res.status(400).json({ error: r.motivo }); return }
    res.json({ ok: true, id: r.id, estado: 'analise' })
  } catch (err) { log.error('erro ao adicionar vídeo', err, { phone, step: 'v2-vid' }); res.status(500).json({ error: 'Não consegui enviar agora' }) }
})

router.post(`${V}/apagar`, clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    const ok = await apagarVideo(quem(req), numero(req.body?.id))
    res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'Vídeo não encontrado.' })
  } catch (err) { log.error('erro ao apagar vídeo', err, { step: 'v2-vid' }); res.status(500).json({ error: 'Não consegui apagar agora' }) }
})

// RA-VID-10: conta o toque em "Assistir" (só o número)
router.post(`${V}/assistir`, clientAuthMiddleware, exigirV2, limitar('video-assistir', 60, 600_000, true), async (req: Request, res: Response) => {
  try { await contarToque(quem(req), numero(req.body?.id)); res.json({ ok: true }) } catch (err) { log.error('erro ao contar toque em vídeo', err, { step: 'v2-vid' }); res.status(500).json({ error: 'Não consegui registrar agora' }) }
})

// RA-VID-07 e RA-V2-04: "Denunciar". O vídeo some para quem denunciou e a equipe recebe o reporte.
router.post(`${V}/denunciar`, clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = quem(req)
  if (excedeu('reportar', phone, 10, 3600_000)) { res.status(429).json({ error: 'Muitas denúncias em pouco tempo. Tente de novo mais tarde.' }); return }
  try {
    const id = numero(req.body?.id)
    const v = id ? await denunciarVideo(phone, id) : null
    if (!v) { res.status(404).json({ error: 'Vídeo não encontrado.' }); return }
    const referencia = { texto: `${v.titulo} · ${v.canal} · youtu.be/${v.youtubeId} (vídeo nº ${id})`, video: String(id), onde: `vídeo em ${v.lugar}, ${v.cidade}`.slice(0, 60) }
    const reporte = await criarReporte(phone, 'app', { alvo: 'video', motivo: 'Vídeo ofensivo, enganoso ou fora do lugar', detalhe: req.body?.detalhe, referencia })
    if (!reporte) log.warn('denúncia de vídeo sem reporte: falta o alvo "video" ou o motivo em reportes.service', { step: 'v2-vid', data: { id } })
    res.json({ ok: true, numero: reporte })
  } catch (err) { log.error('erro ao denunciar vídeo', err, { phone, step: 'v2-vid' }); res.status(500).json({ error: 'Não consegui enviar agora' }) }
})

// ─── Equipe ───
const falha = (res: Response, err: unknown, passo: string) => { log.error(`erro no painel de administração (${passo})`, err, { step: 'admin' }); res.status(500).json({ error: 'Não consegui carregar agora' }) }

router.get(A, adminAppAuth, async (req: Request, res: Response) => {
  try { registrar(req, 'abriu os vídeos dos lugares'); res.json(await videosDaEquipe()) } catch (err) { falha(res, err, 'videos') }
})
router.post(`${A}/decidir`, adminAppAuth, async (req: Request, res: Response) => {
  try {
    const id = numero(req.body?.id)
    if (!id || typeof req.body?.aprovar !== 'boolean') { res.status(400).json({ error: 'Pedido incompleto.' }); return }
    const r = await decidirVideo(id, req.body.aprovar, quem(req), texto(req.body?.motivo), { idioma: req.body?.idioma, restricaoIdade: req.body?.restricaoIdade, parceriaPaga: req.body?.parceriaPaga })
    if (!r.ok) { res.status(400).json({ error: r.motivo }); return }
    registrar(req, `${req.body.aprovar ? 'aprovou' : 'recusou'} um vídeo`, { id })
    res.json({ ok: true })
  } catch (err) { falha(res, err, 'videos-decidir') }
})
router.post(`${A}/adicionar`, adminAppAuth, async (req: Request, res: Response) => {
  try {
    const b = req.body ?? {}
    const r = await adicionarVideoPelaEquipe(quem(req), { ...b, lugar: nomeDeLugar(b.lugar, 120), cidade: nomeDeLugar(b.cidade, 80) })
    if (!r.ok) { res.status(400).json({ error: r.motivo }); return }
    registrar(req, 'adicionou um vídeo a um lugar', { id: r.id })
    res.json({ ok: true, id: r.id })
  } catch (err) { falha(res, err, 'videos-adicionar') }
})
router.post(`${A}/retirar`, adminAppAuth, async (req: Request, res: Response) => {
  try {
    const id = numero(req.body?.id)
    const ok = !!id && await retirarVideoPelaEquipe(id, quem(req), texto(req.body?.motivo))
    if (!ok) { res.status(404).json({ error: 'Não achei este vídeo no ar. Pode já ter sido retirado.' }); return }
    registrar(req, 'tirou do ar um vídeo', { id })
    res.json({ ok: true })
  } catch (err) { falha(res, err, 'videos-retirar') }
})
router.post(`${A}/ordem`, adminAppAuth, async (req: Request, res: Response) => {
  try {
    const id = numero(req.body?.id), ordem = Number(req.body?.ordem)
    const ok = !!id && Number.isInteger(ordem) && ordem >= 0 && ordem <= 999 && await ordenarVideo(id, ordem)
    if (!ok) { res.status(404).json({ error: 'Não achei este vídeo no ar.' }); return }
    res.json({ ok: true })
  } catch (err) { falha(res, err, 'videos-ordem') }
})
router.post(`${A}/conferir`, adminAppAuth, async (req: Request, res: Response) => {
  try {
    const id = numero(req.body?.id)
    const ok = !!id && typeof req.body?.disponivel === 'boolean' && await conferirVideo(id, req.body.disponivel)
    if (!ok) { res.status(404).json({ error: 'Não achei este vídeo no ar.' }); return }
    registrar(req, req.body.disponivel ? 'conferiu um vídeo (no ar no YouTube)' : 'marcou um vídeo como indisponível', { id })
    res.json({ ok: true })
  } catch (err) { falha(res, err, 'videos-conferir') }
})

export default router
