// Guia Sol liberada para todo mundo por um período: só a data (sem banco), para qualquer serviço consultar.
// A regra inteira está em guia-liberada.service.ts.
const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const DATA = /^\d{4}-\d{2}-\d{2}$/

// Só nas cópias de teste (MODO_CARGA): restringe a liberação aos números com este começo,
// para um teste nunca ligar nem desligar a Guia de contas de verdade
export const soTeste = () => (process.env.MODO_CARGA === '1' ? String(process.env.GUIA_LIBERADA_SO || '').replace(/\D/g, '') : '')
export const filtroDaLiberacao = () => `${soTeste()}%`
// Cópia de teste sem o filtro acima não liga nem desliga a Guia de ninguém (só a produção mexe em contas de verdade)
export const liberacaoParada = () => process.env.MODO_CARGA === '1' && !soTeste()

// A conta de teste das lojas (Google e Apple) fica fora: ela continua exatamente como foi descrita para os avaliadores
export const contaDasLojas = () => String(process.env.REVISOR_PHONE || '').replace(/\D/g, '')

// Último dia da liberação, se ela está valendo hoje
export function guiaLiberadaAte(phone?: string): string | null {
  const ate = String(process.env.GUIA_LIBERADA_ATE || '').trim()
  if (!DATA.test(ate) || Number.isNaN(Date.parse(`${ate}T12:00:00Z`)) || ate < hojeBR()) return null
  if (phone && soTeste() && !phone.startsWith(soTeste())) return null
  if (phone && phone === contaDasLojas()) return null
  return ate
}
