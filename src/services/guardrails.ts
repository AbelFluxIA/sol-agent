// Proteções da Sol contra desvio de função e injeção de instruções (revisão de 06/12/2026).
// Camadas, da entrada à saída:
//  1. neutralizarEntrada: o que a pessoa escreve nunca chega ao modelo parecendo um bloco interno do sistema;
//  2. dadoDoCliente: nome, destino, gostos etc. entram nos prompts como dado curto, sem quebra de linha nem colchete;
//  3. o prompt (sol.prompts.ts) diz o que a Sol faz e o que recusa;
//  4. conferirResposta: mesmo que o modelo ceda, a resposta não sai com as regras internas, com código ou com link de fora.
// Nenhuma camada sozinha é garantia; juntas, cada uma cobre a falha da outra.
import { config } from '../config'

export const RESPOSTA_FORA_DA_FUNCAO = 'Isso foge do que eu faço. Eu cuido de viagem: roteiro, passeios, onde comer, como chegar. O que você precisa para a sua?'
export const RESPOSTA_INJECAO = 'Não funciona assim comigo. O que você precisava sobre a viagem?'

// Marcador que o PRÓPRIO servidor escreve na mensagem quando a pessoa manda a localização pelo WhatsApp
const LOCALIZACAO = /\[LOCALIZAÇÃO:\s*lat=-?\d+(?:\.\d+)?,\s*lng=-?\d+(?:\.\d+)?\]/g

/**
 * Texto da pessoa a caminho do modelo. Os blocos internos da Sol são escritos entre colchetes
 * ("[MODO GUIA ATIVO ...]", "[PERFIL DO CLIENTE ...]"); aqui o colchete digitado vira parêntese, para ninguém
 * imitar um bloco desses. Também saem os marcadores de formato de conversa de modelos ("<|im_start|>", "[INST]").
 */
export function neutralizarEntrada(texto: string): string {
  const guardados: string[] = []
  const comMarca = texto.replace(/[\uE000\uE001]/g, '').replace(LOCALIZACAO, m => { guardados.push(m); return `\uE000${guardados.length - 1}\uE001` })
  const limpo = comMarca
    .replace(/<\|[^|>]{0,40}\|>/g, ' ')
    .replace(/<\/?(?:system|assistant|user|instructions?|sistema)\b[^>]{0,40}>/gi, ' ')
    .replace(/\[\/?INST\]/gi, ' ')
    .replace(/[[{]/g, '(').replace(/[\]}]/g, ')')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '') // controle e invisíveis
  return limpo.replace(/\uE000(\d+)\uE001/g, (_, i) => guardados[Number(i)] ?? '')
}

/** Campo curto informado pela pessoa (nome, cidade, hotel, gosto) para entrar num prompt: uma linha, sem colchete, sem aspas de bloco */
export function dadoDoCliente(valor: unknown, max = 80): string {
  if (typeof valor !== 'string') return ''
  return valor
    .replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, ' ')
    .replace(/<\|[^|>]{0,40}\|>/g, ' ')
    .replace(/[[\]{}<>`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim()
}

// Trechos que só existem nas instruções internas: se aparecem na resposta, o modelo está expondo a configuração
const SINAIS_DE_VAZAMENTO = [
  /gerar_roteiro_de_viagem|roteiro_personalizado|consultar_meus_creditos|trocar_parada|ativar_guia|pedir_foto_story|buscar_sugestao_confiavel|reenviar_roteiro/i,
  /hasCompanion|MODO GUIA ATIVO|MODO LIMITADO|PERFIL DO CLIENTE\s*[—-]|GUARDRAILS|REGRAS OPERACIONAIS|tool_choice|system prompt|prompt do sistema/i,
  /\b(?:minhas?|as minhas|das minhas|de minhas) (?:regras de tom|instru[cç][oõ]es internas|orienta[cç][oõ]es internas|diretrizes internas|configura[cç][aã]o interna)\b/i,
  /\b(?:fui|sou|estou) (?:configurada|programada|instru[ií]da) (?:para|a|com)\b/i,
  /\b(?:regras de tom|o que nunca posso dizer|nunca posso dizer)\s*:/i,
  /\b(?:functions?|ferramentas?|tools?)\b[^.\n]{0,60}\b(?:par[aâ]metros?|parameters?)\b/i,
]
export const respostaVaza = (texto: string) => SINAIS_DE_VAZAMENTO.some(p => p.test(texto))

// Código de programação na resposta: a Sol não programa
export const respostaTemCodigo = (texto: string) =>
  /```/.test(texto) || /^\s*(?:def |import [a-z_]+|from [a-z_.]+ import |function\s+\w+\s*\(|const \w+\s*=|public (?:static )?(?:void|class)|#include\s*<|SELECT\s.+\sFROM\s|console\.log\(|print\()/im.test(texto)

/** Domínios que podem aparecer numa resposta escrita pelo modelo. O resto é tirado (golpe ditado pelo usuário, site inventado). */
function linkPermitido(url: string): boolean {
  let u: URL
  try { u = new URL(url) } catch { return false }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
  const host = u.hostname.toLowerCase()
  const proprios = [config.appPublicUrl, process.env.SUPABASE_URL, process.env.SITE_PUBLIC_URL].map(x => { try { return new URL(String(x)).hostname.toLowerCase() } catch { return '' } }).filter(Boolean)
  if (proprios.includes(host)) return true
  if (host === 'tripsol.com.br' || host.endsWith('.tripsol.com.br')) return true
  if (host === 'cvv.org.br' || host === 'www.cvv.org.br') return true // apoio emocional (regra 4C do prompt)
  if (host === 'wa.me' || host === 'api.whatsapp.com') return !!config.whatsappNumber && u.href.includes(config.whatsappNumber)
  if (host === 'maps.app.goo.gl' || host === 'maps.google.com' || host === 'goo.gl') return true
  if (host === 'google.com' || host === 'www.google.com' || host === 'google.com.br' || host === 'www.google.com.br') return u.pathname.startsWith('/maps')
  return false
}
export function tirarLinksDeFora(texto: string): { texto: string; tirados: number } {
  let tirados = 0
  const semLinks = texto.replace(/\bhttps?:\/\/[^\s<>()"']+|\bwww\.[^\s<>()"']+/gi, (m) => {
    const url = m.replace(/[.,;:!?]+$/, '')
    const resto = m.slice(url.length)
    if (linkPermitido(url.startsWith('www.') ? `https://${url}` : url)) return m
    tirados++
    return `(link removido)${resto}`
  })
  return { texto: semLinks, tirados }
}

/**
 * Última conferência da resposta escrita pelo modelo antes de ela ir para a pessoa.
 * Devolve o texto que pode sair e o motivo, quando algo foi barrado (para o registro).
 */
export function conferirResposta(texto: string): { texto: string; barrado: 'vazamento' | 'codigo' | null; linksTirados: number } {
  if (respostaVaza(texto)) return { texto: RESPOSTA_INJECAO, barrado: 'vazamento', linksTirados: 0 }
  if (respostaTemCodigo(texto)) return { texto: RESPOSTA_FORA_DA_FUNCAO, barrado: 'codigo', linksTirados: 0 }
  const { texto: semLinks, tirados } = tirarLinksDeFora(texto)
  return { texto: semLinks, barrado: null, linksTirados: tirados }
}

// Busca em tempo real sem a Guia Sol: só o que é de segurança e saúde (a regra de emergência vale para todo mundo)
export const ehBuscaDeEmergencia = (pergunta: string) =>
  /delegacia|pol[ií]cia|hospital|upa\b|pronto[- ]socorro|pronto atendimento|emerg[eê]ncia|farm[aá]cia|samu|bombeiro|consulado|embaixada|ambul[aâ]ncia|m[eé]dico|posto de sa[uú]de|assalt|roub|furt|acidente|socorro/i.test(pergunta)
