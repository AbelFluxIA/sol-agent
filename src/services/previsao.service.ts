// Previsão do tempo para o app, pelo servidor. Antes o app chamava o Open-Meteo direto do aparelho:
// não dava para contar as chamadas nem usar uma chave de plano comercial. Aqui a previsão de um
// lugar (arredondado a ~1 km) é buscada uma vez e serve a todos por 20 minutos.
// A resposta é a do Open-Meteo, sem mudança: o app lê do mesmo jeito que lia.
import axios from 'axios'
import { log } from '../logger'

const VALIDADE_MS = 20 * 60 * 1000
const MAX_GUARDADAS = 2000
// Plano comercial (quando houver): OPEN_METEO_URL com o endereço do plano e OPEN_METEO_API_KEY com a chave.
const BASE = (process.env.OPEN_METEO_URL || 'https://api.open-meteo.com').replace(/\/+$/, '')
const CHAVE = process.env.OPEN_METEO_API_KEY || ''

export type TipoDePrevisao = 'dias' | 'agora'
const PARAMETROS: Record<TipoDePrevisao, Record<string, string>> = {
  dias: {
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weathercode',
    current: 'temperature_2m', hourly: 'temperature_2m,precipitation_probability,weathercode', forecast_hours: '24',
  },
  agora: { current: 'temperature_2m,weathercode', hourly: 'temperature_2m,precipitation_probability,weathercode', forecast_hours: '12' },
}

const guardadas = new Map<string, { em: number; dados: Promise<unknown | null> }>()
// Chamadas feitas à fonte, por mês (AAAA-MM), desde que o servidor subiu. O registro (log) guarda o histórico.
const chamadas = new Map<string, number>()
export const chamadasDePrevisao = () => Object.fromEntries(chamadas)

export function previsaoParaOApp(lat: number, lon: number, tipo: TipoDePrevisao, dias: number): Promise<unknown | null> {
  const chave = `${lat.toFixed(2)},${lon.toFixed(2)},${tipo},${tipo === 'dias' ? dias : 0}`
  const tem = guardadas.get(chave)
  if (tem && Date.now() - tem.em < VALIDADE_MS) return tem.dados
  if (guardadas.size >= MAX_GUARDADAS) for (const [k, v] of guardadas) if (Date.now() - v.em >= VALIDADE_MS) guardadas.delete(k)
  if (guardadas.size >= MAX_GUARDADAS) guardadas.clear()
  const dados = (async () => {
    try {
      const mes = new Date().toISOString().slice(0, 7)
      chamadas.set(mes, (chamadas.get(mes) ?? 0) + 1)
      const { data } = await axios.get(`${BASE}/v1/forecast`, {
        params: { latitude: lat.toFixed(2), longitude: lon.toFixed(2), ...PARAMETROS[tipo], timezone: 'auto', ...(tipo === 'dias' ? { forecast_days: dias } : {}), ...(CHAVE ? { apikey: CHAVE } : {}) },
        timeout: 8000,
      })
      log.info('previsão buscada na fonte', { step: 'previsao', data: { tipo, noMes: chamadas.get(mes) } })
      return data
    } catch (err) {
      log.warn('previsão indisponível na fonte', { step: 'previsao', data: { error: (err as Error).message?.slice(0, 120) } })
      guardadas.delete(chave) // falha não fica guardada: a próxima chamada tenta de novo
      return null
    }
  })()
  guardadas.set(chave, { em: Date.now(), dados })
  return dados
}
