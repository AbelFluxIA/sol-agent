// Rede de segurança da RA-PRI-09 para as chamadas a provedor de IA que recebem texto já pronto (roteiro inteiro,
// trecho de conversa): com o telefone da conta, tira o nome do texto antes de enviar e devolve na resposta.
import prisma, { phoneVariants } from './database.service'
import { esconderNome, nomeAmbiguo, revelarNome } from './nome-privado'

export interface NomePrivado { esconder: (texto: string) => string; revelar: (texto: string) => string }
const SEM_NOME: NomePrivado = { esconder: t => t, revelar: t => revelarNome(t, null) }

export async function nomePrivadoDaConta(phone: string | null | undefined): Promise<NomePrivado> {
  if (!phone) return SEM_NOME
  try {
    const conv = await prisma.conversation.findFirst({ where: { phone: { in: phoneVariants(phone) } }, select: { name: true, destination: true, originCity: true } })
    if (!conv?.name) return SEM_NOME
    // Pessoa com o mesmo nome da cidade: não dá para separar um do outro no texto
    if (nomeAmbiguo(conv.name, [conv.destination, conv.originCity])) return { esconder: t => t, revelar: t => revelarNome(t, conv.name) }
    return { esconder: t => esconderNome(t, conv.name), revelar: t => revelarNome(t, conv.name) }
  } catch { return SEM_NOME }
}
