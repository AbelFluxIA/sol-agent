// Quais telefones da equipe estão com os recursos desbloqueados agora (memória; a fonte é a tabela sol_equipe).
// Fica num arquivo sem dependências para os limites (middleware) poderem consultar sem ciclo de importação.
const desbloqueados = new Set<string>()
const digitos = (p: string) => String(p || '').replace(/\D/g, '')
// O mesmo número pode aparecer com ou sem o 9 depois do DDD: compara pelos 8 dígitos finais e pelo DDD
const chave = (p: string) => { const d = digitos(p); return d.length >= 10 ? `${d.slice(0, 4)}:${d.slice(-8)}` : d }

export const marcarDesbloqueado = (phone: string, ligado: boolean) => { if (ligado) desbloqueados.add(chave(phone)); else desbloqueados.delete(chave(phone)) }
export const estaDesbloqueado = (phone: string) => desbloqueados.has(chave(phone))
export const limparDesbloqueados = () => desbloqueados.clear()
