// Medição própria do site (tripsol.com.br): visitas, cliques nos botões e chegadas ao app vindas do site.
// Sem cookie e sem identificar ninguém: o IP não é gravado; fica só um código anônimo que muda todo dia,
// para contar pessoas diferentes. Nada de serviço de terceiros (RA-DIA-01).
import crypto from 'crypto'
import { Prisma } from '@prisma/client'
import { config } from '../config'
import { log } from '../logger'
import prisma from './database.service'
import { ipDeQuemUsa } from './acessos.service'

const ROBO = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|whatsapp|curl|wget|python|axios|node-fetch|monitor|uptime|scan/i
const TIPOS = new Set(['visita', 'clique', 'chegada_app'])
const limpo = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) : '')

function dominio(url: string): string | null {
  try {
    const h = new URL(url).hostname.replace(/^www\./, '').toLowerCase()
    return /(^|\.)tripsol\.com\.br$/.test(h) ? null : h.slice(0, 80) // navegação dentro do próprio site não é origem
  } catch { return null }
}
const aparelhoDe = (ua: string, largura: number) => (/iPad|Tablet/i.test(ua) || (largura >= 700 && largura < 1000 && /Android|Mobile/i.test(ua)) ? 'tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'celular' : 'computador')
const diaDeBrasilia = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)

export interface EventoDoSite { tipo?: unknown; pagina?: unknown; alvo?: unknown; destino?: unknown; origem?: unknown; utm?: { fonte?: unknown; meio?: unknown; campanha?: unknown }; largura?: unknown }

// Devolve false quando o evento foi ignorado (robô, formato inválido); nunca lança erro
export function registrarEventoDoSite(req: { ip?: string; headers: Record<string, unknown> }, corpo: EventoDoSite): boolean {
  const ua = String(req.headers['user-agent'] ?? '')
  const tipo = limpo(corpo?.tipo, 20)
  const pagina = limpo(corpo?.pagina, 160).split('?')[0]
  if (!TIPOS.has(tipo) || !pagina.startsWith('/') || !ua || ROBO.test(ua) || process.env.MODO_CARGA === '1') return false
  const { ip } = ipDeQuemUsa(req)
  const visitante = crypto.createHmac('sha256', config.jwtSecret).update(`site:${diaDeBrasilia()}:${ip ?? ''}:${ua}`).digest('hex').slice(0, 16)
  const ou = (v: string) => v || null
  prisma.$executeRaw`insert into public.sol_site_eventos (tipo, pagina, alvo, destino, origem, utm_fonte, utm_meio, utm_campanha, aparelho, visitante)
    values (${tipo}, ${pagina}, ${ou(limpo(corpo.alvo, 60))}, ${ou(limpo(corpo.destino, 120))}, ${dominio(limpo(corpo.origem, 300))},
      ${ou(limpo(corpo.utm?.fonte, 60))}, ${ou(limpo(corpo.utm?.meio, 60))}, ${ou(limpo(corpo.utm?.campanha, 80))}, ${aparelhoDe(ua, Number(corpo.largura) || 0)}, ${visitante})`
    .catch(err => log.warn('não gravou o evento do site', { step: 'site', data: { error: (err as Error).message } }))
  return true
}

const DIA = Prisma.raw(`(em at time zone 'America/Sao_Paulo')::date`)
const n = (v: unknown) => Number(v ?? 0)

export async function resumoDoSite(dias: number) {
  const desde = Prisma.raw(`now() - interval '${Math.round(dias)} days'`)
  const [totais, porDia, paginas, origens, botoes, aparelhos, campanhas, chegadas] = await Promise.all([
    prisma.$queryRaw<any[]>`select count(*) filter (where tipo = 'visita') as visitas,
        count(distinct (${DIA}, visitante)) filter (where tipo = 'visita') as visitantes,
        count(*) filter (where tipo = 'clique') as cliques,
        count(*) filter (where tipo = 'clique' and alvo like 'app\_%') as cliques_app,
        count(*) filter (where tipo = 'clique' and alvo like 'whatsapp\_%') as cliques_whatsapp,
        count(*) filter (where tipo = 'chegada_app') as chegadas_app
      from public.sol_site_eventos where em >= ${desde}`,
    prisma.$queryRaw<any[]>`select to_char(${DIA}, 'YYYY-MM-DD') as dia, count(*) filter (where tipo = 'visita') as visitas,
        count(distinct visitante) filter (where tipo = 'visita') as visitantes, count(*) filter (where tipo = 'clique') as cliques
      from public.sol_site_eventos where em >= ${desde} group by 1 order by 1`,
    prisma.$queryRaw<any[]>`select pagina, count(*) as visitas, count(distinct (${DIA}, visitante)) as visitantes
      from public.sol_site_eventos where em >= ${desde} and tipo = 'visita' group by 1 order by 2 desc limit 25`,
    prisma.$queryRaw<any[]>`select coalesce(origem, 'direto ou sem origem') as origem, count(*) as visitas
      from public.sol_site_eventos where em >= ${desde} and tipo = 'visita' group by 1 order by 2 desc limit 15`,
    prisma.$queryRaw<any[]>`select alvo, count(*) as cliques, count(distinct (${DIA}, visitante)) as pessoas
      from public.sol_site_eventos where em >= ${desde} and tipo = 'clique' and alvo is not null group by 1 order by 2 desc limit 40`,
    prisma.$queryRaw<any[]>`select coalesce(aparelho, '-') as aparelho, count(*) as visitas
      from public.sol_site_eventos where em >= ${desde} and tipo = 'visita' group by 1 order by 2 desc`,
    prisma.$queryRaw<any[]>`select utm_fonte as fonte, coalesce(utm_meio, '-') as meio, coalesce(utm_campanha, '-') as campanha, count(*) as visitas
      from public.sol_site_eventos where em >= ${desde} and tipo = 'visita' and utm_fonte is not null group by 1, 2, 3 order by 4 desc limit 15`,
    prisma.$queryRaw<any[]>`select coalesce(alvo, '-') as de, count(*) as chegadas
      from public.sol_site_eventos where em >= ${desde} and tipo = 'chegada_app' group by 1 order by 2 desc limit 20`,
  ])
  const t = totais[0] ?? {}
  return {
    dias,
    totais: { visitas: n(t.visitas), visitantes: n(t.visitantes), cliques: n(t.cliques), cliquesApp: n(t.cliques_app), cliquesWhatsapp: n(t.cliques_whatsapp), chegadasApp: n(t.chegadas_app) },
    porDia: porDia.map(x => ({ dia: x.dia as string, visitas: n(x.visitas), visitantes: n(x.visitantes), cliques: n(x.cliques) })),
    paginas: paginas.map(x => ({ pagina: x.pagina as string, visitas: n(x.visitas), visitantes: n(x.visitantes) })),
    origens: origens.map(x => ({ origem: x.origem as string, visitas: n(x.visitas) })),
    botoes: botoes.map(x => ({ alvo: x.alvo as string, cliques: n(x.cliques), pessoas: n(x.pessoas) })),
    aparelhos: aparelhos.map(x => ({ aparelho: x.aparelho as string, visitas: n(x.visitas) })),
    campanhas: campanhas.map(x => ({ fonte: x.fonte as string, meio: x.meio as string, campanha: x.campanha as string, visitas: n(x.visitas) })),
    chegadas: chegadas.map(x => ({ de: x.de as string, chegadas: n(x.chegadas) })),
  }
}

// Limpeza diária: eventos com mais de 13 meses
export async function limparEventosDoSite(): Promise<number> {
  return prisma.$executeRaw`delete from public.sol_site_eventos where em < now() - interval '13 months'`
}
