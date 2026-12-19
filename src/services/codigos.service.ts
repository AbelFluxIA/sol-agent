// V2, área COD: código promocional de parceiro (Sol_V2_Especificacao_Social, seção 23).
// O parceiro distribui um código fora do app; a pessoa digita e, sendo válido, ganha 1 mês da Guia na hora
// (RA-COD-01). Cada código tem um número de resgates (os cupons do pacote) e vale 12 meses; uma conta
// resgata uma vez só o cupom de cada parceiro (RA-COD-03). Quem já tem prazo pago soma o mês ao fim dele.
// Quem resgatou vê a propaganda do parceiro no Início pelo mesmo mês, e pode fechar (RA-COD-02).
// A compra do pacote pelo parceiro (TripBusiness e pagamento) ainda não existe: por enquanto a equipe cria o código.
// O código inteiro nunca vai para os registros (logs).
import crypto from 'crypto'
import prisma, { phoneVariants, getOrCreateConversation } from './database.service'
import { liberarGuia } from './pagamento.service'
import { estadoDaGuia } from './guia-prazo.service'
import { limpo, semAcento } from './texto-seguro'
import { log } from '../logger'

const numeroDoAmbiente = (nome: string, padrao: number, min: number, max: number) => {
  const n = Math.round(Number(process.env[nome]))
  return Number.isFinite(n) && n >= min && n <= max ? n : padrao
}

// Decididos na especificação: 1 mês de Guia por cupom (D-370; a compra de 1 mês também soma 30 dias),
// validade de 12 meses (D-373) e pacote de até 1.000 cupons (maior faixa da tabela de desconto, RA-COD-04)
export const COD_DIAS = 30
export const COD_VALIDADE_MESES = 12
export const COD_MAX_QUANTIDADE = numeroDoAmbiente('COD_MAX_QUANTIDADE', 1000, 1, 100000)
// A especificação não define o formato do código nem a trava contra adivinhação: valores provisórios, trocáveis pelo ambiente
export const COD_TAMANHO_MIN = numeroDoAmbiente('COD_TAMANHO_MIN', 6, 4, 16)
export const COD_TAMANHO_GERADO = numeroDoAmbiente('COD_TAMANHO_GERADO', 10, 8, 24)
export const COD_TENTATIVAS_MAX = numeroDoAmbiente('COD_TENTATIVAS_MAX', 5, 1, 100)
export const COD_TENTATIVAS_JANELA_MIN = numeroDoAmbiente('COD_TENTATIVAS_JANELA_MIN', 60, 1, 1440)
const COD_TAMANHO_MAX = 32

/** Como o código é comparado: maiúsculas, só letras e números (espaço, hífen e acento não contam) */
export const normalizarCodigo = (v: unknown): string =>
  typeof v === 'string' ? v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 64) : ''
const chaveDoParceiro = (nome: string) => semAcento(nome).replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80)
const somarDias = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const diaBR = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
// Outro pedido gravou o mesmo resgate no mesmo instante (índice único por conta e parceiro)
const duplicado = (err: unknown) => /23505|duplicate key|sol_codigos_resgates_conta_idx/i.test(`${(err as any)?.meta?.code ?? ''} ${(err as Error)?.message ?? ''}`)

export type MotivoCodigo = 'invalido' | 'vencido' | 'esgotado' | 'ja_usado' | 'ocupado'
export interface GuiaDoResgate { pagaAte: string | null; liberadaAte: string | null; inicio: string; ate: string }
export type Resgate =
  | { ok: true; parceiro: string; dias: number; guia: GuiaDoResgate }
  | { ok: false; motivo: MotivoCodigo; titulo: string; detalhe: string; venceuEm?: string; resgatadoEm?: string }

// Os motivos que a pessoa vê, sempre exatos (RA-COD-01 e tela V2_CodigoErro)
const recusa = {
  invalido: (): Resgate => ({ ok: false, motivo: 'invalido', titulo: 'Não encontramos este código.', detalhe: 'Confira as letras e os números.' }),
  vencido: (em: Date): Resgate => ({ ok: false, motivo: 'vencido', titulo: `Este código venceu em ${diaBR(em)}.`, detalhe: 'Peça um novo código ao parceiro que te deu.', venceuEm: em.toISOString() }),
  esgotado: (): Resgate => ({ ok: false, motivo: 'esgotado', titulo: 'Os resgates deste código acabaram.', detalhe: '' }),
  jaUsado: (em: Date, mesmoCodigo: boolean, parceiro: string): Resgate => mesmoCodigo
    ? { ok: false, motivo: 'ja_usado', titulo: `Você já resgatou este código em ${diaBR(em)}.`, detalhe: '', resgatadoEm: em.toISOString() }
    : { ok: false, motivo: 'ja_usado', titulo: `Você já resgatou um código de ${parceiro} em ${diaBR(em)}.`, detalhe: 'Cada conta usa um código por parceiro.', resgatadoEm: em.toISOString() },
  ocupado: (): Resgate => ({ ok: false, motivo: 'ocupado', titulo: 'Já estou conferindo um código seu.', detalhe: 'Espere um instante e tente de novo.' }),
}

interface LinhaCodigo {
  id: bigint; codigo: string; parceiro_chave: string; parceiro_nome: string; quantidade: number; usados: number; dias: number
  expira_em: Date; ativo: boolean; vencido: boolean; anuncio_titulo: string | null; anuncio_imagem: string | null; anuncio_video: string | null
  anuncio_link: string | null; criado_por: string | null; criado_em: Date
}
type Reserva =
  | { tipo: 'recusa'; r: Resgate }
  | { tipo: 'novo' | 'pendente'; resgateId: bigint; codigoId: bigint; parceiro: string; dias: number }

// Um resgate por conta de cada vez neste processo: dois toques seguidos não somam a Guia duas vezes.
// (Com mais de um processo do servidor no ar, a segunda trava é o índice único por conta e parceiro.)
const emAndamento = new Set<string>()

/**
 * Soma os dias à Guia da conta. Usa a mesma função da compra (liberarGuia): liga a Guia, soma ao fim do prazo
 * que já existir e, durante a liberação geral, começa a contar depois dela. Depois anota o período no resgate.
 */
async function concederGuia(phone: string, resgateId: bigint, dias: number): Promise<{ inicio: string; ate: string }> {
  const ate = await liberarGuia(phone, dias)
  const inicio = somarDias(ate, -(dias - 1))
  const anotar = () => prisma.$executeRaw`update public.sol_codigos_resgates set guia_inicio = ${inicio}::date, guia_ate = ${ate}::date where id = ${resgateId}`
  await anotar().catch(() => anotar()).catch(err => log.error('código promocional: Guia somada, mas o período não foi anotado no resgate', err, { phone, step: 'v2-cod', data: { resgate: Number(resgateId), ate } }))
  return { inicio, ate }
}

/** Resgata o código para a conta. Devolve a confirmação com as datas, ou o motivo exato da recusa. */
export async function resgatarCodigo(phone: string, bruto: unknown): Promise<Resgate> {
  const codigo = normalizarCodigo(bruto)
  if (codigo.length < COD_TAMANHO_MIN || codigo.length > COD_TAMANHO_MAX) return recusa.invalido()
  if (emAndamento.has(phone)) return recusa.ocupado()
  emAndamento.add(phone)
  try {
    const conv = await getOrCreateConversation(phone)
    const variantes = phoneVariants(phone)
    // Como a Guia estava antes do resgate, para a tela mostrar "paga até" e "mês grátis de ... a ..."
    const antes = await estadoDaGuia(phone, conv.hasCompanion)

    // Reserva de um resgate: a linha do código fica travada até o fim, então dois pedidos
    // ao mesmo tempo nunca gastam o mesmo último resgate.
    let reserva: Reserva
    try {
      reserva = await prisma.$transaction(async (tx): Promise<Reserva> => {
        const [c] = await tx.$queryRaw<LinhaCodigo[]>`select *, expira_em <= now() as vencido from public.sol_codigos where codigo = ${codigo} for update`
        // Código desligado pela equipe some como se não existisse
        if (!c || !c.ativo) return { tipo: 'recusa', r: recusa.invalido() }
        const [meu] = await tx.$queryRaw<{ id: bigint; codigo_id: bigint; dias: number; resgatado_em: Date; guia_ate: Date | null; parceiro_nome: string }[]>`
          select r.id, r.codigo_id, r.dias, r.resgatado_em, r.guia_ate, k.parceiro_nome
            from public.sol_codigos_resgates r join public.sol_codigos k on k.id = r.codigo_id
           where r.parceiro_chave = ${c.parceiro_chave} and r.phone = any(${variantes})
           order by r.resgatado_em desc limit 1`
        if (meu) {
          // Resgate que ficou pela metade (o servidor caiu antes de somar a Guia): termina agora
          if (!meu.guia_ate) return { tipo: 'pendente', resgateId: meu.id, codigoId: meu.codigo_id, parceiro: meu.parceiro_nome, dias: meu.dias }
          return { tipo: 'recusa', r: recusa.jaUsado(meu.resgatado_em, meu.codigo_id === c.id, c.parceiro_nome) }
        }
        if (c.vencido) return { tipo: 'recusa', r: recusa.vencido(c.expira_em) }
        if (c.usados >= c.quantidade) return { tipo: 'recusa', r: recusa.esgotado() }
        const gastou = await tx.$executeRaw`update public.sol_codigos set usados = usados + 1 where id = ${c.id} and usados < quantidade`
        if (!gastou) return { tipo: 'recusa', r: recusa.esgotado() }
        const [novo] = await tx.$queryRaw<{ id: bigint }[]>`
          insert into public.sol_codigos_resgates (codigo_id, parceiro_chave, phone, dias, anuncio_ate)
          values (${c.id}, ${c.parceiro_chave}, ${phone}, ${c.dias}, now() + make_interval(days => ${c.dias}::int))
          returning id`
        return { tipo: 'novo', resgateId: novo.id, codigoId: c.id, parceiro: c.parceiro_nome, dias: c.dias }
      })
    } catch (err) {
      if (duplicado(err)) return { ok: false, motivo: 'ja_usado', titulo: 'Você já resgatou um código deste parceiro.', detalhe: 'Cada conta usa um código por parceiro.' }
      throw err
    }
    if (reserva.tipo === 'recusa') return reserva.r

    const { resgateId, codigoId, parceiro, dias } = reserva
    let periodo: { inicio: string; ate: string }
    try {
      periodo = await concederGuia(phone, resgateId, dias)
    } catch (err) {
      // A Guia não foi somada: devolve o resgate ao código, para a pessoa poder tentar de novo sem perder nada
      await prisma.$transaction([
        prisma.$executeRaw`delete from public.sol_codigos_resgates where id = ${resgateId} and guia_ate is null`,
        prisma.$executeRaw`update public.sol_codigos set usados = usados - 1 where id = ${codigoId} and usados > 0`,
      ]).catch(e => log.error('código promocional: não consegui devolver o resgate (fica pendente e termina na próxima tentativa)', e, { phone, step: 'v2-cod', data: { resgate: Number(resgateId) } }))
      throw err
    }
    log.info('código promocional resgatado', { phone, step: 'v2-cod', data: { codigoId: Number(codigoId), resgate: Number(resgateId), parceiro, dias, guiaAte: periodo.ate, retomado: reserva.tipo === 'pendente' } })
    return { ok: true, parceiro, dias, guia: { pagaAte: antes.ate, liberadaAte: antes.liberadaAte, inicio: periodo.inicio, ate: periodo.ate } }
  } finally {
    emAndamento.delete(phone)
  }
}

// ─── Propaganda do parceiro no Início (RA-COD-02, COD-02) ───
export interface Propaganda { id: number; parceiro: string; titulo: string | null; imagem: string | null; video: string | null; link: string | null; ate: string }

/** Uma por vez: a do resgate mais recente que ainda está no mês e que a pessoa não fechou. */
export async function propagandaAtual(phone: string): Promise<Propaganda | null> {
  const [l] = await prisma.$queryRaw<any[]>`
    select r.id, r.anuncio_ate, k.parceiro_nome, k.anuncio_titulo, k.anuncio_imagem, k.anuncio_video, k.anuncio_link
      from public.sol_codigos_resgates r join public.sol_codigos k on k.id = r.codigo_id
     where r.phone = any(${phoneVariants(phone)}) and r.guia_ate is not null
       and r.anuncio_fechado_em is null and r.anuncio_ate > now()
     order by r.resgatado_em desc limit 1`
  if (!l) return null
  return { id: Number(l.id), parceiro: l.parceiro_nome as string, titulo: l.anuncio_titulo ?? null, imagem: l.anuncio_imagem ?? null, video: l.anuncio_video ?? null, link: l.anuncio_link ?? null, ate: (l.anuncio_ate as Date).toISOString() }
}

/** O "x": a propaganda some e não volta para esta conta. */
export async function fecharPropaganda(phone: string, id: number): Promise<boolean> {
  return (await prisma.$executeRaw`update public.sol_codigos_resgates set anuncio_fechado_em = now() where id = ${id} and phone = any(${phoneVariants(phone)}) and anuncio_fechado_em is null`) > 0
}

// ─── Equipe: criar e acompanhar os códigos (até existir a compra pelo TripBusiness) ───
export interface CodigoDaEquipe {
  id: number; codigo: string; parceiro: string; quantidade: number; usados: number; dias: number; expiraEm: string; criadoEm: string
  estado: 'ativo' | 'vencido' | 'esgotado' | 'desligado'
  anuncio: { titulo: string | null; imagem: string | null; video: string | null; link: string | null }
}
const paraEquipe = (l: LinhaCodigo): CodigoDaEquipe => ({
  id: Number(l.id), codigo: l.codigo, parceiro: l.parceiro_nome, quantidade: Number(l.quantidade), usados: Number(l.usados), dias: Number(l.dias),
  expiraEm: l.expira_em.toISOString(), criadoEm: l.criado_em.toISOString(),
  estado: !l.ativo ? 'desligado' : l.vencido ? 'vencido' : Number(l.usados) >= Number(l.quantidade) ? 'esgotado' : 'ativo',
  anuncio: { titulo: l.anuncio_titulo, imagem: l.anuncio_imagem, video: l.anuncio_video, link: l.anuncio_link },
})

export async function listarCodigos(): Promise<CodigoDaEquipe[]> {
  const linhas = await prisma.$queryRaw<LinhaCodigo[]>`select *, expira_em <= now() as vencido from public.sol_codigos order by criado_em desc limit 300`
  return linhas.map(paraEquipe)
}

// Letras e números que não se confundem ao ler um cupom impresso (sem 0/O e 1/I/L)
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const gerarCodigo = () => Array.from({ length: COD_TAMANHO_GERADO }, () => ALFABETO[crypto.randomInt(ALFABETO.length)]).join('')

/** Endereço da propaganda: só https. Devolve null se vazio, ou false se não serve. */
function enderecoSeguro(v: unknown): string | null | false {
  const t = limpo(v, 500)
  if (!t) return null
  try { const u = new URL(t); return u.protocol === 'https:' && u.hostname.includes('.') ? u.href : false } catch { return false }
}

export async function criarCodigo(por: string, d: { parceiro?: unknown; quantidade?: unknown; codigo?: unknown; anuncioTitulo?: unknown; anuncioImagem?: unknown; anuncioVideo?: unknown; anuncioLink?: unknown }): Promise<{ ok: true; codigo: CodigoDaEquipe } | { ok: false; motivo: string }> {
  const parceiro = limpo(d.parceiro, 80).replace(/\s+/g, ' ')
  const chave = chaveDoParceiro(parceiro)
  if (chave.length < 2) return { ok: false, motivo: 'Escreva o nome do parceiro.' }
  const quantidade = Math.round(Number(d.quantidade))
  if (!Number.isFinite(quantidade) || quantidade < 1 || quantidade > COD_MAX_QUANTIDADE) return { ok: false, motivo: `A quantidade de resgates vai de 1 a ${COD_MAX_QUANTIDADE}.` }
  const escolhido = normalizarCodigo(d.codigo)
  if (typeof d.codigo === 'string' && d.codigo.trim() && (escolhido.length < COD_TAMANHO_MIN || escolhido.length > COD_TAMANHO_MAX)) return { ok: false, motivo: `O código tem de ${COD_TAMANHO_MIN} a ${COD_TAMANHO_MAX} letras e números, sem acento.` }
  const titulo = limpo(d.anuncioTitulo, 80).replace(/\s+/g, ' ') || null
  const imagem = enderecoSeguro(d.anuncioImagem), video = enderecoSeguro(d.anuncioVideo), link = enderecoSeguro(d.anuncioLink)
  if (imagem === false || video === false || link === false) return { ok: false, motivo: 'Os endereços da propaganda precisam começar com https://' }

  for (let vez = 0; vez < (escolhido ? 1 : 5); vez++) {
    const codigo = escolhido || gerarCodigo()
    const [l] = await prisma.$queryRaw<LinhaCodigo[]>`
      insert into public.sol_codigos (codigo, parceiro_chave, parceiro_nome, quantidade, dias, expira_em, anuncio_titulo, anuncio_imagem, anuncio_video, anuncio_link, criado_por)
      values (${codigo}, ${chave}, ${parceiro}, ${quantidade}, ${COD_DIAS}, now() + make_interval(months => ${COD_VALIDADE_MESES}::int), ${titulo}, ${imagem}, ${video}, ${link}, ${por})
      on conflict (codigo) do nothing
      returning *, false as vencido`
    if (l) return { ok: true, codigo: paraEquipe(l) }
  }
  return { ok: false, motivo: escolhido ? 'Já existe um código igual. Escolha outro.' : 'Não consegui gerar um código novo. Tente de novo.' }
}

/** Desliga (código vazou ou foi criado errado) ou religa. Desligado, ele aparece para a pessoa como código que não existe. */
export async function ligarCodigo(id: number, ativo: boolean): Promise<boolean> {
  return (await prisma.$executeRaw`update public.sol_codigos set ativo = ${ativo}, desativado_em = case when ${ativo} then null else now() end where id = ${id} and ativo <> ${ativo}`) > 0
}
