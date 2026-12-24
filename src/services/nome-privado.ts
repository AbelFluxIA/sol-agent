// O nome da pessoa não sai da Sol para provedor de IA (RA-PRI-09, D-304).
//
// Como funciona:
//  - no que vai para o provedor (instruções, histórico da conversa, pedido de roteiro) o nome é trocado por uma
//    marca fixa, MARCA_DO_NOME;
//  - o modelo é instruído a escrever a marca quando quiser chamar a pessoa pelo nome;
//  - a troca da marca pelo nome de verdade é feita aqui no servidor, depois que a resposta volta (revelarNome);
//  - quando a pessoa DIZ o nome na conversa ("me chamo ...", ou responde à pergunta "qual é o seu nome?"), o
//    servidor guarda o nome antes de chamar o modelo (nomeDito) e a mensagem segue com a marca no lugar.
//
// Limite conhecido: se o nome é igual a uma palavra do destino ou da origem (uma pessoa chamada como a cidade),
// não dá para saber qual é qual; nesse caso a palavra não é trocada no texto que a pessoa escreveu (nomeAmbiguo).
// O sistema continua sem acrescentar o nome por conta própria.

export const MARCA_DO_NOME = '{{nome}}'
const MARCA_SOLTA = /\{\{?\s*nome\s*\}?\}/gi

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Primeiro nome, como a Sol usa para chamar a pessoa */
export function primeiroNome(nome: string | null | undefined): string {
  const limpo = (nome ?? '').replace(/[^\p{L}\p{M}' -]/gu, ' ').replace(/\s+/g, ' ').trim()
  if (!limpo || /^(?:voc[eê]|viajante|n[aã]o informado)$/i.test(limpo)) return ''
  return limpo.split(' ')[0].slice(0, 40)
}

// Letra com ou sem acento casa com a mesma letra com qualquer acento ("Zuleide" acha "ZULÊIDE")
function padraoDaPalavra(palavra: string): string {
  return [...semAcento(palavra)].map(c => /[a-z]/.test(c) ? `${c}[\\u0300-\\u036f]*` : escapar(c)).join('')
}

/** O nome coincide com uma palavra de algum lugar da viagem (ex.: pessoa chamada Vitória indo a Vitória)? */
export function nomeAmbiguo(nome: string | null | undefined, lugares: (string | null | undefined)[]): boolean {
  const n = semAcento(primeiroNome(nome))
  if (!n) return false
  return lugares.some(l => semAcento(l ?? '').split(/[^a-z]+/).includes(n))
}

/** Troca o nome (inteiro e o primeiro nome) pela marca. Usado em tudo que vai para o provedor de IA. */
export function esconderNome(texto: string, nome: string | null | undefined): string {
  const primeiro = primeiroNome(nome)
  if (!texto || primeiro.length < 2) return texto
  const inteiro = (nome ?? '').replace(/\s+/g, ' ').trim()
  const alvos = [...new Set([inteiro, primeiro].filter(a => a.length >= 2))].sort((a, b) => b.length - a.length)
  let saida = texto.normalize('NFD')
  for (const alvo of alvos) {
    const padrao = alvo.split(' ').map(padraoDaPalavra).join('\\s+')
    saida = saida.replace(new RegExp(`(?<![\\p{L}\\p{M}])${padrao}(?![\\p{L}\\p{M}])`, 'giu'), MARCA_DO_NOME)
  }
  return saida.normalize('NFC')
}

/** Troca a marca pelo primeiro nome, na resposta que vai para a pessoa. Sem nome conhecido, a marca some sem deixar buraco. */
export function revelarNome(texto: string, nome: string | null | undefined): string {
  if (!texto || !/\{\s*nome\s*\}/i.test(texto)) return texto
  const primeiro = primeiroNome(nome)
  if (primeiro) return texto.replace(MARCA_SOLTA, primeiro)
  return texto
    .replace(/\*{1,2}\s*\{\{?\s*nome\s*\}?\}\s*\*{1,2}/gi, MARCA_DO_NOME) // "*{{nome}}*" → marca simples
    .replace(/,\s*\{\{?\s*nome\s*\}?\}(?=\s*[!?.,:;])/gi, '')              // "Oi, {{nome}}!" → "Oi!"
    .replace(/(^|\n)\s*\{\{?\s*nome\s*\}?\}\s*[,:]\s*(\p{L})/giu, (_t, ini: string, letra: string) => `${ini}${letra.toUpperCase()}`) // "{{nome}}, montei" → "Montei"
    .replace(MARCA_SOLTA, '')
    .replace(/[ \t]{2,}/g, ' ').replace(/\s+([!?.,:;])/g, '$1').replace(/\(\s*\)/g, '')
}

/** Tira a marca de um texto que vai virar busca ou dado de ferramenta (ali o nome não tem o que fazer) */
export function semMarcaDoNome(texto: string): string {
  return texto.replace(MARCA_SOLTA, ' ').replace(/\s{2,}/g, ' ').trim()
}

/** O valor que o modelo pôs no campo de nome é só a marca, vazio ou "não informado"? Então o nome é o que já está guardado. */
export function ehSoAMarca(valor: unknown): boolean {
  if (typeof valor !== 'string') return true
  const v = valor.replace(MARCA_SOLTA, '').replace(/[*_\s.,!]/g, '')
  // "nome" sozinho é a marca depois de passar pela limpeza de dados, que tira as chaves
  return v === '' || /^n[aã]oinformado$/i.test(v) || /^voc[eê]$/i.test(v) || /^(?:o)?nome(?:d[oa](?:cliente|pessoa|turista|viajante))?$/i.test(v) || /^(?:cliente|turista|viajante)$/i.test(v)
}

// ── A pessoa disse o nome na conversa ──────────────────────────────────────────────────────────────────────────
const NAO_E_NOME = new Set(['oi', 'ola', 'olá', 'bom', 'boa', 'dia', 'tarde', 'noite', 'sim', 'nao', 'não', 'ok', 'blz', 'beleza', 'tudo', 'bem', 'quero', 'queria', 'preciso', 'roteiro', 'viagem', 'viajar', 'ajuda', 'obrigado', 'obrigada', 'valeu', 'eu', 'meu', 'minha', 'sou', 'aqui', 'e', 'é', 'o', 'a', 'de', 'da', 'do', 'para', 'pra', 'com', 'sol', 'opa', 'eai', 'hello', 'hi', 'hola', 'turista', 'brasileiro', 'brasileira', 'casado', 'casada', 'solteiro', 'solteira', 'mineiro', 'mineira', 'paulista', 'carioca', 'baiano', 'baiana', 'novo', 'nova', 'cliente', 'viajante', 'voce', 'você', 'indo', 'vou', 'estou', 'to', 'tô', 'feliz', 'cansado', 'cansada', 'perdido', 'perdida', 'atrasado', 'atrasada', 'sozinho', 'sozinha', 'louco', 'louca', 'fa', 'fã', 'de', 'um', 'uma'])
const PALAVRA_DE_NOME = /^\p{Lu}?[\p{L}\p{M}']{1,24}$/u

function limparNome(bruto: string): string | null {
  const palavras = bruto.replace(/[.,!?;:()"]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const nome: string[] = []
  for (const p of palavras) {
    if (!PALAVRA_DE_NOME.test(p)) break
    const ligacao = /^(?:de|da|do|dos|das|e)$/i.test(p)
    if (!ligacao && NAO_E_NOME.has(semAcento(p))) break
    if (ligacao && !nome.length) break
    nome.push(p)
    if (nome.length >= 4) break
  }
  while (nome.length && /^(?:de|da|do|dos|das|e)$/i.test(nome[nome.length - 1])) nome.pop()
  if (!nome.length || nome[0].length < 2) return null
  return nome.map(p => /^(?:de|da|do|dos|das|e)$/i.test(p) ? p.toLowerCase() : p[0].toUpperCase() + p.slice(1)).join(' ').slice(0, 60)
}

// "me chamo X" é apresentação sem dúvida; "sou o X" e "aqui é X" só valem com inicial maiúscula ("sou a favor" não é nome)
const APRESENTACAO = /(?:^|[\s,.;!])(?:(?:o\s+)?meu nome (?:[eé] o|[eé] a|[eé])|me chamo|me chamam de|pode me chamar de|podem me chamar de|eu me chamo|my name is|me llamo|mi nombre es)\s+([^\n,.;!?]{2,60})/i
const APRESENTACAO_FRACA = /(?:^|[\s,.;!])(?:aqui (?:quem fala [eé](?: o| a)?|[eé] o|[eé] a|[eé])|sou (?:o|a)|[Ss]ou)\s+(\p{Lu}[^\n,.;!?]{1,60})/u
const PERGUNTOU_O_NOME = /qual (?:[eé]|[eé] o) (?:o )?seu nome|como (?:posso|devo) (?:te|lhe) chamar|como voc[eê] se chama|qual o seu nome|seu nome\?/i

/**
 * Nome que a pessoa acabou de dizer, ou null. Duas situações:
 *  1) ela se apresenta ("me chamo Zuleide", "aqui é o Carlos");
 *  2) a Sol acabou de perguntar o nome e a resposta é curta (até 4 palavras), só o nome.
 */
export function nomeDito(mensagem: string, ultimaDaSol: string | null | undefined): string | null {
  const texto = mensagem.replace(/\s+/g, ' ').trim()
  if (!texto || texto.length > 400) return null
  const m = texto.match(APRESENTACAO) ?? texto.match(APRESENTACAO_FRACA)
  if (m) { const nome = limparNome(m[1]); if (nome) return nome }
  if (ultimaDaSol && PERGUNTOU_O_NOME.test(ultimaDaSol)) {
    const semSaudacao = texto.replace(/^(?:oi+|ol[aá]|opa|e a[ií]|bom dia|boa tarde|boa noite)[\s,.!]*/i, '').replace(/^(?:[eé]|sou|eu sou)\s+/i, '')
    if (semSaudacao && semSaudacao.split(' ').length <= 4 && !/\d/.test(semSaudacao)) { const nome = limparNome(semSaudacao); if (nome && nome.split(' ').length === semSaudacao.replace(/[.,!?]/g, ' ').trim().split(/\s+/).length) return nome }
  }
  return null
}
