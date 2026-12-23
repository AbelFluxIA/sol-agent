// "Perto de você agora" (Guia): lugares abertos perto da pessoa, escolhidos pelo
// perfil dela e pela hora do dia. Vem do Google Maps (Places API, Nearby Search) NA HORA
// e não é guardado (regra do Google: só o place_id pode ser gravado). O app mostra com
// o crédito "Google Maps". Cada consulta é cobrada: há teto por pessoa e por dia.
import axios from 'axios'
import { config } from '../config'
import { log } from '../logger'
import { podeConsultarGoogle } from './verificacao.service'

const API = 'https://places.googleapis.com/v1'
export interface LugarPerto { nome: string; tipo: string | null; metros: number; abertoAgora: boolean | null; nota: number | null; avaliacoes: number | null; mapsUrl: string | null; lat: number; lng: number }

// Tipos de lugar por interesse (Table A do Places). Se o Google recusar algum, cai nos básicos.
const BASICOS = ['tourist_attraction', 'restaurant', 'cafe', 'park', 'museum']
const POR_PERFIL: [RegExp, string[]][] = [
  [/neg[oó]cio|trabalh|corporativ/i, ['cafe', 'coffee_shop', 'coworking_space', 'convention_center', 'event_venue', 'restaurant']],
  [/inova|tech|tecnolog/i, ['coworking_space', 'cafe', 'museum', 'convention_center', 'event_venue']],
  [/gastronom|comida|culin/i, ['restaurant', 'brazilian_restaurant', 'seafood_restaurant', 'bakery', 'cafe', 'market', 'ice_cream_shop']],
  [/cultur|hist[oó]r|museu/i, ['museum', 'art_gallery', 'cultural_center', 'historical_landmark', 'performing_arts_theater', 'monument']],
  [/natureza|praia|aventura|trilha/i, ['park', 'beach', 'hiking_area', 'national_park', 'botanical_garden', 'tourist_attraction']],
  [/crian|fam[ií]lia/i, ['amusement_park', 'aquarium', 'zoo', 'playground', 'park', 'ice_cream_shop']],
]
// Hora do dia (Brasília): o que faz sentido sugerir agora
function daHora(h: number): string[] {
  if (h < 10) return ['bakery', 'cafe', 'coffee_shop']
  if (h >= 11 && h < 15) return ['restaurant', 'brazilian_restaurant']
  if (h >= 18 && h < 23) return ['restaurant', 'bar', 'pub']
  if (h >= 23 || h < 5) return ['bar', 'night_club']
  return ['tourist_attraction', 'cafe', 'ice_cream_shop']
}

const distanciaM = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371000, rad = (x: number) => (x * Math.PI) / 180
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * R * Math.asin(Math.sqrt(h)))
}

const NAO_E_PASSEIO = ['event_venue', 'convention_center', 'wedding_venue', 'banquet_hall', 'auditorium', 'corporate_office', 'stadium', 'arena',
  // hospedagem não é lugar para ir agora
  'hotel', 'lodging', 'motel', 'hostel', 'bed_and_breakfast', 'resort_hotel', 'inn', 'guest_house', 'extended_stay_hotel']
const FESTA_DE_EPOCA = /oktoberfest|festa\s+(junina|do|da|de)\b|festival\b|carnaval|r[ée]veillon|natal luz|expo\s?\w+|rodeio|micareta/i

async function buscar(pos: { lat: number; lng: number }, tipos: string[], raio: number): Promise<any[]> {
  const { data } = await axios.post(`${API}/places:searchNearby`, {
    includedTypes: tipos, maxResultCount: 20, rankPreference: 'POPULARITY', languageCode: 'pt-BR', regionCode: 'BR',
    locationRestriction: { circle: { center: { latitude: pos.lat, longitude: pos.lng }, radius: raio } },
  }, {
    headers: { 'X-Goog-Api-Key': config.googlePlaces.apiKey, 'X-Goog-FieldMask': 'places.id,places.displayName,places.location,places.primaryType,places.primaryTypeDisplayName,places.currentOpeningHours.openNow,places.businessStatus,places.rating,places.userRatingCount,places.googleMapsUri' },
    timeout: 12000,
  })
  return data?.places ?? []
}

export async function pertoDeMim(phone: string, pos: { lat: number; lng: number }, perfil: string, evitar: string[] = []): Promise<LugarPerto[] | null> {
  if (!config.googlePlaces.apiKey || !podeConsultarGoogle()) return null
  const hora = Number(new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).slice(0, 2)) % 24
  const doPerfil = POR_PERFIL.filter(([re]) => re.test(perfil)).flatMap(([, t]) => t)
  const tipos = [...new Set([...daHora(hora), ...(doPerfil.length ? doPerfil : BASICOS)])].slice(0, 14)
  let lugares: any[]
  try {
    lugares = await buscar(pos, tipos, 2500)
  } catch (err) {
    // Tipo recusado pelo Google (400): tenta só com os básicos
    if ((err as any)?.response?.status !== 400) throw err
    log.warn('perto de você: tipos recusados pelo Google, usando os básicos', { phone, step: 'perto', data: { tipos, detalhe: JSON.stringify((err as any)?.response?.data ?? '').slice(0, 200) } })
    lugares = await buscar(pos, [...new Set([...BASICOS, 'bar', 'bakery'])], 2500)
  }
  const n = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const fora = evitar.map(n)
  const lista: LugarPerto[] = lugares
    .filter(l => l?.displayName?.text && l?.location && l.businessStatus !== 'CLOSED_PERMANENTLY' && l.businessStatus !== 'CLOSED_TEMPORARILY')
    // Local de evento não é passeio do dia a dia: só tem o que fazer quando há evento (relato de 22/11:
    // "Oktoberfest Blumenau" como "aberto agora" em novembro; a festa é só em outubro)
    .filter(l => !NAO_E_PASSEIO.includes(String(l.primaryType ?? '')) && !FESTA_DE_EPOCA.test(String(l.displayName.text)))
    .map(l => ({
      nome: String(l.displayName.text).slice(0, 80), tipo: l.primaryTypeDisplayName?.text ?? null,
      lat: l.location.latitude, lng: l.location.longitude, metros: distanciaM(pos, { lat: l.location.latitude, lng: l.location.longitude }),
      abertoAgora: typeof l.currentOpeningHours?.openNow === 'boolean' ? l.currentOpeningHours.openNow : null,
      nota: typeof l.rating === 'number' ? l.rating : null, avaliacoes: l.userRatingCount ?? null, mapsUrl: l.googleMapsUri ?? null,
    }))
    // Aberto agora (ou sem horário, como praça e praia), bem avaliado e que não está no roteiro de hoje
    .filter(l => l.abertoAgora !== false && (l.nota === null || l.nota >= 4.0) && !fora.some(f => f.length > 3 && (n(l.nome).includes(f) || f.includes(n(l.nome)))))
    // Melhor nota primeiro, com desconto pela distância (cada 1 km "custa" 0,3 ponto)
    .sort((a, b) => ((b.nota ?? 4.2) - b.metros / 3333) - ((a.nota ?? 4.2) - a.metros / 3333))
    .slice(0, 6)
  log.info('perto de você consultado', { phone, step: 'perto', data: { achados: lugares.length, mostrados: lista.length, hora } })
  return lista
}

// ─── Lugares perto de um ponto, pelo que a pessoa pediu na conversa (23/12) ─────────────────────────────────
// A busca com IA achava os lugares, mas errava a distância e o "mais perto" (relato de 23/12: cafeterias a 600 m
// da rodoviária saíram como "longe" e a mais distante foi dita "a mais perto"). Aqui a lista vem do Google Maps
// (Places API, Text Search) em volta do ponto certo, com a distância calculada pelo sistema. Uso imediato: nada
// daqui é guardado além do nome que entra no texto da resposta.
export interface LugarAchado { nome: string; tipo: string | null; metros: number; abertoAgora: boolean | null; nota: number | null; avaliacoes: number | null; lat: number; lng: number }

// O que procurar: a pergunta sem "perto de...", "aberto agora", "a pé" (o ponto e a hora já entram de outro jeito)
export function oQueProcurar(pergunta: string): string {
  return pergunta
    .replace(/\b(?:aqui\s+)?(?:bem\s+|mais\s+)?(?:perto|pertinho|pr[oó]xim[oa]s?|ao lado|nos arredores|em volta)(?:\s+(?:de mim|daqui|de onde (?:eu )?(?:estou|t[oô])|(?:d[aoe]s?|ao|aos|à|às)\s+[^,.;?!]{2,50}))?/gi, ' ')
    .replace(/\b(?:que (?:est[aá]|esteja|estejam|est[aã]o)\s+)?abert[oa]s?(?:\s+(?:agora|neste momento))?\b/gi, ' ')
    .replace(/\b(?:agora|neste momento|por aqui|aqui|a p[eé]|andando|caminhando|por favor|sol)\b/gi, ' ')
    .replace(/\s+([,.;?!])/g, '$1').replace(/([,;])(?:\s*[,;])+/g, '$1').replace(/^[\s,.;?!]+|[\s,.;?!]+$/g, '').replace(/\s{2,}/g, ' ').trim()
}

export async function lugaresPorPedido(phone: string, pedido: string, centro: { lat: number; lng: number }, soAbertos: boolean): Promise<LugarAchado[] | null> {
  if (!config.googlePlaces.apiKey || !podeConsultarGoogle()) return null
  const oQue = oQueProcurar(pedido).slice(0, 120)
  if (oQue.length < 3) return null
  // Só vale o que está num quadrado de uns 6 km para cada lado do ponto: assim o nome da cidade não precisa
  // entrar na busca (ele pode vir errado da transcrição do áudio) e nada de outro bairro distante aparece
  const dLat = 6 / 111, dLng = 6 / (111 * Math.max(0.2, Math.cos((centro.lat * Math.PI) / 180)))
  const procurar = async (texto: string): Promise<any[]> => {
    const { data } = await axios.post(`${API}/places:searchText`, {
      textQuery: texto, languageCode: 'pt-BR', regionCode: 'BR', maxResultCount: 20,
      locationRestriction: { rectangle: { low: { latitude: centro.lat - dLat, longitude: centro.lng - dLng }, high: { latitude: centro.lat + dLat, longitude: centro.lng + dLng } } },
    }, {
      headers: { 'X-Goog-Api-Key': config.googlePlaces.apiKey, 'X-Goog-FieldMask': 'places.id,places.displayName,places.location,places.primaryTypeDisplayName,places.currentOpeningHours.openNow,places.businessStatus,places.rating,places.userRatingCount' },
      timeout: 10000,
    })
    return data?.places ?? []
  }
  try {
    let achados = await procurar(oQue)
    // Pedido cheio de exigências ("cafeteria, aconchegante e organizada para trabalhar") acha pouco: a segunda
    // consulta vai só com o tipo de lugar ("cafeteria"), e quem escolhe pelo resto é a IA, em cima da lista
    const essencial = oQue.split(/[,;]|\s+(?:que|para|pra|com|e)\s+/i)[0].trim()
    if (achados.length < 8 && essencial.length >= 3 && essencial.length < oQue.length && podeConsultarGoogle()) {
      const mais = await procurar(essencial).catch(() => [])
      const ja = new Set(achados.map(l => l?.id))
      achados = [...achados, ...mais.filter(l => !ja.has(l?.id))]
    }
    const todos: LugarAchado[] = achados
      .filter(l => l?.displayName?.text && l?.location && l.businessStatus !== 'CLOSED_PERMANENTLY' && l.businessStatus !== 'CLOSED_TEMPORARILY')
      .map(l => ({
        nome: String(l.displayName.text).slice(0, 80), tipo: l.primaryTypeDisplayName?.text ?? null,
        lat: l.location.latitude, lng: l.location.longitude, metros: distanciaM(centro, { lat: l.location.latitude, lng: l.location.longitude }),
        abertoAgora: typeof l.currentOpeningHours?.openNow === 'boolean' ? l.currentOpeningHours.openNow : null,
        nota: typeof l.rating === 'number' ? l.rating : null, avaliacoes: l.userRatingCount ?? null,
      }))
      .filter(l => !soAbertos || l.abertoAgora !== false)
      .sort((a, b) => a.metros - b.metros)
    // "Perto" é o que dá para ir andando (até 2,5 km); se quase nada estiver nesse raio, vale até 6 km
    const aPe = todos.filter(l => l.metros <= 2500)
    const lista = (aPe.length >= 3 ? aPe : todos.filter(l => l.metros <= 6000)).slice(0, 12)
    log.info('lugares perto pelo pedido', { phone, step: 'perto-conversa', data: { procurou: oQue, achados: achados.length, ficaram: lista.length, soAbertos } })
    return lista
  } catch (err) {
    log.warn('lugares perto pelo pedido: a consulta ao Google Maps falhou', { phone, step: 'perto-conversa', data: { error: (err as Error).message, status: (err as any)?.response?.status } })
    return null
  }
}

// Distância escrita do jeito da conversa: "450 m" ou "1,2 km", com o tempo a pé quando dá para ir andando
export function distanciaEscrita(metros: number, deOnde: string): string {
  const d = metros / 1000
  const distancia = d < 1 ? `${Math.max(50, Math.round(d * 20) * 50)} m` : `${d.toFixed(1).replace('.', ',')} km`
  return `cerca de ${distancia} ${deOnde}${d <= 2.5 ? `, uns ${Math.max(2, Math.round(d * 1.25 * 13))} min a pé` : ''}`
}
