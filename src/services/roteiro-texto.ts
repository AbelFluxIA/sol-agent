// Leitura do texto do roteiro no servidor: acha cada parada (bloco de linhas) para
// conferir no Google, trocar uma atividade ou saber onde a pessoa já foi.
// Mesmo formato lido pelo app (src/lib/roteiro.ts): "DIA N ...", depois paradas
// "[emoji] *Manhã (09:00):* *Nome*" seguidas das linhas 🚗 🕒 💰 💬 ☔ 💡 📍.

export interface Parada {
  dia: number          // 0 = primeiro dia
  indice: number       // posição dentro do dia
  periodo: string
  hora: string         // "09:00" (ou o texto que veio entre parênteses)
  nome: string
  inicio: number       // primeira linha do bloco (índice em linhas)
  fim: number          // linha depois da última do bloco
  consulta: string | null // texto de busca do link 📍 (nome + cidade), se houver
}

const INICIO = /^(Manh[aã]|Tarde|Noite|P[oô]r\s*do\s*Sol|Dia\s*Inteiro|Almo[cç]o|Jantar|Caf[eé](?:\s*da\s*manh[aã])?|Lanche|Madrugada)\s*\(([^)]+)\)[:\s-]+(.+)/i
const limpa = (l: string) => l.replace(/\*/g, '').trim()
const semMarca = (l: string) => limpa(l).replace(/^[^\p{L}\d(]+/u, '').trim()

export function lerParadas(texto: string): { linhas: string[]; paradas: Parada[]; dias: number } {
  const linhas = texto.split('\n')
  const paradas: Parada[] = []
  let dia = -1
  let atual: Parada | null = null
  const fechar = (i: number) => { if (atual) { atual.fim = i; paradas.push(atual); atual = null } }
  for (let i = 0; i < linhas.length; i++) {
    const s = semMarca(linhas[i])
    if (/^DIA\s*\d+/i.test(s)) { fechar(i); dia++; continue }
    if (dia < 0) continue
    const m = s.match(INICIO)
    if (m) {
      fechar(i)
      atual = { dia, indice: paradas.filter(p => p.dia === dia).length, periodo: m[1], hora: m[2].trim(), nome: m[3].trim(), inicio: i, fim: i + 1, consulta: null }
      continue
    }
    if (atual && !atual.consulta) {
      const q = linhas[i].match(/[?&]query=([^\s&]+)/)
      if (q) { try { atual.consulta = decodeURIComponent(q[1].replace(/\+/g, ' ')).trim() } catch { atual.consulta = q[1].replace(/\+/g, ' ') } }
    }
  }
  fechar(linhas.length)
  // Linhas em branco e separadores no fim do bloco ficam fora dele (trocar um bloco não come o espaço do próximo)
  for (const p of paradas) while (p.fim > p.inicio + 1 && /^(\s*|-{3,})$/.test(linhas[p.fim - 1])) p.fim--
  return { linhas, paradas, dias: dia + 1 }
}

// Paradas que não são um lugar a conferir (traslado, check-in, tempo livre, descanso)
export const ehLogistica = (nome: string) =>
  /traslado|transfer|check-?in|check-?out|aeroporto|rodovi[aá]ria|tempo livre|descanso|retorno ao hotel|volta (ao|para o) hotel|hospedagem|chegada|sa[ií]da|partida/i.test(nome)

export const nomesDasParadas = (texto: string) =>
  lerParadas(texto).paradas.filter(p => !ehLogistica(p.nome)).map(p => p.nome.replace(/\s*\(.*?\)\s*$/, '').trim())

// "14:30" → minutos desde 00:00; null se não for hora
export function minutos(hora: string): number | null {
  const m = hora.match(/(\d{1,2})[:h](\d{2})?/)
  if (!m) return null
  const h = Number(m[1]), mi = Number(m[2] ?? 0)
  return h <= 23 && mi <= 59 ? h * 60 + mi : null
}

// Tira do roteiro as paradas que não são programa (check-in, check-out, tempo livre, compras de
// lembrancinhas, descanso). A instrução já proíbe, mas a IA às vezes insiste: aqui sai de vez.
const ENCHIMENTO = /check-?\s?in|check-?\s?out|tempo livre|lembrancinh|[uú]ltimas compras|compras de (artesanato|lembran[cç]as?|souvenirs?)|(retorno|volta) (ao|[àa]|para o|para a|pro|pra) (hotel|hostel|pousada|hospedagem)|descanso (no|na) (hotel|pousada|hospedagem)|momento de descanso|(retorno|volta) (para|pra|a) casa|fim d[oa] (roteiro|passeio|viagem|dia)|encerramento d[oa] (roteiro|viagem|dia)/i
// Programa escrito junto com o check-in ("Check-in e almoço em Copacabana", "Check-in na pousada e caminhada pelo Pelourinho")
const REFEICAO_JUNTO = /^(.*?(?:check-?\s?in|check-?\s?out)[^*]*?\s+e\s+)((?:almo[cç]o|jantar|caf[eé] da manh[aã]|lanche|caminhada|passeio|visita|tour|trilha|mergulho|banho|p[oô]r do sol|praia)\b.*)$/i
export function tirarEnchimento(texto: string): { texto: string; tiradas: string[] } {
  const { linhas, paradas } = lerParadas(texto)
  // Refeição ou passeio escrito junto com o check-in: o programa fica, só o check-in sai do nome
  const renomeadas: string[] = []
  for (const p of paradas) {
    const m = p.nome.replace(/\*/g, '').match(REFEICAO_JUNTO)
    if (!m) continue
    const refeicao = m[2].charAt(0).toUpperCase() + m[2].slice(1)
    linhas[p.inicio] = linhas[p.inicio].replace(p.nome, refeicao)
    renomeadas.push(`${p.nome} → ${refeicao}`)
    p.nome = refeicao
  }
  const fora = paradas.filter(p => ENCHIMENTO.test(p.nome))
  if (!fora.length) return { texto: renomeadas.length ? linhas.join('\n') : texto, tiradas: renomeadas }
  const novo = [...linhas]
  for (const p of [...fora].sort((a, b) => b.inicio - a.inicio)) {
    // leva junto a linha em branco logo depois do bloco
    const ate = p.fim < novo.length && novo[p.fim].trim() === '' ? p.fim + 1 : p.fim
    novo.splice(p.inicio, ate - p.inicio)
  }
  return { texto: novo.join('\n'), tiradas: [...renomeadas, ...fora.map(p => p.nome.replace(/\*/g, ''))] }
}

// Parada marcada para antes de o lugar abrir (até 60 min antes, pelo horário escrito na linha 🕒):
// em vez de trocar o lugar, a hora da parada vai para a abertura, se não atropelar a próxima.
export function ajustarAbertura(texto: string): { texto: string; ajustes: string[] } {
  const { linhas, paradas } = lerParadas(texto)
  const ajustes: string[] = []
  const hm = (h: string, m?: string) => Number(h) * 60 + Number(m ?? 0)
  for (const p of paradas) {
    const ini = minutos(p.hora)
    const l = linhas.slice(p.inicio, p.fim).find(x => x.trim().startsWith('🕒'))
    if (ini === null || !l || ehLogistica(p.nome)) continue
    const faixas = [...l.replace(/\*/g, '').split(/Tempo no local/i)[0].matchAll(/(\d{1,2})[:h](\d{2})?\s*(?:às|as|a|até|-|–)\s*(\d{1,2})[:h](\d{2})?/gi)].map(m => ({ de: hm(m[1], m[2]), ate: hm(m[3], m[4]) }))
    if (!faixas.length || faixas.some(f => (f.ate > f.de ? ini >= f.de && ini < f.ate : true))) continue
    const abre = faixas.map(f => f.de).filter(d => d > ini && d - ini <= 60).sort((a, b) => a - b)[0]
    if (abre === undefined) continue
    const proxima = paradas.find(x => x.dia === p.dia && x.inicio > p.inicio)
    const mp = proxima ? minutos(proxima.hora) : null
    if (mp !== null && abre + 45 > mp) continue
    const nova = `${String(Math.floor(abre / 60)).padStart(2, '0')}:${String(abre % 60).padStart(2, '0')}`
    linhas[p.inicio] = linhas[p.inicio].replace(/\(([^)]*)\)/, `(${nova})`)
    ajustes.push(`${p.nome.replace(/\*/g, '')}: ${p.hora} → ${nova}`)
  }
  return { texto: ajustes.length ? linhas.join('\n') : texto, ajustes }
}

// A IA às vezes escreve a introdução DUAS vezes (duas saudações seguidas, visto em 14/11 em João Pessoa
// e Bonito). Fica só a última saudação com o que vem depois dela; sem segunda saudação, uma introdução
// comprida demais fica com os dois primeiros parágrafos (saudação e clima).
export function limparIntroducao(texto: string): string {
  const ls = texto.split('\n')
  const k = ls.findIndex(l => /^DIA\s*\d+/i.test(semMarca(l)))
  if (k <= 0) return texto
  const paragrafos = ls.slice(0, k).join('\n').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
  if (paragrafos.length <= 2) return texto
  const saudacao = /^(ol[áa]|oi\b|que bom|bem[- ]vind)/i
  let ini = -1
  paragrafos.forEach((p, i) => { if (i > 0 && saudacao.test(semMarca(p))) ini = i })
  const fica = ini > 0 ? paragrafos.slice(ini, ini + 3) : paragrafos.join(' ').length > 700 ? paragrafos.slice(0, 2) : paragrafos
  if (fica.length === paragrafos.length) return texto
  return [fica.join('\n\n'), '', ...ls.slice(k)].join('\n')
}

// "Tempo no local: ~1h30" → 90; "~45 min" → 45; null se não der para ler
export function duracaoMin(linhasDoBloco: string[]): number | null {
  const l = linhasDoBloco.find(x => x.trim().startsWith('🕒'))
  const t = l?.replace(/\*/g, '').split(/Tempo no local:?/i)[1]
  if (!t) return null
  const h = t.match(/(\d{1,2})\s*h(?:oras?)?\s*(\d{1,2})?/i)
  if (h) return Number(h[1]) * 60 + Number(h[2] ?? 0)
  const m = t.match(/(\d{2,3})\s*min/i)
  return m ? Number(m[1]) : null
}

// Minutos de trajeto escritos na linha 🚗 do bloco (0 se não houver)
export const trajetoMin = (linhasDoBloco: string[]) => Number(linhasDoBloco.find(x => x.trim().startsWith('🚗'))?.match(/~\s*(\d+)\s*min/)?.[1] ?? 0) || 0

const textoDaDuracao = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`)

// O tempo no local não pode passar do que existe até a próxima parada (ex.: museu às 09:00 com
// "~1h30" e traslado para a rodoviária às 10:00). Faltando até 30 min, encurta o tempo escrito.
// Faltando mais (passeio de 4 h não vira 2h45), a PRÓXIMA parada vai para mais tarde, se couber antes
// da seguinte e dentro do horário de funcionamento (cabe). Se nada der certo, fica como está.
export function fecharTempos(texto: string, cabe: (linhasDoBloco: string[], hora: string) => boolean = () => true): { texto: string; ajustes: string[] } {
  const { linhas, paradas } = lerParadas(texto)
  const ajustes: string[] = []
  const hh = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  const encurtar = (p: Parada, dur: number, novo: number) => {
    const k = linhas.slice(p.inicio, p.fim).findIndex(x => x.trim().startsWith('🕒'))
    linhas[p.inicio + k] = linhas[p.inicio + k].replace(/(Tempo no local:?\*?:?\s*).*$/i, `$1~${textoDaDuracao(novo)}`)
    ajustes.push(`${p.nome.replace(/\*/g, '')}: ${textoDaDuracao(dur)} → ${textoDaDuracao(novo)}`)
  }
  for (let i = 0; i < paradas.length - 1; i++) {
    const p = paradas[i], q = paradas[i + 1]
    if (q.dia !== p.dia || ehLogistica(p.nome)) continue
    const a = minutos(p.hora), b = minutos(q.hora), dur = duracaoMin(linhas.slice(p.inicio, p.fim))
    if (a === null || b === null || dur === null || b < a) continue
    // Traslado: o trajeto é a própria parada. Nas outras, o trajeto acontece antes de a próxima começar.
    const trajeto = ehLogistica(q.nome) ? 0 : Math.min(trajetoMin(linhas.slice(q.inicio, q.fim)), 90)
    const disponivel = b - a - trajeto
    if (dur <= disponivel + 15) continue
    const curto = Math.floor(disponivel / 15) * 15
    if (dur - curto <= 30 && curto >= 30) { encurtar(p, dur, curto); continue }
    // Empurra a próxima parada (traslado para aeroporto/rodoviária tem hora marcada: não mexe)
    const nova = Math.ceil((a + dur + trajeto) / 15) * 15
    const r = paradas[i + 2] && paradas[i + 2].dia === q.dia ? paradas[i + 2] : null
    const limite = r ? (minutos(r.hora) ?? 24 * 60) - (ehLogistica(r.nome) ? 0 : Math.min(trajetoMin(linhas.slice(r.inicio, r.fim)), 90)) : 22 * 60
    const durQ = duracaoMin(linhas.slice(q.inicio, q.fim)) ?? 60
    const mover = (para: number) => {
      const hora = hh(para)
      const periodo = para < 12 * 60 ? ['☀️', 'Manhã'] : para < 18 * 60 ? ['🌤️', 'Tarde'] : ['🌙', 'Noite']
      let cab = linhas[q.inicio].replace(/\(([^)]*)\)/, `(${hora})`)
      if (/^(Manh[aã]|Tarde|Noite)$/i.test(q.periodo) && q.periodo.toLowerCase() !== periodo[1].toLowerCase()) cab = cab.replace(/^[^*]*\*(Manh[aã]|Tarde|Noite)/i, `${periodo[0]} *${periodo[1]}`)
      linhas[q.inicio] = cab
      ajustes.push(`${q.nome.replace(/\*/g, '')}: ${q.hora} → ${hora} (a parada anterior leva tempo)`)
      q.hora = hora
    }
    const podeMover = (para: number) => !ehLogistica(q.nome) && para - b <= 120 && para + Math.min(durQ, 60) <= limite && cabe(linhas.slice(q.inicio, q.fim), hh(para))
    // Meio-termo para visita de 1h30 a 3h: fica com metade do tempo (no mínimo 1 h) e a próxima anda só o que falta
    const metade = Math.max(60, Math.floor(dur / 2 / 15) * 15)
    const depoisDaMetade = Math.ceil((a + metade + trajeto) / 15) * 15
    if (!podeMover(nova) && dur >= 90 && dur <= 180 && depoisDaMetade > b && podeMover(depoisDaMetade)) { encurtar(p, dur, metade); mover(depoisDaMetade); continue }
    const horaNova = hh(nova)
    if (!ehLogistica(q.nome) && nova - b <= 120 && nova + Math.min(durQ, 60) <= limite && cabe(linhas.slice(q.inicio, q.fim), horaNova)) {
      const periodo = nova < 12 * 60 ? ['☀️', 'Manhã'] : nova < 18 * 60 ? ['🌤️', 'Tarde'] : ['🌙', 'Noite']
      let cab = linhas[q.inicio].replace(/\(([^)]*)\)/, `(${horaNova})`)
      if (/^(Manh[aã]|Tarde|Noite)$/i.test(q.periodo) && q.periodo.toLowerCase() !== periodo[1].toLowerCase()) cab = cab.replace(/^[^*]*\*(Manh[aã]|Tarde|Noite)/i, `${periodo[0]} *${periodo[1]}`)
      linhas[q.inicio] = cab
      ajustes.push(`${q.nome.replace(/\*/g, '')}: ${q.hora} → ${horaNova} (a parada anterior leva ${textoDaDuracao(dur)})`)
      q.hora = horaNova
      continue
    }
    // Visita curta (até 2 h) aceita ficar com metade do tempo; passeio longo, só se sobrar 75%
    if (curto >= 30 && curto >= dur * (dur <= 120 ? 0.45 : 0.75)) encurtar(p, dur, curto)
  }
  return { texto: ajustes.length ? linhas.join('\n') : texto, ajustes }
}

// Bloco devolvido pela IA com a primeira linha fora do formato ("🗓️ *Dia 2 (2026-11-18), 12:00:* *Nome*"):
// refaz a primeira linha com o período e a hora da parada que ele substitui e o nome que veio.
// Linha "Dia 2 ..." sobrando dentro do bloco sai sempre: ela seria lida como um dia novo do roteiro
// (visto em 14/11: roteiro de 2 datas com 3 dias, um deles vazio).
export function acertarCabecalho(bloco: string[], alvo: { periodo: string; hora: string }): string[] {
  const ehDia = (l: string) => /^DIA\s*\d+/i.test(semMarca(l))
  const semDia = bloco.filter(l => !ehDia(l))
  while (semDia.length && !semDia[0].trim()) semDia.shift()
  if (semDia.length && lerParadas(`DIA 1\n${semDia.join('\n')}`).paradas.length === 1) return semDia
  if (!bloco.length) return semDia
  const nome = [...bloco[0].matchAll(/\*([^*]+)\*/g)].map(m => m[1].trim()).pop()
  const min = minutos(alvo.hora)
  if (!nome || /:$/.test(nome) || min === null) return semDia
  const periodo = min < 12 * 60 ? ['☀️', 'Manhã'] : min < 18 * 60 ? ['🌤️', 'Tarde'] : ['🌙', 'Noite']
  const nomeLimpo = nome.replace(/^(?:[\u2600-\u27BF\u{1F300}-\u{1FAFF}]\uFE0F?\s*)+/u, '') || nome // sem símbolo no começo do nome
  return [`${periodo[0]} *${periodo[1]} (${alvo.hora}):* *${nomeLimpo}*`, ...bloco.slice(1).filter(l => !ehDia(l))]
}

// Parada que não diz QUAL lugar é ("Almoço em restaurante local", "Jantar livre"): não dá para
// conferir no mapa, e o Google acabava achando um restaurante qualquer e marcando como conferido.
export function ehGenerico(nome: string): boolean {
  const cru = limpa(nome)
  // "Almoço perto do hotel", "Almoço na Pousada ou em restaurante próximo", "Almoço (após o passeio de barco)",
  // "Explorar os bares do Rio Vermelho", "Passeio de Barco (com parada...)": não dizem QUAL lugar
  if (/^(almo[cç]o|jantar|caf[eé] da manh[aã]|lanche)\s*(\(|perto\b|pr[oó]xim|ap[oó]s\b|depois\b|n[oa] (hotel|pousada|hostel|hospedagem)\b)/i.test(cru)) return true
  if (/\bou (em|n[oa]|num|numa) (um |uma |algum |alguma )?(restaurante|bar|lanchonete|caf[eé])/i.test(cru)) return true
  if (/^(explorar|conhecer|curtir|aproveitar|passear por|caminhada livre|passeio livre)\b/i.test(cru) && !/\b(parque|museu|mercado|praia|centro hist[oó]rico|jardim|feira|mirante)\b/i.test(cru)) return true
  if (/^passeio de (barco|lancha|escuna|buggy|catamar[aã])\s*(\(|$)/i.test(cru)) return true
  const n = limpa(nome).replace(/^(almo[cç]o|jantar|caf[eé] da manh[aã]|lanche|happy hour)\s*((n[oa]s?|em|num|numa)\s+)?/i, '').trim()
  if (!n || /^(livre|leve|r[aá]pido|por conta pr[oó]pria)$/i.test(n)) return true
  // "Almoço em Copacabana", "Almoço leve em Ponta Negra": diz o bairro, não o restaurante (com restaurante se escreve "no/na")
  const bairro = limpa(nome).match(/^(?:almo[cç]o|jantar|caf[eé] da manh[aã]|lanche|happy hour)(?:\s+(?:leve|r[aá]pido|livre|tardio))?\s+em\s+(.+)$/i)
  if (bairro && !/^(um|uma|algum|alguma)\s/i.test(bairro[1]) && !/restaurante|\bbar\b|caf[eé]|padaria|pizzaria|churrascaria|bistr|cantina|quiosque|barraca|mercado|feira|hotel|pousada|fam[ií]lia|casa/i.test(bairro[1])) return true
  // O qualificativo em minúsculas é descrição ("restaurante local"); com maiúscula é nome próprio ("Restaurante Local Sabor")
  const q = n.match(/^(?:um |uma |algum |alguma )?(?:restaurante|bar|quiosque|lanchonete|barraca|caf[eé]|padaria|pizzaria|churrascaria)s?\s+(local|locais|da regi[aã]o|regional|t[ií]pic[oa]s?|simples|[àa] beira[- ]mar|de praia|pr[oó]xim[oa]s?|no caminho|[nd]a orla|(?:de|[àa]) sua (?:escolha|prefer[eê]ncia))(?:\s|$|,)/i)
  return !!q && q[1] === q[1].toLowerCase()
}

// Volta de avião ou ônibus com horário informado e o último dia não fala do aeroporto/rodoviária:
// entra a parada de ida, na hora certa (avião: sair 3 h antes; ônibus: 2 h antes).
export function garantirIdaParaEmbarque(texto: string, transporte: string | null | undefined, horaVolta: string | null | undefined): { texto: string; incluida: string | null } {
  const volta = minutos(horaVolta ?? '')
  if ((transporte !== 'aviao' && transporte !== 'onibus') || volta === null) return { texto, incluida: null }
  const { linhas, paradas, dias } = lerParadas(texto)
  const doUltimo = paradas.filter(p => p.dia === dias - 1)
  if (!doUltimo.length) return { texto, incluida: null }
  const ultima = doUltimo[doUltimo.length - 1]
  const trecho = linhas.slice(doUltimo[0].inicio, ultima.fim).join('\n')
  if (/aeroporto|rodovi[aá]ria|embarque/i.test(trecho)) return { texto, incluida: null }
  const aviao = transporte === 'aviao'
  const sair = volta - (aviao ? 180 : 120)
  const fimDaUltima = (minutos(ultima.hora) ?? 0) + (duracaoMin(linhas.slice(ultima.inicio, ultima.fim)) ?? 60)
  if (sair < 5 * 60 || sair < fimDaUltima - 30) return { texto, incluida: null }
  const hh = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  const periodo = sair < 12 * 60 ? '☀️ *Manhã' : sair < 18 * 60 ? '🌤️ *Tarde' : '🌙 *Noite'
  const bloco = [
    '',
    `${periodo} (${hh(sair)}):* *Ida para ${aviao ? 'o aeroporto' : 'a rodoviária'}*`,
    `🕒 *Horário:* seu ${aviao ? 'voo' : 'ônibus'} sai às ${hh(volta)}. Chegue ${aviao ? 'ao aeroporto' : 'à rodoviária'} até as ${hh(volta - (aviao ? 120 : 30))}.`,
    '💬 Saia com folga: confira o trânsito antes de pedir o carro e deixe as malas prontas.',
  ]
  linhas.splice(ultima.fim, 0, ...bloco)
  return { texto: linhas.join('\n'), incluida: hh(sair) }
}

// Parada marcada para perto demais do fechamento (menos de 45 min) ou depois da última entrada, pelo
// horário escrito na linha 🕒: em vez de trocar o lugar, a hora vai para MAIS CEDO (até 2 h), se couber
// depois da parada anterior. No primeiro dia, a primeira parada só anda se a hora de chegada for conhecida.
export function ajustarFechamento(texto: string, chegadaMin: number | null = null): { texto: string; ajustes: string[] } {
  const { linhas, paradas } = lerParadas(texto)
  const ajustes: string[] = []
  const hm = (h: string, m?: string) => Number(h) * 60 + Number(m ?? 0)
  for (let i = 0; i < paradas.length; i++) {
    const p = paradas[i]
    const ini = minutos(p.hora)
    const bloco = linhas.slice(p.inicio, p.fim)
    const l = bloco.find(x => x.trim().startsWith('🕒'))
    if (ini === null || !l || ehLogistica(p.nome)) continue
    const txt = l.replace(/\*/g, '').split(/Tempo no local/i)[0]
    const faixa = [...txt.matchAll(/(\d{1,2})[:h](\d{2})?\s*(?:às|as|a|até|-|–)\s*(\d{1,2})[:h](\d{2})?/gi)].map(m => ({ de: hm(m[1], m[2]), ate: hm(m[3], m[4]) })).find(f => f.ate > f.de && f.ate <= 1440 && ini >= f.de && ini < f.ate)
    if (!faixa) continue
    const ult = txt.match(/(?:[úu]ltima entrada|entrada at[ée])[^\d]{0,12}(\d{1,2})[:h](\d{2})?/i)
    const limiteEntrada = ult ? hm(ult[1], ult[2]) : null
    if (!(ini + 45 > faixa.ate || (limiteEntrada !== null && ini >= limiteEntrada))) continue
    const dur = Math.min(duracaoMin(bloco) ?? 60, 90)
    const novo = Math.floor(Math.min(faixa.ate - Math.max(60, dur), limiteEntrada !== null ? limiteEntrada - 30 : Infinity) / 15) * 15
    if (novo >= ini || ini - novo > 120 || novo < faixa.de) continue
    const ant = i > 0 && paradas[i - 1].dia === p.dia ? paradas[i - 1] : null
    const minimo = ant
      ? (minutos(ant.hora) ?? 0) + Math.min(duracaoMin(linhas.slice(ant.inicio, ant.fim)) ?? 60, 240) + Math.min(trajetoMin(bloco), 90)
      : p.dia === 0 ? (chegadaMin !== null ? chegadaMin + 30 : Infinity) : 8 * 60
    if (novo < minimo) continue
    const nova = `${String(Math.floor(novo / 60)).padStart(2, '0')}:${String(novo % 60).padStart(2, '0')}`
    const periodo = novo < 12 * 60 ? ['☀️', 'Manhã'] : novo < 18 * 60 ? ['🌤️', 'Tarde'] : ['🌙', 'Noite']
    let cab = linhas[p.inicio].replace(/\(([^)]*)\)/, `(${nova})`)
    if (/^(Manh[aã]|Tarde|Noite)$/i.test(p.periodo) && p.periodo.toLowerCase() !== periodo[1].toLowerCase()) cab = cab.replace(/^[^*]*\*(Manh[aã]|Tarde|Noite)/i, `${periodo[0]} *${periodo[1]}`)
    linhas[p.inicio] = cab
    ajustes.push(`${p.nome.replace(/\*/g, '')}: ${p.hora} → ${nova} (fecha cedo)`)
    p.hora = nova
  }
  return { texto: ajustes.length ? linhas.join('\n') : texto, ajustes }
}

// Abertura e fechamento de uma vez (usado logo depois de gerar e depois de cada troca)
export function ajustarHorarios(texto: string, chegadaMin: number | null = null): { texto: string; ajustes: string[] } {
  const a = ajustarAbertura(texto)
  const f = ajustarFechamento(a.texto, chegadaMin)
  return { texto: f.texto, ajustes: [...a.ajustes, ...f.ajustes] }
}

// Último dia: parada que começa em cima ou depois da hora de voltar sai (avião: 3 h antes do voo;
// ônibus: 2 h antes; nos outros casos, 15 min antes da hora informada). Traslado não é mexido.
// Sem avião ou ônibus informado, a frase "antes de seguir para o aeroporto" sai do texto das paradas.
export function cortarDepoisDaVolta(texto: string, transporte: string | null | undefined, horaVolta: string | null | undefined): { texto: string; tiradas: string[] } {
  const volta = minutos(horaVolta ?? '')
  let atual = texto
  const semEmbarque = transporte !== 'aviao' && transporte !== 'onibus'
  if (semEmbarque) atual = atual.replace(/,?\s*antes de (?:seguir|seguirem|ir|irem|partir|partirem|embarcar|embarcarem)(?: viagem)? (?:para|rumo a)o? (?:o |a )?(?:aeroporto|rodovi[aá]ria|voo)[^.\n]*/gi, '')
  // Volta de madrugada (passeio que termina depois da meia-noite): não há o que cortar
  if (volta === null || volta < 6 * 60) return { texto: atual, tiradas: [] }
  const { linhas, paradas, dias } = lerParadas(atual)
  const limite = volta - (transporte === 'aviao' ? 180 : transporte === 'onibus' ? 120 : 15)
  const fora = paradas.filter(p => p.dia === dias - 1 && !ehLogistica(p.nome) && (minutos(p.hora) ?? 0) > 0 && (minutos(p.hora) ?? 0) >= limite)
  // Nunca deixa o último dia sem nenhuma parada
  if (!fora.length || fora.length >= paradas.filter(p => p.dia === dias - 1 && !ehLogistica(p.nome)).length) return { texto: atual, tiradas: [] }
  for (const p of [...fora].sort((a, b) => b.inicio - a.inicio)) {
    const ate = p.fim < linhas.length && linhas[p.fim].trim() === '' ? p.fim + 1 : p.fim
    linhas.splice(p.inicio, ate - p.inicio)
  }
  return { texto: linhas.join('\n'), tiradas: fora.map(p => `${p.nome.replace(/\*/g, '')} (${p.hora})`) }
}

// Depois dos reparos a IA pode devolver a parada com outro horário: o dia tem de ficar em ordem de hora
// ("14:00 Museu" antes de "13:30 Almoço") e o período do cabeçalho tem de bater com a hora ("Manhã (19:00)").
// Só mexe no trecho das paradas de cada dia; cabeçalho do dia e previsão ficam onde estão.
export function ordenarEAcertarPeriodos(texto: string): { texto: string; reordenados: number; periodos: number } {
  const lido = lerParadas(texto)
  const linhas = [...lido.linhas]
  let reordenados = 0, periodos = 0
  for (let d = lido.dias - 1; d >= 0; d--) {
    const doDia = lido.paradas.filter(p => p.dia === d).sort((a, b) => a.inicio - b.inicio)
    if (doDia.length < 2) continue
    const horas = doDia.map(p => minutos(p.hora))
    if (horas.some(h => h === null)) continue
    const ordem = doDia.map((p, i) => ({ p, i, h: horas[i] as number })).sort((a, b) => a.h - b.h || a.i - b.i)
    if (ordem.every((x, i) => x.i === i)) continue
    // Cada bloco leva junto as linhas até a próxima parada (inclui a linha em branco de separação)
    const limites = doDia.map((p, i) => ({ ini: p.inicio, fim: i + 1 < doDia.length ? doDia[i + 1].inicio : p.fim }))
    const blocos = limites.map(l => linhas.slice(l.ini, l.fim))
    // o último bloco não tem linha em branco no fim: garante a separação quando ele sobe
    const ultimo = blocos[blocos.length - 1]
    const novos = ordem.flatMap((x, k) => { const b = blocos[x.i]; return k < ordem.length - 1 && b === ultimo && b[b.length - 1]?.trim() !== '' ? [...b, ''] : b })
    while (novos.length && novos[novos.length - 1].trim() === '' && ultimo[ultimo.length - 1]?.trim() !== '') novos.pop()
    linhas.splice(limites[0].ini, limites[limites.length - 1].fim - limites[0].ini, ...novos)
    reordenados++
  }
  const saida = linhas.map(l => {
    const m = l.match(/^(\s*)(☀️|🌤️|🌙)\s*\*(Manhã|Tarde|Noite) \((\d{1,2}:\d{2})\):\*(.*)$/)
    if (!m) return l
    const min = minutos(m[4]); if (min === null) return l
    const [emoji, nome] = min < 12 * 60 ? ['☀️', 'Manhã'] : min < 18 * 60 ? ['🌤️', 'Tarde'] : ['🌙', 'Noite']
    if (nome === m[3]) return l
    periodos++
    return `${m[1]}${emoji} *${nome} (${m[4]}):*${m[5]}`
  })
  return { texto: saida.join('\n'), reordenados, periodos }
}

// O modelo às vezes copia os colchetes do molde ("💬 [Por que esse local...]"): a dica aparecia entre colchetes
// na tela e no PDF. Nas linhas de dica, chuva e curiosidade, o texto inteiro entre colchetes fica sem eles.
export function tirarColchetes(texto: string): string {
  return texto.split('\n').map(l => {
    const m = l.match(/^(\s*(?:💬|☔|💡)\s*(?:\*?(?:Se chover|Curiosidade):\*?\s*)?)\[([^\[\]]+)\]\s*$/u)
    return m ? `${m[1]}${m[2].trim()}` : l
  }).join('\n')
}

// Depois de trocas e reordenações, a linha 🚗 pode citar uma parada que saiu do roteiro ou que não é mais a
// anterior ("~19 min de carro de Restaurante Atlântico", que foi trocado). O nome citado passa a ser o da
// parada anterior de verdade. Não mexe na primeira parada do dia nem em "de onde você está"/"da sua hospedagem".
export function acertarReferenciasDeTrajeto(texto: string): { texto: string; acertadas: number } {
  const { linhas, paradas } = lerParadas(texto)
  const norm = (t: string) => t.replace(/\*/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  let acertadas = 0
  for (const p of paradas) {
    const anterior = paradas.filter(x => x.dia === p.dia && x.inicio < p.inicio).pop()
    if (!anterior) continue
    for (let i = p.inicio; i < p.fim; i++) {
      const m = linhas[i].match(/^(\s*🚗.*?(?:de carro|a p[eé]|de [oô]nibus|de barco|de t[aá]xi|de app|de metr[oô]|de bicicleta)(?:\s*\([^)]*\))?\s+)(?:d[eoa]s?|at[eé])\s+(.+?)\s*$/i)
      if (!m) continue
      const citado = norm(m[2]), certo = norm(anterior.nome)
      if (!citado || /onde voce esta|sua hospedagem|seu hotel|aeroporto de origem|sua casa/.test(citado)) break
      if (citado === certo || citado.includes(certo) || certo.includes(citado)) break
      linhas[i] = `${m[1]}de ${anterior.nome.replace(/\*/g, '')}`
      acertadas++
      break
    }
  }
  return { texto: linhas.join('\n'), acertadas }
}

// Nome do lugar de cada linha de uma lista de sugestões ("• *Mangai*: comida regional…"). O formato pedido
// é marcador + nome em negrito, mas a IA às vezes troca o marcador (número, traço), usa dois asteriscos
// ou esquece o negrito; nesses casos o nome é o que vem antes de ":", "(" ou travessão.
export function nomeDoLugarNaLinha(linha: string): string | null {
  const m = linha.match(/^\s*(?:[•·\-*–—▪◦]|\d{1,2}[.)])\s+(.*)$/)
  if (!m) return null
  const resto = m[1].trim()
  const negrito = resto.match(/^\*{1,2}([^*\n]{2,80}?)\*{1,2}/)?.[1]
  const semNegrito = negrito ? null : resto.match(/^([^:(–—\n]{2,60}?)\s*(?::|\(|\s[–—-]\s)/)?.[1]
  const nome = (negrito ?? semNegrito ?? '').replace(/[:.,;\s]+$/, '').trim()
  // Frase comum ("Fica aberto até 22h: …") não é nome de lugar: nome começa com maiúscula ou número e é curto
  if (nome.length < 2 || nome.split(/\s+/).length > 8 || !/^[\p{Lu}\d"“']/u.test(nome)) return null
  return nome
}

// ─── Reparos de 21/12 (conversas reais de 16 a 20/12) ───────────────────────────────────────────

export const chaveDeNome = (s: string) => s.replace(/\*/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const tirarBlocos = (linhas: string[], fora: Parada[]): string[] => {
  const novo = [...linhas]
  for (const p of [...fora].sort((a, b) => b.inicio - a.inicio)) {
    const ate = p.fim < novo.length && novo[p.fim].trim() === '' ? p.fim + 1 : p.fim
    novo.splice(p.inicio, ate - p.inicio)
  }
  return novo
}

// Primeiro dia: parada marcada para ANTES da hora em que a pessoa chega (ou de agora, se o roteiro é
// para hoje) sai. Em 20/12 um pedido "13:00 a 22:00" ganhou "Manhã (11:00)" e almoço às 12:30.
// Tolerância de 20 min. Se todas as paradas do dia ficariam de fora, nada é mexido (a decisão de
// começar no dia seguinte é de quem recebe o pedido, antes de gerar).
export function cortarAntesDaChegada(texto: string, chegadaMin: number | null): { texto: string; tiradas: string[] } {
  if (chegadaMin === null || chegadaMin <= 6 * 60) return { texto, tiradas: [] }
  const { linhas, paradas } = lerParadas(texto)
  const doDia = paradas.filter(p => p.dia === 0 && !ehLogistica(p.nome))
  const fora = doDia.filter(p => { const m = minutos(p.hora); return m !== null && m >= 5 * 60 && m < chegadaMin - 20 })
  if (!fora.length || fora.length >= doDia.length) return { texto, tiradas: [] }
  // A parada que passa a ser a primeira do dia não pode dizer "a X min de" uma parada que saiu
  const primeira = doDia.find(p => !fora.includes(p))!
  const nomesFora = fora.map(p => chaveDeNome(p.nome))
  for (let i = primeira.inicio; i < primeira.fim; i++) {
    if (!/^\s*🚗/.test(linhas[i])) continue
    const linha = chaveDeNome(linhas[i])
    if (nomesFora.some(n => n.length >= 4 && linha.includes(n))) linhas[i] = '🚗 *Primeira parada do dia*'
    break
  }
  return { texto: tirarBlocos(linhas, fora).join('\n'), tiradas: fora.map(p => `${p.nome.replace(/\*/g, '')} (${p.hora})`) }
}

// A hospedagem da pessoa não é parada do roteiro (o hotel aparecia como "Manhã (09:30)", com ~0 min no local).
// Só sai a parada que É a hospedagem: todas as palavras do nome dela são da hospedagem, da cidade ou palavras
// de hospedagem. "Praia de Ponta Verde" e "Letreiro de Ponta Verde" ficam para quem está no "Hotel Ponta Verde"
// (a primeira versão desta regra tiraria as duas: achado na varredura dos roteiros reais, 21/12).
const TIPO_DE_HOSPEDAGEM = new Set(['hotel', 'pousada', 'hostel', 'apartamento', 'apartment', 'apartments', 'apart', 'flat', 'airbnb', 'resort', 'inn', 'suites', 'suite', 'residence', 'residencial', 'hospedagem', 'aeroporto', 'airport', 'city', 'centro', 'center'])
const SOLTAS = new Set(['the', 'de', 'da', 'do', 'dos', 'das', 'em', 'no', 'na', 'e', 'by', 'at', 'rua', 'avenida'])
export function tirarHospedagem(texto: string, hospedagem: string | null | undefined, destino = ''): { texto: string; tiradas: string[] } {
  const chave = chaveDeNome(hospedagem ?? '')
  if (!chave || /nao informad|nao definid|casa d[aeo]/.test(chave)) return { texto, tiradas: [] }
  const todas = chave.split(' ').filter(w => w.length >= 3 && !SOLTAS.has(w))
  const daCidade = chaveDeNome(destino).split(' ').filter(w => w.length >= 4)
  const ehDaCidade = (w: string) => daCidade.some(d => w.startsWith(d.slice(0, 6)) || d.startsWith(w.slice(0, 6)))
  // O nome próprio da hospedagem: sem "hotel", "pousada"... e sem o nome da cidade ("Hotel Ponta Verde Maceió" → ponta, verde)
  const proprias = todas.filter(w => !TIPO_DE_HOSPEDAGEM.has(w) && !ehDaCidade(w))
  if (!proprias.length) return { texto, tiradas: [] }
  const ehEstabelecimento = todas.some(w => TIPO_DE_HOSPEDAGEM.has(w))
  const { linhas, paradas } = lerParadas(texto)
  const fora = paradas.filter(p => {
    const marcada = /ponto de partida|sua hospedagem|seu hotel/i.test(p.nome)
    if (!ehEstabelecimento && !marcada) return false
    const palavras = chaveDeNome(p.nome.replace(/\([^)]*\)/g, ' ')).split(' ').filter(w => w.length >= 3 && !SOLTAS.has(w))
    if (!palavras.length || !proprias.every(w => palavras.includes(w))) return false
    // O nome da parada tem de dizer que é hospedagem ("Hotel X", "X Airport", "(Ponto de Partida)"): parada só com o
    // nome do bairro ("Ponta Verde") é passeio pelo bairro, não o hotel
    if (!marcada && !palavras.some(w => TIPO_DE_HOSPEDAGEM.has(w))) return false
    // Nenhuma palavra do nome da parada pode sobrar (praia, letreiro, restaurante, jantar...)
    return palavras.every(w => proprias.includes(w) || TIPO_DE_HOSPEDAGEM.has(w) || ehDaCidade(w))
  })
  if (!fora.length) return { texto, tiradas: [] }
  return { texto: tirarBlocos(linhas, fora).join('\n'), tiradas: fora.map(p => p.nome.replace(/\*/g, '')) }
}

// Parada espremida: começa quando a anterior mal começou ("Museu às 10:00, ~2h30" e "Parque às 10:45").
// fecharTempos tenta encurtar ou empurrar; quando nada cabe, o roteiro ficava com horários impossíveis.
// Aqui a parada espremida sai (nunca refeição, evento com ingresso, traslado ou lugar pedido pela pessoa),
// desde que o dia fique com pelo menos 3 paradas.
export function tirarEspremidas(texto: string, protegidas: string[] = []): { texto: string; tiradas: string[] } {
  const REFEICAO = /almo[cç]o|jantar|caf[eé]|restaurante|lanch|pizz|bistr|padaria|\bbar\b|pub\b|churrasc|food|mercado/i
  const guardadas = protegidas.map(chaveDeNome).filter(x => x.length >= 4)
  const tiradas: string[] = []
  let atual = texto
  for (let volta = 0; volta < 6; volta++) {
    const { linhas, paradas } = lerParadas(atual)
    let alvo: Parada | null = null
    for (let i = 0; i < paradas.length - 1 && !alvo; i++) {
      const p = paradas[i], q = paradas[i + 1]
      if (q.dia !== p.dia || ehLogistica(p.nome) || ehLogistica(q.nome)) continue
      const a = minutos(p.hora), b = minutos(q.hora), dur = duracaoMin(linhas.slice(p.inicio, p.fim))
      if (a === null || b === null || dur === null || b < a) continue
      const blocoQ = linhas.slice(q.inicio, q.fim)
      const trajetoQ = Math.min(trajetoMin(blocoQ), 90)
      const disponivel = b - a - trajetoQ
      // Só o caso sem conserto: a visita anterior perderia 45 min ou mais e ficaria com menos de 40% do tempo dela
      if (dur - disponivel < 45 || disponivel >= dur * 0.4) continue
      const nomeQ = chaveDeNome(q.nome)
      // Parada DENTRO da anterior ou colada nela ("Castelo de Praga, ~4h" e, 15 min depois, a catedral que fica
      // dentro do castelo, a 2 min a pé): faz parte da mesma visita, não é parada espremida
      const colada = trajetoQ <= 6 && blocoQ.some(l => /^\s*🚗/.test(l) && /a p[eé]/i.test(l))
      const nomeP = chaveDeNome(p.nome)
      const mesmoLugar = nomeP.split(' ').filter(w => w.length >= 5).some(w => nomeQ.includes(w))
      if (colada || mesmoLugar) continue
      const ehRefeicao = REFEICAO.test(q.nome) || /^(almo|jantar|caf|lanche)/i.test(q.periodo) || REFEICAO.test(blocoQ.find(l => l.trim().startsWith('💬')) ?? '')
      const temIngresso = blocoQ.some(l => /^\s*🎫/.test(l))
      const pedida = guardadas.some(g => nomeQ.includes(g) || g.includes(nomeQ))
      if (ehRefeicao || temIngresso || pedida) continue
      if (paradas.filter(x => x.dia === q.dia && !ehLogistica(x.nome)).length <= 3) continue
      alvo = q
    }
    if (!alvo) break
    tiradas.push(`${alvo.nome.replace(/\*/g, '')} (${alvo.hora})`)
    atual = tirarBlocos(linhas, [alvo]).join('\n')
  }
  return { texto: atual, tiradas }
}

// O que a pessoa pediu na conversa está no roteiro? Devolve os lugares pedidos que NÃO aparecem em
// nenhuma parada (comparação por palavras, sem acento). Serve para o registro e para a mensagem final.
export function pedidosQueFaltam(texto: string, lugares: string[]): string[] {
  const { linhas, paradas } = lerParadas(texto)
  const nomes = paradas.map(p => chaveDeNome(p.nome))
  // Pedido por tipo de lugar ("coffee shop", "bar com música ao vivo"): o nome da parada é o do estabelecimento,
  // então vale também o que está escrito na descrição dela
  const blocos = paradas.map(p => chaveDeNome(linhas.slice(p.inicio, p.fim).filter(l => !/^\s*(🚗|📍|✅)/.test(l)).join(' ')))
  const colado = (s: string) => s.replace(/ /g, '')
  const VAZIAS = new Set(['casa', 'museu', 'museum', 'praia', 'parque', 'igreja', 'mercado', 'the', 'bairro', 'centro', 'distrito', 'district', 'das', 'der', 'die'])
  // Uma letra trocada, a mais ou a menos ("anie" e "anne"; "pajucara" e "pajussara" não)
  const quaseIgual = (a: string, b: string) => {
    if (a === b) return true
    if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false
    let i = 0, j = 0, erros = 0
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue }
      if (++erros > 1) return false
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++ }
    }
    return erros + (a.length - i) + (b.length - j) <= 1
  }
  return lugares.filter(l => {
    const chave = chaveDeNome(l)
    if (!chave) return false
    const fortes = chave.split(' ').filter(w => w.length >= 4 && !VAZIAS.has(w))
    const noNome = nomes.some(n => n.includes(chave) || colado(n).includes(colado(chave)) || (fortes.length > 0 && fortes.every(w => n.includes(w) || n.split(' ').some(x => quaseIgual(x, w)))))
    const naDescricao = blocos.some(b => b.includes(chave) || colado(b).includes(colado(chave)))
    return !noNome && !naDescricao
  })
}

// Duas refeições seguidas no mesmo horário de comer ("FEBO às 12:30" e outro restaurante às 13:30, em 20/12): a segunda
// sai. Refeição = período Almoço/Jantar, nome de restaurante ou lugar que o mapa diz ser restaurante (`restaurantes`,
// vindos da conferência). Café, bar, sorveteria e mercado não contam: sobremesa ou um bar depois do jantar ficam.
// Lugar pedido pela pessoa e parada com ingresso nunca saem; o dia fica com pelo menos 2 paradas.
const NOME_DE_REFEICAO = /restaurant|ristorante|churrasc|pizzar|cantina|lanchonete|hamb[uú]rg|burger|sushi|buffet|rod[ií]zio|trattoria|osteria|brasserie|bisz?tr|steak|parrilla|peixaria|self[- ]?service|galeto|comedoria|\bgrill\b/i
const NOME_DE_BAR_OU_DOCE = /\bbar\b|\bpub\b|boteco|cervejaria|choperia|sorvet|gelat|doceria|confeitaria|caf[eé]\b|cafeteria|padaria|m[uú]sica ao vivo|show\b/i
export function tirarRefeicoesSeguidas(texto: string, protegidas: string[] = [], restaurantes: string[] = []): { texto: string; tiradas: string[] } {
  const noMapa = new Set(restaurantes.map(chaveDeNome))
  const guardadas = protegidas.map(chaveDeNome).filter(x => x.length >= 4)
  const tiradas: string[] = []
  let atual = texto
  for (let volta = 0; volta < 6; volta++) {
    const { linhas, paradas } = lerParadas(atual)
    const ehRefeicao = (p: Parada) => {
      const nome = limpa(p.nome)
      if (ehLogistica(nome)) return false
      if (/^(almo|jantar)/i.test(p.periodo) || /^(almo[cç]o|jantar)\b/i.test(nome)) return true
      if (NOME_DE_BAR_OU_DOCE.test(nome)) return false
      return NOME_DE_REFEICAO.test(nome) || noMapa.has(chaveDeNome(nome))
    }
    const pedida = (p: Parada) => { const n = chaveDeNome(p.nome); return guardadas.some(g => n.includes(g) || g.includes(n)) }
    const comIngresso = (p: Parada) => linhas.slice(p.inicio, p.fim).some(l => /^\s*🎫/.test(l))
    let alvo: Parada | null = null
    for (let i = 0; i < paradas.length - 1 && !alvo; i++) {
      const p = paradas[i], q = paradas[i + 1]
      if (q.dia !== p.dia) continue
      const a = minutos(p.hora), b = minutos(q.hora)
      if (a === null || b === null || b < a) continue
      // Mesmo horário de comer: menos de 2 h entre os dois começos, ou até 2h30 quando a segunda começa logo depois
      // de a primeira acabar ("almoço 12:30, ~1h30" e outro restaurante às 14:30)
      const fimDaPrimeira = a + (duracaoMin(linhas.slice(p.inicio, p.fim)) ?? 60)
      if (!(b - a < 120 || (b - a <= 150 && b - fimDaPrimeira <= 45))) continue
      if (!ehRefeicao(p) || !ehRefeicao(q) || comIngresso(p) || comIngresso(q)) continue
      if (pedida(p) && pedida(q)) continue
      if (paradas.filter(x => x.dia === p.dia && !ehLogistica(x.nome)).length <= 2) continue
      alvo = pedida(q) ? p : q
    }
    if (!alvo) break
    tiradas.push(`${alvo.nome.replace(/\*/g, '')} (${alvo.hora})`)
    atual = tirarBlocos(linhas, [alvo]).join('\n')
  }
  return { texto: atual, tiradas }
}
