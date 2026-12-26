import { paisesDoLugar } from './moedas'

// Carona (26/12, pedido do dono do produto): quando a pessoa diz que vai de carona, a Sol mostra um atalho
// para a busca de caronas da BlaBlaCar, já com origem, destino e data. A Sol não vende, não reserva e não
// mostra preço de carona: a BlaBlaCar não tem interface aberta para isso, então é só um link para o site
// dela, que a pessoa abre se quiser. Nada é buscado nem copiado de lá.

const SITE = 'https://www.blablacar.com.br/search'

// Sem cidade de saída conhecida, o link fica vazio e o app pergunta de onde a pessoa sai
export interface Carona { url: string | null; origem: string | null; destino: string; data: string | null; lugares: number }

/** "Recife - PE", "João Pessoa, PB", "Natal/RN" → "Recife", "João Pessoa", "Natal" (o campo de busca usa o nome da cidade) */
export function cidadeDaCarona(lugar: string | null | undefined): string | null {
  const t = (lugar ?? '').replace(/\s+/g, ' ').trim()
  if (!t || /^n[aã]o informad[oa]$/i.test(t)) return null
  const cidade = t.split(/\s*[,/(]\s*|\s+[-–—]\s+|\s*[-–—]\s*(?=[A-Za-z]{2}\s*$)/)[0].trim()
  return cidade.length >= 2 && cidade.length <= 60 && !/[<>"'\\]|https?:/i.test(cidade) ? cidade : null
}

// Só dentro do Brasil: lugar escrito com outro país não ganha o link
const noBrasil = (lugar: string | null | undefined) => paisesDoLugar(lugar).every(p => p === 'BR')

/**
 * Atalho da busca de caronas de uma viagem. Devolve null quando falta o destino, quando origem e destino
 * são a mesma cidade ou quando algum deles fica fora do Brasil. A data só entra se for de hoje em diante.
 */
export function caronaDaViagem(v: { origem?: string | null; destino?: string | null; data?: string | null; pessoas?: number | null }, hoje: string = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)): Carona | null { // "hoje" no horário de Brasília
  if (!noBrasil(v.origem) || !noBrasil(v.destino)) return null
  const origem = cidadeDaCarona(v.origem), destino = cidadeDaCarona(v.destino)
  if (!destino || (origem && origem.toLowerCase() === destino.toLowerCase())) return null
  const data = /^\d{4}-\d{2}-\d{2}$/.test(v.data ?? '') && (v.data as string) >= hoje ? (v.data as string) : null
  const lugares = Number.isInteger(v.pessoas) ? Math.min(Math.max(v.pessoas as number, 1), 4) : 1
  return { url: origem ? linkDaCarona(origem, destino, data, lugares) : null, origem, destino, data, lugares }
}

export function linkDaCarona(origem: string, destino: string, data: string | null, lugares: number): string {
  const q = new URLSearchParams({ fn: origem, tn: destino })
  if (data) q.set('db', data)
  q.set('seats', String(lugares))
  return `${SITE}?${q.toString()}`
}
