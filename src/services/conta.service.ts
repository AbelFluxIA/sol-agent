// Exclusão da conta pedida pela pessoa (LGPD e exigência das lojas): apaga tudo
// que é dela em todas as tabelas e nos arquivos (fotos, PDFs). Os registros de
// custo (ApiUsage) ficam sem o telefone, para a contabilidade não quebrar.
import axios from 'axios'
import { marcarDesbloqueado } from './equipe-estado'
import { separarAcessosDaConta } from './acessos.service'
import prisma, { esquecerConversa } from './database.service'
import { config } from '../config'
import { log } from '../logger'
import { cancelGuiaReminder } from './guia-reminder.service'
import { enderecoGuardadoDoPdf } from './pdf-local.service'

const SB = config.supabase.url
const sbH = { apikey: config.supabase.serviceKey, Authorization: `Bearer ${config.supabase.serviceKey}` }

// "https://x.supabase.co/storage/v1/object/public/<bucket>/<caminho>" → { bucket, caminho }
function arquivoDaUrl(url: string | null | undefined): { bucket: string; caminho: string } | null {
  const m = typeof url === 'string' ? url.match(/\/storage\/v1\/object\/(?:public\/)?([^/]+)\/(.+)$/) : null
  return m ? { bucket: m[1], caminho: decodeURIComponent(m[2].split('?')[0]) } : null
}

export async function apagarArquivos(urls: (string | null | undefined)[]): Promise<number> {
  const porBucket = new Map<string, string[]>()
  for (const u of urls) {
    const a = arquivoDaUrl(u)
    if (a) porBucket.set(a.bucket, [...(porBucket.get(a.bucket) ?? []), a.caminho])
  }
  let n = 0
  for (const [bucket, caminhos] of porBucket) {
    try {
      await axios.delete(`${SB}/storage/v1/object/${bucket}`, { headers: sbH, data: { prefixes: caminhos }, timeout: 20000 })
      n += caminhos.length
    } catch (err) {
      log.warn('não apagou arquivos do bucket', { step: 'excluir-conta', data: { bucket, quantos: caminhos.length, error: (err as Error).message } })
    }
  }
  return n
}

const rest = (tabela: string, filtro: string) => `${SB}/rest/v1/${tabela}?${filtro}`
const ler = async <T>(tabela: string, filtro: string): Promise<T[]> =>
  (await axios.get(rest(tabela, filtro), { headers: sbH, timeout: 20000 })).data ?? []
const apagar = async (tabela: string, filtro: string) =>
  axios.delete(rest(tabela, filtro), { headers: { ...sbH, Prefer: 'return=minimal' }, timeout: 20000 })

export interface ResumoExclusao { mensagens: number; roteiros: number; fotos: number; arquivos: number }

export async function excluirConta(phone: string): Promise<ResumoExclusao> {
  const f = `phone=eq.${encodeURIComponent(phone)}`
  const resumo: ResumoExclusao = { mensagens: 0, roteiros: 0, fotos: 0, arquivos: 0 }

  // 1. Arquivos: fotos do cliente, fotos dos murais e PDFs dos roteiros
  const fotos = await ler<{ photo_url: string }>('customer_photos', `${f}&select=photo_url`)
  const murais = await ler<{ id: string }>('photo_murals', `${f}&select=id`)
  const fotosMural: { photo_url: string }[] = []
  for (const m of murais) fotosMural.push(...await ler<{ photo_url: string }>('mural_photos', `mural_id=eq.${m.id}&select=photo_url`))
  const pdfs = await ler<{ pdf_url: string | null }>('generated_itineraries', `${f}&select=pdf_url`)
  const roteirosPrisma = await prisma.itinerary.findMany({ where: { conversation: { phone } }, select: { pdfUrl: true, storyPhotoUrl: true } })
  const fotoPerfil = await prisma.$queryRaw<{ foto_url: string | null }[]>`select foto_url from public.sol_cadastro where phone = ${phone}`
  // PDF com endereço da Sol (RA-PRI-16): o lugar do arquivo vem da linha, lida antes de ela ser apagada
  const pdfsGuardados: (string | null)[] = []
  for (const u of new Set([...pdfs.map(x => x.pdf_url), ...roteirosPrisma.map(x => x.pdfUrl)])) pdfsGuardados.push(await enderecoGuardadoDoPdf(u).catch(() => null))
  resumo.arquivos = await apagarArquivos([
    fotoPerfil[0]?.foto_url,
    ...fotos.map(x => x.photo_url),
    ...fotosMural.map(x => x.photo_url),
    ...pdfsGuardados,
    ...roteirosPrisma.map(x => x.storyPhotoUrl), // imagem personalizada (tem a foto e o nome da pessoa)
  ])
  resumo.fotos = fotos.length + fotosMural.length

  // 2. Tabelas do painel (Supabase REST)
  for (const m of murais) await apagar('mural_photos', `mural_id=eq.${m.id}`)
  await apagar('photo_murals', f)
  await apagar('customer_photos', f)
  await apagar('generated_itineraries', f)
  await apagar('customers', f)

  // 3. Tabelas do app (consentimentos, cadastro, presença)
  await prisma.$executeRaw`delete from public.sol_presenca where phone = ${phone}`
  await prisma.$executeRaw`delete from public.sol_consentimentos where phone = ${phone}`
  await prisma.$executeRaw`delete from public.sol_cadastro where phone = ${phone}`
  await prisma.$executeRaw`delete from public.sol_creditos_guia where phone = ${phone}`
  await prisma.$executeRaw`delete from public.sol_creditos_roteiro where phone = ${phone}`
    // Registro de compra: fica 5 anos por obrigação fiscal (valor, data, meio e identificador do pagamento), marcado
  // como de conta excluída; o conteúdo do pedido (destino, datas) e o código do Pix saem. Entrar de novo com o
  // mesmo número cria uma conta nova: estes registros não reativam nada.
  await prisma.$executeRaw`update public.sol_pagamentos set pedido = null, br_code = null, qr_base64 = null, checkout_url = null, conta_excluida_em = coalesce(conta_excluida_em, now()) where phone = ${phone}`
  // Registros de acesso (IP, data e hora): continuam por 6 meses, sem o telefone
  await separarAcessosDaConta(phone)
  await prisma.$executeRaw`delete from public.sol_resgates_guia where phone = ${phone}`
  await prisma.$executeRaw`delete from public.sol_avaliacoes where phone = ${phone}`
  await prisma.$executeRaw`delete from public.sol_avisos where phone = ${phone}`
  await prisma.$executeRaw`delete from public.sol_push where phone = ${phone}`
  await prisma.$executeRaw`delete from public.sol_viagens_link where phone = ${phone}`
  // V2: roteiros públicos, diários, modo da equipe e vitrine de criador saem junto; os links públicos param na hora
  await prisma.$executeRaw`delete from public.sol_roteiros_publicos where phone = ${phone}`
  await prisma.$executeRaw`delete from public.sol_diarios where phone = ${phone}`
  await prisma.$executeRaw`delete from public.sol_equipe where phone = ${phone}`
  // Viagens (RA-VIA): viagens, vínculos com roteiros, fotos de viagens passadas e a marca dos roteiros excluídos
  await prisma.$executeRaw`delete from public.sol_viagem_fotos where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_viagem_roteiros where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_viagens where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_roteiros_excluidos where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_guia_cortesia where phone = ${phone}`
  marcarDesbloqueado(phone, false)
  // Dicas dos viajantes: as dicas da pessoa e os votos e denúncias que ela deu
  await prisma.$executeRaw`delete from public.sol_dicas where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_dicas_votos where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_dicas_ocultas where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`update public.sol_dicas set decidido_por = null where decidido_por = ${phone}`.catch(() => {})
  await prisma.$executeRaw`update public.sol_dicas d set uteis = (select count(*)::int from public.sol_dicas_votos v where v.dica_id = d.id) where d.uteis <> (select count(*)::int from public.sol_dicas_votos v where v.dica_id = d.id)`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_voos where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_links_privados where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_voz_uso where phone = ${phone}`.catch(() => {})
  // Vídeos nos lugares (V2 · VID) e códigos promocionais (V2 · COD: o cupom gasto não volta para o código)
  await prisma.$executeRaw`delete from public.sol_videos where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_videos_ocultos where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`update public.sol_videos set decidido_por = null where decidido_por = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_codigos_resgates where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_padroes_viagem where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`update public.sol_codigos set criado_por = null where criado_por = ${phone}`.catch(() => {})
  // Roteiro em grupo: os grupos da pessoa (com tudo dentro), e a participação, as sugestões e os votos dela nos grupos dos outros
  await prisma.$executeRaw`delete from public.sol_grupos where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_grupo_membros where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_grupo_sugestoes where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_grupo_votos where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_criador_produtos where phone = ${phone}`.catch(() => {})
  await prisma.$executeRaw`delete from public.sol_criadores where phone = ${phone}`.catch(() => {})
  // Reportes: o aviso fica para a equipe, sem o telefone de quem avisou nem de quem resolveu
  await prisma.$executeRaw`update public.sol_reportes set phone = null where phone = ${phone}`
  await prisma.$executeRaw`update public.sol_reportes set resolvido_por = null where resolvido_por = ${phone}`
  await prisma.$executeRaw`update public.sol_diarios set decidido_por = null where decidido_por = ${phone}`
  await prisma.$executeRaw`delete from public.sol_indicacoes where convidado_phone = ${phone} or indicador_phone = ${phone}`

  // 4. Conversa (leva junto mensagens e roteiros) e custos sem o telefone
  const conv = await prisma.conversation.findUnique({ where: { phone }, include: { _count: { select: { messages: true, itineraries: true } } } })
  if (conv) {
    resumo.mensagens = conv._count.messages
    resumo.roteiros = conv._count.itineraries
    await prisma.apiUsage.updateMany({ where: { OR: [{ phone }, { conversationId: conv.id }] }, data: { phone: null, conversationId: null } })
    await prisma.conversation.delete({ where: { id: conv.id } })
    esquecerConversa(phone)
  } else {
    await prisma.apiUsage.updateMany({ where: { phone }, data: { phone: null } })
  }
  cancelGuiaReminder(phone)

  log.info('conta excluída a pedido da pessoa', { step: 'excluir-conta', data: resumo })
  return resumo
}
