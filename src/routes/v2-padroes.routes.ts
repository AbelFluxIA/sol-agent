// V2 · extra PRD: "Padrões da viagem" (origem, horários e quem vai que o app já deixa preenchidos em viagem nova).
import { Router, Request, Response } from 'express'
import { clientAuthMiddleware, exigirV2 } from './app.routes'
import { log } from '../logger'
import { lerPadroes, conferirPadroes, salvarPadroes } from '../services/padroes.service'

const router = Router()
const quem = (req: Request) => (req as any).clientPhone as string

router.get('/api/app/v2/padroes', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try { res.json({ padroes: await lerPadroes(quem(req)) }) } catch (err) { log.error('erro ao ler os padrões da viagem', err, { step: 'v2-padroes' }); res.status(500).json({ error: 'Não consegui carregar agora' }) }
})

router.put('/api/app/v2/padroes', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    const c = conferirPadroes(req.body)
    if (!c.ok) { res.status(400).json({ error: c.motivo }); return }
    res.json({ padroes: await salvarPadroes(quem(req), c.padroes) })
  } catch (err) { log.error('erro ao salvar os padrões da viagem', err, { step: 'v2-padroes' }); res.status(500).json({ error: 'Não consegui salvar agora' }) }
})

export default router
