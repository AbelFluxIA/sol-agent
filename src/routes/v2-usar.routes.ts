// V2 · RPU, IND e DIA: "Usar este roteiro" com as datas de quem vai usar, e o nome de quem convidou na tela de boas-vindas.
import { Router, Request, Response } from 'express'
import { clientAuthMiddleware, exigirV2 } from './app.routes'
import { log } from '../logger'
import { excedeu, limitar } from '../middleware/limites'
import prisma from '../services/database.service'
import { apelidoPublico } from '../services/texto-seguro'
import { lerCadastro } from '../services/presenca.service'
import { conferirParaDatas } from '../services/usar-roteiro.service'
import { criarPedidoDePdf, pdfDoDiario, usarPedidoDePdf } from '../services/diario-pdf.service'
import { meuDiario } from '../services/diario.service'

const router = Router()
const quem = (req: Request) => (req as any).clientPhone as string
const idade = (nasc: string) => { const h = new Date(); const n = new Date(`${nasc}T12:00:00Z`); let i = h.getUTCFullYear() - n.getUTCFullYear(); if (h.getUTCMonth() < n.getUTCMonth() || (h.getUTCMonth() === n.getUTCMonth() && h.getUTCDate() < n.getUTCDate())) i--; return i }

// Tela de boas-vindas do convite: só o primeiro nome de quem convidou (nunca telefone, sobrenome ou foto).
// De menor de idade não sai nome nenhum: a tela mostra o convite sem dizer de quem é.
router.get('/api/app/publico/convite/:codigo', limitar('convite-abrir', 60, 60_000), async (req: Request, res: Response) => {
  try {
    const cod = String(req.params.codigo || '').trim().toUpperCase()
    res.set('X-Robots-Tag', 'noindex, nofollow').set('Cache-Control', 'no-store')
    if (!/^[A-Z0-9]{4,12}$/.test(cod)) { res.status(404).json({ error: 'Convite não encontrado' }); return }
    const c = await prisma.conversation.findUnique({ where: { referralCode: cod }, select: { name: true, phone: true } })
    if (!c) { res.status(404).json({ error: 'Convite não encontrado' }); return }
    let apelido = apelidoPublico(c.name)
    if (apelido) {
      const cadastro = await lerCadastro(c.phone).catch(() => null)
      if (!cadastro || (cadastro.nascimento && idade(cadastro.nascimento) < 18)) apelido = null
    }
    res.json({ ok: true, apelido: apelido ?? null })
  } catch (err) { log.error('erro ao abrir convite', err, { step: 'v2-convite' }); res.status(500).json({ error: 'Erro interno' }) }
})

// Conferência das paradas de um roteiro público para as datas de quem vai usar (não gasta roteiro)
router.post('/api/app/v2/roteiro-publico/:codigo/conferir', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = quem(req)
  try {
    if (excedeu('usar-conferir', phone, 20, 3600_000)) { res.status(429).json({ error: 'Muitas conferências em pouco tempo. Espere um pouco e tente de novo.' }); return }
    const b = req.body ?? {}
    const r = await conferirParaDatas(String(req.params.codigo || '').slice(0, 30), String(b.chegada ?? ''), String(b.saida ?? ''))
    if (r === 'nao-achei') { res.status(404).json({ error: 'Roteiro não encontrado' }); return }
    if (r === 'fora-do-ar') { res.status(404).json({ error: 'Este roteiro não está mais disponível' }); return }
    if ('erro' in r) { res.status(400).json({ error: r.erro }); return }
    res.json({ ok: true, ...r })
  } catch (err) { log.error('erro ao conferir roteiro para novas datas', err, { phone, step: 'v2-usar' }); res.status(500).json({ error: 'Não consegui conferir agora' }) }
})

// PDF do diário: o app pede um endereço temporário (vale 10 minutos) e abre esse endereço para baixar.
// O PDF é montado na hora e não fica guardado; só entram as fotos que o dono não escondeu.
router.post('/api/app/v2/diario/pdf', clientAuthMiddleware, exigirV2, async (req: Request, res: Response) => {
  const phone = quem(req)
  try {
    if (excedeu('diario-pdf', phone, 8, 3600_000)) { res.status(429).json({ error: 'Muitos PDFs em pouco tempo. Espere um pouco e tente de novo.' }); return }
    const id = String(req.body?.id || '').slice(0, 40)
    const d = await meuDiario(phone, id)
    if (!d) { res.status(404).json({ error: 'Roteiro não encontrado ou ainda não está pronto.' }); return }
    res.json({ ok: true, url: criarPedidoDePdf(phone, id) })
  } catch (err) { log.error('erro ao preparar o PDF do diário', err, { phone, step: 'v2-dia' }); res.status(500).json({ error: 'Não consegui preparar o PDF agora' }) }
})
router.get('/api/app/publico/diario-pdf/:chave', limitar('diario-pdf-abrir', 30, 60_000), async (req: Request, res: Response) => {
  res.set('X-Robots-Tag', 'noindex, nofollow').set('Cache-Control', 'no-store')
  const pedido = usarPedidoDePdf(String(req.params.chave || ''))
  if (!pedido) { res.status(404).type('text/plain; charset=utf-8').send('Este endereço venceu. Volte ao diário, no app, e toque em "Baixar PDF" de novo.'); return }
  try {
    const pdf = await pdfDoDiario(pedido.phone, pedido.itineraryId)
    if (!pdf) { res.status(404).type('text/plain; charset=utf-8').send('Diário não encontrado.'); return }
    res.set('Content-Type', 'application/pdf').set('Content-Disposition', `attachment; filename="${pdf.nome}"`).send(Buffer.from(pdf.bytes))
  } catch (err) { log.error('erro ao montar o PDF do diário', err, { phone: pedido.phone, step: 'v2-dia' }); res.status(500).type('text/plain; charset=utf-8').send('Não consegui montar o PDF agora. Tente de novo em instantes.') }
})

export default router
