// Avisos da Guia: comunicados escritos pela equipe (por cidade) e avisos automáticos
// para quem está em viagem com a Guia (tempo ruim hoje, evento hoje na cidade, parada do
// roteiro que consta fechada). Os automáticos são avaliados quando o app pede os avisos
// (no máximo uma vez por hora por pessoa) e também pelo job de 30 em 30 min, que manda
// pelo WhatsApp dentro das regras: no máximo 3 por dia, das 7h às 22h (RA-ALE-12), e só com a conversa
// aberta nas últimas 24 h (fora disso o WhatsApp exige mensagem modelo paga).
import prisma, { getOrCreateConversation, getLatestItinerary, getLastUserMessageAt, getActiveCompanions } from './database.service'
import { geocodeDestination, getWeatherData, emLugar, estadoComoDestino } from './weather.service'
import { eventosDaCidade } from './eventos.service'
import { lerLugar, abertoEm, podeConsultarGoogle } from './verificacao.service'
import { lerParadas, ehLogistica, minutos } from './roteiro-texto'
import { sendHuman } from './whatsapp.service'
import { alertasInmet } from './inmet.service'
import { enviarPush, temPush } from './push.service'
import { config } from '../config'
import { log } from '../logger'

export type Nivel = 'info' | 'atencao' | 'urgente'
export interface Aviso { id: string; origem: 'equipe' | 'sol'; tipo: string; nivel: Nivel; titulo: string; texto: string; link: string | null; em: string }

export const normalizarCidade = (s: string | null | undefined) =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/\s*[-,/]\s*/)[0].replace(/\s+/g, ' ').trim()
const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
// Minutos desde a meia-noite em Brasília. (hourCycle h23 e o resto por 24: sem isso, meia-noite vinha como "24" e o resumo da manhã saía de madrugada.)
const horaBR = () => { const [h, m] = new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':').map(Number); return (h % 24) * 60 + m }
const fimDoDia = () => new Date(`${hojeBR()}T23:59:59-03:00`)

// ─── Comunicados da equipe ───────────────────────────────────────────────────
export interface Comunicado { id: number; titulo: string; texto: string; nivel: Nivel; cidade: string | null; link: string | null; inicio: Date; fim: Date; criado_por: string | null; criado_em: Date; encerrado_em: Date | null }

export async function criarComunicado(c: { titulo: string; texto: string; nivel: Nivel; cidade: string | null; link: string | null; horas: number; por: string }): Promise<Comunicado> {
  const r = await prisma.$queryRaw<Comunicado[]>`
    insert into public.sol_comunicados (titulo, texto, nivel, cidade, link, fim, criado_por)
    values (${c.titulo}, ${c.texto}, ${c.nivel}, ${c.cidade ? normalizarCidade(c.cidade) : null}, ${c.link}, now() + make_interval(hours => ${c.horas}::int), ${c.por})
    returning id::int as id, titulo, texto, nivel, cidade, link, inicio, fim, criado_por, criado_em, encerrado_em`
  return r[0]
}
export const listarComunicados = () => prisma.$queryRaw<Comunicado[]>`select id::int as id, titulo, texto, nivel, cidade, link, inicio, fim, criado_por, criado_em, encerrado_em from public.sol_comunicados order by (encerrado_em is null and fim > now()) desc, criado_em desc limit 60`
export async function encerrarComunicado(id: number): Promise<void> {
  await prisma.$executeRaw`update public.sol_comunicados set encerrado_em = now() where id = ${id} and encerrado_em is null`
}
async function comunicadosAtivos(cidades: string[]): Promise<Comunicado[]> {
  const lista = cidades.map(normalizarCidade).filter(Boolean)
  const todos = await prisma.$queryRaw<Comunicado[]>`select id::int as id, titulo, texto, nivel, cidade, link, inicio, fim, criado_por, criado_em, encerrado_em from public.sol_comunicados where encerrado_em is null and inicio <= now() and fim > now() order by criado_em desc limit 40`
  return todos.filter(c => !c.cidade || lista.includes(c.cidade))
}

// Alertas urgentes em vigor para uma cidade (comunicados da equipe): aparecem no topo de páginas públicas
// de roteiro, que nunca escondem um alerta (RA-V2-07)
export async function alertasUrgentesDaCidade(destino: string): Promise<{ titulo: string; texto: string; link: string | null }[]> {
  const cidade = String(destino || '').replace(/\s*[-–]\s*[A-Z]{2}$/, '')
  if (!cidade.trim()) return []
  return (await comunicadosAtivos([cidade, destino])).filter(c => c.nivel === 'urgente' && c.cidade).map(c => ({ titulo: c.titulo, texto: c.texto, link: c.link }))
}

// ─── Avisos automáticos (Guia, durante a viagem) ─────────────────────────
export async function criarAviso(phone: string, a: { tipo: string; nivel: Nivel; titulo: string; texto: string; link?: string | null; chave: string; validoAte?: Date }): Promise<void> {
  await prisma.$executeRaw`
    insert into public.sol_avisos (phone, tipo, nivel, titulo, texto, link, chave, valido_ate)
    values (${phone}, ${a.tipo}, ${a.nivel}, ${a.titulo.slice(0, 120)}, ${a.texto.slice(0, 500)}, ${a.link ?? null}, ${a.chave.slice(0, 200)}, ${a.validoAte ?? fimDoDia()})
    on conflict (phone, chave) do nothing`
}
const criar = criarAviso


const avaliadoEm = new Map<string, number>()
// Avalia as regras para uma pessoa em viagem com a Guia. No máximo 1 vez por hora.
export async function avaliarAvisos(phone: string): Promise<void> {
  if (Date.now() - (avaliadoEm.get(phone) ?? 0) < 3600_000) return
  avaliadoEm.set(phone, Date.now())
  if (avaliadoEm.size > 20000) avaliadoEm.clear()
  try {
    const conv = await getOrCreateConversation(phone)
    const hoje = hojeBR()
    if (!conv.hasCompanion || !conv.destination || !conv.arrivalDate || !conv.departureDate || conv.arrivalDate > hoje || conv.departureDate < hoje) return
    const destino = conv.destination
    const cidade = destino.split(/\s*-\s*/)[0]
    const ehEstado = !!estadoComoDestino(destino)

    // 1. Alerta oficial do INMET em vigor para a cidade (texto do próprio INMET)
    let temAlertaOficial = false
    let tempoHoje = ''
    try {
      for (const a of await alertasInmet(destino)) {
        temAlertaOficial = true
        const grave = /grande perigo|^perigo$/i.test(a.severidade.trim())
        await criar(phone, {
          tipo: 'clima', nivel: grave ? 'urgente' : 'atencao', chave: `inmet:${hoje}:${a.id}`,
          titulo: `Alerta do INMET para ${cidade}: ${a.descricao} (${a.severidade})`,
          texto: `${a.risco}${a.risco && !/[.!]$/.test(a.risco) ? '.' : ''} ${a.instrucao}`.trim().slice(0, 470) + ` Válido até ${a.fim.slice(11, 16) || 'o fim do dia'}. Fonte: INMET.`,
          link: 'https://avisos.inmet.gov.br',
        })
      }
    } catch { /* INMET fora do ar: segue com a previsão */ }

    // 1b. Sem alerta oficial: tempo ruim hoje pela previsão que a Sol já consulta
    try {
      const c = await geocodeDestination(destino)
      const w = await getWeatherData(hoje, hoje, c)
      const codigo = Number((w as any)?.daily?.weather_code?.[0] ?? 0)
      const mm = Number((w as any)?.daily?.precipitation_sum?.[0] ?? 0)
      const prob = Number((w as any)?.daily?.precipitation_probability_max?.[0] ?? 0)
      tempoHoje = [95, 96, 99].includes(codigo) ? 'tempestade prevista' : mm >= 20 ? 'chuva forte' : mm >= 3 ? 'chuva em parte do dia' : mm > 0.2 ? 'possibilidade de garoa' : codigo <= 2 ? 'tempo firme' : 'tempo nublado, sem chuva'
      if (!temAlertaOficial) {
        if ([95, 96, 99].includes(codigo)) await criar(phone, { tipo: 'clima', nivel: 'urgente', chave: `clima:${hoje}:tempestade`, titulo: `Tempestade prevista hoje ${emLugar(cidade)}`, texto: 'Há previsão de tempestade com raios. Prefira programas cobertos e evite praia, trilha e áreas abertas. No seu roteiro, as paradas ao ar livre têm a opção "Se chover".', link: '/app/hoje' })
        else if (mm >= 20 || (mm >= 10 && prob >= 70)) await criar(phone, { tipo: 'clima', nivel: 'atencao', chave: `clima:${hoje}:chuva`, titulo: `Chuva forte hoje ${emLugar(cidade)}`, texto: 'A previsão é de chuva forte hoje. Leve guarda-chuva e veja no roteiro a opção "Se chover" das paradas ao ar livre. Se quiser, troque a atividade por uma coberta.', link: '/app/hoje' })
      }
    } catch { /* sem previsão: segue */ }

    // 2. Eventos de hoje na cidade (com fonte)
    let eventosHoje = 0
    try {
      // Só evento que ainda vai começar (pelo menos 30 min à frente). Sem hora informada, só de manhã.
      // Antes saía aviso às 14h18 de um evento que tinha começado às 8h.
      const agoraMin = horaBR()
      const eventos = (await eventosDaCidade(destino, hoje, hoje, phone))
        .filter(e => { const m = e.hora ? minutos(e.hora) : null; return m !== null ? m >= agoraMin + 30 : agoraMin < 12 * 60 })
        .slice(0, 2)
      eventosHoje = eventos.length
      for (const e of eventos) await criar(phone, { tipo: 'evento', nivel: 'info', chave: `evento:${hoje}:${e.titulo}`, titulo: `Hoje ${ehEstado ? (e.cidade ? `em ${e.cidade}` : emLugar(cidade)) : emLugar(cidade)}: ${e.titulo}`, texto: [e.hora ? `Às ${e.hora}` : null, e.local ? `em ${e.local}` : null, e.preco, e.resumo].filter(Boolean).join(' · ').replace(/[.\s]+$/, '') + '. Confirme na fonte antes de ir.', link: e.fonte })
    } catch { /* sem eventos: segue */ }

    // 3. Paradas de hoje no roteiro que constam fechadas no horário (horário desta semana, já com feriado)
    const fechadasHoje: string[] = []
    try {
      const it = await getLatestItinerary(phone)
      if (it?.rawItinerary && it.arrivalDate && it.arrivalDate <= hoje && (it.departureDate ?? it.arrivalDate) >= hoje) {
        const dia = Math.round((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${it.arrivalDate}T12:00:00Z`)) / 86400000)
        const agora = horaBR()
        const paradas = lerParadas(it.rawItinerary).paradas.filter(p => p.dia === dia && !ehLogistica(p.nome) && (minutos(p.hora) ?? 0) > agora).slice(0, 6)
        const diaSemana = new Date(`${hoje}T12:00:00Z`).getUTCDay()
        for (const p of paradas) {
          if (!podeConsultarGoogle()) break
          const l = await lerLugar(p.consulta && p.consulta.length > 3 ? p.consulta : `${p.nome}, ${destino}`, null, 'id,businessStatus,currentOpeningHours.periods').catch(() => null)
          const min = minutos(p.hora)
          const fechado = l && (l.estado === 'CLOSED_PERMANENTLY' || l.estado === 'CLOSED_TEMPORARILY' || (min !== null && abertoEm(l.periodosDaSemana, diaSemana, min) === false))
          if (fechado) {
            await criar(phone, { tipo: 'roteiro', nivel: 'atencao', chave: `roteiro:${hoje}:${it.id}:${p.nome}`, titulo: `${p.nome.replace(/\*/g, '')}: não abre hoje às ${p.hora}`, texto: `Pelo Google Maps, esse lugar não está aberto hoje às ${p.hora}, horário da sua parada. Abra a atividade para trocar por outro lugar que esteja aberto.`, link: `/app/roteiro/atividade?id=${encodeURIComponent(it.id)}&d=${dia}&a=${p.indice}&fechado=1` })
            fechadasHoje.push(`${p.nome.replace(/\*/g, '')} não abre hoje às ${p.hora}`)
          }
        }
      }
    } catch { /* sem conferência: segue */ }

    // 4. Resumo da manhã (uma vez por dia de viagem): tempo, primeira parada e o que há hoje
    try {
      // Só de manhã (7h às 11h59): "bom dia" à tarde ou à noite não faz sentido
      if (horaBR() >= 7 * 60 && horaBR() < 12 * 60) {
        const it = await getLatestItinerary(phone)
        let roteiro = ''
        if (it?.rawItinerary && it.arrivalDate && it.arrivalDate <= hoje && (it.departureDate ?? it.arrivalDate) >= hoje) {
          const dia = Math.round((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${it.arrivalDate}T12:00:00Z`)) / 86400000)
          const doDia = lerParadas(it.rawItinerary).paradas.filter(p => p.dia === dia && !ehLogistica(p.nome))
          if (doDia.length) roteiro = `Seu roteiro de hoje tem ${doDia.length} ${doDia.length === 1 ? 'parada' : 'paradas'}; a primeira é ${doDia[0].nome.replace(/\*/g, '')}, às ${doDia[0].hora}.`
        }
        // O resumo é a ÚNICA notificação da manhã: o que pede atenção (alerta de tempo, parada fechada) vem primeiro
        const partes = [
          tempoHoje ? `Tempo hoje: ${tempoHoje}${temAlertaOficial ? ' (há alerta do INMET, veja o aviso)' : ''}.` : null,
          fechadasHoje.length ? `Atenção: ${fechadasHoje.slice(0, 2).join('; ')}. Abra o app para trocar.` : null,
          roteiro || 'Você não tem paradas no roteiro para hoje.',
          eventosHoje ? `Achei ${eventosHoje} ${eventosHoje === 1 ? 'evento' : 'eventos'} hoje na cidade (veja os avisos).` : null,
        ].filter(Boolean)
        await criar(phone, { tipo: 'resumo', nivel: 'info', chave: `resumo:${hoje}`, titulo: `Bom dia! Seu dia ${emLugar(cidade)}`, texto: partes.join(' '), link: '/app/hoje' })
      }
    } catch { /* sem resumo: segue */ }
  } catch (err) {
    log.warn('avaliação de avisos falhou', { phone, step: 'avisos', data: { error: (err as Error).message } })
  }
}

// Tudo que a pessoa deve ver agora: comunicados da equipe para as cidades dela e os avisos automáticos não dispensados
// A avaliação das regras roda em segundo plano (busca de eventos pode levar dezenas de segundos):
// esta chamada devolve o que já existe e o app pergunta de novo pouco depois.
export async function avisosPara(phone: string, cidadeAtual?: string | null, avaliar = true): Promise<Aviso[]> {
  const conv = await getOrCreateConversation(phone)
  const hoje = hojeBR()
  // Cidade do roteiro vale da véspera até o fim da viagem
  const emViagem = !!conv.destination && !!conv.departureDate && conv.departureDate >= hoje && (!conv.arrivalDate || conv.arrivalDate <= new Date(Date.now() + 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }))
  if (avaliar) void avaliarAvisos(phone)
  const [comunicados, pessoais] = await Promise.all([
    comunicadosAtivos([emViagem ? conv.destination : null, cidadeAtual ?? null].filter((x): x is string => !!x)),
    prisma.$queryRaw<{ id: number; tipo: string; nivel: Nivel; titulo: string; texto: string; link: string | null; criado_em: Date }[]>`
      select id::int as id, tipo, nivel, titulo, texto, link, criado_em from public.sol_avisos
      where phone = ${phone} and tipo <> 'comunicado-lido' and lido_em is null and (valido_ate is null or valido_ate > now()) order by criado_em desc limit 20`,
  ])
  // Evento que começou há mais de 2 horas sai da lista (o texto do aviso começa com "Às HH:MM")
  const agoraMin = horaBR()
  const vigentes = pessoais.filter(a => { const m = a.tipo === 'evento' ? a.texto.match(/^Às (\d{2}):(\d{2})/) : null; return !m || Number(m[1]) * 60 + Number(m[2]) > agoraMin - 120 })
  // O que apareceu na lista do app não vira notificação depois
  if (vigentes.length) await prisma.$executeRaw`update public.sol_avisos set visto_app_em = now() where phone = ${phone} and visto_app_em is null and id = any(${vigentes.map(a => a.id)}::bigint[])`.catch(() => { /* segue sem marcar */ })
  const dispensados = new Set((await prisma.$queryRaw<{ chave: string }[]>`select chave from public.sol_avisos where phone = ${phone} and tipo = 'comunicado-lido'`).map(x => x.chave))
  const peso: Record<Nivel, number> = { urgente: 0, atencao: 1, info: 2 }
  return [
    ...comunicados.filter(c => !dispensados.has(`comunicado:${c.id}`)).map((c): Aviso => ({ id: `c${c.id}`, origem: 'equipe', tipo: 'comunicado', nivel: c.nivel, titulo: c.titulo, texto: c.texto, link: c.link, em: c.criado_em.toISOString() })),
    ...vigentes.map((a): Aviso => ({ id: `a${a.id}`, origem: 'sol', tipo: a.tipo, nivel: a.nivel, titulo: a.titulo, texto: a.texto, link: a.link, em: a.criado_em.toISOString() })),
  ].sort((x, y) => peso[x.nivel] - peso[y.nivel] || (x.em < y.em ? 1 : -1))
}

// A pessoa dispensou um aviso ("c12" = comunicado 12, "a34" = aviso automático 34)
export async function dispensarAviso(phone: string, id: string): Promise<void> {
  const n = Number(id.slice(1))
  if (!Number.isInteger(n) || n <= 0) return
  if (id.startsWith('a')) await prisma.$executeRaw`update public.sol_avisos set lido_em = now() where id = ${n} and phone = ${phone}`
  else if (id.startsWith('c')) await prisma.$executeRaw`
    insert into public.sol_avisos (phone, tipo, titulo, texto, chave, lido_em) values (${phone}, 'comunicado-lido', 'lido', 'lido', ${`comunicado:${n}`}, now())
    on conflict (phone, chave) do nothing`
}

// Volta um aviso para "não lido" (central de avisos, RA-ALE-06)
export async function marcarNaoLido(phone: string, id: string): Promise<void> {
  const n = Number(id.slice(1))
  if (!Number.isInteger(n) || n <= 0) return
  if (id.startsWith('a')) await prisma.$executeRaw`update public.sol_avisos set lido_em = null where id = ${n} and phone = ${phone}`
  else if (id.startsWith('c')) await prisma.$executeRaw`delete from public.sol_avisos where phone = ${phone} and tipo = 'comunicado-lido' and chave = ${`comunicado:${n}`}`
}

// Central de avisos (RA-ALE-06): os avisos dos últimos 30 dias, com os já lidos e os vencidos ("Encerrado").
// O estado de lido fica na conta, igual em todos os aparelhos. Vencido não entra na contagem.
export interface AvisoDaCentral extends Aviso { lido: boolean; encerrado: boolean }
export async function centralDeAvisos(phone: string, cidadeAtual?: string | null): Promise<{ avisos: AvisoDaCentral[]; naoLidos: number; severoNaoLido: boolean }> {
  const conv = await getOrCreateConversation(phone)
  const cidades = [conv.destination, cidadeAtual ?? null].filter((x): x is string => !!x).map(normalizarCidade).filter(Boolean)
  const [comunicados, pessoais, lidos] = await Promise.all([
    prisma.$queryRaw<Comunicado[]>`select id::int as id, titulo, texto, nivel, cidade, link, inicio, fim, criado_por, criado_em, encerrado_em from public.sol_comunicados
      where inicio <= now() and criado_em > now() - interval '30 days' order by criado_em desc limit 30`,
    prisma.$queryRaw<{ id: number; tipo: string; nivel: Nivel; titulo: string; texto: string; link: string | null; criado_em: Date; lido_em: Date | null; valido_ate: Date | null }[]>`
      select id::int as id, tipo, nivel, titulo, texto, link, criado_em, lido_em, valido_ate from public.sol_avisos
      where phone = ${phone} and tipo <> 'comunicado-lido' and criado_em > now() - interval '30 days' order by criado_em desc limit 50`,
    prisma.$queryRaw<{ chave: string }[]>`select chave from public.sol_avisos where phone = ${phone} and tipo = 'comunicado-lido'`,
  ])
  const jaLidos = new Set(lidos.map(x => x.chave))
  const agora = Date.now()
  const avisos: AvisoDaCentral[] = [
    ...comunicados.filter(c => !c.cidade || cidades.includes(c.cidade)).map((c): AvisoDaCentral => ({
      id: `c${c.id}`, origem: 'equipe', tipo: 'comunicado', nivel: c.nivel, titulo: c.titulo, texto: c.texto, link: c.link, em: c.criado_em.toISOString(),
      lido: jaLidos.has(`comunicado:${c.id}`), encerrado: !!c.encerrado_em || c.fim.getTime() <= agora })),
    ...pessoais.map((a): AvisoDaCentral => ({
      id: `a${a.id}`, origem: 'sol', tipo: a.tipo, nivel: a.nivel, titulo: a.titulo, texto: a.texto, link: a.link, em: a.criado_em.toISOString(),
      lido: !!a.lido_em, encerrado: !!a.valido_ate && a.valido_ate.getTime() <= agora })),
  ].sort((x, y) => Number(x.encerrado) - Number(y.encerrado) || (x.em < y.em ? 1 : -1))
  // Esta lista NÃO marca o aviso como visto: o sino a consulta a cada abertura do Início só para contar,
  // e marcar aqui faria a pessoa deixar de receber a notificação no celular. Quem marca é a lista do Início.
  const abertos = avisos.filter(a => !a.lido && !a.encerrado)
  return { avisos, naoLidos: abertos.length, severoNaoLido: abertos.some(a => a.nivel === 'urgente') }
}
export async function marcarTodosLidos(phone: string, cidadeAtual?: string | null): Promise<void> {
  const { avisos } = await centralDeAvisos(phone, cidadeAtual)
  for (const a of avisos) if (!a.lido) await dispensarAviso(phone, a.id)
}

// Horário dos avisos no celular (RA-ALE-12): padrão das 7h às 22h, ou a qualquer hora ("24 horas").
// O Alerta Severo (nível urgente) fica fora do horário e do limite de 3 por dia, e não desliga (RA-ALE-02).
export type HorarioDosAvisos = 'padrao' | '24h'
export const AVISOS_DAS = 7
export const AVISOS_ATE = 22
export const AVISOS_POR_DIA = 3
export async function lerHorarioDosAvisos(phone: string): Promise<HorarioDosAvisos> {
  const r = await prisma.$queryRaw<{ avisos_horario: string | null }[]>`select avisos_horario from public.sol_cadastro where phone = ${phone}`
  return r[0]?.avisos_horario === '24h' ? '24h' : 'padrao'
}
export async function gravarHorarioDosAvisos(phone: string, horario: HorarioDosAvisos): Promise<void> {
  const valor = horario === '24h' ? '24h' : null
  await prisma.$executeRaw`
    insert into public.sol_cadastro (phone, avisos_horario, atualizado_em) values (${phone}, ${valor}, now())
    on conflict (phone) do update set avisos_horario = excluded.avisos_horario, atualizado_em = now()`
}
const dentroDoHorario = (hora: number) => hora >= AVISOS_DAS && hora < AVISOS_ATE

// Texto curto dos avisos ativos, para a Sol saber deles na conversa
export async function avisosParaConversa(phone: string): Promise<string> {
  try {
    const lista = (await avisosPara(phone, null, false)).slice(0, 4)
    if (!lista.length) return ''
    return `\n\n[AVISOS ATIVOS PARA ESTA PESSOA (mencione quando fizer sentido; não invente outros):\n${lista.map(a => `- (${a.nivel}) ${a.titulo}: ${a.texto}${a.link && /^https?:/.test(a.link) ? ` Fonte: ${a.link}` : ''}`).join('\n')}]`
  } catch { return '' }
}

// Envio dos avisos pendentes de UMA pessoa. `mandar` existe para o teste trocar o envio de verdade por um de mentira.
type AvisoParaEnviar = { id: number; tipo: string; nivel: Nivel; titulo: string; texto: string; link: string | null }
export async function enviarAvisosDe(phone: string, porPush: boolean, mandar: (a: AvisoParaEnviar) => Promise<boolean> = async (a) => {
  // A conta de demonstração das lojas não tem WhatsApp: o aviso fica só no app
  if (!porPush && config.revisor.phone && phone === config.revisor.phone) return true
  if (porPush) {
    // O toque abre a tela do aviso; aviso com link de fora (INMET, fonte do evento) abre o Início com ele em destaque
    return (await enviarPush(phone, { titulo: a.titulo, texto: a.texto, link: a.link && a.link.startsWith('/app') ? a.link : `/app?aviso=a${a.id}`, tag: `aviso-${a.id}` })) > 0
  }
  const link = a.link ? (/^https?:/.test(a.link) ? a.link : `${config.appPublicUrl}${a.link}`) : ''
  await sendHuman(phone, `${a.nivel === 'info' ? '🔔' : '⚠️'} *${a.titulo}*\n${a.texto}${link ? `\n${link}` : ''}`)
  return true
}): Promise<number> {
  let enviados = 0
  const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
    select count(*)::int n from public.sol_avisos where phone = ${phone}
      and greatest(coalesce(enviado_whatsapp_em, 'epoch'), coalesce(enviado_push_em, 'epoch')) > (now() at time zone 'America/Sao_Paulo')::date at time zone 'America/Sao_Paulo'`
  let enviadosHoje = n
  // Só vai para o celular o que importa: o resumo da manhã (um só, que já fala do tempo, de parada fechada e
  // dos eventos) e, depois dele, avisos de atenção ou urgentes que surgirem. Evento sozinho não notifica:
  // fica no resumo e na lista do app. O que a pessoa já viu no app também não notifica.
  // RA-ALE-12: no máximo 3 por dia, das 7h às 22h (ou a qualquer hora para quem escolheu "24 horas").
  // O Alerta Severo (urgente) sai sempre: fora do limite e do horário.
  const foraDoHorario = !dentroDoHorario(Math.floor(horaBR() / 60)) && (await lerHorarioDosAvisos(phone).catch((): HorarioDosAvisos => 'padrao')) !== '24h'
  const candidatos = await prisma.$queryRaw<{ id: number; tipo: string; nivel: Nivel; titulo: string; texto: string; link: string | null }[]>`
    select id::int as id, tipo, nivel, titulo, texto, link from public.sol_avisos
    where phone = ${phone} and tipo <> 'comunicado-lido' and enviado_whatsapp_em is null and enviado_push_em is null and lido_em is null and visto_app_em is null
      and (valido_ate is null or valido_ate > now()) and (tipo = 'resumo' or nivel in ('urgente', 'atencao'))
    order by (tipo = 'resumo') desc, (nivel = 'urgente') desc, criado_em asc limit 10`
  if (!candidatos.length) return 0
  let pendentes = candidatos
  const resumo = candidatos.find(a => a.tipo === 'resumo')
  if (resumo) {
    // Com o resumo na fila, os avisos de atenção do mesmo momento já estão ditos nele: não saem em separado
    const cobertos = candidatos.filter(a => a.tipo !== 'resumo' && a.nivel !== 'urgente').map(a => a.id)
    if (cobertos.length) await prisma.$executeRaw`update public.sol_avisos set visto_app_em = now() where id = any(${cobertos}::bigint[])`
    pendentes = candidatos.filter(a => a.tipo === 'resumo' || a.nivel === 'urgente')
  }
  for (const a of pendentes) {
    if (a.nivel !== 'urgente' && (foraDoHorario || enviadosHoje >= AVISOS_POR_DIA)) continue
    if (!(await mandar(a))) break // inscrições vencidas: na próxima rodada cai no WhatsApp
    if (porPush) await prisma.$executeRaw`update public.sol_avisos set enviado_push_em = now() where id = ${a.id}`
    else await prisma.$executeRaw`update public.sol_avisos set enviado_whatsapp_em = now() where id = ${a.id}`
    enviados++
    log.info('aviso enviado ao celular', { phone, step: 'avisos', data: { id: a.id, nivel: a.nivel, tipo: a.tipo, por: porPush ? 'push' : 'whatsapp' } })
    enviadosHoje++
  }
  return enviados
}

// Quem tem aviso da Guia (fim de prazo próximo ou Guia encerrada) ainda não enviado ao celular
async function telefonesComAvisoDeGuia(): Promise<string[]> {
  return (await prisma.$queryRaw<{ phone: string }[]>`
    select distinct phone from public.sol_avisos where tipo = 'guia' and enviado_whatsapp_em is null and enviado_push_em is null
      and lido_em is null and visto_app_em is null and (valido_ate is null or valido_ate > now())`).map(r => r.phone)
}

// ─── Envio ao celular (a cada 30 min) ────────────────────────────────────────
// Para cada pessoa em viagem com a Guia: avalia as regras e manda o que ainda não foi.
// Quem ligou as notificações do app recebe por lá (sem custo e sem a janela de 24 h);
// quem não ligou recebe pelo WhatsApp, só com a conversa aberta nas últimas 24 h.
// Nos dois casos: no máximo 3 por dia, das 7h às 22h (RA-ALE-12); o urgente sai sempre.
export async function enviarAvisosPendentes(): Promise<void> {
  // O horário de silêncio é conferido por pessoa em enviarAvisosDe (quem escolheu "24 horas" recebe a qualquer hora,
  // e o Alerta Severo sai sempre). Pelo WhatsApp, fora do horário só sai o urgente.
  const emViagem = await getActiveCompanions()
  // Aviso de fim de prazo ou de Guia encerrada vale também para quem não está em viagem ou já ficou sem a Guia
  const ativos = [...new Set([...emViagem.map(a => a.phone), ...await telefonesComAvisoDeGuia().catch((): string[] => [])])].map(phone => ({ phone }))
  for (const { phone } of ativos) {
    try {
      await avaliarAvisos(phone)
      const porPush = await temPush(phone)
      if (!porPush) {
        const ultima = await getLastUserMessageAt(phone)
        // Fora da janela de 24 h o WhatsApp só aceita mensagem modelo: o aviso fica só no app
        if (!ultima || Date.now() - ultima.getTime() > 23 * 3600_000) continue
      }
      await enviarAvisosDe(phone, porPush)
    } catch (err) {
      log.warn('envio de aviso falhou', { phone, step: 'avisos', data: { error: (err as Error).message } })
    }
  }
}
