// Pagamentos pela AbacatePay (API v2), uma cobrança por compra.
// - No app: Pix direto na tela (QR Code + copia e cola), sem formulário.
// - No WhatsApp: a Sol manda o link do checkout daquela pessoa (só Pix).
// - Cartão digitado não entra no lançamento (D-554); Google Pay e Apple Pay ainda em aberto.
// - Cada cobrança leva a nossa referência (ref). O aviso de pagamento (webhook) volta com
//   ela e o servidor libera exatamente o que foi comprado.
// Preços vêm de config.regras (RA-PAG-06). Tabela: sol_pagamentos.
import axios from 'axios'
import crypto from 'crypto'
import prisma, { getOrCreateConversation, updateConversation } from './database.service'
import { cotaDe } from './cota.service'
import { config } from '../config'
import { log } from '../logger'
import { guiaLiberadaAte } from './guia-liberada'

const API = 'https://api.abacatepay.com/v2'
// Chave pública da AbacatePay para a assinatura dos webhooks (igual para todas as contas;
// documentação: Notificações → Segurança). Não é segredo.
const CHAVE_PUBLICA_ABACATE =
  't9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9'

export type TipoCompra = 'roteiro' | 'guia_dia' | 'guia_mes'
const PRODUTO: Record<TipoCompra, { externalId: string; nome: string }> = {
  roteiro: { externalId: 'sol-roteiro-dia', nome: 'Sol - Dia de roteiro' },
  guia_dia: { externalId: 'sol-guia-dia', nome: 'Sol - Guia Sol (1 dia)' },
  guia_mes: { externalId: 'sol-guia-mes', nome: 'Sol - Guia Sol (30 dias)' },
}
const centavos = (reais: number) => Math.round(reais * 100)
export const precoUnitario = (tipo: TipoCompra) =>
  centavos(tipo === 'roteiro' ? config.regras.diaRoteiroPreco : tipo === 'guia_dia' ? config.regras.guiaPrecoDia : config.regras.guiaPrecoMes)

const cab = () => ({ Authorization: `Bearer ${config.abacatePay.token}`, 'Content-Type': 'application/json' })
const hojeBrasil = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const somarDias = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const reais = (c: number) => `R$ ${(c / 100).toFixed(2).replace('.', ',')}`

// RA-ROT-02: com roteiro grátis disponível na semana, o 1º dia é grátis e os outros pagos;
// sem grátis, todos pagos. Com a Guia não há cobrança por dia.
// Dias de uma viagem, como o fundador conta (13/11): sair hoje e voltar amanhã é 1 dia.
// Ou seja, dias = volta − chegada, e ir e voltar no mesmo dia também é 1 dia.
// É a conta usada para o limite de dias e para o preço. (O texto do roteiro continua
// cobrindo todas as datas: o dia da chegada e o da volta.)
export function diasDaViagem(chegada: string, saida: string): number {
  const n = Math.round((Date.parse(`${saida}T12:00:00Z`) - Date.parse(`${chegada}T12:00:00Z`)) / 86400000)
  return Number.isFinite(n) ? Math.max(1, n) : 1
}

export interface PrecoDoRoteiro {
  diasPagos: number; valorCentavos: number; temGratis: boolean
  // Com a Guia e a cota usada (RA-ROT-03): qual limite acabou e quando renova. O roteiro sai avulso, sem bloquear (D-287).
  cotaDaGuia?: { acabou: 'semana' | 'mes'; renovaEm: string }
  // Sem a Guia e sem cota na semana: o 1º dia sai por um crédito de roteiro ganho por indicação (RA-IND-08)
  usaCredito?: boolean
}
export async function precoDoRoteiro(phone: string, dias: number): Promise<PrecoDoRoteiro> {
  // Modo grátis de teste (DEMO_FREE_MODE): o app avisa "roteiros grátis durante o teste", então nenhum dia é cobrado.
  // (Até 13/11 esta conta ignorava o modo de teste e cobrava os dias além do primeiro.)
  if (config.demoFreeMode) return { diasPagos: 0, valorCentavos: 0, temGratis: true }
  const conv = await getOrCreateConversation(phone)
  const cota = await cotaDe(phone, !!conv.hasCompanion)
  if (conv.hasCompanion) {
    // Dentro da cota não há cobrança por dia. Cota usada: todos os dias saem avulsos.
    if (!cota.acabou) return { diasPagos: 0, valorCentavos: 0, temGratis: true }
    const renovaEm = cota.acabou === 'mes' ? cota.mes!.renovaEm : cota.renovaEm
    return { diasPagos: dias, valorCentavos: dias * precoUnitario('roteiro'), temGratis: false, cotaDaGuia: { acabou: cota.acabou, renovaEm } }
  }
  const daSemana = cota.usados < config.regras.roteirosGratisSemana
  const usaCredito = !daSemana && (cota.creditosRoteiro ?? 0) > 0
  const temGratis = daSemana || usaCredito
  const diasPagos = Math.max(0, dias - (temGratis ? 1 : 0))
  return { diasPagos, valorCentavos: diasPagos * precoUnitario('roteiro'), temGratis, ...(usaCredito ? { usaCredito } : {}) }
}

export interface Pagamento {
  ref: string; phone: string; tipo: TipoCompra; dias: number; valor_centavos: number; status: string; origem: string
  pedido: any; pix_id: string | null; br_code: string | null; qr_base64: string | null; expira_em: Date | null
  checkout_id: string | null; checkout_url: string | null; metodo: string | null; pago_em: Date | null
}

export async function lerPagamento(ref: string): Promise<Pagamento | null> {
  // ref é sempre um UUID gerado por nós; qualquer outra coisa (inclusive byte nulo) nem vai ao banco
  if (!/^[0-9a-f-]{8,40}$/i.test(ref)) return null
  const r = await prisma.$queryRaw<Pagamento[]>`select * from public.sol_pagamentos where ref = ${ref}`
  return r[0] ?? null
}

// Cria a compra (ainda sem cobrança na AbacatePay)
export async function criarCompra(phone: string, tipo: TipoCompra, dias: number, origem: 'app' | 'whatsapp', pedido?: unknown): Promise<Pagamento> {
  const quantidade = tipo === 'guia_mes' ? 1 : dias
  const valor = quantidade * precoUnitario(tipo)
  const ref = crypto.randomUUID()
  await prisma.$executeRaw`
    insert into public.sol_pagamentos (ref, phone, tipo, dias, valor_centavos, origem, pedido)
    values (${ref}, ${phone}, ${tipo}, ${quantidade}, ${valor}, ${origem}, ${pedido ? JSON.stringify(pedido) : null}::jsonb)`
  return (await lerPagamento(ref))!
}

// Pix direto (checkout transparente): devolve o copia e cola e a imagem do QR Code
export async function gerarPix(ref: string): Promise<Pagamento> {
  const p = await lerPagamento(ref)
  if (!p) throw new Error('pagamento não encontrado')
  if (p.status === 'pago') return p
  if (p.pix_id && p.expira_em && p.expira_em.getTime() > Date.now() + 60_000) return p // QR ainda válido
  const { data } = await axios.post(`${API}/transparents/create`, {
    method: 'PIX',
    data: { amount: p.valor_centavos, expiresIn: 1800, description: PRODUTO[p.tipo].nome, externalId: `${ref}-${Date.now()}`, metadata: { ref } },
  }, { headers: cab(), timeout: 20000 })
  const d = data?.data
  if (!d?.id || !d?.brCode) throw new Error(`AbacatePay não devolveu o Pix: ${JSON.stringify(data?.error ?? data).slice(0, 200)}`)
  await prisma.$executeRaw`
    update public.sol_pagamentos set pix_id = ${d.id}, br_code = ${d.brCode}, qr_base64 = ${d.brCodeBase64 ?? null}, expira_em = ${new Date(d.expiresAt)}
    where ref = ${ref}`
  return (await lerPagamento(ref))!
}

// Produtos do checkout (link de pagamento do WhatsApp): criados uma vez na loja, com o preço atual
const produtosProntos = new Set<string>()
async function garantirProduto(tipo: TipoCompra): Promise<string> {
  const { externalId, nome } = PRODUTO[tipo]
  const preco = precoUnitario(tipo)
  const id = `${externalId}-${preco}` // preço novo = produto novo (o antigo fica como está)
  if (produtosProntos.has(id)) return id
  const lista = await axios.get(`${API}/products/list`, { headers: cab(), timeout: 20000 })
  const existe = (lista.data?.data ?? []).some((x: any) => x.externalId === id && x.status === 'ACTIVE')
  if (!existe) {
    await axios.post(`${API}/products/create`, { externalId: id, name: nome, price: preco, currency: 'BRL' }, { headers: cab(), timeout: 20000 })
    log.info('produto criado na AbacatePay', { step: 'pagamento', data: { id, preco } })
  }
  produtosProntos.add(id)
  return id
}

// Checkout da AbacatePay: usado pelo link do WhatsApp. Só Pix: o cartão digitado não entra no lançamento
// (D-554, 22/12/2026); volta numa versão futura. O parâmetro soCartaoDisponivel fica por compatibilidade:
// com ele, a resposta é sempre null (o app não oferece mais o cartão; app antigo recebe "use o Pix").
export async function gerarCheckout(ref: string, soCartaoDisponivel = false): Promise<string | null> {
  if (soCartaoDisponivel) return null
  const p = await lerPagamento(ref)
  if (!p) throw new Error('pagamento não encontrado')
  if (p.checkout_url) return p.checkout_url
  const produto = await garantirProduto(p.tipo)
  const volta = `${config.appPublicUrl}/app/pagar/${ref}`
  const { data } = await axios.post(`${API}/checkouts/create`, {
    items: [{ id: produto, quantity: p.dias }], methods: ['PIX'], externalId: ref, metadata: { ref }, returnUrl: volta, completionUrl: volta,
  }, { headers: cab(), timeout: 20000 })
  const d = data?.data
  if (!d?.url) throw new Error(`AbacatePay não devolveu o checkout: ${JSON.stringify(data?.error ?? data).slice(0, 200)}`)
  await prisma.$executeRaw`update public.sol_pagamentos set checkout_id = ${d.id}, checkout_url = ${d.url} where ref = ${ref}`
  return d.url
}

// Consulta direta na AbacatePay (reserva para quando o aviso atrasa): true se já está pago
export async function conferirNaAbacate(p: Pagamento): Promise<boolean> {
  try {
    if (p.pix_id) {
      const { data } = await axios.get(`${API}/transparents/check`, { params: { id: p.pix_id }, headers: cab(), timeout: 15000 })
      if (data?.data?.status === 'PAID') return true
    }
    if (p.checkout_id) {
      const { data } = await axios.get(`${API}/checkouts/get`, { params: { id: p.checkout_id }, headers: cab(), timeout: 15000 })
      if (data?.data?.status === 'PAID') return true
    }
  } catch (err) {
    log.warn('consulta de pagamento falhou', { step: 'pagamento', data: { ref: p.ref, error: (err as Error).message } })
  }
  return false
}

// Assinatura do webhook: HMAC-SHA256 do corpo bruto com a chave pública, em base64
export function assinaturaAbacateConfere(rawBody: Buffer | undefined, assinatura: string): boolean {
  if (!rawBody || !assinatura) return false
  const esperado = Buffer.from(crypto.createHmac('sha256', CHAVE_PUBLICA_ABACATE).update(rawBody).digest('base64'))
  const recebido = Buffer.from(assinatura)
  return esperado.length === recebido.length && crypto.timingSafeEqual(esperado, recebido)
}

// Marca como pago uma única vez (devolve o pagamento só na primeira confirmação)
export async function marcarPago(ref: string, metodo: string | null): Promise<Pagamento | null> {
  const r = await prisma.$queryRaw<Pagamento[]>`
    update public.sol_pagamentos set status = 'pago', pago_em = now(), metodo = ${metodo}
    where ref = ${ref} and status = 'pendente' returning *`
  return r[0] ?? null
}

// Guia comprada: liga agora e vale até o fim dos dias (soma ao prazo que já existir)
export async function liberarGuia(phone: string, dias: number): Promise<string> {
  const hoje = hojeBrasil()
  const cad = await prisma.$queryRaw<{ guia_ate: Date | null }[]>`select guia_ate from public.sol_cadastro where phone = ${phone}`
  const atual = cad[0]?.guia_ate ? cad[0].guia_ate.toISOString().slice(0, 10) : null
  // Com a Guia liberada para todos, os dias comprados começam a contar depois da liberação (ninguém paga por dia que já é grátis)
  const liberada = guiaLiberadaAte(phone)
  const inicio = [hoje, atual && atual >= hoje ? somarDias(atual, 1) : '', liberada ? somarDias(liberada, 1) : ''].sort().pop()!
  const ate = somarDias(inicio, dias - 1)
  await prisma.$executeRaw`
    insert into public.sol_cadastro (phone, guia_ate, atualizado_em) values (${phone}, ${ate}::date, now())
    on conflict (phone) do update set guia_ate = ${ate}::date, guia_terminou_em = null, atualizado_em = now()`
  await updateConversation(phone, { hasCompanion: true })
  return ate
}
