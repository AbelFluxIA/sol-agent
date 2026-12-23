// Eventos que estão acontecendo numa cidade num período (shows, feiras, congressos,
// festas, jogos, exposições). Achados por busca no Google feita pela IA, sempre com a
// fonte. Uma busca por cidade e período serve para todos (tabela sol_eventos, 24 h).
// A IA pode errar evento: só entram os que têm data dentro do período e link de fonte,
// e quem mostra para a pessoa sempre mostra a fonte.
import axios from 'axios'
import { createHash } from 'crypto'
import { lookup } from 'dns/promises'
import { isIP } from 'net'
import prisma from './database.service'
import { config } from '../config'
import { log } from '../logger'
import { logApiUsage } from './usage.service'
import { estadoComoDestino, nomeDoEstado, siglaDeEstado, ufDoDestino } from './weather.service'

export interface Evento {
  titulo: string
  data: string        // AAAA-MM-DD (primeiro dia dentro do período)
  hora?: string       // HH:MM
  local?: string
  cidade?: string     // cidade onde acontece (importa quando o destino é um estado inteiro)
  tipo?: string       // show, feira, congresso, festa, esporte, exposição, gastronomia, negócios...
  resumo?: string
  preco?: string
  fonte: string       // endereço da página onde a IA achou
}

const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
const iso = /^\d{4}-\d{2}-\d{2}$/

function lerJson(texto: string): any[] {
  const i = texto.indexOf('[')
  const f = texto.lastIndexOf(']')
  if (i < 0) return []
  if (f > i) { try { const j = JSON.parse(texto.slice(i, f + 1)); if (Array.isArray(j)) return j } catch { /* tenta o que veio inteiro */ } }
  // Resposta cortada no meio: aproveita os eventos que vieram inteiros
  const ult = texto.lastIndexOf('}')
  if (ult > i) { try { const j = JSON.parse(texto.slice(i, ult + 1) + ']'); if (Array.isArray(j)) return j } catch { /* nada aproveitável */ } }
  return []
}

const recente = async (cidade: string, de: string, ate: string) =>
  (await prisma.$queryRaw<{ n: number }[]>`select count(*)::int n from public.sol_eventos where cidade = ${cidade} and de = ${de}::date and ate = ${ate}::date and criado_em > now() - interval '3 hours'`)[0]?.n > 0

// ─── A fonte do evento existe e fala dele? ───────────────────────────────────
const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const PALAVRAS_COMUNS = new Set(['evento', 'eventos', 'festival', 'festa', 'feira', 'show', 'shows', 'banda', 'etapa', 'edicao', 'circuito', 'apresenta', 'especial', 'noite', 'sobre', 'entre', 'brasil', 'cidade', 'centro', 'grande', 'encontro', 'semana', 'nacional', 'municipal', 'cultural'])

// O endereço vem da IA: só abre site público (nunca endereço interno do servidor ou da rede)
async function enderecoPublico(url: string): Promise<boolean> {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
    if (u.port && u.port !== '80' && u.port !== '443') return false
    const ips = await lookup(u.hostname, { all: true })
    return ips.length > 0 && ips.every(({ address }) => !isIP(address) ? false
      : !/^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|::$|f[cd]|fe80|::ffff:)/i.test(address))
  } catch { return false }
}

// A página da fonte cita a data do evento? Aceita "05/12", "5/12", "5 de dezembro", "05 dez", "2026-12-05".
// (Rodada de 25/11: um festival de setembro apareceu num roteiro de dezembro; o nome batia, a data não.)
const MESES_EVENTO = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
export function paginaCitaAData(html: string, data: string): boolean {
  const m = data.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return true
  const [, ano, mm, dd] = m
  const d = String(Number(dd)), mes = MESES_EVENTO[Number(mm) - 1]
  const formas = [
    `${ano}-${mm}-${dd}`, `${dd}/${mm}`, `${d}/${mm}`, `${dd}/${Number(mm)}`, `${d}/${Number(mm)}`, `${dd}.${mm}`, `${dd}-${mm}-${ano}`,
    `${d} de ${mes}`, `${dd} de ${mes}`, `${d} ${mes.slice(0, 3)}`, `${dd} ${mes.slice(0, 3)}`, `${d}º de ${mes}`,
  ]
  // "dia 5" sozinho não vale; evento de vários dias: basta o mês e o ano na página junto de "a 5"/"até 5" é raro, então fica nas formas acima
  return formas.some(f => html.includes(f))
}
// Endereço com cara de inventado: código só com o mesmo dígito ou em sequência ("...__2222222", "/1234567")
const CODIGO_FALSO = /(?:^|[^0-9])(\d)\1{5,}(?:[^0-9]|$)|(?:^|[^0-9])(?:1234567|0123456|9876543)\d*(?:[^0-9]|$)/

export async function fonteConfere(e: { titulo: string; fonte: string; data?: string }, cidade: string): Promise<boolean> {
  try {
    if (CODIGO_FALSO.test(new URL(e.fonte).pathname)) return false
    let url = e.fonte
    let r: any = null
    // Segue os redirecionamentos à mão, conferindo cada endereço
    for (let salto = 0; salto < 5; salto++) {
      if (!(await enderecoPublico(url))) return false
      r = await axios.get(url, {
        timeout: 9000, maxRedirects: 0, responseType: 'text', maxContentLength: 3_000_000, validateStatus: () => true, transformResponse: (x) => x,
        headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36', 'Accept-Language': 'pt-BR,pt;q=0.9', Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
      })
      const destino = r.status >= 300 && r.status < 400 ? String(r.headers?.location ?? '') : ''
      if (!destino) break
      url = new URL(destino, url).toString()
      r = null
    }
    if (!r || r.status !== 200) return false
    // Caiu na página de erro ou na página inicial do site: o evento não está lá
    const caminho = new URL(url).pathname
    if (/\/(404|erro|error|not-?found)\/?$/i.test(caminho) || (caminho.length <= 1 && new URL(e.fonte).pathname.length > 1)) return false
    const html = semAcento(String(r.data ?? '').slice(0, 2_000_000))
    const tituloDaPagina = html.match(/<title[^>]*>([^<]*)/)?.[1] ?? ''
    if (/nao encontrad|not found|\b404\b|pagina inexistente|nao existe/.test(tituloDaPagina)) return false
    // A página precisa citar o evento: pelo menos 2 palavras próprias do título (ou todas, se forem menos)
    const daCidade = new Set(semAcento(cidade).split(/[^a-z0-9]+/))
    const palavras = [...new Set(semAcento(e.titulo).split(/[^a-z0-9]+/).filter(p => p.length >= 5 && !PALAVRAS_COMUNS.has(p) && !daCidade.has(p)))]
    // E a data: sem ela, a página pode ser de outra edição do evento
    if (e.data && !paginaCitaAData(html, e.data)) return false
    if (!palavras.length) return true
    return palavras.filter(p => html.includes(p)).length >= Math.min(2, palavras.length)
  } catch { return false }
}

// Estado citado no fim do lugar do evento: "Paratibe, Paulista - PE", "Centro (PE)", "Recife/PE"
export function ufNoTexto(texto: string | undefined): string {
  return siglaDeEstado(String(texto ?? '').match(/[-–,/(]\s*([A-Z]{2})\)?\s*$/)?.[1])
}
// O evento é de outro estado? (Visto em 18/12: viagem para a Paraíba recebeu "Hoje em Paraíba" com uma
// festa em Paratibe, Paulista - PE, achada pelo nome parecido.) Sem estado conhecido dos dois lados, passa.
export function eventoDeOutroEstado(e: { uf?: string; local?: string; cidade?: string }, ufDestino: string): boolean {
  if (!ufDestino) return false
  const ufEvento = siglaDeEstado(e.uf) || ufNoTexto(e.local) || ufNoTexto(e.cidade)
  return !!ufEvento && ufEvento !== ufDestino
}

export async function eventosDaCidade(cidade: string, de: string, ate: string, phone?: string): Promise<Evento[]> {
  if (!cidade || !iso.test(de) || !iso.test(ate) || ate < de) return []
  const chave = normalizar(cidade)
  try {
    const guardado = await prisma.$queryRaw<{ eventos: Evento[] }[]>`
      select eventos from public.sol_eventos where cidade = ${chave} and de = ${de}::date and ate = ${ate}::date and criado_em > now() - interval '24 hours'`
    // Lista vazia vale só 3 horas (pode ter sido falha da busca); com eventos, 24 horas
    if (guardado.length && (guardado[0].eventos?.length || await recente(chave, de, ate))) return guardado[0].eventos ?? []
  } catch { /* sem cache: busca */ }

  const ufDestino = await ufDoDestino(cidade)
  // Período longo (os 15 dias da lista de eventos, D-553) pede mais eventos que um dia ou uma semana
  const maximo = (Date.parse(ate) - Date.parse(de)) / 86_400_000 > 7 ? 12 : 8
  const ehEstado = !!estadoComoDestino(cidade)
  const onde = ehEstado ? `no estado ${nomeDoEstado(ufDestino)} (${ufDestino}), Brasil` : ufDestino && !siglaDeEstado(cidade.match(/\s[-,]\s*([^-,]+)\s*$/)?.[1]) ? `em ${cidade} - ${ufDestino}` : `em ${cidade}`
  const prompt = `Use o Google Search para listar eventos REAIS e CONFIRMADOS ${onde} entre ${de} e ${ate} (datas no formato AAAA-MM-DD).
Inclua: shows, festivais, feiras, congressos e eventos de negócios, exposições, festas populares, eventos gastronômicos, jogos e eventos esportivos, programação cultural especial.
Regras:
- Só eventos com data dentro do período e com página de origem (site oficial, prefeitura, casa de shows, venda de ingressos ou imprensa). Sem fonte, não liste.
- Só eventos que acontecem ${ehEstado ? 'dentro desse estado' : 'nessa cidade'}. Não liste evento de outra cidade ou de outro estado, mesmo que o nome do lugar seja parecido${ufDestino ? ` (o estado é ${nomeDoEstado(ufDestino)}, sigla ${ufDestino})` : ''}.
- Não invente. Se não achar nada confirmado, responda [].
- No máximo ${maximo}, os mais relevantes para quem visita a cidade, espalhados pelo período. Resumo com até 100 caracteres.
Responda SOMENTE com um array JSON, sem texto antes ou depois:
[{"titulo":"...","data":"AAAA-MM-DD","hora":"HH:MM","local":"nome do lugar","cidade":"cidade onde acontece","uf":"sigla do estado, se for no Brasil","tipo":"show|feira|congresso|negócios|festa|esporte|exposição|gastronomia|cultura","resumo":"até 140 caracteres","preco":"Grátis ou faixa de preço, se souber","fonte":"https://..."}]`

  try {
    const r = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/${config.google.model}:generateContent?key=${config.google.apiKey}`,
      {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 6000, thinkingConfig: { thinkingBudget: 0 } },
      },
      { timeout: 45_000 },
    )
    const usage = r.data?.usageMetadata
    logApiUsage({
      phone, provider: 'google', model: config.google.model, callType: 'eventos',
      inputTokens: (usage?.promptTokenCount ?? 0) + (usage?.toolUsePromptTokenCount ?? 0),
      outputTokens: usage?.candidatesTokenCount ?? 0, thinkingTokens: usage?.thoughtsTokenCount ?? 0,
    })
    const texto: string = (r.data?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('')
    const txt = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined)
    const eventos: Evento[] = lerJson(texto)
      .map((e: any): Evento | null => {
        const titulo = txt(e?.titulo, 120)
        const data = txt(e?.data, 10)
        const fonte = txt(e?.fonte, 400)
        if (!titulo || !data || !iso.test(data) || data < de || data > ate || !fonte || !/^https?:\/\//i.test(fonte)) return null
        if (eventoDeOutroEstado({ uf: txt(e?.uf, 4), local: txt(e?.local, 120), cidade: txt(e?.cidade, 80) }, ufDestino)) return null
        return { titulo, data, hora: /^\d{2}:\d{2}$/.test(String(e?.hora ?? '')) ? e.hora : undefined, local: txt(e?.local, 120), cidade: txt(e?.cidade, 80), tipo: txt(e?.tipo, 30), resumo: txt(e?.resumo, 200), preco: txt(e?.preco, 60), fonte }
      })
      .filter((e): e is Evento => !!e)
      .slice(0, maximo + 2)
    // A busca do Google às vezes devolve um endereço de passagem (vertexaisearch...), que vence em
    // poucos dias: troca pelo endereço de verdade da fonte. Se não der para descobrir, o evento sai.
    const eventosComFonteBruta = (await Promise.all(eventos.map(async (e) => {
      if (!/vertexaisearch\.cloud\.google\.com|grounding-api-redirect/i.test(e.fonte)) return e
      try {
        const r2 = await axios.get(e.fonte, { maxRedirects: 0, timeout: 6000, validateStatus: s => s >= 200 && s < 400 })
        const destino = String(r2.headers?.location ?? '')
        return /^https?:\/\//i.test(destino) && !/vertexaisearch/i.test(destino) ? { ...e, fonte: destino.slice(0, 400) } : null
      } catch { return null }
    }))).filter((e): e is Evento => !!e)
    // A fonte precisa ABRIR e falar do evento: a IA às vezes inventa o endereço (visto em 14/11: link do
    // Sympla com número inventado, que dava "página não encontrada"). Evento sem fonte que confere não entra.
    const conferidos = await Promise.all(eventosComFonteBruta.map(async (e) => ((await fonteConfere(e, cidade)) ? e : null)))
    const eventosComFonte = conferidos.filter((e): e is Evento => !!e)
    await prisma.$executeRaw`
      insert into public.sol_eventos (cidade, de, ate, eventos) values (${chave}, ${de}::date, ${ate}::date, ${JSON.stringify(eventosComFonte)}::jsonb)
      on conflict (cidade, de, ate) do update set eventos = excluded.eventos, criado_em = now()`
    log.info('eventos da cidade buscados', { phone, step: 'eventos', data: { cidade, de, ate, achados: eventosComFonte.length, semFonteReal: eventos.length - eventosComFonteBruta.length, fonteNaoConfere: eventosComFonteBruta.length - eventosComFonte.length } })
    return eventosComFonte
  } catch (err) {
    log.warn('busca de eventos falhou', { phone, step: 'eventos', data: { cidade, error: (err as Error).message } })
    return []
  }
}

// ─── Próximos 15 dias (tela "Eventos próximos" do app e widget da tela inicial) ─────────────
// Janela fixa de hoje a hoje+14 (horário de Brasília; D-553 unificou as listas de eventos em 15 dias):
// assim a busca de uma cidade serve para todo mundo o dia inteiro. O widget usa só os 7 primeiros dias
// (RA-WID-09), filtrados no aparelho. Quem chama diz se ainda pode disparar uma busca nova (limite por
// pessoa); lista já guardada sai sempre, sem gastar o limite.
export interface EventoProximo extends Evento { id: string }
export const DIAS_DOS_EVENTOS = 15

const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const somarDias = (dia: string, n: number) => {
  const d = new Date(`${dia}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const idDoEvento = (e: Evento) => createHash('sha1').update(`${e.data}|${normalizar(e.titulo)}`).digest('hex').slice(0, 10)

async function guardados(cidade: string, de: string, ate: string): Promise<Evento[] | null> {
  try {
    const chave = normalizar(cidade)
    const r = await prisma.$queryRaw<{ eventos: Evento[] | null; novo: boolean }[]>`
      select eventos, criado_em > now() - interval '3 hours' as novo from public.sol_eventos
      where cidade = ${chave} and de = ${de}::date and ate = ${ate}::date and criado_em > now() - interval '24 hours'`
    if (!r.length) return null
    const lista = r[0].eventos ?? []
    // Lista vazia vale só 3 horas (pode ter sido falha da busca)
    return lista.length || r[0].novo ? lista : null
  } catch { return null }
}

const buscasEmAndamento = new Map<string, Promise<Evento[]>>()

export async function eventosProximos(cidade: string, phone: string, podeBuscar: () => boolean): Promise<{ cidade: string; de: string; ate: string; eventos: EventoProximo[] }> {
  const de = hojeBR()
  const ate = somarDias(de, DIAS_DOS_EVENTOS - 1)
  let lista = await guardados(cidade, de, ate)
  if (!lista) {
    const chave = `${normalizar(cidade)}|${de}`
    let busca = buscasEmAndamento.get(chave)
    // Duas pessoas pedindo a mesma cidade ao mesmo tempo: uma busca só
    if (!busca && podeBuscar()) {
      busca = eventosDaCidade(cidade, de, ate, phone).finally(() => buscasEmAndamento.delete(chave))
      buscasEmAndamento.set(chave, busca)
    }
    lista = busca ? await busca : []
  }
  const vistos = new Set<string>()
  const eventos = lista
    .filter(e => e && iso.test(e.data) && e.data >= de && e.data <= ate && !!e.titulo && /^https?:\/\//i.test(e.fonte ?? ''))
    .map(e => ({ ...e, id: idDoEvento(e) }))
    .filter(e => (vistos.has(e.id) ? false : (vistos.add(e.id), true)))
    // Por dia; no mesmo dia, primeiro os que têm hora
    .sort((a, b) => a.data.localeCompare(b.data) || (a.hora ?? '99:99').localeCompare(b.hora ?? '99:99') || a.titulo.localeCompare(b.titulo))
  return { cidade, de, ate, eventos }
}
