// Fotos em página pública (viagem compartilhada, diário): o endereço nunca pode mostrar o telefone do dono.
// As fotos antigas ficam guardadas numa pasta com o número da pessoa. Para essas, a página pública recebe um
// endereço da própria Sol (/api/app/publico/foto/<tipo>/<código>/<id>), que busca a foto e entrega.
// As fotos novas já são guardadas numa pasta sem o telefone e saem direto.
import crypto from 'crypto'
import { config } from '../config'
import { referenciaDaConta } from './acessos.service'

export type TipoDePagina = 'viagem' | 'diario'
const TEM_TELEFONE = /\/\d{10,15}\//
const VALE_MS = 20 * 60_000
const guardadas = new Map<string, { ate: number; fotos: Map<string, string> }>()

/** Pasta de arquivos da conta, sem o telefone (não dá para voltar ao número a partir dela) */
export const pastaDaConta = (phone: string) => `c${referenciaDaConta(phone).slice(0, 24)}`

const idDaFoto = (url: string) => crypto.createHash('sha256').update(url).digest('hex').slice(0, 24)

/** Registra as fotos que a página pode mostrar agora e devolve a função que troca cada endereço pelo público */
export function enderecosPublicos(tipo: TipoDePagina, codigo: string, urls: (string | null | undefined)[]): (url: string) => string {
  const fotos = new Map<string, string>()
  for (const u of urls) if (u && TEM_TELEFONE.test(u)) fotos.set(idDaFoto(u), u)
  const chave = `${tipo}:${codigo}`
  if (fotos.size) guardadas.set(chave, { ate: Date.now() + VALE_MS, fotos })
  else guardadas.delete(chave)
  if (guardadas.size > 2000) { const agora = Date.now(); for (const [k, v] of guardadas) if (v.ate < agora) guardadas.delete(k) }
  return (url: string) => (TEM_TELEFONE.test(url) ? `${config.appPublicUrl}/api/app/publico/foto/${tipo}/${codigo}/${idDaFoto(url)}` : url)
}

/** Endereço verdadeiro de uma foto que a página está mostrando; undefined se a página não mostra essa foto */
export function fotoOriginal(tipo: TipoDePagina, codigo: string, id: string): string | undefined {
  const g = guardadas.get(`${tipo}:${codigo}`)
  if (!g || g.ate < Date.now()) return undefined
  const url = g.fotos.get(id)
  return url && url.startsWith(config.supabase.url) ? url : undefined
}

/** A página saiu do ar (dono despublicou, link desligado): as fotos param de ser entregues na hora */
export const esquecerFotos = (tipo: TipoDePagina, codigo: string) => { guardadas.delete(`${tipo}:${codigo}`) }
