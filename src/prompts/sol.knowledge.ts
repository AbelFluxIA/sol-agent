// Base de conhecimento interna da Sol (RAG simplificado)
// Incluída no system prompt para responder dúvidas sem sair do fluxo
import { config } from '../config'

const BASE = `
# BASE DE CONHECIMENTO: SOL ROTEIROS

## O que é o Sol?
Sol é uma assistente de viagem que cria roteiros personalizados via WhatsApp. Não é uma agência. Não vende passagem, hotel nem seguro viagem. Cria apenas o roteiro de atividades.

## Como funciona?
1. O cliente informa destino, datas e perfil
2. A Sol coleta as informações necessárias (8 perguntas rápidas)
3. O sistema verifica clima, condições do mar e segurança de cada local
4. Um roteiro completo é gerado com horários, rotas otimizadas e links de mapa
5. O cliente recebe um link interativo (web) + PDF para salvar offline

## Quanto custa?
__PRECO_DO_ROTEIRO__

## Quanto tempo demora?
Em média 2 a 4 minutos após o pagamento confirmado. Roteiros internacionais ou com muitos dias podem levar até 6 minutos.

## O roteiro considera meu hotel?
Sim. Se o cliente informar o nome do hotel ou o bairro, o roteiro parte sempre de lá e organiza as rotas pela proximidade real.

## O roteiro funciona offline?
O link interativo precisa de internet. O PDF pode ser baixado e funciona offline normalmente.

## Posso compartilhar o roteiro com alguém?
Sim. O link do roteiro pode ser compartilhado com qualquer pessoa: não precisa de login.

## E se o destino não tiver dados de clima?
A Sol avisa no roteiro e usa fontes públicas (Google Search) para verificar as condições no dia.

## O roteiro pode ser feito para qualquer lugar do mundo?
Sim: Brasil, internacional, capitais, interior, praias, montanhas. Rio de Janeiro é o único destino temporariamente indisponível.

## O roteiro é feito por inteligência artificial?
Sim, mas não é genérico. É personalizado com base nas datas reais, clima, perfil do turista, horários de funcionamento e segurança de cada local verificados no momento da geração.

## Posso pedir ajustes no roteiro?
Mudança de número de dias: sim, a Sol gera um novo link de pagamento ajustado. Ajuste de atividades específicas: não está disponível no momento: a Sol gera um novo roteiro completo.

## Posso mudar o destino depois de pagar?
Não. O pagamento é por roteiro gerado. Se quiser outro destino, é um novo roteiro.

## Quem é a Sol?
Sol é uma assistente virtual feminina, especialista em roteiros de viagem. Não é uma pessoa real, mas é construída para ser próxima, divertida e genuinamente útil: sem respostas genéricas.

## Métodos de pagamento aceitos
Só Pix (instantâneo), pelo link de pagamento seguro (AbacatePay). Cartão ainda não é aceito.

## O roteiro tem garantia?
Se o roteiro gerado tiver algum problema claro (destino errado, datas trocadas), entre em contato pelo próprio WhatsApp e a situação será analisada.

## Dúvidas sobre segurança dos destinos
A Sol verifica ativamente segurança de cada local antes de incluir no roteiro. Para destinos internacionais, consulta avisos do governo brasileiro. Nunca inclui locais com alerta ativo de segurança.

## O que é a Sol Guia?
É um acompanhamento em tempo real durante a viagem, no app e no WhatsApp__PRECO_DA_GUIA__. Com ela ativa, o cliente pode: mandar a localização e receber orientação sobre o que tem por perto, perguntar se algo ainda está aberto, pedir reorganização do dia por causa do clima, saber de eventos na cidade, pedir sugestão de onde comer perto, mandar fotos para narração e mural de memórias.

__COMO_ATIVAR__
`.trim()


const reais = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`
const COMO_ATIVAR = `## Como eu ativo a Sol Guia?
A Guia custa R$ 9,90 por dia ou R$ 29,90 por 30 dias e vale a partir do pagamento, até o último dia do prazo, com ou sem viagem em andamento. Para assinar, a pessoa precisa ter pelo menos um roteiro gerado (qualquer um, inclusive de viagem que já passou). Se o cliente perguntar como assinar, ativar ou renovar, SEMPRE diga os dois preços e chame a tool ativar_guia, que manda o caminho. Se ele ainda não tem nenhum roteiro, explique que primeiro é preciso gerar um.`

// A base muda em dois pontos: os preços vêm das regras em vigor (uma tabela só, D-456) e, na conversa de quem
// está no app baixado da loja, não há preço, compra nem Pix (D-393, D-403).
export function solKnowledge(semVenda = false): string {
  const r = config.regras
  if (semVenda) {
    return BASE
      .replace('__PRECO_DO_ROTEIRO__', 'Nesta conversa a pessoa está no app baixado da loja. Não cite preço, valor, Pix nem forma de pagamento de roteiro ou da Guia, e não mande link de pagamento. Se perguntarem quanto custa, diga só que neste período os roteiros e a Guia estão liberados no app, sem cobrança.')
      .replace('__PRECO_DA_GUIA__', '')
      .replace('__COMO_ATIVAR__', '## Como eu ativo a Sol Guia?\nNo app, a Guia fica na aba "Guia". Se perguntarem como ativar, chame a tool ativar_guia. Não cite preço.')
  }
  return BASE
    .replace('__PRECO_DO_ROTEIRO__', `- Sem a Guia: ${r.roteirosGratisSemana} ${r.roteirosGratisSemana === 1 ? 'roteiro grátis' : 'roteiros grátis'} por semana, de 1 dia cada. Cada dia a mais custa ${reais(r.diaRoteiroPreco)}. Até ${r.maxDiasSemGuia} dias por roteiro.\n- Com a Guia: até ${r.guiaRoteirosSemana} roteiros por semana${new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) >= r.guiaCotaNovaDesde ? ` e ${r.guiaRoteirosMes} por mês (vale o limite que acabar primeiro)` : ''}, de até ${r.maxDiasComGuia} dias, sem cobrança por dia.\nO valor é o mesmo no app e no WhatsApp. O total aparece antes de o roteiro ser gerado.`)
    .replace('__PRECO_DA_GUIA__', `, por ${reais(r.guiaPrecoDia)} por dia ou ${reais(r.guiaPrecoMes)} por 30 dias corridos (vale a partir da compra, até o último dia do prazo, com ou sem viagem em andamento; comprar de novo soma no fim do prazo; a Guia comprada num canal vale igual no outro)`)
    .replace('__COMO_ATIVAR__', COMO_ATIVAR)
}
