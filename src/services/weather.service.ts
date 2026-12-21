import axios from 'axios'
import { WeatherData, MarineData } from '../types'
import { log } from '../logger'

export interface Coordinates {
  lat: number
  lon: number
  fuso?: string // fuso horário do lugar, como o mapa devolve ("Europe/Amsterdam")
}

const OPEN_METEO_TIMEOUT = 12_000
// O Open-Meteo entrega previsão até 15 dias à frente (pedido além disso volta 400). Fica 1 dia de folga.
const ALCANCE_DIAS = 14

async function withRetry<T>(fn: () => Promise<T>, attempts = 3, delayMs = 2000): Promise<T> {
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn()
    } catch (err: any) {
      const isLast = i === attempts - 1
      const recusado = Number(err?.response?.status) >= 400 && Number(err?.response?.status) < 500 && Number(err?.response?.status) !== 429
      if (isLast || recusado) throw err // pedido recusado não melhora tentando de novo
      log.warn(`tentativa ${i + 1} falhou, retry em ${delayMs}ms`, { step: 'weather-retry', data: { error: err?.code || err?.message } })
      await new Promise(r => setTimeout(r, delayMs))
    }
  }
  throw new Error('withRetry: unreachable')
}

function cleanDestinationForGeocode(destination: string): string {
  // Strip any suffix after " - " (state codes like " - PR" or country names like " - Indonésia")
  return destination.replace(/\s*-\s*[^-]+$/, '').trim() || destination.trim()
}

const ESTADOS: Record<string, string> = { AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins' }
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

// "PB" ou "pb" é sigla de estado brasileiro?
export const siglaDeEstado = (s: string | null | undefined): string => { const u = String(s ?? '').trim().toUpperCase(); return /^[A-Z]{2}$/.test(u) && ESTADOS[u] ? u : '' }
export const nomeDoEstado = (uf: string): string => ESTADOS[uf] ?? ''
// O destino é o próprio estado ("Paraíba", "Bahia")? Devolve a sigla. Rio de Janeiro e São Paulo contam como cidade.
export function estadoComoDestino(destino: string): string {
  const nome = semAcento(destino.replace(/\s*[-,]\s*brasil\s*$/i, ''))
  const uf = Object.keys(ESTADOS).find(u => semAcento(ESTADOS[u]) === nome) ?? ''
  return uf === 'RJ' || uf === 'SP' ? '' : uf
}
// Estado brasileiro do destino: pela sigla depois do traço ("Bonito - MS"), pelo nome do estado
// ("Paraíba") ou, sem nenhum dos dois, pelo que o mapa responde para a cidade. '' = fora do Brasil ou não sei.
export async function ufDoDestino(destino: string): Promise<string> {
  const sufixo = siglaDeEstado(destino.match(/\s[-,]\s*([^-,]+)\s*$/)?.[1])
  if (sufixo) return sufixo
  const estado = estadoComoDestino(destino)
  if (estado) return estado
  try {
    const { data } = await axios.get('https://geocoding-api.open-meteo.com/v1/search', { params: { name: cleanDestinationForGeocode(destino), count: 1, language: 'pt', format: 'json' }, timeout: OPEN_METEO_TIMEOUT })
    const r = data?.results?.[0]
    if (r?.country_code !== 'BR') return ''
    return Object.keys(ESTADOS).find(u => semAcento(ESTADOS[u]) === semAcento(String(r.admin1 ?? ''))) ?? ''
  } catch { return '' }
}
// "em João Pessoa", "na Paraíba", "no Ceará": a preposição certa quando o destino é um estado
const ARTIGO: Record<string, string> = { AC: 'no', AP: 'no', AM: 'no', BA: 'na', CE: 'no', DF: 'no', ES: 'no', MA: 'no', PA: 'no', PB: 'na', PR: 'no', PI: 'no', RJ: 'no', RN: 'no', RS: 'no', TO: 'no' }
export function emLugar(nome: string): string {
  const uf = Object.keys(ESTADOS).find(u => semAcento(ESTADOS[u]) === semAcento(nome)) ?? ''
  return `${ARTIGO[uf] ?? 'em'} ${nome}`
}

// Nomes de país como o mapa escreve (português de Portugal) e como se escreve aqui
const PAIS_AQUI: Record<string, string> = { EUA: 'Estados Unidos', 'República Checa': 'República Tcheca', 'Chéquia': 'República Tcheca', 'Polónia': 'Polônia', 'Roménia': 'Romênia', 'Estónia': 'Estônia', 'Letónia': 'Letônia', 'Eslovénia': 'Eslovênia', 'Arménia': 'Armênia', 'Quénia': 'Quênia', 'Irão': 'Irã', 'Vietname': 'Vietnã', 'Singapura': 'Cingapura', 'Mónaco': 'Mônaco' }
const OUTROS_NOMES: Record<string, string[]> = { EUA: ['estados unidos', 'usa', 'eua', 'estados unidos da america'], 'Países Baixos': ['holanda'], 'Reino Unido': ['inglaterra', 'uk', 'gra-bretanha', 'escocia'] }
const paisAqui = (pais: string) => PAIS_AQUI[pais] ?? pais
const mesmoPais = (doMapa: string, escrito: string) => {
  const e = semAcento(escrito)
  return semAcento(doMapa) === e || semAcento(paisAqui(doMapa)) === e || (OUTROS_NOMES[doMapa] ?? []).includes(e)
}

// Nome do destino do jeito que fica gravado e aparece para a pessoa: "Cidade - UF" no Brasil, "Cidade - País" fora.
// A conversa às vezes inventa o complemento ("Amsterdã - NH", com a sigla da província; "Paraíba - PE", com um
// povoado de mesmo nome; "Bratislava -"). Aqui só se conserta o que está claramente errado e só se completa
// cidade grande e sem homônimo de peso; na dúvida o nome fica como veio. Falha do mapa nunca barra o pedido.
const rotulosJaVistos = new Map<string, string>()
export async function rotuloDoDestino(destino: string): Promise<string> {
  const texto = destino.replace(/\s+/g, ' ').replace(/\s*[-–,]\s*$/, '').trim()
  if (!texto) return destino
  const visto = rotulosJaVistos.get(texto)
  if (visto) return visto
  const guardar = (r: string) => { if (rotulosJaVistos.size > 500) rotulosJaVistos.clear(); rotulosJaVistos.set(texto, r); return r }
  const m = texto.match(/^(.+?)(?:\s+[-–]\s*|\s*,\s*)([^-–,]+)$/)
  const cidade = (m ? m[1] : texto).trim()
  const sufixo = (m ? m[2] : '').trim()
  const uf = siglaDeEstado(sufixo)
  const estado = estadoComoDestino(cidade)
  // O destino é o estado: complemento que não é o próprio estado nem "Brasil" está errado ("Paraíba - PE")
  if (estado && sufixo) {
    if (uf === estado || /^bra[sz]il$/i.test(sufixo)) return guardar(uf ? `${cidade} - ${uf}` : texto)
    // Existe cidade de verdade com nome de estado em outro estado (Tocantins - MG, Paraná - RN): essa fica
    if (uf) {
      try {
        const { data } = await axios.get('https://geocoding-api.open-meteo.com/v1/search', { params: { name: cidade, count: 10, language: 'pt', format: 'json', countryCode: 'BR' }, timeout: 6000 })
        const existe = (data?.results ?? []).some((r: any) => semAcento(String(r.admin1 ?? '')) === semAcento(ESTADOS[uf]) && semAcento(String(r.name ?? '')) === semAcento(cidade) && Number(r.population ?? 0) >= 1000)
        return guardar(existe ? `${cidade} - ${uf}` : nomeDoEstado(estado))
      } catch { return texto }
    }
    return guardar(nomeDoEstado(estado))
  }
  if (uf) return guardar(`${cidade} - ${uf}`)
  if (estado) return guardar(texto)
  // Complemento por extenso ("Portugal", "Toscana"): fica como a pessoa disse
  const ehSigla = /^[A-Za-z.]{2,4}$/.test(sufixo)
  if (sufixo && !ehSigla && !/^bra[sz]il$/i.test(sufixo)) return guardar(`${cidade} - ${sufixo}`)
  try {
    const noBrasil = /^bra[sz]il$/i.test(sufixo)
    const { data } = await axios.get('https://geocoding-api.open-meteo.com/v1/search', { params: { name: cidade, count: 10, language: 'pt', format: 'json', ...(noBrasil ? { countryCode: 'BR' } : {}) }, timeout: 6000 })
    const lista: any[] = data?.results ?? []
    const topo = lista[0]
    if (!topo) return guardar(sufixo && !ehSigla ? texto : cidade)
    const gente = Number(topo.population ?? 0)
    const rival = lista.slice(1).some(r => Number(r.population ?? 0) >= gente * 0.15)
    const mesmoNome = semAcento(String(topo.name ?? '')) === semAcento(cidade)
    const complemento = topo.country_code === 'BR'
      ? Object.keys(ESTADOS).find(u => semAcento(ESTADOS[u]) === semAcento(String(topo.admin1 ?? ''))) ?? ''
      : paisAqui(String(topo.country ?? ''))
    // Sigla que não é de estado brasileiro ("NH", "NY", "UK"): vale o país da cidade grande que o mapa achou
    if (sufixo && ehSigla && !noBrasil) return guardar(complemento && topo.country_code !== 'BR' && gente >= 100_000 && (mesmoPais(String(topo.country ?? ''), sufixo) || !rival) ? `${cidade} - ${complemento}` : mesmoPais(String(topo.country ?? ''), sufixo) && complemento ? `${cidade} - ${complemento}` : cidade)
    // Sem complemento (ou só "Brasil"): completa quando é cidade grande, com o nome igual e sem homônimo de peso
    if (complemento && mesmoNome && !rival && (gente >= 100_000 || noBrasil)) return guardar(`${cidade} - ${complemento}`)
    return guardar(sufixo ? texto : cidade)
  } catch {
    return sufixo && !ehSigla ? texto : sufixo && ehSigla ? cidade : texto
  }
}

// Há muitas cidades com o mesmo nome (Bonito existe em MS, PE, BA, PA e na Itália). O que vem
// depois do " - " decide: sigla de estado brasileiro ou nome do país. Sem isso a primeira da
// lista era usada, e o roteiro de Bonito - MS saía com o clima e o mapa de Bonito, na Itália (14/11).
export async function geocodeDestination(destination: string): Promise<Coordinates> {
  const query = cleanDestinationForGeocode(destination)
  const sufixo = destination.match(/\s[-,]\s*([^-,]+)\s*$/)?.[1]?.trim() ?? ''
  const uf = /^[A-Za-z]{2}$/.test(sufixo) && ESTADOS[sufixo.toUpperCase()] ? sufixo.toUpperCase() : ''
  return withRetry(async () => {
    const { data } = await axios.get('https://geocoding-api.open-meteo.com/v1/search', {
      params: { name: query, count: 10, language: 'pt', format: 'json', ...(uf ? { countryCode: 'BR' } : {}) },
      timeout: OPEN_METEO_TIMEOUT,
    })
    const lista: any[] = data?.results ?? []
    const result = (uf
      ? lista.find(r => semAcento(String(r.admin1 ?? '')) === semAcento(ESTADOS[uf])) ?? lista.find(r => r.country_code === 'BR')
      : sufixo ? lista.find(r => mesmoPais(String(r.country ?? ''), sufixo)) : null) ?? lista[0]
    if (!result) throw new Error(`Destino "${query}" não encontrado para geocodificação`)
    log.info('geocodificado', { step: 'geocode', data: { query, lat: result.latitude, lon: result.longitude } })
    return { lat: result.latitude, lon: result.longitude, fuso: typeof result.timezone === 'string' && result.timezone ? result.timezone : undefined }
  })
}

// A pessoa escreveu um ENDEREÇO (rua, hotel, CEP) no campo do destino. Em 20/12 isso recusou duas vezes o
// roteiro de uma pessoa nova (rua, bairro e CEP no lugar da cidade), que desistiu do app. Aqui o endereço vira
// a cidade em que ele fica ("Maceió - AL"), pelo mapa aberto (OpenStreetMap). null = não achei.
export async function cidadeDeUmEndereco(texto: string): Promise<{ destino: string; ehEndereco: boolean } | null> {
  const limpo = texto.replace(/\b\d{5}-?\d{3}\b/g, ' ').replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim()
  if (limpo.length < 4) return null
  const { data } = await axios.get('https://nominatim.openstreetmap.org/search', {
    params: { q: limpo, format: 'jsonv2', addressdetails: 1, limit: 1, 'accept-language': 'pt-BR' },
    headers: { 'User-Agent': 'Sol-assistente-de-viagem/1.0 (painel.tripsol.com.br)' },
    timeout: 8000,
  })
  const r = Array.isArray(data) ? data[0] : null
  const a = r?.address ?? {}
  const cidade: string | undefined = a.city || a.town || a.municipality || a.village
  if (!cidade) return null
  const uf = a.country_code === 'br' ? Object.keys(ESTADOS).find(u => semAcento(ESTADOS[u]) === semAcento(String(a.state ?? ''))) : undefined
  const destino = uf ? `${cidade} - ${uf}` : a.country ? `${cidade} - ${a.country}` : cidade
  const ehEndereco = !['city', 'town', 'municipality', 'village', 'state', 'country', 'administrative'].includes(String(r.addresstype ?? r.type ?? ''))
  log.info('destino escrito como endereço: cidade achada', { step: 'geocode', data: { cidade: destino, ehEndereco } })
  return { destino, ehEndereco }
}

// Destino de um pedido de roteiro feito pelo app: a cidade como foi escrita, se o mapa a conhece; se for um
// endereço, a cidade dele (e o endereço vira a hospedagem). null = não existe. Falha de rede não barra o pedido.
export async function resolverDestinoDoPedido(texto: string): Promise<{ destino: string; hospedagem?: string } | null> {
  const escrito = texto.trim()
  const existe = await geocodeDestination(escrito).then(() => true).catch((err: Error) => !/não encontrado para geocodifica/i.test(err.message))
  if (existe) return { destino: escrito }
  const achado = await cidadeDeUmEndereco(escrito).catch(() => null)
  if (!achado) return null
  const cidadeExiste = await geocodeDestination(achado.destino).then(() => true).catch(() => false)
  if (!cidadeExiste) return null
  return { destino: achado.destino, hospedagem: achado.ehEndereco ? escrito.slice(0, 120) : undefined }
}

// Data e hora de AGORA no destino (em Amsterdã às 23h30 ainda são 19h30 em Brasília). Em 20/12 um pedido
// feito à noite em Amsterdã ganhou um "dia 1" inteiro num dia que lá já tinha acabado. Sem o fuso do
// destino (mapa fora do ar, destino não achado), vale o horário de Brasília, como antes.
const fusos = new Map<string, { fuso: string | null; em: number }>()
export async function agoraNoDestino(destino: string): Promise<{ data: string; minutos: number; fuso: string; doDestino: boolean }> {
  const chave = destino.trim().toLowerCase()
  let guardado = fusos.get(chave)
  if (!guardado || Date.now() - guardado.em > 6 * 3600_000) {
    const fuso = await Promise.race([
      geocodeDestination(destino).then(c => c.fuso ?? null).catch(() => null),
      new Promise<null>(ok => setTimeout(() => ok(null), 6000)),
    ])
    guardado = { fuso, em: Date.now() }
    if (fuso) { fusos.set(chave, guardado); if (fusos.size > 2000) fusos.delete(fusos.keys().next().value as string) }
  }
  let fuso = guardado.fuso ?? 'America/Sao_Paulo'
  const ler = (f: string) => {
    const agora = new Date()
    const [h, m] = agora.toLocaleTimeString('pt-BR', { timeZone: f, hour: '2-digit', minute: '2-digit', hour12: false }).split(':').map(Number)
    return { data: agora.toLocaleDateString('en-CA', { timeZone: f }), minutos: (h % 24) * 60 + m }
  }
  try { return { ...ler(fuso), fuso, doDestino: !!guardado.fuso } } catch { fuso = 'America/Sao_Paulo'; return { ...ler(fuso), fuso, doDestino: false } }
}

export async function getWeatherData(
  startDate: string,
  endDate: string,
  coords: Coordinates
): Promise<WeatherData> {
  return withRetry(async () => {
    const { data } = await axios.get('https://api.open-meteo.com/v1/forecast', {
      params: {
        latitude: coords.lat,
        longitude: coords.lon,
        daily: 'weather_code,precipitation_sum,precipitation_probability_max',
        timezone: 'auto',
        start_date: startDate,
        end_date: endDate,
      },
      timeout: OPEN_METEO_TIMEOUT,
    })
    return data as WeatherData
  })
}

export async function getMarineData(
  startDate: string,
  endDate: string,
  coords: Coordinates
): Promise<MarineData | null> {
  try {
    return await withRetry(async () => {
      const { data } = await axios.get('https://marine-api.open-meteo.com/v1/marine', {
        params: {
          latitude: coords.lat,
          longitude: coords.lon,
          daily: 'wave_height_max,wind_wave_height_max',
          timezone: 'auto',
          start_date: startDate,
          end_date: endDate,
        },
        timeout: OPEN_METEO_TIMEOUT,
      })
      return data as MarineData
    }, 2)
  } catch {
    return null
  }
}

export async function getWeatherAndMarine(
  startDate: string,
  endDate: string,
  destination: string
): Promise<{ weather: WeatherData | null; marine: MarineData | null }> {
  // A previsão só existe para os próximos dias (ALCANCE_DIAS). Viagem que começa depois disso não
  // tem previsão: nem consulta (antes eram 3 tentativas recusadas, 4 s perdidos por roteiro).
  // Viagem que começa dentro do alcance e termina depois recebe a previsão dos dias que existem
  // (antes o pedido inteiro era recusado e o roteiro saía sem clima nenhum).
  const limite = new Date(Date.now() + ALCANCE_DIAS * 86400_000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
  if (startDate > limite) {
    log.info('viagem além do alcance da previsão: roteiro sem dados de clima', { step: 'weather-fetch', data: { destination, startDate, limite } })
    return { weather: null, marine: null }
  }
  if (endDate > limite) endDate = limite
  log.info('buscando clima', { step: 'weather-fetch', data: { destination, startDate, endDate } })
  try {
    const coords = await geocodeDestination(destination)
    const [weather, marine] = await Promise.all([
      getWeatherData(startDate, endDate, coords),
      getMarineData(startDate, endDate, coords),
    ])
    log.info(marine ? 'dados marinhos disponíveis' : 'destino sem dados marinhos (interior)', { step: 'weather-fetch', data: { destination } })
    return { weather, marine }
  } catch (err: any) {
    log.warn('clima indisponível — gerando roteiro sem dados', { step: 'weather-fetch', data: { destination, error: err.message } })
    return { weather: null, marine: null }
  }
}

// Datas "AAAA-MM-DD" viram meio-dia local: new Date('AAAA-MM-DD') é meia-noite UTC e,
// com TZ=America/Sao_Paulo, getDay() devolvia o dia anterior (domingo virava "Sábado")
const meioDia = (iso: string) => new Date(`${iso}T12:00:00`)

export function isMondayInRange(startDate: string, endDate: string): boolean {
  const start = meioDia(startDate)
  const end = meioDia(endDate)
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    if (d.getDay() === 1) return true
  }
  return false
}

export function getDaysOfWeek(startDate: string, endDate: string): string[] {
  const days = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
  const start = meioDia(startDate)
  const end = meioDia(endDate)
  const result: string[] = []
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    result.push(days[d.getDay()])
  }
  return result
}
