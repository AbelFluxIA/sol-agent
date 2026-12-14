// App baixado da loja (Google Play ou App Store) x navegador.
// Nos apps de loja não aparece preço, botão de compra nem Pix (D-393), e o pagamento, quando existir,
// é só o da própria loja (D-403). O servidor reconhece o app de loja pelo próprio pedido:
// - versões novas mandam o cabeçalho X-Sol-App (android | ios);
// - as já publicadas são reconhecidas pela origem do pedido, que no app de loja é sempre "localhost" sem porta.
import type { Request } from 'express'

export type AppDeLoja = 'android' | 'ios'
const ORIGENS: Record<string, AppDeLoja> = { 'capacitor://localhost': 'ios', 'ionic://localhost': 'ios', 'https://localhost': 'android', 'http://localhost': 'android' }

export function appDeLojaDoPedido(req: Request): AppDeLoja | null {
  const dito = String(req.headers['x-sol-app'] ?? '').toLowerCase()
  if (dito === 'android' || dito === 'ios') return dito
  return ORIGENS[String(req.headers.origin ?? '').toLowerCase()] ?? null
}

// Para o que roda fora de um pedido (roteiro montado em segundo plano, resposta da conversa):
// vale o último lugar por onde a pessoa falou com o servidor, por até 12 horas.
const VALE = 12 * 3600_000
const ultimo = new Map<string, number>()
export function marcarOrigemDoPedido(phone: string, req: Request): void {
  if (appDeLojaDoPedido(req)) ultimo.set(phone, Date.now())
  else ultimo.delete(phone)
}
export function estaNoAppDeLoja(phone: string): boolean {
  const em = ultimo.get(phone)
  if (!em) return false
  if (Date.now() - em > VALE) { ultimo.delete(phone); return false }
  return true
}

// Rede de segurança para a conversa no app de loja: tira da resposta qualquer frase que cite o preço da Guia
// ou do roteiro, Pix ou link de pagamento. Valores de passeio e de restaurante do roteiro não são mexidos.
const VENDA = /(R\$\s?\d+[.,]\d{2}\s*(por dia|por 30 dias|por mais 30 dias|por m[eê]s|por dia a mais)|\bpix\b|abacatepay|\/app\/pagar\/|\/app\/guia\?renovar)/i
export function semVendaNaResposta(texto: string): string {
  if (!VENDA.test(texto)) return texto
  const linhas = texto.split('\n').map(linha => {
    if (!VENDA.test(linha)) return linha
    const frases = linha.split(/(?<=[.!?])\s+/).filter(f => !VENDA.test(f))
    return frases.join(' ').trim()
  })
  return linhas.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
