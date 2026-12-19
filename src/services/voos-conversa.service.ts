// V2 · VOO-04: a Sol busca passagens dentro da conversa (app e WhatsApp), quando a pessoa pergunta por voo.
// Usa a mesma busca da tela de voos (voos.service). A Sol não vende nem reserva: mostra as opções e leva à tela
// do app, onde aparece o site de quem vende. Só a origem, o destino e a data saem para o fornecedor da busca.
import OpenAI from 'openai'
import { config } from '../config'
import { log } from '../logger'
import { veV2 } from './equipe.service'
import { lerCadastro } from './presenca.service'
import { excedeu, podeHoje } from '../middleware/limites'
import { ErroDeVoos, aeroportoDaCidade, buscarPassagens, origemPadrao, validarBusca, voosLigado, type Opcao, type Trecho } from './voos.service'
import type { BotaoPronto } from './botoes-prontos'
import type { Canal } from './canal.service'

export const NOME_DA_FERRAMENTA_DE_VOOS = 'buscar_passagens'

export const ferramentaDeVoos: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: NOME_DA_FERRAMENTA_DE_VOOS,
    description:
      'Busca preços de passagem aérea entre duas cidades em uma data, em tempo real. Use SOMENTE quando o cliente pedir preço de passagem, voo ou "quanto custa voar" e já tiver dito a cidade de saída, a cidade de chegada e o dia da ida. Se faltar a origem, o destino ou o dia, PERGUNTE antes e não chame a ferramenta. Nunca invente data, cidade nem preço. Não use para horário ou situação de um voo já comprado.',
    parameters: {
      type: 'object',
      properties: {
        origem: { type: 'string', description: 'Cidade de saída, como o cliente disse (ex.: "João Pessoa"), ou o código de 3 letras do aeroporto (ex.: "JPA").' },
        destino: { type: 'string', description: 'Cidade de chegada, como o cliente disse, ou o código de 3 letras do aeroporto.' },
        ida: { type: 'string', description: 'Data da ida no formato AAAA-MM-DD.' },
        volta: { type: 'string', description: 'Data da volta no formato AAAA-MM-DD. Só preencha se o cliente pediu ida e volta.' },
        adultos: { type: 'number', description: 'Quantos adultos. Sem informação, use 1.' },
      },
      required: ['origem', 'destino', 'ida'],
    },
  },
}

export interface ArgsDeVoos { origem?: unknown; destino?: unknown; ida?: unknown; volta?: unknown; adultos?: unknown }

const idade = (nasc: string) => { const h = new Date(); const n = new Date(`${nasc}T12:00:00Z`); let i = h.getUTCFullYear() - n.getUTCFullYear(); if (h.getUTCMonth() < n.getUTCMonth() || (h.getUTCMonth() === n.getUTCMonth() && h.getUTCDate() < n.getUTCDate())) i--; return i }

/** A ferramenta só entra na conversa de quem tem a V2, com a busca ligada, e não é menor de idade (RA-VOO-12). */
export async function podeBuscarVoosNaConversa(phone: string): Promise<boolean> {
  if (!veV2(phone) || !voosLigado()) return false
  try {
    const cadastro = await lerCadastro(phone)
    return !(cadastro.nascimento && idade(cadastro.nascimento) < 18)
  } catch { return false }
}

const IATA = /^[A-Za-z]{3}$/
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
const dataPorExtenso = (iso: string) => { const d = new Date(`${iso}T12:00:00Z`); return `${DIAS[d.getUTCDay()]}, ${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` }
const hora = (local: string) => local.slice(11, 16)
const duracao = (min: number) => (min > 0 ? `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}` : '')
const preco = (o: Opcao) => (o.moeda === 'BRL' ? `R$ ${Math.round(o.preco).toLocaleString('pt-BR')}` : `${Math.round(o.preco).toLocaleString('pt-BR')} ${o.moeda}`)
const paradas = (t: Trecho) => (t.escalas === 0 ? 'direto' : t.escalas === 1 ? `1 parada (${t.segmentos[0].destino})` : `${t.escalas} paradas`)
const linhaDoTrecho = (t: Trecho) => [`${hora(t.partida)} ${t.origem} → ${hora(t.chegada)} ${t.destino}`, duracao(t.duracaoMin), paradas(t)].filter(Boolean).join(' · ')

async function aeroporto(texto: unknown): Promise<{ codigo: string; nome: string } | null> {
  const t = String(texto ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  if (!t) return null
  if (IATA.test(t)) return { codigo: t.toUpperCase(), nome: t.toUpperCase() }
  const achado = await aeroportoDaCidade(t)
  return achado ? { codigo: achado.codigo, nome: achado.cidade } : null
}

/** Monta a resposta da Sol com até 3 opções. Nunca lança: em erro, devolve um texto que explica o que houve. */
export async function passagensNaConversa(phone: string, args: ArgsDeVoos, canal: Canal): Promise<{ texto: string; botoes: BotaoPronto[] }> {
  const semBotao: BotaoPronto[] = []
  try {
    if (!(await podeBuscarVoosNaConversa(phone))) return { texto: 'A busca de passagens não está disponível para a sua conta agora.', botoes: semBotao }
    if (excedeu('voos-buscar', phone, 6, 60_000)) return { texto: 'Foram muitas buscas de passagem em seguida. Espere um minuto e me peça de novo.', botoes: semBotao }
    if (!podeHoje('voos-buscar', phone, 40)) return { texto: 'Você já fez muitas buscas de passagem hoje. Amanhã eu busco de novo.', botoes: semBotao }

    // Sem a cidade de saída (ou com "não informado"), vale a cidade de origem que a pessoa deixou guardada
    const semOrigem = !String(args.origem ?? '').trim() || /n[ãa]o\s+(informad|sei|dit)|desconhecid|indefinid/i.test(String(args.origem))
    const [deDito, para] = await Promise.all([semOrigem ? Promise.resolve(null) : aeroporto(args.origem), aeroporto(args.destino)])
    const guardada = deDito ? null : await origemPadrao(phone).catch(() => null)
    const de = deDito ?? (semOrigem && guardada ? { codigo: guardada.codigo, nome: guardada.cidade } : null)
    if (!de && semOrigem) return { texto: 'De qual cidade você vai sair?', botoes: semBotao }
    if (!de || !para) {
      const qual = !de && !para ? 'a cidade de saída e a de chegada' : !de ? 'a cidade de saída' : 'a cidade de chegada'
      return { texto: `Não achei aeroporto para ${qual}. Me diga a cidade com o estado ou o país, ou o aeroporto mais perto.`, botoes: semBotao }
    }
    const pedido = validarBusca({ origem: de.codigo, destino: para.codigo, ida: args.ida, volta: args.volta || null, adultos: args.adultos })
    if (typeof pedido === 'string') return { texto: pedido === 'Informe a data da ida.' ? 'Para qual dia você quer a ida?' : pedido, botoes: semBotao }

    const busca = await buscarPassagens(pedido)
    const lugar = (l: { nome: string }, codigo: string) => (l.nome.toUpperCase() === codigo ? codigo : `${l.nome} (${codigo})`)
    const titulo = `${lugar(de, pedido.origem)} → ${lugar(para, pedido.destino)} · ${dataPorExtenso(pedido.ida)}${pedido.volta ? ` · volta ${dataPorExtenso(pedido.volta)}` : ''}`
    const caminho = `/app/v2/voos?de=${pedido.origem}&para=${pedido.destino}&ida=${pedido.ida}${pedido.volta ? `&volta=${pedido.volta}` : ''}`
    const botoes: BotaoPronto[] = [{ texto: 'Abrir a tela de voos', tela: caminho }, { texto: 'Outro dia' }, { texto: pedido.volta ? 'Só a ida' : 'Ver a volta' }]

    if (!busca.opcoes.length) {
      return { texto: `${titulo}\n\nNão achei passagem para esse dia. Quer que eu veja outro dia?`, botoes: [{ texto: 'Outro dia' }] }
    }
    const opcoes = busca.opcoes.slice(0, 3)
    const consultado = new Date(busca.consultadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })
    const quem = `${pedido.adultos === 1 ? '1 adulto' : `${pedido.adultos} adultos`}`
    const resumo = `${opcoes.length === 1 ? '1 opção' : `${opcoes.length} opções`}${pedido.volta ? ' de ida e volta' : ' de ida'}, da mais barata para a mais cara. ${pedido.volta ? 'Ida e volta' : 'Só ida'}, ${quem}. Consultado às ${consultado}.`
    const linhas = opcoes.map((o, i) => {
      const nome = o.mista ? 'Companhias diferentes' : o.ida.companhia || 'Companhia aérea'
      return [`${i + 1}. ${nome} · a partir de ${preco(o)}`, linhaDoTrecho(o.ida), o.volta ? `Volta: ${linhaDoTrecho(o.volta)}` : ''].filter(Boolean).join('\n')
    })
    const avisos = 'O valor pode mudar a qualquer momento e só é confirmado no site de quem vende. A Sol não reserva nem vende passagem.\nPara buscar, a Sol enviou só a origem, o destino e a data.'
    const ondeComprar = canal === 'whatsapp' ? `\n\nVeja onde comprar no app: ${config.appPublicUrl}${caminho}` : ''
    return { texto: `${titulo}\n${resumo}\n\n${linhas.join('\n\n')}\n\n${avisos}${ondeComprar}`, botoes }
  } catch (err) {
    if (err instanceof ErroDeVoos) return { texto: err.status === 429 ? err.message : 'Não consegui buscar as passagens agora. Tente de novo daqui a pouco.', botoes: semBotao }
    log.error('erro ao buscar passagens na conversa', err, { phone, step: 'v2-voo' })
    return { texto: 'Não consegui buscar as passagens agora. Tente de novo daqui a pouco.', botoes: semBotao }
  }
}
