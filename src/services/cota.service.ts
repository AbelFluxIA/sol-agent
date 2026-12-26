// Cota de roteiros e crédito de roteiro por indicação.
// - Sem a Guia (RA-ROT-01): 2 por semana. Acabou a semana: usa 1 crédito de roteiro, se houver (RA-IND-08).
// - Com a Guia (RA-ROT-03, D-665): a partir de 01/01/2027, 7 por semana E 30 por mês; vale o que acabar primeiro.
//   A semana é a mesma de sempre (vira domingo, 21h de Brasília). O mês conta do dia em que a Guia começou e
//   renova no mesmo dia do mês seguinte (sem esse dia no mês, no último). O que sobra não acumula.
//   Antes dessa data vale a regra antiga (só o limite da semana).
// - Crédito de roteiro: a cada 2 indicações aceitas, 1 crédito = 1 roteiro de 1 dia. Libera 24 h depois,
//   vale 30 dias e é usado sozinho quando a cota da semana acaba.
import prisma, { conversaPorTelefone } from './database.service'
import { roteirosDaSemana } from './presenca.service'
import { excluidosDesde } from './viagens.service'
import { config } from '../config'
import { log } from '../logger'

const DIA_MS = 86400000
const VALIDADE_CREDITO_DIAS = 30
const hojeBrasil = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const ultimoDia = (ano: number, mes: number) => new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate()
const iso = (ano: number, mes: number, dia: number) => new Date(Date.UTC(ano, mes, Math.min(dia, ultimoDia(ano, mes)))).toISOString().slice(0, 10)

export const regraNovaDaGuia = (hoje = hojeBrasil()): boolean => hoje >= config.regras.guiaCotaNovaDesde
export const limitesDaGuia = (hoje = hojeBrasil()): { semana: number; mes: number | null } =>
  regraNovaDaGuia(hoje) ? { semana: config.regras.guiaRoteirosSemanaNova, mes: config.regras.guiaRoteirosMes } : { semana: config.regras.guiaRoteirosSemanaAntiga, mes: null }

// Período do mês da Guia que contém `hoje`: começa no dia do mês em que a Guia começou.
export function mesDaGuia(desde: string, hoje = hojeBrasil()): { inicio: string; renovaEm: string } {
  const dia = Number(desde.slice(8, 10))
  const [a, m] = [Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 1]
  let inicio = iso(a, m, dia)
  if (inicio > hoje) inicio = iso(m === 0 ? a - 1 : a, m === 0 ? 11 : m - 1, dia)
  const [ai, mi] = [Number(inicio.slice(0, 4)), Number(inicio.slice(5, 7)) - 1]
  return { inicio, renovaEm: iso(mi === 11 ? ai + 1 : ai, mi === 11 ? 0 : mi + 1, dia) }
}

// Dia em que a Guia começou. Quem já tinha a Guia antes de este dado existir começa a contar no primeiro uso.
async function guiaDesde(phone: string): Promise<string> {
  const r = await prisma.$queryRaw<{ guia_desde: Date | null }[]>`select guia_desde from public.sol_cadastro where phone = ${phone}`
  if (r[0]?.guia_desde) return r[0].guia_desde.toISOString().slice(0, 10)
  const hoje = hojeBrasil()
  await prisma.$executeRaw`
    insert into public.sol_cadastro (phone, guia_desde, atualizado_em) values (${phone}, ${hoje}::date, now())
    on conflict (phone) do update set guia_desde = coalesce(sol_cadastro.guia_desde, excluded.guia_desde)`
  return hoje
}
// A Guia terminou: o próximo período começa do zero quando ela voltar.
export async function guiaTerminou(phone: string): Promise<void> {
  await prisma.$executeRaw`update public.sol_cadastro set guia_desde = null where phone = ${phone}`.catch(() => { /* coluna ainda não criada: segue */ })
}

async function roteirosDesde(phone: string, inicio: Date): Promise<number> {
  const conv = await conversaPorTelefone(phone)
  const [vivos, excluidos] = await Promise.all([
    conv ? prisma.itinerary.count({ where: { conversationId: conv.id, rawItinerary: { not: null }, createdAt: { gte: inicio } } }) : 0,
    excluidosDesde(phone, inicio).catch(() => 0),
  ])
  return vivos + excluidos
}

export interface Cota {
  usados: number; renovaEm: string; limite: number
  mes?: { usados: number; limite: number; renovaEm: string }
  // Com a Guia, qual limite acabou (o app diz qual foi e quando renova)
  acabou?: 'semana' | 'mes' | null
  creditosRoteiro?: number
}

export async function cotaDe(phone: string, comGuia: boolean): Promise<Cota> {
  const semana = await roteirosDaSemana(phone)
  if (!comGuia) {
    const creditosRoteiro = await creditosDeRoteiro(phone).then(c => c.disponiveis).catch(() => 0)
    return { ...semana, limite: config.regras.roteirosGratisSemana, creditosRoteiro }
  }
  const lim = limitesDaGuia()
  if (lim.mes === null) return { ...semana, limite: lim.semana }
  try {
    const periodo = mesDaGuia(await guiaDesde(phone))
    const usadosMes = await roteirosDesde(phone, new Date(`${periodo.inicio}T00:00:00-03:00`))
    const acabou = usadosMes >= lim.mes ? 'mes' : semana.usados >= lim.semana ? 'semana' : null
    return { ...semana, limite: lim.semana, mes: { usados: usadosMes, limite: lim.mes, renovaEm: periodo.renovaEm }, acabou }
  } catch (err) {
    // Sem o dado do mês (por exemplo, coluna ainda não criada), vale o limite da semana
    log.warn('cota do mês indisponível', { phone, step: 'cota', data: { error: (err as Error).message } })
    return { ...semana, limite: lim.semana, acabou: semana.usados >= lim.semana ? 'semana' : null }
  }
}

// ─── Crédito de roteiro (RA-IND-08) ──────────────────────────────────────────
export async function creditosDeRoteiro(phone: string): Promise<{ disponiveis: number; pendentes: number }> {
  const r = await prisma.$queryRaw<{ disponiveis: number; pendentes: number }[]>`
    select count(*) filter (where libera_em <= now())::int as disponiveis, count(*) filter (where libera_em > now())::int as pendentes
    from public.sol_creditos_roteiro where phone = ${phone} and usado_em is null and expira_em > now()`
  return r[0] ?? { disponiveis: 0, pendentes: 0 }
}

// Chamado quando uma indicação é aceita: no 2º, 4º, 6º... aceite, 1 crédito (um por par, nunca repetido).
export async function creditoPorIndicacao(indicadorPhone: string, totalAceitas: number): Promise<void> {
  if (totalAceitas < 2 || totalAceitas % 2 !== 0) return
  const libera = new Date(Date.now() + DIA_MS)
  const expira = new Date(libera.getTime() + VALIDADE_CREDITO_DIAS * DIA_MS)
  const n = await prisma.$executeRaw`
    insert into public.sol_creditos_roteiro (phone, origem, libera_em, expira_em)
    values (${indicadorPhone}, ${`indicacao-par-${totalAceitas / 2}`}, ${libera}, ${expira})
    on conflict (phone, origem) do nothing`
  if (n) log.info('crédito de roteiro por indicação', { phone: indicadorPhone, step: 'indicacao', data: { aceitas: totalAceitas } })
}

// Um roteiro ficou pronto sem a Guia e além da cota da semana: gasta 1 crédito (o que vence primeiro).
export async function usarCreditoDeRoteiro(phone: string, itineraryId: string): Promise<boolean> {
  const n = await prisma.$executeRaw`
    update public.sol_creditos_roteiro set usado_em = now(), itinerary_id = ${itineraryId}
    where id = (select id from public.sol_creditos_roteiro where phone = ${phone} and usado_em is null and libera_em <= now() and expira_em > now()
                order by expira_em asc limit 1 for update skip locked)`
  return n > 0
}

// Chamado quando um roteiro fica pronto. Sem a Guia e além da cota da semana, o 1º dia saiu por um crédito
// (a não ser que a pessoa tenha pago todos os dias): gasta 1. No modo sem cobrança nada é gasto.
export async function acertarCreditoDoRoteiro(phone: string, comGuia: boolean, itineraryId: string, diasDaViagem: number): Promise<void> {
  if (config.demoFreeMode || comGuia) return
  const semana = await roteirosDaSemana(phone)
  if (semana.usados <= config.regras.roteirosGratisSemana) return
  const pago = await prisma.$queryRaw<{ dias: number }[]>`
    select dias::int as dias from public.sol_pagamentos
    where phone = ${phone} and tipo = 'roteiro' and status = 'pago' and pago_em > now() - interval '60 minutes' order by pago_em desc limit 1`
  if ((pago[0]?.dias ?? 0) >= diasDaViagem) return
  if (await usarCreditoDeRoteiro(phone, itineraryId)) log.info('crédito de roteiro usado', { phone, step: 'cota', data: { itineraryId } })
}
