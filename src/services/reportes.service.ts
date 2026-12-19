// "Reportar conteúdo" (protótipo de 26/11, telas ReportarConteudo e ReportarEnviado): a pessoa avisa a equipe
// de um comentário da Sol (IA) errado, ofensivo ou perigoso, ou de uma foto imprópria ou sem permissão.
// A equipe vê em Administração, aba Reportes, e analisa em até 2 dias úteis.
import { log } from '../logger'
import prisma from './database.service'
import { config } from '../config'
import { limpo } from './texto-seguro'

// A foto reportada só pode ser uma foto da Sol (do armazenamento ou do endereço público): o painel abre essa imagem
const fotoDaSol = (u: string) => u.startsWith(`${config.supabase.url}/storage/`) || u.startsWith(`${config.appPublicUrl}/api/app/publico/foto/`)

export const MOTIVOS = [
  'Comentário da Sol errado, ofensivo ou perigoso',
  'Foto ofensiva ou imprópria',
  'Foto minha ou de alguém, sem permissão',
  'Outro motivo',
  // páginas públicas da V2 (roteiro público e vitrine do criador, RA-V2-04)
  'Conteúdo enganoso, ofensivo ou impróprio',
  'Link de produto suspeito ou golpe',
  // dica de viajante (RA-DIC-02)
  'Dica ofensiva, enganosa ou com contato',
  // sugestão de parada num roteiro em grupo (RA-V2-04)
  'Sugestão ofensiva ou imprópria no grupo',
  // vídeo do YouTube num lugar (RA-VID, RA-V2-04)
  'Vídeo ofensivo, enganoso ou fora do lugar',
] as const
const ALVOS = new Set(['resposta', 'foto', 'foto_compartilhada', 'pagina_publica', 'dica', 'grupo', 'video'])
export const numeroDoReporte = (id: number | bigint) => `R-${String(id).padStart(4, '0')}`

export interface PedidoDeReporte { alvo?: unknown; motivo?: unknown; detalhe?: unknown; referencia?: { texto?: unknown; foto?: unknown; viagem?: unknown; diario?: unknown; roteiro?: unknown; criador?: unknown; dica?: unknown; video?: unknown; onde?: unknown } }

// Devolve o número do reporte, ou null quando o pedido é inválido
export async function criarReporte(phone: string | null, origem: 'app' | 'publico', p: PedidoDeReporte): Promise<string | null> {
  const alvo = limpo(p?.alvo, 30)
  const motivo = limpo(p?.motivo, 80)
  if (!ALVOS.has(alvo) || !(MOTIVOS as readonly string[]).includes(motivo)) return null
  const foto = limpo(p.referencia?.foto, 600)
  const referencia = {
    texto: limpo(p.referencia?.texto, 1500) || undefined,
    foto: fotoDaSol(foto) ? foto : undefined,
    viagem: limpo(p.referencia?.viagem, 60) || undefined,
    diario: limpo(p.referencia?.diario, 60) || undefined,
    roteiro: limpo(p.referencia?.roteiro, 30) || undefined,
    criador: limpo(p.referencia?.criador, 40) || undefined,
    dica: limpo(p.referencia?.dica, 20) || undefined,
    video: limpo(p.referencia?.video, 20) || undefined,
    onde: limpo(p.referencia?.onde, 60) || undefined,
  }
  const [linha] = await prisma.$queryRaw<{ id: bigint }[]>`insert into public.sol_reportes (phone, origem, alvo, motivo, detalhe, referencia)
    values (${phone}, ${origem}, ${alvo}, ${motivo}, ${limpo(p.detalhe, 1000) || null}, ${JSON.stringify(referencia)}::jsonb) returning id`
  const numero = numeroDoReporte(linha.id)
  log.warn(`reporte de conteúdo recebido (${numero})`, { phone: phone ?? undefined, step: 'reportes', data: { alvo, motivo, origem } })
  return numero
}

export async function listarReportes(soAbertos: boolean) {
  const linhas = await prisma.$queryRaw<any[]>`select id, phone, origem, alvo, motivo, detalhe, referencia, criado_em, resolvido_em, resolvido_por, nota
    from public.sol_reportes where (${soAbertos} = false or resolvido_em is null) order by criado_em desc limit 200`
  const [{ abertos }] = await prisma.$queryRaw<{ abertos: number }[]>`select count(*)::int as abertos from public.sol_reportes where resolvido_em is null`
  return {
    abertos,
    reportes: linhas.map(l => ({
      id: Number(l.id), numero: numeroDoReporte(l.id), phone: l.phone as string | null, origem: l.origem as string, alvo: l.alvo as string, motivo: l.motivo as string,
      detalhe: l.detalhe as string | null, referencia: (l.referencia ?? {}) as Record<string, string>, criadoEm: (l.criado_em as Date).toISOString(),
      resolvidoEm: l.resolvido_em ? (l.resolvido_em as Date).toISOString() : null, resolvidoPor: l.resolvido_por as string | null, nota: l.nota as string | null,
    })),
  }
}

export async function resolverReporte(id: number, por: string, nota: string): Promise<boolean> {
  const n = await prisma.$executeRaw`update public.sol_reportes set resolvido_em = now(), resolvido_por = ${por}, nota = ${nota.slice(0, 500) || null}
    where id = ${id} and resolvido_em is null`
  return n > 0
}
