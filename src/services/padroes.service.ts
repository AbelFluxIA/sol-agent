// V2 · extra PRD: "Padrões da viagem". São os valores que o app já deixa preenchidos em cada viagem nova.
// Não mexem em viagem nem em roteiro já feito. Tabela: prisma/manual-sql/0029_padroes_viagem.sql
import prisma, { phoneVariants } from './database.service'

export const QUEM_VAI = ['sozinho', 'casal', 'família'] as const
export type QuemVai = typeof QUEM_VAI[number]
export interface Padroes { origem: string | null; horaChegada: string | null; horaPartida: string | null; quemVai: QuemVai | null }

const VAZIO: Padroes = { origem: null, horaChegada: null, horaPartida: null, quemVai: null }
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/

export async function lerPadroes(phone: string): Promise<Padroes> {
  const [l] = await prisma.$queryRaw<any[]>`
    select origem, hora_chegada, hora_partida, quem_vai from public.sol_padroes_viagem
     where phone = any(${phoneVariants(phone)}) order by atualizado_em desc limit 1`
  if (!l) return VAZIO
  return {
    origem: l.origem ?? null,
    horaChegada: HORA.test(l.hora_chegada ?? '') ? l.hora_chegada : null,
    horaPartida: HORA.test(l.hora_partida ?? '') ? l.hora_partida : null,
    quemVai: (QUEM_VAI as readonly string[]).includes(l.quem_vai) ? l.quem_vai : null,
  }
}

/** Confere e limpa o que veio da tela. Campo vazio apaga o padrão; valor que não serve devolve o motivo. */
export function conferirPadroes(corpo: any): { ok: true; padroes: Padroes } | { ok: false; motivo: string } {
  const texto = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim() : '')
  const origem = texto(corpo?.origem)
  if (origem.length > 80) return { ok: false, motivo: 'A cidade de origem ficou longa demais. Use até 80 letras.' }
  const hc = texto(corpo?.horaChegada)
  if (hc && !HORA.test(hc)) return { ok: false, motivo: 'O horário de chegada precisa ser no formato 14:30.' }
  const hp = texto(corpo?.horaPartida)
  if (hp && !HORA.test(hp)) return { ok: false, motivo: 'O horário de partida precisa ser no formato 14:30.' }
  const q = texto(corpo?.quemVai)
  if (q && !(QUEM_VAI as readonly string[]).includes(q)) return { ok: false, motivo: 'Escolha quem vai: sozinho, casal ou família.' }
  return { ok: true, padroes: { origem: origem || null, horaChegada: hc || null, horaPartida: hp || null, quemVai: (q || null) as QuemVai | null } }
}

export async function salvarPadroes(phone: string, p: Padroes): Promise<Padroes> {
  // Uma linha por conta: as variações antigas do número (com e sem o 9) saem antes de gravar
  await prisma.$transaction([
    prisma.$executeRaw`delete from public.sol_padroes_viagem where phone = any(${phoneVariants(phone)})`,
    prisma.$executeRaw`insert into public.sol_padroes_viagem (phone, origem, hora_chegada, hora_partida, quem_vai) values (${phone}, ${p.origem}, ${p.horaChegada}, ${p.horaPartida}, ${p.quemVai})`,
  ])
  return p
}
