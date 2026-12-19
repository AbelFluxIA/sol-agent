// V2, área RPU: roteiro público compartilhável (Sol_V2_Especificacao_Social, seção 5).
// O dono publica um link do roteiro. A página pública mostra destino, dias, paradas com o tempo de deslocamento
// e "conferido em <data>"; NÃO mostra hospedagem, nome completo nem contato (RA-RPU-02 e 08). O link não tem
// prazo e sai do ar na hora em que o dono despublica (RA-RPU-05 e 06).
import crypto from 'crypto'
import { config } from '../config'
import prisma, { phoneVariants, getOrCreateConversation } from './database.service'
import { lerParadas, minutos } from './roteiro-texto'
import { apelidoPublico, cortar, semAcento } from './texto-seguro'

export interface ParadaPublica { periodo: string; hora: string; nome: string; deslocamento: string | null; custo: string | null; conferido: boolean }
export interface DiaPublico { numero: number; paradas: ParadaPublica[] }
export interface RoteiroPublico {
  codigo: string; destino: string; dias: number; apelido: string | null; conferidoEm: string; publicadoEm: string
  roteiro: DiaPublico[]; convite: string | null
  /** telefone do dono: só para o servidor saber quem é (não sai na resposta) */
  dono: string
}

const urlDoRoteiro = (codigo: string) => `${config.appPublicUrl}/roteiro/${codigo}`
const semMarcas = (t: string) => t.replace(/\*/g, '').replace(/\s+/g, ' ').trim()

// ── Hospedagem nunca aparece em página pública (RA-RPU-08) ────────────────────
// Sai a parada inteira quando ela é: volta/descanso/check-in; lugar de moradia (apartamento, casa de temporada...);
// a hospedagem cadastrada (com ou sem acento, inteira ou abreviada); ou qualquer hotel/pousada quando a pessoa
// não cadastrou hospedagem (não dá para saber se é a dela). Na dúvida, esconde.
const VOLTA = /^(retorno|volta|voltar|regresso|descanso|descansar)\b|\bcheck-?\s?(in|out)\b|\bhospedagem\b/
const MORADIA = /\b(airbnb|apartamento|apto|ap|flat|casa de (temporada|praia|veraneio|aluguel)|casa alugada|quarto alugado|kitnet|studio|residencial|condominio)\b/
const COMERCIAL = /\b(hotel|pousada|hostel|albergue|hospedaria|resort|apart-?hotel|chale|chales|camping|motel|pensao|bangalo|glamping)\b/
const GENERICAS = new Set(['hotel', 'pousada', 'hostel', 'albergue', 'resort', 'flat', 'airbnb', 'casa', 'apartamento', 'praia', 'beira', 'mar', 'centro', 'dos', 'das', 'the'])
const soLetras = (t: string) => semAcento(t).replace(/[^a-z0-9]+/g, ' ').trim()
const temPalavra = (texto: string, palavra: string) => (` ${texto} `).includes(` ${palavra} `)
export function ehHospedagem(nome: string, hospedagem?: string | null): boolean {
  const n = soLetras(nome)
  if (VOLTA.test(semAcento(nome).trim()) || MORADIA.test(n)) return true
  const comercial = COMERCIAL.test(n)
  const h = soLetras(hospedagem && !/^n[aã]o informad/i.test(hospedagem.trim()) ? hospedagem : '')
  if (!h) return comercial
  const marcas = h.split(' ').filter(t => t.length >= 3 && !GENERICAS.has(t)) // o que distingue esta hospedagem das outras
  if (temPalavra(n, h) && (marcas.length >= 2 || comercial || n === h)) return true
  if (marcas.length >= 2 && marcas.every(t => temPalavra(n, t))) return true
  if (comercial && (marcas.length === 0 || marcas.some(t => temPalavra(n, t)))) return true
  return false // outro lugar que só tem "hotel" no nome (um mirante, um restaurante de hotel): aparece
}

// Da linha de deslocamento sai só o tempo, a distância e o meio ("~15 min de carro"). A origem ("do Hotel X",
// "da Rua Y, 123") nunca vai para a página pública.
const MEIOS = /(?:^|\s)(a p[eé]|caminhando|de carro|de uber|de t[aá]xi|de app|de aplicativo|de [oô]nibus|de barco|de lancha|de balsa|de catamar[aã]|de buggy|de bugue|de bicicleta|de bike|de metr[oô]|de trem|de transfer|de van|de avi[aã]o|de jardineira|de 4x4|de telef[eé]rico)(?=$|[\s,.;)])/i
export function deslocamentoPublico(linha: string): string | null {
  const t = semMarcas(linha)
  const tempo = /(~?\s*\d{1,3}\s*h(?:\s*\d{1,2}\s*min)?|~?\s*\d{1,3}\s*(?:min(?:utos)?|horas?))(?![\p{L}\d])/iu.exec(t)?.[1]?.replace(/\s+/g, ' ').replace(/^~\s*/, '~').trim()
  const distancia = /(\d{1,4}(?:[.,]\d)?\s*km)(?![\p{L}\d])/iu.exec(t)?.[1]
  const meio = MEIOS.exec(t)?.[1]?.toLowerCase()
  const partes = [tempo, meio, distancia ? `(${distancia})` : null].filter(Boolean)
  return partes.length ? partes.join(' ') : null
}

// Lê o texto do roteiro com o mesmo leitor do app (roteiro-texto) e devolve só o que pode ser público
export function paradasPublicas(texto: string, hospedagem?: string | null): DiaPublico[] {
  const { linhas, paradas } = lerParadas(String(texto || ''))
  const dias = new Map<number, DiaPublico>()
  for (const p of paradas) {
    const min = minutos(p.hora)
    if (min == null) continue // hora inválida ("25:99") não vai para a página
    const nome = semMarcas(p.nome)
    if (!nome || ehHospedagem(nome, hospedagem)) continue
    const parada: ParadaPublica = {
      periodo: p.periodo, hora: `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`,
      nome: cortar(nome, 120), deslocamento: null, custo: null, conferido: false,
    }
    for (let i = p.inicio + 1; i < p.fim; i++) {
      const linha = linhas[i].trim()
      if (/^(🚗|🚶|🚌)/u.test(linha)) parada.deslocamento = deslocamentoPublico(linha.replace(/^\S+\s*/, ''))
      else if (linha.startsWith('💰')) parada.custo = cortar(semMarcas(linha.replace(/^\S+\s*/, '')).replace(/^Custo:\s*/i, ''), 80)
      else if (linha.startsWith('✅')) parada.conferido = true
    }
    const numero = p.dia + 1
    if (!dias.has(numero)) dias.set(numero, { numero, paradas: [] })
    dias.get(numero)!.paradas.push(parada)
  }
  return [...dias.values()].sort((a, b) => a.numero - b.numero)
}

async function roteiroDoDono(phone: string, itineraryId: string) {
  const conv = await getOrCreateConversation(phone)
  const it = await prisma.itinerary.findFirst({ where: { id: itineraryId, conversationId: conv.id } })
  return { conv, it }
}

export async function hospedagemDe(itineraryId: string): Promise<string | null> {
  const r = await prisma.$queryRaw<{ h: string | null }[]>`select configuracao->>'hospedagem' as h from "Itinerary" where id = ${itineraryId}`.catch(() => [])
  return r[0]?.h ?? null
}

// `parceriaPaga`: quando o criador marca na hora de publicar, a página já nasce com o aviso de publicidade (RA-CRI-12)
export async function publicarRoteiro(phone: string, itineraryId: string, parceriaPaga = false): Promise<{ codigo: string; url: string } | null> {
  const { conv, it } = await roteiroDoDono(phone, itineraryId)
  if (!it || !it.rawItinerary) return null
  if (paradasPublicas(it.rawItinerary, await hospedagemDe(it.id)).length === 0) return null
  const [ja] = await prisma.$queryRaw<{ codigo: string }[]>`select codigo from public.sol_roteiros_publicos where itinerary_id = ${it.id} and despublicado_em is null limit 1`
  if (ja) return { codigo: ja.codigo, url: urlDoRoteiro(ja.codigo) }
  const codigo = crypto.randomBytes(9).toString('base64url')
  const apelido = apelidoPublico(conv.name) // o dono aparece só pelo primeiro nome (RA-RPU-08)
  await prisma.$executeRaw`insert into public.sol_roteiros_publicos (codigo, itinerary_id, phone, apelido, parceria_paga) values (${codigo}, ${it.id}, ${conv.phone}, ${apelido}, ${parceriaPaga === true})`
  return { codigo, url: urlDoRoteiro(codigo) }
}

// A equipe tira do ar um roteiro público (denúncia aceita, RA-V2-04): o link para de abrir na hora
export async function retirarRoteiroPelaEquipe(codigo: string): Promise<boolean> {
  const n = await prisma.$executeRaw`update public.sol_roteiros_publicos set despublicado_em = now(), vitrine = null where codigo = ${codigo} and despublicado_em is null`
  vistos.delete(codigo)
  return n > 0
}

export async function despublicarRoteiro(phone: string, codigo: string): Promise<boolean> {
  const n = await prisma.$executeRaw`update public.sol_roteiros_publicos set despublicado_em = now() where codigo = ${codigo} and phone = any(${phoneVariants(phone)}) and despublicado_em is null`
  vistos.delete(codigo)
  return n > 0
}

export async function meusRoteirosPublicados(phone: string) {
  await gravarAberturas() // o dono vê o número em dia
  const linhas = await prisma.$queryRaw<any[]>`select p.codigo, p.itinerary_id, p.publicado_em, p.despublicado_em, p.aberturas, p.usos, i.destination, i."arrivalDate", i."departureDate"
    from public.sol_roteiros_publicos p left join "Itinerary" i on i.id = p.itinerary_id where p.phone = any(${phoneVariants(phone)}) order by p.publicado_em desc limit 100`
  return linhas.map(l => ({
    codigo: l.codigo as string, url: urlDoRoteiro(l.codigo), itineraryId: l.itinerary_id as string, destino: (l.destination as string | null) ?? null,
    chegada: (l.arrivalDate as string | null) ?? null, saida: (l.departureDate as string | null) ?? null,
    publicadoEm: (l.publicado_em as Date).toISOString(), despublicadoEm: l.despublicado_em ? (l.despublicado_em as Date).toISOString() : null,
    aberturas: Number(l.aberturas), usos: Number(l.usos), apagado: l.destination == null,
  }))
}

// Página pública por alguns segundos na memória: uma rajada de aberturas do mesmo link não vira uma rajada no banco.
// Despublicar apaga na hora (RA-RPU-06).
const vistos = new Map<string, { ate: number; valor: RoteiroPublico | 'despublicado' | null }>()

// null = link que nunca existiu ou roteiro apagado; 'despublicado' = o dono tirou do ar
export async function roteiroPublico(codigo: string): Promise<RoteiroPublico | 'despublicado' | null> {
  if (!/^[A-Za-z0-9_-]{8,24}$/.test(codigo)) return null
  const guardado = vistos.get(codigo)
  if (guardado && guardado.ate > Date.now()) return guardado.valor
  const valor = await montarPublico(codigo)
  vistos.set(codigo, { ate: Date.now() + 20_000, valor })
  if (vistos.size > 500) { const agora = Date.now(); for (const [k, v] of vistos) if (v.ate < agora) vistos.delete(k) }
  return valor
}
async function montarPublico(codigo: string): Promise<RoteiroPublico | 'despublicado' | null> {
  const [l] = await prisma.$queryRaw<any[]>`select * from public.sol_roteiros_publicos where codigo = ${codigo}`
  if (!l) return null
  if (l.despublicado_em) return 'despublicado'
  const it = await prisma.itinerary.findUnique({ where: { id: l.itinerary_id }, include: { conversation: { select: { referralCode: true, name: true } } } })
  if (!it || !it.rawItinerary) return null
  const roteiro = paradasPublicas(it.rawItinerary, await hospedagemDe(it.id))
  if (!roteiro.length) return null
  return {
    codigo, destino: it.destination || '', dias: roteiro.length, apelido: apelidoPublico(it.conversation?.name) ?? null,
    conferidoEm: it.createdAt.toISOString(), publicadoEm: (l.publicado_em as Date).toISOString(),
    roteiro, convite: it.conversation?.referralCode ?? null, dono: l.phone as string,
  }
}

// As contagens juntam por alguns segundos e vão ao banco de uma vez
const aberturas = new Map<string, number>()
export function contarAbertura(codigo: string): void { aberturas.set(codigo, (aberturas.get(codigo) ?? 0) + 1) }
export async function gravarAberturas(): Promise<void> {
  const lote = [...aberturas]; aberturas.clear()
  for (const [codigo, n] of lote) await prisma.$executeRaw`update public.sol_roteiros_publicos set aberturas = aberturas + ${n} where codigo = ${codigo} and despublicado_em is null`.catch(() => {})
}
if (process.env.NODE_ENV !== 'test') setInterval(() => { void gravarAberturas() }, 10_000).unref()

export async function contarUso(codigo: string): Promise<void> {
  await prisma.$executeRaw`update public.sol_roteiros_publicos set usos = usos + 1 where codigo = ${codigo} and despublicado_em is null`.catch(() => {})
}

// Paradas de um roteiro público, para "Usar este roteiro": viram os lugares desejados do pedido novo,
// e a conferência é toda refeita para as datas de quem vai usar (RA-V2-06). Só vale para o mesmo destino.
const cidadeDe = (d: string) => semAcento(d).split(/\s+-\s+|,|\//)[0].replace(/\s+/g, ' ').trim()
export async function paradasDoModelo(codigo: string, destino: string): Promise<string[]> {
  const r = await roteiroPublico(codigo)
  if (!r || r === 'despublicado') return []
  if (!destino.trim() || cidadeDe(destino) !== cidadeDe(r.destino)) return []
  return [...new Set(r.roteiro.flatMap(d => d.paradas.map(p => p.nome)))].slice(0, 40)
}
