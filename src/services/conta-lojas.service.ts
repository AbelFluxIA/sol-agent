// Conta de demonstração das lojas (Google Play e App Store). Dois cuidados, sem ninguém precisar lembrar:
// 1) o roteiro de exemplo está sempre em andamento: quando o atual fica velho, a rotina pede um novo começando
//    hoje, pelo mesmo caminho que o app usa, e troca quando ele fica pronto;
// 2) depois que um avaliador usa a conta (cria roteiro, viagem, conversa), ela volta ao exemplo.
// Nada disso roda enquanto a conta está em uso, para não mexer na tela de quem está avaliando.
// Só liga com CONTA_LOJAS_AUTO=true (produção). Estado em sol_conta_lojas_estado (prisma/manual-sql/0021).
import { config } from '../config'
import { log } from '../logger'
import prisma from './database.service'
import { excluirRoteiro, removerViagemVazia, garantirViagens } from './viagens.service'

export interface PedidoDeExemplo {
  destino: string; chegada: string; saida: string; horaChegada: string; horaVolta: string
  quemVai: string; tipos: string[]; custos: string; hospedagem: string; origem: string; transporte: 'aviao'
}
type Gerar = (phone: string, pedido: PedidoDeExemplo, pago: boolean) => Promise<unknown>

const DESTINO = 'João Pessoa - PB'
const EXEMPLO: Omit<PedidoDeExemplo, 'chegada' | 'saida'> = {
  destino: DESTINO, horaChegada: '10:00', horaVolta: '18:00', quemVai: 'casal',
  tipos: ['Praia e natureza', 'Gastronomia', 'Cultura e história'], custos: 'melhor custo-benefício',
  hospedagem: 'Hotel em Tambaú, João Pessoa', origem: 'São Paulo - SP', transporte: 'aviao',
}
const DIAS_DO_EXEMPLO = 7          // de hoje a hoje + 6
const RENOVAR_COM = 3              // dias desde a chegada: o exemplo mostra "Dia 1" a "Dia 3" de 7
const SEM_USO = 45 * 60_000        // só mexe depois deste tempo sem ninguém usar a conta
const ESPERA_DO_PEDIDO = 30 * 60_000
const NOVA_TENTATIVA = 2 * 3600_000

interface Estado {
  roteiro_atual: string | null; roteiros_fixos: string[]; pedido_em: Date | null
  pedido_chegada: string | null; falhou_em: Date | null; conversa_ate: Date
}

const ligado = () => process.env.CONTA_LOJAS_AUTO === 'true' && process.env.MODO_CARGA !== '1' && !!config.revisor.phone
const agoraBR = () => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(new Date())
  const v = (t: string) => p.find(x => x.type === t)?.value ?? ''
  return { hoje: `${v('year')}-${v('month')}-${v('day')}`, hora: Number(v('hour')) % 24 }
}
const somarDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const diasEntre = (de: string, ate: string) => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86400000)

// Ao subir, conta como "em uso": depois de um reinício, a rotina espera o tempo todo antes de mexer.
let ultimoUso = Date.now()
let ultimaArrumacao = 0
let rodando = false

// Chamado a cada pedido autenticado: a rotina não mexe na conta enquanto um avaliador está nela.
export function marcarUsoDaContaDasLojas(phone: string): void {
  if (config.revisor.phone && phone === config.revisor.phone) ultimoUso = Date.now()
}

async function lerEstado(): Promise<Estado | null> {
  const [e] = await prisma.$queryRaw<Estado[]>`select roteiro_atual, roteiros_fixos, pedido_em, pedido_chegada::text as pedido_chegada, falhou_em, conversa_ate
    from public.sol_conta_lojas_estado where id = 1`
  return e ?? null
}

// Roteiro que travou "em preparação" (a geração morreu): sai direto, porque a exclusão normal o recusa.
async function apagarTravado(id: string): Promise<void> {
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`delete from public.sol_viagem_roteiros where itinerary_id = ${id}`
    await tx.$executeRaw`update public.sol_viagens set principal = null where principal = ${id}`
    await tx.itinerary.deleteMany({ where: { id, rawItinerary: null } })
  })
}

// Devolve a conta ao exemplo: tira o que o avaliador criou e aponta a conversa para o roteiro de exemplo.
async function arrumar(phone: string, conversaId: string, e: Estado): Promise<void> {
  const ficam = new Set([e.roteiro_atual, ...e.roteiros_fixos].filter(Boolean) as string[])
  const roteiros = await prisma.itinerary.findMany({ where: { conversationId: conversaId }, select: { id: true, destination: true, rawItinerary: true, createdAt: true, arrivalDate: true, departureDate: true } })
  const tirados: { id: string; cidade: string }[] = []
  for (const r of roteiros) {
    if (ficam.has(r.id)) continue
    if (!r.rawItinerary) {
      if (Date.now() - r.createdAt.getTime() < ESPERA_DO_PEDIDO) continue // ainda pode estar sendo montado
      await apagarTravado(r.id)
    } else {
      const fim = await excluirRoteiro(phone, r.id)
      if (typeof fim !== 'object') continue
      if (fim.viagemId && fim.roteirosQueFicaram === 0) await removerViagemVazia(fim.viagemId)
    }
    tirados.push({ id: r.id, cidade: String(r.destination ?? '').split(' - ')[0].trim() })
  }
  // "Nova viagem" criada pelo avaliador, sem roteiro e sem foto
  const viagens = await prisma.$executeRaw`delete from public.sol_viagens v where v.phone = ${phone}
    and not exists (select 1 from public.sol_viagem_roteiros r where r.viagem_id = v.id)
    and not exists (select 1 from public.sol_viagem_fotos f where f.viagem_id = v.id)`
  let avisos = 0
  for (const t of tirados) {
    avisos += await prisma.$executeRaw`delete from public.sol_avisos where phone = ${phone} and position(${t.id} in coalesce(link, '')) > 0`
    if (t.cidade.length >= 4 && !DESTINO.startsWith(t.cidade)) {
      avisos += await prisma.$executeRaw`delete from public.sol_avisos where phone = ${phone} and (position(${t.cidade} in titulo) > 0 or position(${t.cidade} in texto) > 0)`
    }
  }
  const mensagens = (await prisma.message.deleteMany({ where: { conversationId: conversaId, createdAt: { gt: e.conversa_ate } } })).count
  const exemplo = roteiros.find(r => r.id === e.roteiro_atual)
  if (exemplo) {
    await prisma.conversation.update({ where: { id: conversaId }, data: {
      destination: exemplo.destination, arrivalDate: exemplo.arrivalDate, departureDate: exemplo.departureDate,
      arrivalTime: EXEMPLO.horaChegada, departureTime: EXEMPLO.horaVolta, groupType: EXEMPLO.quemVai, originCity: EXEMPLO.origem,
    } })
  }
  if (tirados.length || viagens || avisos || mensagens) {
    log.info('conta das lojas devolvida ao exemplo', { step: 'conta-lojas', data: { roteiros: tirados.length, viagens, avisos, mensagens } })
  }
}

// O roteiro novo ficou pronto: sai o antigo, a viagem assume as datas novas e a conversa aponta para ele.
async function trocar(phone: string, conversaId: string, e: Estado, novo: { id: string; arrivalDate: string | null; departureDate: string | null }): Promise<void> {
  if (e.roteiro_atual && e.roteiro_atual !== novo.id) {
    // As mensagens do pedido do roteiro que sai (resumo, "ficou pronto", link) saem junto: o link deixaria de abrir
    const antigo = await prisma.itinerary.findFirst({ where: { id: e.roteiro_atual, conversationId: conversaId }, select: { createdAt: true } })
    if (antigo) {
      await prisma.message.deleteMany({ where: { conversationId: conversaId, createdAt: { gte: new Date(antigo.createdAt.getTime() - 60_000), lte: new Date(antigo.createdAt.getTime() + 20 * 60_000) } } })
    }
    const fim = await excluirRoteiro(phone, e.roteiro_atual)
    if (typeof fim === 'object' && fim.viagemId && fim.roteirosQueFicaram === 0) await removerViagemVazia(fim.viagemId)
  }
  await garantirViagens(phone).catch(() => { /* o vínculo é refeito na próxima leitura */ })
  const chegada = String(novo.arrivalDate).slice(0, 10), saida = String(novo.departureDate).slice(0, 10)
  await prisma.$executeRaw`update public.sol_viagens v set chegada = ${chegada}::date, saida = ${saida}::date, principal = ${novo.id}
    where v.phone = ${phone} and exists (select 1 from public.sol_viagem_roteiros x where x.viagem_id = v.id and x.itinerary_id = ${novo.id})`
  await prisma.$executeRaw`update public.sol_conta_lojas_estado set roteiro_atual = ${novo.id}, pedido_em = null, pedido_chegada = null, falhou_em = null, conversa_ate = now() where id = 1`
  ultimaArrumacao = 0 // a próxima volta confere a conta inteira com o roteiro novo
  log.info('conta das lojas: roteiro de exemplo renovado', { step: 'conta-lojas', data: { roteiro: novo.id, chegada, saida } })
}

export async function manterContaDasLojas(gerar: Gerar): Promise<void> {
  if (!ligado() || rodando) return
  rodando = true
  try {
    const phone = config.revisor.phone
    const conv = await prisma.conversation.findFirst({ where: { phone }, select: { id: true } })
    const e = conv ? await lerEstado() : null
    if (!conv || !e) return
    const parado = Date.now() - ultimoUso > SEM_USO

    if (e.pedido_em) {
      const novo = await prisma.itinerary.findFirst({
        where: { conversationId: conv.id, createdAt: { gte: e.pedido_em }, destination: DESTINO, arrivalDate: e.pedido_chegada, status: 'sent', NOT: { rawItinerary: null } },
        orderBy: { createdAt: 'desc' }, select: { id: true, arrivalDate: true, departureDate: true },
      })
      if (novo) await trocar(phone, conv.id, e, novo)
      else if (Date.now() - e.pedido_em.getTime() > ESPERA_DO_PEDIDO) {
        await prisma.$executeRaw`update public.sol_conta_lojas_estado set pedido_em = null, pedido_chegada = null, falhou_em = now() where id = 1`
        log.warn('conta das lojas: o roteiro de exemplo novo não ficou pronto; nova tentativa mais tarde', { step: 'conta-lojas' })
      }
      return
    }

    if (!parado) return
    if (ultimoUso > ultimaArrumacao) { await arrumar(phone, conv.id, e); ultimaArrumacao = Date.now() }

    const { hoje, hora } = agoraBR()
    const atual = e.roteiro_atual ? await prisma.itinerary.findFirst({ where: { id: e.roteiro_atual, conversationId: conv.id }, select: { arrivalDate: true } }) : null
    const velho = !atual?.arrivalDate || diasEntre(String(atual.arrivalDate).slice(0, 10), hoje) >= RENOVAR_COM
    // Das 7h às 22h de Brasília: nessa faixa "hoje" já é o mesmo dia nos Estados Unidos, onde ficam os avaliadores
    const podeTentar = !e.falhou_em || Date.now() - e.falhou_em.getTime() > NOVA_TENTATIVA
    if (!velho || hora < 7 || hora >= 22 || !podeTentar) return
    await prisma.$executeRaw`update public.sol_conta_lojas_estado set pedido_em = now(), pedido_chegada = ${hoje}::date where id = 1`
    log.info('conta das lojas: pedindo roteiro de exemplo novo', { step: 'conta-lojas', data: { chegada: hoje } })
    await gerar(phone, { ...EXEMPLO, chegada: hoje, saida: somarDias(hoje, DIAS_DO_EXEMPLO - 1) }, true)
  } catch (err) {
    log.error('erro ao manter a conta das lojas', err, { step: 'conta-lojas' })
  } finally {
    rodando = false
  }
}

export function iniciarContaDasLojas(gerar: Gerar): void {
  if (!ligado()) return
  setInterval(() => { void manterContaDasLojas(gerar) }, 10 * 60_000).unref()
  log.info('conta das lojas: manutenção automática ligada', { step: 'conta-lojas' })
}
