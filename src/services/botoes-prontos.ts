// Botões prontos da conversa (RA-SOL-10, D-468).
// - Entrada: 3 a 4 botões escolhidos pelo momento (com ou sem roteiro em andamento).
// - Continuação: até 3 botões ligados à resposta. A própria Sol escreve na última linha
//   "[BOTOES: a | b | c]"; aqui a linha sai do texto e vira a lista de botões.
// - Nenhum botão fala de pagamento, compra, cancelamento, exclusão ou SOS (RA-SOL-04).
// - Botão com "tela" abre a tela no app, não envia mensagem. "local" manda a posição junto.

import prisma from './database.service'

export interface BotaoPronto { texto: string; tela?: string; local?: boolean }

const MARCA = /[ \t]*[\[【]\s*BOT[OÕ]ES?\s*:?([^\]\n】]*)[\]】]?[ \t]*$/gim // no fim de uma linha (a IA às vezes cola na última frase)
// Linha da marca cortada no meio (resposta truncada): também não aparece para a pessoa
const MARCA_SOLTA = /\n?[ \t]*\[\s*BOT[OÕ]ES?\b[^\n]*$/i
const PROIBIDO = /\bpag(ar|o|ue|amento)|compr(ar|a|e)\b|assin(ar|atura|e)|cancel|\bsos\b|\bpix\b|reembols|estorn|exclu(ir|a|são)|apagar (a |minha )?conta|R\$|cart[aã]o|boleto|\b19[0-3]\b/i
export const TAMANHO_MAXIMO = 24 // cabe em uma linha no celular
export const TAMANHO_WHATSAPP = 20 // limite do título do botão no WhatsApp

export function limparBotoes(lista: string[]): string[] {
  const vistos = new Set<string>()
  const saida: string[] = []
  for (const bruto of lista) {
    const t = bruto.replace(/[*_`"“”]/g, '').replace(/^\s*(?:[-•\d.)]+\s*)/, '').replace(/\s+/g, ' ').trim()
    if (t.length < 2 || t.length > TAMANHO_MAXIMO || PROIBIDO.test(t) || /https?:|www\./i.test(t)) continue
    const chave = t.toLowerCase()
    if (vistos.has(chave)) continue
    vistos.add(chave)
    saida.push(t)
    if (saida.length === 3) break
  }
  return saida
}

// Tira a linha "[BOTOES: ...]" do texto e devolve os botões que ela trazia
export function separarBotoes(texto: string): { texto: string; botoes: string[] } {
  if (!texto || !/BOT[OÕ]ES?/i.test(texto)) return { texto, botoes: [] }
  let achados: string[] = []
  let limpo = texto.replace(MARCA, (_m, dentro: string) => {
    achados = String(dentro ?? '').split(/\s*[|;]\s*/)
    return ''
  })
  limpo = limpo.replace(MARCA_SOLTA, '')
  return { texto: limpo.replace(/\n{3,}/g, '\n\n').trim(), botoes: limparBotoes(achados) }
}

// Botões da última resposta de cada pessoa: a rota do app lê logo depois de responder
const pendentes = new Map<string, { botoes: BotaoPronto[]; em: number }>()

export function guardarBotoes(phone: string, botoes: BotaoPronto[]): void {
  if (botoes.length) pendentes.set(phone, { botoes: botoes.slice(0, 3), em: Date.now() })
}
export function esquecerBotoes(phone: string): void { pendentes.delete(phone) }
export function pegarBotoes(phone: string): BotaoPronto[] {
  const p = pendentes.get(phone)
  pendentes.delete(phone)
  return p && Date.now() - p.em < 120_000 ? p.botoes : []
}

// Botões de entrada, pelo momento da pessoa (TODO-688)
const SEM_ROTEIRO: BotaoPronto[] = [
  { texto: 'Criar um roteiro', tela: '/app/criar' },
  { texto: 'O que tem perto de mim?', local: true },
  { texto: 'Está aberto agora?' },
  { texto: 'Como está o tempo?', local: true },
]
const COM_ROTEIRO: BotaoPronto[] = [
  { texto: 'Próxima parada' },
  { texto: 'Trocar uma parada' },
  { texto: 'Onde comer perto?', local: true },
  { texto: 'Como chegar' },
]

// Conversa da Sol (aba Sol): planejar e conversar. Conversa da Guia (aba Guia Sol): acompanhar a viagem
// em tempo real. Cada uma abre com os seus botões (D-262); app antigo, que não diz o modo, recebe os de sempre.
const POR_MODO: Record<'sol' | 'guia', { sem: BotaoPronto[]; com: BotaoPronto[] }> = {
  sol: {
    sem: [
      { texto: 'Criar um roteiro', tela: '/app/criar' },
      { texto: 'Ideias de viagem' },
      { texto: 'O que levar na mala?' },
      { texto: 'Como está o tempo?', local: true },
    ],
    com: [
      { texto: 'Abrir o roteiro', tela: '/app/roteiro' },
      { texto: 'Trocar uma parada' },
      { texto: 'O que levar na mala?' },
      { texto: 'Criar outro roteiro', tela: '/app/criar' },
    ],
  },
  guia: {
    sem: [
      { texto: 'O que fazer agora?', local: true },
      { texto: 'Onde comer perto?', local: true },
      { texto: 'Vai chover hoje?', local: true },
      { texto: 'Tem evento hoje?', local: true },
    ],
    com: [
      { texto: 'Próxima parada' },
      { texto: 'Como chegar' },
      { texto: 'Onde comer perto?', local: true },
      { texto: 'Vai chover hoje?', local: true },
    ],
  },
}

// O app pede a conversa a cada poucos segundos: a resposta vale por 5 minutos, sem ir ao banco de novo
const entradaGuardada = new Map<string, { emViagem: boolean; em: number }>()

export async function botoesDeEntrada(phone: string, modo?: string): Promise<BotaoPronto[]> {
  let g = entradaGuardada.get(phone)
  if (!g || Date.now() - g.em >= 300_000) {
    g = { emViagem: await estaEmViagem(phone), em: Date.now() }
    if (entradaGuardada.size > 5000) entradaGuardada.clear()
    entradaGuardada.set(phone, g)
  }
  if (modo === 'sol' || modo === 'guia') return g.emViagem ? POR_MODO[modo].com : POR_MODO[modo].sem
  return g.emViagem ? COM_ROTEIRO : SEM_ROTEIRO
}

async function estaEmViagem(phone: string): Promise<boolean> {
  try {
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    const conv = await prisma.conversation.findUnique({ where: { phone }, select: { arrivalDate: true, departureDate: true } })
    return !!conv?.arrivalDate && !!conv?.departureDate && conv.arrivalDate <= hoje && hoje <= conv.departureDate
  } catch {
    return false
  }
}
