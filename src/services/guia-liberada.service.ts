// Guia Sol liberada para todo mundo por um período (dono do produto, 05/12/2026): em dezembro de
// 2026 todas as contas usam a Guia sem pagar, para testar; em janeiro a liberação acaba sozinha.
//
// GUIA_LIBERADA_ATE=AAAA-MM-DD é o último dia (horário de Brasília). Sem a variável, nada acontece.
// Enquanto vale, a rotina de 10 em 10 minutos (e a abertura do app) liga a Guia de quem está sem
// e anota a conta em sol_guia_cortesia. Quando o período acaba (ou a variável é removida), só as
// contas anotadas são desligadas, e só se não tiverem prazo pago valendo nem forem da equipe com
// recursos desbloqueados. Quem já tinha a Guia antes continua como estava.
// A conta de teste das lojas (REVISOR_PHONE) fica fora da liberação.
import { log } from '../logger'
import prisma from './database.service'
import { criarAviso } from './avisos.service'

import { guiaLiberadaAte, filtroDaLiberacao as filtro, liberacaoParada, contaDasLojas } from './guia-liberada'
export { guiaLiberadaAte }

const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const dataBr = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`
const iso = (d: Date) => d.toISOString().slice(0, 10)

const avisoDeInicio = (phone: string, ate: string) => criarAviso(phone, {
  tipo: 'guia', nivel: 'info', chave: `guia-liberada:${ate}`,
  titulo: `A Guia Sol está liberada para você até ${dataBr(ate)}`,
  texto: `Até ${dataBr(ate)} todo mundo usa a Guia Sol sem pagar. Durante a viagem, mande sua localização ou pergunte o que quiser sobre o roteiro.`,
  link: '/app/guia',
  validoAte: new Date(Date.now() + 7 * 86400000),
}).catch(err => log.warn('aviso da Guia liberada falhou', { phone, step: 'guia-liberada', data: { error: (err as Error).message } }))

// Anota a conta como cortesia sem mexer na Guia (usado quando um prazo pago acaba no meio da liberação)
export async function anotarCortesia(phone: string, ate: string): Promise<void> {
  await prisma.$executeRaw`insert into public.sol_guia_cortesia (phone, ate) values (${phone}, ${ate}::date) on conflict (phone) do update set ate = excluded.ate`
}

// Liga a Guia de quem está sem e anota. `phone`: só essa conta (abertura do app); sem ele, todas.
// (SQL direto, e não o Prisma: assim a data de "última atividade" da conversa não muda.)
export async function darGuiaLiberada(phone?: string): Promise<string[]> {
  const ate = guiaLiberadaAte(phone)
  if (!ate || liberacaoParada()) return []
  const linhas = await prisma.$queryRaw<{ phone: string }[]>`
    with alvo as (
      select phone from "Conversation" where "hasCompanion" = false and phone like ${filtro()} and phone <> ${contaDasLojas()} and (${phone ?? null}::text is null or phone = ${phone ?? null})
    ), anotadas as (
      insert into public.sol_guia_cortesia (phone, ate) select phone, ${ate}::date from alvo
      on conflict (phone) do update set ate = excluded.ate returning phone
    )
    update "Conversation" c set "hasCompanion" = true from anotadas a where c.phone = a.phone returning c.phone`
  for (const l of linhas) {
    await avisoDeInicio(l.phone, ate)
    log.info('guia ligada pela liberação geral', { phone: l.phone, step: 'guia-liberada', data: { ate } })
  }
  return linhas.map(l => l.phone)
}

// Fim do período: desliga só quem recebeu pela liberação e não tem outro motivo para continuar com a Guia
async function encerrarLiberacao(): Promise<number> {
  const hoje = hojeBR()
  const linhas = await prisma.$queryRaw<{ phone: string; ate: Date; desligada: boolean }[]>`
    with fim as (
      delete from public.sol_guia_cortesia k where k.phone like ${filtro()} returning k.phone, k.ate
    ), desligar as (
      update "Conversation" c set "hasCompanion" = false from fim f
      where c.phone = f.phone and c."hasCompanion" = true
        and not exists (select 1 from public.sol_cadastro s where s.phone = f.phone and s.guia_ate >= ${hoje}::date)
        and not exists (select 1 from public.sol_equipe e where e.phone = f.phone and e.desbloqueado)
      returning c.phone
    )
    select f.phone, f.ate, (d.phone is not null) as desligada from fim f left join desligar d on d.phone = f.phone`
  let desligadas = 0
  for (const l of linhas) {
    if (!l.desligada) continue
    desligadas++
    const fim = [iso(l.ate), hoje].sort()[0] // se a liberação foi encerrada antes da data, vale o dia de hoje
    await criarAviso(l.phone, {
      tipo: 'guia', nivel: 'info', chave: `guia-liberada-fim:${iso(l.ate)}`,
      titulo: `A Guia Sol liberada para todos terminou em ${dataBr(fim)}`,
      texto: 'Seus roteiros e a conversa com a Sol continuam. A Guia Sol fica disponível para você ativar de novo quando quiser.',
      link: '/app/guia',
      validoAte: new Date(Date.now() + 7 * 86400000),
    }).catch(err => log.warn('aviso de fim da Guia liberada falhou', { phone: l.phone, step: 'guia-liberada', data: { error: (err as Error).message } }))
    log.info('guia desligada: fim da liberação geral', { phone: l.phone, step: 'guia-liberada' })
  }
  return desligadas
}

// Roda junto com a rotina do prazo da Guia, de 10 em 10 minutos
export async function manterGuiaLiberada(): Promise<{ ligadas: number; desligadas: number }> {
  if (liberacaoParada()) return { ligadas: 0, desligadas: 0 }
  if (guiaLiberadaAte()) return { ligadas: (await darGuiaLiberada()).length, desligadas: 0 }
  return { ligadas: 0, desligadas: await encerrarLiberacao() }
}
