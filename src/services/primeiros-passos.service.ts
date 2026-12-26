// "Primeiros passos" do Início (RA-NAV-10): o que a pessoa já fez ou tirou da lista fica na conta,
// para a lista não recomeçar quando ela troca de celular. A lista sai de vez quando tudo foi feito ou
// tirado, no fim da primeira viagem ou 30 dias depois do cadastro, o que vier primeiro. Nome e telefone
// do contato de emergência NÃO passam por aqui (ficam só no aparelho, RA-SEG-04): só o "feito".
import prisma, { getOrCreateConversation } from './database.service'

export const PASSOS = ['contato', 'avisos', 'localizacao', 'rosto'] as const
export type Passo = typeof PASSOS[number]
const ehPasso = (x: unknown): x is Passo => typeof x === 'string' && (PASSOS as readonly string[]).includes(x)
const PRAZO_DIAS = 30

interface Guardado { feitos: Passo[]; tirados: Passo[]; encerradaEm: string | null }
export interface PrimeirosPassos { mostrar: boolean; feitos: Passo[]; tirados: Passo[] }

const hojeBrasil = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const limpar = (v: unknown): Passo[] => Array.isArray(v) ? [...new Set(v.filter(ehPasso))] : []

async function ler(phone: string): Promise<{ guardado: Guardado; cadastroEm: Date }> {
  const conv = await getOrCreateConversation(phone)
  const r = await prisma.$queryRaw<{ primeiros_passos: any; cadastro_concluido_em: Date | null }[]>`
    select primeiros_passos, cadastro_concluido_em from public.sol_cadastro where phone = ${phone}`
  const p = r[0]?.primeiros_passos ?? {}
  return {
    guardado: { feitos: limpar(p.feitos), tirados: limpar(p.tirados), encerradaEm: typeof p.encerradaEm === 'string' ? p.encerradaEm : null },
    cadastroEm: r[0]?.cadastro_concluido_em ?? conv.createdAt,
  }
}

async function gravar(phone: string, g: Guardado): Promise<void> {
  await prisma.$executeRaw`
    insert into public.sol_cadastro (phone, primeiros_passos, atualizado_em) values (${phone}, ${JSON.stringify(g)}::jsonb, now())
    on conflict (phone) do update set primeiros_passos = excluded.primeiros_passos, atualizado_em = now()`
}

// A primeira viagem da pessoa já terminou? (roteiro pronto com a volta antes de hoje)
async function primeiraViagemTerminou(phone: string): Promise<boolean> {
  const conv = await getOrCreateConversation(phone)
  return (await prisma.itinerary.count({ where: { conversationId: conv.id, rawItinerary: { not: null }, departureDate: { lt: hojeBrasil(), not: '' } } })) > 0
}

export async function lerPrimeirosPassos(phone: string): Promise<PrimeirosPassos> {
  const { guardado, cadastroEm } = await ler(phone)
  if (guardado.encerradaEm) return { mostrar: false, feitos: guardado.feitos, tirados: guardado.tirados }
  const venceu = Date.now() - cadastroEm.getTime() > PRAZO_DIAS * 86400000
  if (venceu || await primeiraViagemTerminou(phone)) {
    // Saiu do Início e não volta mais (critérios 5 e 12)
    await gravar(phone, { ...guardado, encerradaEm: new Date().toISOString() })
    return { mostrar: false, feitos: guardado.feitos, tirados: guardado.tirados }
  }
  return { mostrar: true, feitos: guardado.feitos, tirados: guardado.tirados }
}

export async function mudarPrimeirosPassos(phone: string, m: { feito?: unknown; tirado?: unknown; desfazer?: unknown; encerrar?: unknown }): Promise<PrimeirosPassos> {
  const { guardado } = await ler(phone)
  if (!guardado.encerradaEm) {
    if (ehPasso(m.feito)) { guardado.feitos = [...new Set([...guardado.feitos, m.feito])]; guardado.tirados = guardado.tirados.filter(x => x !== m.feito) }
    if (ehPasso(m.tirado) && !guardado.feitos.includes(m.tirado)) guardado.tirados = [...new Set([...guardado.tirados, m.tirado])]
    if (ehPasso(m.desfazer)) guardado.tirados = guardado.tirados.filter(x => x !== m.desfazer)
    if (m.encerrar === true) guardado.encerradaEm = new Date().toISOString()
    await gravar(phone, guardado)
  }
  return lerPrimeirosPassos(phone)
}
