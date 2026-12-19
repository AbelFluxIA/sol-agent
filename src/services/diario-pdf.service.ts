// V2 · DIA: PDF do diário da viagem ("Baixar PDF" na tela do diário). Feito na hora, com os dias, as paradas,
// as notas e as fotos que o dono NÃO escondeu. O arquivo não é guardado em lugar nenhum: o app pede um endereço
// temporário, que vale 10 minutos, e o PDF é montado quando esse endereço é aberto.
import crypto from 'crypto'
import sharp from 'sharp'
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { config } from '../config'
import { log } from '../logger'
import { meuDiario } from './diario.service'

const AZUL = rgb(0.05, 0.18, 0.27)
const MAR = rgb(0.04, 0.37, 0.54)
const TEXTO = rgb(0.13, 0.16, 0.2)
const SUAVE = rgb(0.38, 0.43, 0.47)
const LINHA = rgb(0.88, 0.85, 0.79)
const LARGURA = 595, ALTURA = 842, MARGEM = 44
const MAX_FOTOS = 40
const SEMANA = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado']

// ── Endereço temporário ───────────────────────────────────────────────────────
interface Pedido { phone: string; itineraryId: string; ate: number }
const pedidos = new Map<string, Pedido>()
export function criarPedidoDePdf(phone: string, itineraryId: string): string {
  const agora = Date.now()
  for (const [k, v] of pedidos) if (v.ate < agora) pedidos.delete(k)
  const chave = crypto.randomBytes(24).toString('hex')
  pedidos.set(chave, { phone, itineraryId, ate: agora + 10 * 60_000 })
  return `${config.appPublicUrl}/api/app/publico/diario-pdf/${chave}`
}
/** O endereço vale até vencer: o navegador do celular costuma pedir o arquivo mais de uma vez ao baixar */
export function usarPedidoDePdf(chave: string): Pedido | null {
  if (!/^[a-f0-9]{48}$/.test(chave)) return null
  const p = pedidos.get(chave)
  if (p && p.ate <= Date.now()) pedidos.delete(chave)
  return p && p.ate > Date.now() ? p : null
}

// ── Montagem ──────────────────────────────────────────────────────────────────
async function baixarFoto(url: string): Promise<Buffer | null> {
  // Só o armazenamento da própria Sol: endereço de fora nunca é buscado pelo servidor
  if (!url.startsWith(`${config.supabase.url}/`)) return null
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(12_000) })
    if (!r.ok) return null
    const bruto = Buffer.from(await r.arrayBuffer())
    if (bruto.length > 25 * 1024 * 1024) return null
    return await sharp(bruto).rotate().resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer()
  } catch { return null }
}

export async function pdfDoDiario(phone: string, itineraryId: string): Promise<{ bytes: Uint8Array; nome: string } | null> {
  const d = await meuDiario(phone, itineraryId)
  if (!d) return null
  const doc = await PDFDocument.create()
  const destino = String(d.destino || 'Viagem')
  doc.setTitle(`Diário de viagem · ${destino}`); doc.setAuthor('Sol'); doc.setCreator('Sol · Roteiros de viagem')
  const normal = await doc.embedFont(StandardFonts.Helvetica)
  const negrito = await doc.embedFont(StandardFonts.HelveticaBold)
  const italico = await doc.embedFont(StandardFonts.HelveticaOblique)
  const suportados = new Set(normal.getCharacterSet())
  // Só o que a fonte do PDF sabe desenhar: emoji e símbolo fora dela saem (senão o PDF inteiro falha)
  const limpo = (s: string) => [...String(s ?? '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\u00a0/g, ' ')].filter(c => suportados.has(c.codePointAt(0)!)).join('').replace(/\s+/g, ' ').trim()

  let pagina: PDFPage = doc.addPage([LARGURA, ALTURA])
  let y = ALTURA - MARGEM
  const novaPagina = () => { pagina = doc.addPage([LARGURA, ALTURA]); y = ALTURA - MARGEM }
  const garantir = (altura: number) => { if (y - altura < MARGEM) novaPagina() }
  const quebrar = (texto: string, fonte: PDFFont, tamanho: number, largura: number): string[] => {
    const linhas: string[] = []; let atual = ''
    for (const palavra of texto.split(' ')) {
      const tentativa = atual ? `${atual} ${palavra}` : palavra
      if (fonte.widthOfTextAtSize(tentativa, tamanho) <= largura || !atual) atual = tentativa
      else { linhas.push(atual); atual = palavra }
    }
    if (atual) linhas.push(atual)
    return linhas
  }
  const escrever = (texto: string, fonte: PDFFont, tamanho: number, cor = TEXTO, recuo = 0) => {
    for (const linha of quebrar(limpo(texto), fonte, tamanho, LARGURA - 2 * MARGEM - recuo)) {
      garantir(tamanho + 6)
      pagina.drawText(linha, { x: MARGEM + recuo, y: y - tamanho, size: tamanho, font: fonte, color: cor })
      y -= tamanho + 5
    }
  }
  const dataBR = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '')

  escrever('Diário de viagem', negrito, 13, MAR)
  y -= 2
  escrever(destino, negrito, 26, AZUL)
  const periodo = [dataBR(d.chegada), dataBR(d.saida)].filter(Boolean)
  if (periodo.length) escrever(periodo.length === 2 && periodo[0] !== periodo[1] ? `${periodo[0]} a ${periodo[1]}` : periodo[0], normal, 12, SUAVE)
  y -= 10

  let fotosPostas = 0, fotosDeFora = 0
  for (const dia of d.dias) {
    const comConteudo = dia.paradas.filter(p => p.nota || p.fotos.some(f => !f.oculta))
    garantir(60)
    pagina.drawLine({ start: { x: MARGEM, y }, end: { x: LARGURA - MARGEM, y }, thickness: 1, color: LINHA })
    y -= 14
    const quando = dia.data ? `${SEMANA[new Date(`${dia.data}T12:00:00Z`).getUTCDay()]}, ${dia.data.slice(8, 10)}/${dia.data.slice(5, 7)}` : `Dia ${dia.numero}`
    escrever(quando, negrito, 17, AZUL)
    y -= 4
    // Sem nota e sem foto, a parada entra só com hora e nome (o diário funciona só com os nomes das paradas)
    void comConteudo
    for (const p of dia.paradas) {
      garantir(34)
      escrever(`${p.hora}  ${p.nome}`, negrito, 12.5, TEXTO)
      if (p.nota) escrever(`"${p.nota}"`, italico, 11.5, SUAVE, 8)
      const visiveis = p.fotos.filter(f => !f.oculta)
      const LADO = (LARGURA - 2 * MARGEM - 12) / 2
      let coluna = 0, alturaDaLinha = 0
      for (const f of visiveis) {
        if (fotosPostas >= MAX_FOTOS) { fotosDeFora++; continue }
        const jpg = await baixarFoto(f.url)
        if (!jpg) continue
        const img = await doc.embedJpg(jpg).catch(() => null)
        if (!img) continue
        const escala = Math.min(LADO / img.width, 230 / img.height)
        const w = img.width * escala, h = img.height * escala
        if (coluna === 0) { garantir(h + 12); alturaDaLinha = h } else alturaDaLinha = Math.max(alturaDaLinha, h)
        pagina.drawImage(img, { x: MARGEM + coluna * (LADO + 12), y: y - h - 4, width: w, height: h })
        fotosPostas++
        if (coluna === 1) { y -= alturaDaLinha + 12; coluna = 0; alturaDaLinha = 0 } else coluna = 1
      }
      if (coluna === 1) y -= alturaDaLinha + 12
      y -= 6
    }
    y -= 6
  }
  if (fotosDeFora) escrever(`Mais ${fotosDeFora} ${fotosDeFora === 1 ? 'foto ficou' : 'fotos ficaram'} fora deste PDF. Todas estão no diário, no app.`, normal, 10.5, SUAVE)
  garantir(30)
  y -= 6
  escrever('Feito com a Sol · tripsol.com.br', normal, 10, SUAVE)
  const bytes = await doc.save()
  log.info('pdf do diário montado', { phone, step: 'v2-dia', data: { fotos: fotosPostas, kb: Math.round(bytes.length / 1024) } })
  const slug = destino.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'viagem'
  return { bytes, nome: `diario-${slug}.pdf` }
}
