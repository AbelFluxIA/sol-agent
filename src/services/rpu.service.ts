// V2, área RPU: roteiro público compartilhável (Sol_V2_Especificacao_Social, seção 5).
// O dono publica um link do roteiro. A página pública mostra destino, dias, paradas com o tempo de deslocamento
// e "conferido em <data>"; NÃO mostra hospedagem, nome completo nem contato (RA-RPU-02 e 08). O link não tem
// prazo e sai do ar na hora em que o dono despublica (RA-RPU-05 e 06).
import crypto from 'crypto'
import { config } from '../config'
import prisma, { phoneVariants, getOrCreateConversation } from './database.service'

export interface ParadaPublica { periodo: string; hora: string; nome: string; deslocamento: string | null; custo: string | null; conferido: boolean }
export interface DiaPublico { numero: number; paradas: ParadaPublica[] }
export interface RoteiroPublico {
  codigo: string; destino: string; dias: number; apelido: string | null; conferidoEm: string; publicadoEm: string
  roteiro: DiaPublico[]; convite: string | null
}

const urlDoRoteiro = (codigo: string) => `${config.appPublicUrl}/roteiro/${codigo}`
const semMarcas = (t: string) => t.replace(/\*/g, '').replace(/\s+/g, ' ').trim()
const EH_HOSPEDAGEM = /\b(check-?in|check-?out|hospedagem|hotel|pousada|hostel|airbnb|resort|flat)\b/i

// Lê o texto do roteiro (o mesmo formato que o app mostra) e devolve só o que pode ser público
export function paradasPublicas(texto: string, hospedagem?: string | null): DiaPublico[] {
  const dias: DiaPublico[] = []
  let dia: DiaPublico | null = null
  let parada: ParadaPublica | null = null
  const nomeDaHospedagem = (hospedagem || '').trim()
  const esconder = (t: string) => (nomeDaHospedagem.length >= 4 ? t.split(`de ${nomeDaHospedagem}`).join('da hospedagem').split(nomeDaHospedagem).join('a hospedagem') : t)
  for (const bruta of String(texto || '').split('\n')) {
    const linha = bruta.trim()
    const d = /^DIA\s+(\d+)\b/i.exec(linha)
    if (d) { dia = { numero: Number(d[1]), paradas: [] }; dias.push(dia); parada = null; continue }
    if (!dia) continue
    const p = /\*?(Madrugada|Manhã|Tarde|Noite)[^(*]*\((\d{1,2}:\d{2})\):?\*?\s*(.+)$/i.exec(linha)
    if (p) {
      const nome = esconder(semMarcas(p[3]))
      // A hospedagem do dono não aparece no roteiro público (RA-RPU-08)
      if (EH_HOSPEDAGEM.test(nome)) { parada = null; continue }
      parada = { periodo: p[1], hora: p[2], nome: nome.slice(0, 120), deslocamento: null, custo: null, conferido: false }
      dia.paradas.push(parada)
      continue
    }
    if (!parada) continue
    if (linha.startsWith('🚗') || linha.startsWith('🚶') || linha.startsWith('🚌')) parada.deslocamento = esconder(semMarcas(linha.replace(/^\S+\s*/, ''))).slice(0, 120)
    else if (linha.startsWith('💰')) parada.custo = semMarcas(linha.replace(/^\S+\s*/, '').replace(/^Custo:\s*/i, '')).replace(/^Custo:\s*/i, '').slice(0, 80)
    else if (linha.startsWith('✅')) parada.conferido = true
  }
  return dias.filter(x => x.paradas.length > 0)
}

async function roteiroDoDono(phone: string, itineraryId: string) {
  const conv = await getOrCreateConversation(phone)
  const it = await prisma.itinerary.findFirst({ where: { id: itineraryId, conversationId: conv.id } })
  return { conv, it }
}

async function hospedagemDe(itineraryId: string): Promise<string | null> {
  const r = await prisma.$queryRaw<{ h: string | null }[]>`select configuracao->>'hospedagem' as h from "Itinerary" where id = ${itineraryId}`.catch(() => [])
  return r[0]?.h ?? null
}

export async function publicarRoteiro(phone: string, itineraryId: string): Promise<{ codigo: string; url: string } | null> {
  const { conv, it } = await roteiroDoDono(phone, itineraryId)
  if (!it || !it.rawItinerary) return null
  if (paradasPublicas(it.rawItinerary, await hospedagemDe(it.id)).length === 0) return null
  const [ja] = await prisma.$queryRaw<{ codigo: string }[]>`select codigo from public.sol_roteiros_publicos where itinerary_id = ${it.id} and despublicado_em is null limit 1`
  if (ja) return { codigo: ja.codigo, url: urlDoRoteiro(ja.codigo) }
  const codigo = crypto.randomBytes(9).toString('base64url')
  const apelido = (conv.name || '').trim().split(/\s+/)[0] || null // o dono aparece só pelo primeiro nome (RA-RPU-08)
  await prisma.$executeRaw`insert into public.sol_roteiros_publicos (codigo, itinerary_id, phone, apelido) values (${codigo}, ${it.id}, ${conv.phone}, ${apelido})`
  return { codigo, url: urlDoRoteiro(codigo) }
}

export async function despublicarRoteiro(phone: string, codigo: string): Promise<boolean> {
  const n = await prisma.$executeRaw`update public.sol_roteiros_publicos set despublicado_em = now() where codigo = ${codigo} and phone = any(${phoneVariants(phone)}) and despublicado_em is null`
  return n > 0
}

export async function meusRoteirosPublicados(phone: string) {
  const linhas = await prisma.$queryRaw<any[]>`select p.codigo, p.itinerary_id, p.publicado_em, p.despublicado_em, p.aberturas, p.usos, i.destination, i."arrivalDate", i."departureDate"
    from public.sol_roteiros_publicos p left join "Itinerary" i on i.id = p.itinerary_id where p.phone = any(${phoneVariants(phone)}) order by p.publicado_em desc limit 100`
  return linhas.map(l => ({
    codigo: l.codigo as string, url: urlDoRoteiro(l.codigo), itineraryId: l.itinerary_id as string, destino: (l.destination as string | null) ?? null,
    chegada: (l.arrivalDate as string | null) ?? null, saida: (l.departureDate as string | null) ?? null,
    publicadoEm: (l.publicado_em as Date).toISOString(), despublicadoEm: l.despublicado_em ? (l.despublicado_em as Date).toISOString() : null,
    aberturas: Number(l.aberturas), usos: Number(l.usos), apagado: l.destination == null,
  }))
}

// null = link que nunca existiu ou roteiro apagado; 'despublicado' = o dono tirou do ar
export async function roteiroPublico(codigo: string, contar = false): Promise<RoteiroPublico | 'despublicado' | null> {
  if (!/^[A-Za-z0-9_-]{8,24}$/.test(codigo)) return null
  const [l] = await prisma.$queryRaw<any[]>`select * from public.sol_roteiros_publicos where codigo = ${codigo}`
  if (!l) return null
  if (l.despublicado_em) return 'despublicado'
  const it = await prisma.itinerary.findUnique({ where: { id: l.itinerary_id }, include: { conversation: { select: { referralCode: true } } } })
  if (!it || !it.rawItinerary) return null
  const roteiro = paradasPublicas(it.rawItinerary, await hospedagemDe(it.id))
  if (contar) await prisma.$executeRaw`update public.sol_roteiros_publicos set aberturas = aberturas + 1 where codigo = ${codigo}`.catch(() => {})
  return {
    codigo, destino: it.destination || '', dias: roteiro.length, apelido: l.apelido ?? null,
    conferidoEm: it.createdAt.toISOString(), publicadoEm: (l.publicado_em as Date).toISOString(),
    roteiro, convite: it.conversation?.referralCode ?? null,
  }
}

export async function contarUso(codigo: string): Promise<void> {
  await prisma.$executeRaw`update public.sol_roteiros_publicos set usos = usos + 1 where codigo = ${codigo} and despublicado_em is null`.catch(() => {})
}

// Paradas de um roteiro público, para "Usar este roteiro": viram os lugares desejados do pedido novo,
// e a conferência é toda refeita para as datas de quem vai usar (RA-V2-06)
export async function paradasDoModelo(codigo: string): Promise<string[]> {
  const r = await roteiroPublico(codigo)
  if (!r || r === 'despublicado') return []
  return [...new Set(r.roteiro.flatMap(d => d.paradas.map(p => p.nome)))].slice(0, 40)
}
