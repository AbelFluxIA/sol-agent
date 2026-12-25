// Viagem como entidade própria, independente do roteiro (RA-VIA-01 a 07, D-362 a D-365).
// - A viagem nasce explícita ("Nova viagem": cidade e datas) ou como atalho quando um roteiro é gerado (RA-VIA-02).
// - Uma viagem pode ter 0, 1 ou vários roteiros; com mais de um, a pessoa escolhe o principal (RA-VIA-03).
// - Álbum e cartão da viagem valem para a viagem, não para o roteiro (RA-VIA-04): excluir o roteiro não apaga as fotos.
// - O limite da semana conta roteiro GERADO (RA-VIA-05): roteiro excluído continua contando (sol_roteiros_excluidos).
// Tabelas: script prisma/manual-sql/0019_viagens.sql.
import { config } from '../config'
import { log } from '../logger'
import { enderecoGuardadoDoPdf } from './pdf-local.service'
import prisma, { phoneVariants, conversaPorTelefone } from './database.service'

export interface Viagem {
  id: number
  destino: string
  chegada: string // AAAA-MM-DD
  saida: string
  origem: 'roteiro' | 'manual'
  jaAconteceu: boolean
  roteiros: string[] // ids dos roteiros vinculados, o mais novo primeiro
  principal: string | null // roteiro principal (o único, ou o que a pessoa escolheu)
  escolherPrincipal: boolean // tem mais de um roteiro e a pessoa ainda não escolheu
  /** "Detalhes da viagem" (V2): só vem quando a pessoa preencheu algum */
  detalhes?: DetalhesDaViagem
}
/** Valem só para esta viagem; nascem dos padrões do perfil (tabela 0029) e ficam nas colunas da 0030 */
export interface DetalhesDaViagem { origem: string | null; horaChegada: string | null; horaPartida: string | null; quemVai: string | null }

interface Linha { id: number; phone: string; destino: string; chegada: Date; saida: Date; origem: string; ja_aconteceu: boolean; principal: string | null; origem_cidade?: string | null; hora_chegada?: string | null; hora_partida?: string | null; quem_vai?: string | null }
const detalhesDe = (l: Linha): DetalhesDaViagem | undefined =>
  l.origem_cidade || l.hora_chegada || l.hora_partida || l.quem_vai
    ? { origem: l.origem_cidade ?? null, horaChegada: l.hora_chegada ?? null, horaPartida: l.hora_partida ?? null, quemVai: l.quem_vai ?? null }
    : undefined

const DATA = /^\d{4}-\d{2}-\d{2}$/
const iso = (d: Date) => d.toISOString().slice(0, 10)
const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
// "João Pessoa - PB" e "joao pessoa, pb" são a mesma cidade
const cidade = (s: string | null | undefined) =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/\s*[-,/]\s*/)[0].replace(/\s+/g, ' ').trim()

const linhasDe = (phone: string) => prisma.$queryRaw<Linha[]>`
  select id::int as id, phone, destino, chegada, saida, origem, ja_aconteceu, principal, origem_cidade, hora_chegada, hora_partida, quem_vai
  from public.sol_viagens where phone = any(${phoneVariants(phone)}) order by chegada desc, id desc limit 300`

// Todo roteiro pronto (com destino e data) ganha a sua viagem: entra numa viagem da mesma cidade
// com datas que se cruzam, ou cria uma nova (RA-VIA-02). Roteiro já conferido não é mexido de novo,
// então quem desfez o vínculo continua sem vínculo.
export async function garantirViagens(phone: string): Promise<void> {
  const conv = await conversaPorTelefone(phone)
  if (!conv) return
  const roteiros = await prisma.itinerary.findMany({
    where: { conversationId: conv.id, rawItinerary: { not: null }, arrivalDate: { not: null } },
    orderBy: { createdAt: 'asc' }, take: 300,
    select: { id: true, destination: true, arrivalDate: true, departureDate: true },
  })
  if (!roteiros.length) return
  const ids = roteiros.map(r => r.id)
  const conferidos = new Set((await prisma.$queryRaw<{ itinerary_id: string }[]>`select itinerary_id from public.sol_viagem_roteiros where itinerary_id = any(${ids})`).map(r => r.itinerary_id))
  const novos = roteiros.filter(r => !conferidos.has(r.id))
  if (!novos.length) return
  await prisma.$transaction(async tx => {
    // Uma conta de cada vez: duas telas abertas não criam a mesma viagem em dobro
    await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${'sol-viagens:' + phone}))`
    const ja = new Set((await tx.$queryRaw<{ itinerary_id: string }[]>`select itinerary_id from public.sol_viagem_roteiros where itinerary_id = any(${ids})`).map(r => r.itinerary_id))
    const viagens = await tx.$queryRaw<Linha[]>`select id::int as id, phone, destino, chegada, saida, origem, ja_aconteceu, principal from public.sol_viagens where phone = any(${phoneVariants(phone)})`
    for (const r of novos) {
      if (ja.has(r.id)) continue
      const chegada = String(r.arrivalDate).slice(0, 10)
      let saida = String(r.departureDate ?? r.arrivalDate).slice(0, 10)
      if (!DATA.test(chegada)) continue
      if (!DATA.test(saida) || saida < chegada) saida = chegada
      let v = viagens.find(x => cidade(x.destino) === cidade(r.destination || 'Viagem') && iso(x.chegada) <= saida && iso(x.saida) >= chegada)
      if (!v) {
        const [nova] = await tx.$queryRaw<Linha[]>`
          insert into public.sol_viagens (phone, destino, chegada, saida, origem) values (${phone}, ${(r.destination || 'Viagem').slice(0, 120)}, ${chegada}::date, ${saida}::date, 'roteiro')
          returning id::int as id, phone, destino, chegada, saida, origem, ja_aconteceu, principal`
        v = nova
        viagens.push(nova)
      }
      await tx.$executeRaw`insert into public.sol_viagem_roteiros (itinerary_id, viagem_id, phone) values (${r.id}, ${v.id}, ${phone}) on conflict (itinerary_id) do nothing`
    }
  })
}

// Viagens da pessoa com os roteiros de cada uma (a mais recente primeiro)
export async function listarViagens(phone: string): Promise<Viagem[]> {
  await garantirViagens(phone).catch(err => log.warn('viagens: não consegui conferir os roteiros', { phone, step: 'viagens', data: { error: (err as Error).message } }))
  const linhas = await linhasDe(phone)
  if (!linhas.length) return []
  const vinculos = await prisma.$queryRaw<{ itinerary_id: string; viagem_id: number }[]>`
    select r.itinerary_id, r.viagem_id::int as viagem_id from public.sol_viagem_roteiros r
    join "Itinerary" i on i.id = r.itinerary_id
    where r.viagem_id = any(${linhas.map(l => l.id)}) order by i."createdAt" desc`
  return linhas.map(l => {
    const roteiros = vinculos.filter(x => x.viagem_id === l.id).map(x => x.itinerary_id)
    const principal = l.principal && roteiros.includes(l.principal) ? l.principal : roteiros.length === 1 ? roteiros[0] : null
    return {
      id: l.id, destino: l.destino, chegada: iso(l.chegada), saida: iso(l.saida),
      origem: l.origem === 'manual' ? 'manual' : 'roteiro', jaAconteceu: l.ja_aconteceu,
      roteiros, principal, escolherPrincipal: roteiros.length > 1 && !principal,
      ...(detalhesDe(l) ? { detalhes: detalhesDe(l) } : {}),
    }
  })
}

// Só destino e datas, para o álbum dar nome aos grupos de fotos e saber qual viagem está em andamento
export async function viagensDoAlbum(phone: string): Promise<{ id: number; destino: string; chegada: string; saida: string; jaAconteceu: boolean }[]> {
  await garantirViagens(phone).catch(() => { /* segue com o que já existe */ })
  return (await linhasDe(phone)).map(l => ({ id: l.id, destino: l.destino, chegada: iso(l.chegada), saida: iso(l.saida), jaAconteceu: l.ja_aconteceu }))
}

export async function viagemDaPessoa(phone: string, id: number): Promise<Linha | null> {
  if (!Number.isInteger(id) || id <= 0) return null
  const [l] = await prisma.$queryRaw<Linha[]>`select id::int as id, phone, destino, chegada, saida, origem, ja_aconteceu, principal from public.sol_viagens where id = ${id} and phone = any(${phoneVariants(phone)})`
  return l ?? null
}

// "Nova viagem" (RA-VIA-01) e "Essa viagem já aconteceu" (RA-VIA-06). Devolve a viagem (a que já existia, se for a mesma cidade nas mesmas datas).
export async function criarViagem(phone: string, v: { destino: string; chegada: string; saida: string; jaAconteceu: boolean; detalhes?: DetalhesDaViagem }): Promise<{ id: number; nova: boolean } | { erro: string }> {
  const destino = v.destino.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
  if (destino.length < 2) return { erro: 'Informe a cidade da viagem.' }
  if (!DATA.test(v.chegada) || !DATA.test(v.saida) || Number.isNaN(Date.parse(v.chegada)) || Number.isNaN(Date.parse(v.saida))) return { erro: 'Confira as datas da viagem.' }
  if (v.saida < v.chegada) return { erro: 'A data de volta precisa ser depois da ida.' }
  if ((Date.parse(v.saida) - Date.parse(v.chegada)) / 86400000 > 90) return { erro: 'Uma viagem pode ter até 90 dias. Se foi mais longa, crie mais de uma.' }
  const hoje = hojeBR()
  if (v.jaAconteceu) {
    if (v.chegada > hoje) return { erro: 'Essa viagem ainda não começou. Desmarque "Essa viagem já aconteceu".' }
    if (v.chegada < '1990-01-01') return { erro: 'Confira o ano da viagem.' }
  } else {
    const ontem = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    if (v.saida < ontem) return { erro: 'Essas datas já passaram. Marque "Essa viagem já aconteceu".' }
    if (v.chegada > new Date(Date.now() + 730 * 86400000).toISOString().slice(0, 10)) return { erro: 'A data está longe demais. Escolha uma viagem nos próximos 2 anos.' }
  }
  const existentes = await linhasDe(phone)
  const igual = existentes.find(x => cidade(x.destino) === cidade(destino) && iso(x.chegada) <= v.saida && iso(x.saida) >= v.chegada)
  const d = v.detalhes
  if (igual) {
    // A viagem já existia: os detalhes informados agora passam a valer para ela (campo vazio mantém o que havia)
    if (d) await prisma.$executeRaw`update public.sol_viagens set origem_cidade = coalesce(${d.origem}, origem_cidade), hora_chegada = coalesce(${d.horaChegada}, hora_chegada),
      hora_partida = coalesce(${d.horaPartida}, hora_partida), quem_vai = coalesce(${d.quemVai}, quem_vai) where id = ${igual.id}`
    return { id: igual.id, nova: false }
  }
  if (existentes.length >= 300) return { erro: 'Você chegou ao limite de viagens guardadas.' }
  const [l] = await prisma.$queryRaw<{ id: number }[]>`
    insert into public.sol_viagens (phone, destino, chegada, saida, origem, ja_aconteceu, origem_cidade, hora_chegada, hora_partida, quem_vai)
    values (${phone}, ${destino}, ${v.chegada}::date, ${v.saida}::date, 'manual', ${v.jaAconteceu}, ${d?.origem ?? null}, ${d?.horaChegada ?? null}, ${d?.horaPartida ?? null}, ${d?.quemVai ?? null})
    returning id::int as id`
  log.info('viagem criada', { phone, step: 'viagens', data: { id: l.id, jaAconteceu: v.jaAconteceu } })
  return { id: l.id, nova: true }
}

// Roteiro principal de uma viagem com mais de um roteiro (RA-VIA-03). Só organiza a exibição.
export async function definirPrincipal(phone: string, viagemId: number, itineraryId: string): Promise<boolean> {
  const v = await viagemDaPessoa(phone, viagemId)
  if (!v) return false
  const [vinculo] = await prisma.$queryRaw<{ itinerary_id: string }[]>`select itinerary_id from public.sol_viagem_roteiros where itinerary_id = ${itineraryId} and viagem_id = ${viagemId}`
  if (!vinculo) return false
  await prisma.$executeRaw`update public.sol_viagens set principal = ${itineraryId} where id = ${viagemId}`
  return true
}

// Tira uma viagem que não tem roteiro (as fotos continuam no álbum, agrupadas pela data de envio)
export async function removerViagem(phone: string, viagemId: number): Promise<'ok' | 'tem-roteiro' | 'nao-achei'> {
  const v = await viagemDaPessoa(phone, viagemId)
  if (!v) return 'nao-achei'
  const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
    select count(*)::int as n from public.sol_viagem_roteiros r join "Itinerary" i on i.id = r.itinerary_id where r.viagem_id = ${viagemId}`
  if (n > 0) return 'tem-roteiro'
  await prisma.$executeRaw`delete from public.sol_viagens where id = ${viagemId}`
  log.info('viagem removida', { phone, step: 'viagens', data: { id: viagemId } })
  return 'ok'
}

// Foto enviada direto para uma viagem (álbum de viagem que já aconteceu)
export async function ligarFotoAViagem(phone: string, viagemId: number, photoUrl: string): Promise<void> {
  const arquivo = photoUrl.split('?')[0].split('/').pop() || photoUrl
  await prisma.$executeRaw`insert into public.sol_viagem_fotos (arquivo, viagem_id, phone) values (${arquivo}, ${viagemId}, ${phone}) on conflict (arquivo) do nothing`
}
export async function fotosLigadas(phone: string): Promise<Map<string, number>> {
  const r = await prisma.$queryRaw<{ arquivo: string; viagem_id: number }[]>`select arquivo, viagem_id::int as viagem_id from public.sol_viagem_fotos where phone = any(${phoneVariants(phone)})`
  return new Map(r.map(x => [x.arquivo, x.viagem_id]))
}
export async function esquecerFotoDaViagem(phone: string, photoUrl: string): Promise<void> {
  const arquivo = photoUrl.split('?')[0].split('/').pop() || photoUrl
  await prisma.$executeRaw`delete from public.sol_viagem_fotos where arquivo = ${arquivo} and phone = any(${phoneVariants(phone)})`.catch(() => { /* a foto não era de uma viagem passada */ })
}

// Roteiros excluídos nesta semana continuam contando no limite (RA-VIA-05)
export async function excluidosDesde(phone: string, inicio: Date): Promise<number> {
  const [r] = await prisma.$queryRaw<{ n: number }[]>`select count(*)::int as n from public.sol_roteiros_excluidos where phone = any(${phoneVariants(phone)}) and criado_em >= ${inicio}`
  return r?.n ?? 0
}

export interface RoteiroExcluido { viagemId: number | null; roteirosQueFicaram: number; viagemAutomatica: boolean }

// Exclui um roteiro da pessoa. O que sai: o texto do roteiro, o PDF e a cópia pública do link, o roteiro público
// e o diário (V2). O que fica: a viagem, as fotos do álbum, o registro da compra e a contagem no limite da semana.
export async function excluirRoteiro(phone: string, itineraryId: string): Promise<RoteiroExcluido | 'nao-achei' | 'gerando'> {
  const conv = await prisma.conversation.findFirst({ where: { phone: { in: phoneVariants(phone) } }, select: { id: true, phone: true } })
  if (!conv) return 'nao-achei'
  const it = await prisma.itinerary.findFirst({ where: { id: itineraryId, conversationId: conv.id } })
  if (!it) return 'nao-achei'
  // Roteiro ainda sendo montado: excluir agora deixaria a geração gravando num roteiro que não existe
  if (!it.rawItinerary) return 'gerando'
  await garantirViagens(conv.phone).catch(() => { /* sem vínculo, a exclusão segue */ })

  // Onde o PDF está guardado (o endereço novo não diz): tem de ser lido antes de a linha sair
  const pdfGuardado = await enderecoGuardadoDoPdf(it.pdfUrl).catch(() => null)
  const resultado = await prisma.$transaction(async tx => {
    await tx.$executeRaw`insert into public.sol_roteiros_excluidos (itinerary_id, phone, dias, pago, criado_em)
      values (${it.id}, ${conv.phone}, ${it.days}, ${!!it.paymentId}, ${it.createdAt}) on conflict (itinerary_id) do nothing`
    await tx.$executeRaw`update public.sol_roteiros_publicos set despublicado_em = now() where itinerary_id = ${it.id} and despublicado_em is null`
    await tx.$executeRaw`delete from public.sol_diarios where itinerary_id = ${it.id}`
    await tx.$executeRaw`delete from public.sol_grupos where itinerary_id = ${it.id}`
    await tx.$executeRaw`delete from public.sol_links_privados where itinerary_id = ${it.id}`
    await tx.$executeRaw`update public.sol_viagens_link set itinerary_id = null where itinerary_id = ${it.id}`
    if (it.pdfUrl) await tx.$executeRaw`delete from public.generated_itineraries where pdf_url = ${it.pdfUrl}`
    const [vinculo] = await tx.$queryRaw<{ viagem_id: number | null }[]>`delete from public.sol_viagem_roteiros where itinerary_id = ${it.id} returning viagem_id::int as viagem_id`
    await tx.$executeRaw`update public.sol_viagens set principal = null where principal = ${it.id}`
    await tx.itinerary.delete({ where: { id: it.id } })
    const viagemId = vinculo?.viagem_id ?? null
    if (!viagemId) return { viagemId: null, roteirosQueFicaram: 0, viagemAutomatica: false }
    const [{ n }] = await tx.$queryRaw<{ n: number }[]>`select count(*)::int as n from public.sol_viagem_roteiros r join "Itinerary" i on i.id = r.itinerary_id where r.viagem_id = ${viagemId}`
    const [v] = await tx.$queryRaw<{ origem: string }[]>`select origem from public.sol_viagens where id = ${viagemId}`
    return { viagemId, roteirosQueFicaram: n, viagemAutomatica: v?.origem === 'roteiro' }
  })

  // O arquivo do PDF sai do armazenamento (fora da transação: se falhar, o roteiro já está excluído)
  const m = pdfGuardado?.match(/\/storage\/v1\/object\/(?:public\/)?([^/]+)\/(.+)$/)
  if (m && pdfGuardado!.startsWith(config.supabase.url)) {
    const key = config.supabase.serviceKey
    await fetch(`${config.supabase.url}/storage/v1/object/${m[1]}`, {
      method: 'DELETE', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: [decodeURIComponent(m[2].split('?')[0])] }),
    }).catch(() => { /* o arquivo já não existia */ })
  }
  log.info('roteiro excluído pela pessoa', { phone: conv.phone, step: 'viagens', data: { itineraryId, ...resultado } })
  return resultado
}

// Viagem criada só como atalho de um roteiro, que ficou sem roteiro e sem fotos: sai junto (não era uma viagem "de verdade" para a pessoa)
export async function removerViagemVazia(viagemId: number): Promise<void> {
  await prisma.$executeRaw`delete from public.sol_viagens v where v.id = ${viagemId} and v.origem = 'roteiro'
    and not exists (select 1 from public.sol_viagem_roteiros r join "Itinerary" i on i.id = r.itinerary_id where r.viagem_id = v.id)
    and not exists (select 1 from public.sol_viagem_fotos f where f.viagem_id = v.id)`
}
