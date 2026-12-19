// V2 · COD: código promocional de parceiro (Sol_V2_Especificacao_Social, seção 23).
// Pessoa: resgatar o código e ver ou fechar a propaganda do parceiro. Equipe: criar e acompanhar os códigos.
// A regra inteira está em services/codigos.service.ts. O código digitado nunca vai para os registros (logs).
import { Router, Request, Response } from 'express'
import { clientAuthMiddleware, exigirV2, adminAppAuth } from './app.routes'
import { limitar, contar, marcar } from '../middleware/limites'
import { log } from '../logger'
import {
  resgatarCodigo, propagandaAtual, fecharPropaganda, listarCodigos, criarCodigo, ligarCodigo,
  COD_DIAS, COD_VALIDADE_MESES, COD_MAX_QUANTIDADE, COD_TAMANHO_MIN, COD_TENTATIVAS_MAX, COD_TENTATIVAS_JANELA_MIN,
} from '../services/codigos.service'

const router = Router()
const quem = (req: Request) => (req as any).clientPhone as string
const JANELA_MS = COD_TENTATIVAS_JANELA_MIN * 60_000
// Por endereço de rede o teto é bem mais alto: num evento, muita gente resgata pelo mesmo wi-fi
const TENTATIVAS_POR_IP = COD_TENTATIVAS_MAX * 12
const STATUS: Record<string, number> = { invalido: 404, vencido: 410, esgotado: 409, ja_usado: 409, ocupado: 429 }

// ─── Pessoa ───
// Qualquer conta resgata (RA-COD-03, D-372): não há trava de idade nem de assinatura aqui.
// Só o ERRO conta para a trava contra adivinhação; quem acerta o código não é barrado.
router.post('/api/app/v2/codigo/resgatar', clientAuthMiddleware, exigirV2, limitar('codigo-pedidos', 20, 600_000, true), async (req: Request, res: Response) => {
  const phone = quem(req)
  const ip = String(req.ip || 'ip')
  if (contar('codigo-errado', phone, JANELA_MS) >= COD_TENTATIVAS_MAX || contar('codigo-errado-ip', ip, JANELA_MS) >= TENTATIVAS_POR_IP) {
    log.warn('código promocional: muitas tentativas erradas', { phone, step: 'v2-cod' })
    res.status(429).json({ error: `Muitas tentativas com código errado. Por segurança, espere até ${COD_TENTATIVAS_JANELA_MIN} minutos e tente de novo.`, motivo: 'muitas_tentativas' })
    return
  }
  try {
    const r = await resgatarCodigo(phone, req.body?.codigo)
    if (r.ok) { res.json(r); return }
    if (r.motivo === 'invalido' || r.motivo === 'vencido' || r.motivo === 'esgotado') { marcar('codigo-errado', phone); marcar('codigo-errado-ip', ip) }
    res.status(STATUS[r.motivo] ?? 400).json({ error: `${r.titulo} ${r.detalhe}`.trim(), motivo: r.motivo, titulo: r.titulo, detalhe: r.detalhe, venceuEm: r.venceuEm, resgatadoEm: r.resgatadoEm })
  } catch (err) {
    log.error('erro ao resgatar código promocional', err, { phone, step: 'v2-cod' })
    res.status(500).json({ error: 'Não consegui resgatar agora. Tente de novo em instantes.' })
  }
})

// Propaganda do parceiro para o Início: uma por vez, a do resgate mais recente (COD-02)
router.get('/api/app/v2/codigo/propaganda', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try { res.json({ propaganda: await propagandaAtual(quem(req)) }) } catch (err) { log.error('erro ao ler a propaganda do parceiro', err, { step: 'v2-cod' }); res.status(500).json({ error: 'Não consegui carregar agora' }) }
})
router.post('/api/app/v2/codigo/propaganda/fechar', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  try {
    const id = Math.round(Number(req.body?.id)) || 0
    const ok = id > 0 && await fecharPropaganda(quem(req), id)
    res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'Propaganda não encontrada.' })
  } catch (err) { log.error('erro ao fechar a propaganda do parceiro', err, { step: 'v2-cod' }); res.status(500).json({ error: 'Não consegui fechar agora' }) }
})

// ─── Equipe ───
router.get('/api/app/admin/codigos', adminAppAuth, async (req: Request, res: Response) => {
  try {
    log.info('admin: abriu os códigos promocionais', { step: 'admin', data: { por: quem(req) } })
    res.json({ codigos: await listarCodigos(), regras: { dias: COD_DIAS, validadeMeses: COD_VALIDADE_MESES, maxQuantidade: COD_MAX_QUANTIDADE, tamanhoMin: COD_TAMANHO_MIN } })
  } catch (err) { log.error('erro ao listar códigos promocionais', err, { step: 'admin' }); res.status(500).json({ error: 'Não consegui carregar agora' }) }
})
router.post('/api/app/admin/codigos', adminAppAuth, async (req: Request, res: Response) => {
  try {
    const r = await criarCodigo(quem(req), req.body ?? {})
    if (!r.ok) { res.status(400).json({ error: r.motivo }); return }
    log.info('admin: criou um código promocional', { step: 'admin', data: { por: quem(req), id: r.codigo.id, parceiro: r.codigo.parceiro, quantidade: r.codigo.quantidade } })
    res.json({ ok: true, codigo: r.codigo })
  } catch (err) { log.error('erro ao criar código promocional', err, { step: 'admin' }); res.status(500).json({ error: 'Não consegui criar agora' }) }
})
router.post('/api/app/admin/codigos/ligar', adminAppAuth, async (req: Request, res: Response) => {
  try {
    const id = Math.round(Number(req.body?.id)) || 0
    if (id <= 0 || typeof req.body?.ativo !== 'boolean') { res.status(400).json({ error: 'Informe o código e se ele fica ligado.' }); return }
    if (!(await ligarCodigo(id, req.body.ativo))) { res.status(404).json({ error: 'Código não encontrado ou já estava assim.' }); return }
    log.info(`admin: ${req.body.ativo ? 'religou' : 'desligou'} um código promocional`, { step: 'admin', data: { por: quem(req), id } })
    res.json({ ok: true })
  } catch (err) { log.error('erro ao ligar ou desligar código promocional', err, { step: 'admin' }); res.status(500).json({ error: 'Não consegui mudar agora' }) }
})

export default router
