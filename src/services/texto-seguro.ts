// Cortes de texto que não quebram emoji nem deixam caractere de controle (o banco recusa meio emoji).

/** Corta no tamanho pedido sem deixar "meio emoji" (par substituto solto) no texto */
export function cortar(texto: string, max: number): string {
  return texto.slice(0, max).replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, '').replace(/(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '$1')
}

/** Texto vindo de fora: sem caracteres de controle, sem espaços nas pontas e no tamanho máximo */
export const limpo = (v: unknown, max: number): string =>
  typeof v === 'string' ? cortar(v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim(), max).trim() : ''

export const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Primeiro nome para aparecer em página pública: só letras, sem título ("Dra."), telefone ou e-mail. null se não houver */
export function apelidoPublico(nome: string | null | undefined): string | null {
  const TITULOS = new Set(['dr', 'dra', 'sr', 'sra', 'srta', 'prof', 'profa', 'eng', 'pe', 'frei', 'dom', 'dona', 'seu'])
  for (const pedaco of String(nome ?? '').trim().split(/\s+/).slice(0, 4)) {
    const p = pedaco.replace(/[.,;:]+$/, '')
    if (!/^[\p{L}][\p{L}'’-]{1,29}$/u.test(p)) continue
    if (TITULOS.has(semAcento(p)) || /^(nao|viajante|cliente|usuario|teste)$/.test(semAcento(p))) continue
    return p
  }
  return null
}
