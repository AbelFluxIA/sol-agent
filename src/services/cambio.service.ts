// Cotação de referência das moedas, para a estimativa de custo em duas moedas (RA-ROT-31).
// Fonte: Frankfurter (https://api.frankfurter.dev), pública e sem chave. O servidor busca no máximo uma vez
// por dia, guarda a última resposta só em memória e continua com ela quando a busca falha.
// Sem nenhuma cotação guardada, quem usa recebe null e mostra os valores só na moeda em que o preço foi
// encontrado: aqui nunca se inventa cotação.
import axios from 'axios'
import { log } from '../logger'
import { ehMoeda, MOEDAS, MOEDA_DO_BRASIL } from './moedas'

export interface Cotacao {
  data: string                   // dia da cotação, "AAAA-MM-DD" (o que a tela mostra em "Cotação de referência de ...")
  base: string                   // moeda de partida: 'BRL'
  taxas: Record<string, number>  // 1 unidade da base vale taxas[X] na moeda X (a própria base entra com 1)
  buscadaEm: number              // quando o servidor buscou (ms)
}

const BASE = MOEDA_DO_BRASIL
const ENDERECO = 'https://api.frankfurter.dev/v2/rates'
const UM_DIA = 24 * 60 * 60 * 1000
const ESPERA_DEPOIS_DE_FALHA = 30 * 60 * 1000 // a busca falhou: só tenta de novo depois disso

const DIA = /^\d{4}-\d{2}-\d{2}/
const dia = (v: unknown): string | null => (typeof v === 'string' && DIA.test(v) ? v.slice(0, 10) : null)
const objeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * Lê a resposta da fonte, sem depender de um formato só. Aceita:
 *  - lista de linhas: [{ "date": "2026-12-24", "base": "BRL", "quote": "CZK", "rate": 4.1 }, ...]
 *  - objeto com as taxas: { "date": "2026-12-24", "base": "BRL", "rates": { "CZK": 4.1 } }
 *  - taxas por dia: { "rates": { "2026-12-24": { "CZK": 4.1 } } }
 *  - a lista ou o objeto dentro de "rates", "quotes" ou "data"
 * Só entram moedas da tabela da Sol com valor maior que zero; linha de outra base é ignorada.
 * Quando a mesma moeda aparece em mais de um dia, vale o dia mais recente. null = nada aproveitável.
 */
export function lerRespostaDoCambio(corpo: unknown, base: string = BASE): { data: string | null; taxas: Record<string, number> } | null {
  const achadas = new Map<string, { valor: number; data: string | null }>()
  const anotar = (moeda: unknown, valor: unknown, data: string | null) => {
    const codigo = typeof moeda === 'string' ? moeda.trim().toUpperCase() : ''
    const n = typeof valor === 'string' ? Number(valor) : valor
    if (!ehMoeda(codigo) || typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return
    const ja = achadas.get(codigo)
    if (!ja || (data ?? '') >= (ja.data ?? '')) achadas.set(codigo, { valor: n, data })
  }
  const outraBase = (o: Record<string, unknown>) => typeof o.base === 'string' && o.base.trim().toUpperCase() !== base.toUpperCase()
  const ler = (v: unknown, dataDeFora: string | null, nivel: number) => {
    if (nivel > 4) return
    if (Array.isArray(v)) { for (const item of v) ler(item, dataDeFora, nivel + 1); return }
    if (!objeto(v) || outraBase(v)) return
    const data = dia(v.date) ?? dia(v.data) ?? dataDeFora
    const moeda = v.quote ?? v.currency ?? v.symbol ?? v.code
    if (typeof moeda === 'string') anotar(moeda, v.rate ?? v.value ?? v.mid, data) // uma linha: { quote, rate }
    for (const [chave, valor] of Object.entries(v)) {
      if (objeto(valor) || Array.isArray(valor)) ler(valor, dia(chave) ?? data, nivel + 1) // "rates": {...} · "2026-12-24": {...}
      else if (/^[A-Za-z]{3}$/.test(chave)) anotar(chave, valor, data) // { "CZK": 4.1 }
    }
  }
  ler(corpo, null, 0)
  if (!achadas.size) return null
  const taxas: Record<string, number> = {}
  let data: string | null = null
  for (const [codigo, a] of achadas) { taxas[codigo] = a.valor; if (a.data && (!data || a.data > data)) data = a.data }
  return { data, taxas }
}

let guardada: Cotacao | null = null
let ultimaTentativa = 0
let buscando: Promise<Cotacao | null> | null = null

function precisaBuscar(agora = Date.now()): boolean {
  const vencida = !guardada || agora - guardada.buscadaEm >= UM_DIA
  return vencida && agora - ultimaTentativa >= ESPERA_DEPOIS_DE_FALHA
}

const hojeNoBrasil = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())

// O pedido à fonte. Formato conferido em 25/12/2026: GET .../v2/rates?base=brl&quotes=czk,eur,usd devolve uma lista
// com uma linha por moeda ({ date, base, quote, rate }). Primeiro pede só as moedas da tabela da Sol; se a fonte
// recusar a lista (uma moeda que ela deixou de publicar, por exemplo), pede sem a lista e aproveita as que vierem.
async function pedirCotacao(): Promise<ReturnType<typeof lerRespostaDoCambio>> {
  const pedir = async (quotes?: string) => {
    const r = await axios.get(ENDERECO, { params: { base: BASE.toLowerCase(), ...(quotes ? { quotes } : {}) }, timeout: 8000, maxContentLength: 2 * 1024 * 1024 })
    return lerRespostaDoCambio(r.data, BASE)
  }
  const daTabela = Object.keys(MOEDAS).filter(m => m !== BASE).map(m => m.toLowerCase()).join(',')
  try {
    const lida = await pedir(daTabela)
    if (lida) return lida
  } catch { /* tenta de novo sem a lista de moedas */ }
  return pedir()
}

/** Busca a cotação do dia, se a guardada já venceu, e devolve a que ficou valendo (a nova ou a última guardada). */
export function atualizarCotacao(): Promise<Cotacao | null> {
  if (!precisaBuscar()) return buscando ?? Promise.resolve(guardada)
  if (!buscando) {
    ultimaTentativa = Date.now()
    buscando = pedirCotacao()
      .then(lida => {
        if (!lida) throw new Error('resposta sem cotação')
        // Resposta sem data: vale o dia em que o servidor buscou
        guardada = { data: lida.data ?? hojeNoBrasil(), base: BASE, taxas: { ...lida.taxas, [BASE]: 1 }, buscadaEm: Date.now() }
        return guardada
      })
      .catch(err => { log.warn('cotação das moedas indisponível', { step: 'cambio', data: { error: (err as Error).message } }); return guardada })
      .finally(() => { buscando = null })
  }
  return buscando
}

/**
 * A última cotação guardada, na hora (não espera a internet). Se ela venceu, a busca da nova começa em
 * segundo plano e vale para os próximos pedidos. null = o servidor ainda não tem nenhuma cotação.
 */
export function cotacaoGuardada(): Cotacao | null {
  if (precisaBuscar()) void atualizarCotacao()
  return guardada
}

/** Quanto vale 1 unidade de `de` na moeda `para`. null = falta a cotação de uma das duas. */
export function taxaEntre(c: Cotacao | null, de: string, para: string): number | null {
  if (de === para) return 1
  const a = c?.taxas[de], b = c?.taxas[para]
  return a && b ? b / a : null
}

/** Só para teste: põe (ou tira) a cotação guardada sem ir à internet. */
export function definirCotacaoParaTeste(c: Cotacao | null): void {
  guardada = c
  ultimaTentativa = Date.now() // segura a busca de verdade pelos próximos minutos
}
