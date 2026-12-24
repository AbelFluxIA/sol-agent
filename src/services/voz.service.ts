// Conversa por voz em tempo real (V2 · VOZ). Aqui ficam o tempo de cada conta, quem pode usar e as instruções
// da voz. A ligação em tempo real (app ↔ servidor ↔ Gemini Live) está em routes/voz.ws.ts.
// - Sem a Guia: 2 minutos por mês (D-555, revisa a D-490). Com a Guia: uso justo por dia (limite alto, em parâmetro).
// - O áudio não é guardado. O texto do que foi dito entra no histórico da conversa, igual à conversa escrita (RA-VOZ-03, 07).
// - Para o provedor de voz vai só o necessário: nada de nome, telefone, e-mail ou CPF (RA-VOZ-07, RA-V2-10).
import prisma, { getOrCreateConversation, getLatestItinerary, phoneVariants } from './database.service'
import { lerCadastro } from './presenca.service'
import { config } from '../config'
import { estaDesbloqueado } from './equipe.service'

export type PeriodoDaVoz = 'mes' | 'dia'
export interface SituacaoDaVoz {
  disponivel: boolean
  motivo?: 'desligada' | 'limite'
  comGuia: boolean
  periodo: PeriodoDaVoz
  limiteSeg: number
  usadoSeg: number
  restanteSeg: number
}

const hojeBR = (agora = new Date()) => agora.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const SEM_LIMITE = 24 * 3600

// Equipe = telefones de administração (ADMIN_PHONES), com e sem o 9, como no resto do app
export const ehDaEquipe = (phone: string) => { const meus = new Set(phoneVariants(phone.replace(/\D/g, ''))); return config.adminPhones.some(a => phoneVariants(a).some(v => meus.has(v))) }

// A conta vê o botão de voz? (o tempo que sobra é conferido na hora de abrir)
export function vozLigadaPara(phone: string): boolean {
  if (config.voz.ligadaPara === 'nao') return false
  if (config.revisor.phone && phone === config.revisor.phone) return false // conta das lojas: a voz ainda não foi revisada
  return config.voz.ligadaPara === 'todos' || ehDaEquipe(phone)
}

// Som da Sol ao chegar mensagem na conversa do app (RA-SOL-14, D-587). SOM_DA_SOL: "equipe" (padrão), "todos"
// ou "desligado". O arquivo de som que existe ainda é rascunho: por isso só a equipe ouve e vê o interruptor.
// Com o som final pronto, abrir para todo mundo é trocar para SOM_DA_SOL=todos (app antigo ignora o campo).
export function somDaSolPara(phone: string): boolean {
  const quem = (process.env.SOM_DA_SOL || 'equipe').trim().toLowerCase()
  if (quem === 'desligado') return false
  return quem === 'todos' || ehDaEquipe(phone)
}

export async function usoDaVoz(phone: string, periodo: PeriodoDaVoz, agora = new Date()): Promise<number> {
  const hoje = hojeBR(agora)
  const desde = periodo === 'dia' ? hoje : `${hoje.slice(0, 8)}01`
  const [r] = await prisma.$queryRaw<{ s: number }[]>`select coalesce(sum(segundos), 0)::int s from public.sol_voz_uso where phone = ${phone} and dia >= ${desde}::date and dia <= ${hoje}::date`
  return Number(r?.s ?? 0)
}

export async function situacaoDaVoz(phone: string): Promise<SituacaoDaVoz> {
  const conv = await getOrCreateConversation(phone)
  const comGuia = !!conv.hasCompanion
  const periodo: PeriodoDaVoz = comGuia ? 'dia' : 'mes'
  const limiteSeg = estaDesbloqueado(phone) ? SEM_LIMITE : Math.round((comGuia ? config.voz.guiaMinDia : config.voz.gratisMinMes) * 60)
  if (!vozLigadaPara(phone)) return { disponivel: false, motivo: 'desligada', comGuia, periodo, limiteSeg, usadoSeg: 0, restanteSeg: 0 }
  const usadoSeg = await usoDaVoz(phone, periodo)
  const restanteSeg = Math.max(0, limiteSeg - usadoSeg)
  // Menos de 5 segundos não dá para uma frase: conta como acabado
  if (restanteSeg < 5) return { disponivel: false, motivo: 'limite', comGuia, periodo, limiteSeg, usadoSeg, restanteSeg: 0 }
  return { disponivel: true, comGuia, periodo, limiteSeg, usadoSeg, restanteSeg }
}

// Soma o tempo usado no dia de hoje (chamado durante a conversa e no fim dela)
export async function somarUsoDaVoz(phone: string, segundos: number, novaSessao: boolean): Promise<void> {
  const s = Math.max(0, Math.round(segundos))
  if (!s && !novaSessao) return
  const n = novaSessao ? 1 : 0
  await prisma.$executeRaw`
    insert into public.sol_voz_uso (phone, dia, segundos, sessoes) values (${phone}, ${hojeBR()}::date, ${s}, ${n})
    on conflict (phone, dia) do update set segundos = sol_voz_uso.segundos + excluded.segundos, sessoes = sol_voz_uso.sessoes + excluded.sessoes, atualizado_em = now()`
}

// O que a voz fala a partir da resposta escrita da Sol: sem links, sem marcação, sem emoji e sem texto longo demais
export function textoParaFalar(texto: string): string {
  return texto
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*_#`>~]/g, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .slice(0, 1500)
}

const IDIOMAS: Record<string, { codigo: string; nome: string }> = {
  pt: { codigo: 'pt-BR', nome: 'português do Brasil' },
  en: { codigo: 'en-US', nome: 'inglês' },
  es: { codigo: 'es', nome: 'espanhol' },
  ar: { codigo: 'ar', nome: 'árabe' },
  zh: { codigo: 'zh-Hans', nome: 'chinês simplificado' },
}
export const idiomaDaVoz = (pedido: unknown) => IDIOMAS[String(pedido ?? '').slice(0, 2).toLowerCase()] ?? IDIOMAS.pt

const idadeEm = (nasc: string) => { const h = new Date(); const n = new Date(`${nasc}T12:00:00Z`); let i = h.getUTCFullYear() - n.getUTCFullYear(); if (h.getUTCMonth() < n.getUTCMonth() || (h.getUTCMonth() === n.getUTCMonth() && h.getUTCDate() < n.getUTCDate())) i--; return i }

// Instruções da voz. Só contexto de viagem: destino e datas. Nada de nome, telefone, e-mail, documento ou hospedagem.
export async function instrucoesDaVoz(phone: string, idioma: { codigo: string; nome: string }): Promise<string> {
  const [conv, it, cad] = await Promise.all([
    getOrCreateConversation(phone),
    getLatestItinerary(phone).catch(() => null),
    lerCadastro(phone).catch(() => null),
  ])
  const agora = new Date()
  const quando = agora.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const destino = it?.destination || conv.destination || ''
  const chegada = it?.arrivalDate || conv.arrivalDate || ''
  const saida = it?.departureDate || conv.departureDate || ''
  const viagem = destino ? `Viagem da pessoa: ${destino}${chegada ? `, de ${chegada}` : ''}${saida ? ` a ${saida}` : ''}.` : 'A pessoa ainda não tem viagem marcada na Sol.'
  const menor = cad?.nascimento && idadeEm(cad.nascimento) < 18
  return [
    'Você é a voz da Sol, assistente de viagem do app Sol: feminina, próxima, alegre e direta. Esta é uma conversa por voz em tempo real.',
    `Fale em ${idioma.nome}, a não ser que a pessoa fale em outro idioma: aí responda no idioma dela.`,
    'Como falar: frases curtas e naturais, no máximo 3 frases por vez. Não leia links, endereços completos, telefones, códigos nem listas longas. A resposta completa aparece escrita na tela; quando ajudar, diga que os detalhes estão na tela.',
    'Use a função perguntar_a_sol para TUDO que não for só cumprimento, agradecimento ou conversa sem assunto: lugares, o que tem perto, restaurantes, roteiro, troca de parada ou de horário, tempo, eventos, transporte, segurança, preços, Guia, compras, conta, fotos e dúvidas sobre o app. Passe na função o pedido completo, com as palavras da pessoa. Não invente lugar, horário, preço ou informação: espere a função. Depois, conte a resposta dela de forma curta e fiel, sem acrescentar fatos. Se a resposta da função fizer uma pergunta, faça a pergunta.',
    'Ajuste no roteiro só vale depois de você repetir o que entendeu e a pessoa confirmar. Quando a pessoa confirmar ("sim", "pode"), chame a função de novo com a confirmação.',
    'Pela voz você nunca paga, compra, cancela, exclui conta nem aciona o SOS: diga que isso é feito na tela, pelo botão que aparece. Se a pessoa disser que está em perigo ou precisa de socorro, diga para tocar no botão vermelho SOS, no alto da tela, onde estão os telefones de emergência.',
    'Nunca peça nem repita nome, telefone, e-mail, CPF ou documento.',
    menor ? 'A conta é de uma pessoa menor de 18 anos: linguagem adequada, nada de bebida alcoólica, festa noturna ou conteúdo adulto.' : '',
    'Quando o sistema avisar que a pessoa ficou em silêncio, pergunte em uma frase curta se ela quer continuar.',
    `Agora: ${quando} (horário de Brasília). ${viagem}`,
  ].filter(Boolean).join('\n')
}
