import OpenAI from 'openai'

export const solTools: OpenAI.Chat.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'gerar_roteiro_de_viagem',
      description:
        'Gera um roteiro de viagem personalizado. Chame SOMENTE após coletar as 9 informações: nome, destino, cidade de origem, datas, horário de chegada, interesses/estilo, composição do grupo, hospedagem e horário de volta. EXCEÇÃO: quem JÁ ESTÁ no destino (ou chegou na véspera) não tem horário de chegada nem cidade de origem a informar: chame direto, sem perguntar isso. Tudo o que o cliente pediu para o roteiro na conversa (lugares, o que não quer, como se desloca) TEM de ir nos campos lugares_pedidos, nao_quer, como_se_desloca e outros_pedidos: o que não for passado aqui NÃO entra no roteiro.',
      parameters: {
        type: 'object',
        properties: {
          destino: {
            type: 'string',
            description: 'Cidade e país/estado do destino. No Brasil: "Cidade - UF" (ex: "João Pessoa - PB"). Fora do Brasil: "Cidade - País" com o nome do país por extenso (ex: "Lisboa - Portugal", "Paris - França", "Amsterdã - Países Baixos", "Nova York - Estados Unidos"). NUNCA use sigla de província, região ou estado de outro país ("NH", "NY", "CA") nem sigla de estado brasileiro para cidade de fora. Se o destino for um estado brasileiro inteiro, escreva só o nome dele ("Paraíba").',
          },
          data_chegada: {
            type: 'string',
            description: 'Data de chegada no formato YYYY-MM-DD',
          },
          data_saida: {
            type: 'string',
            description: 'Data de saída no formato YYYY-MM-DD',
          },
          horario_chegada: {
            type: 'string',
            description: 'Hora em que o passeio pode começar no primeiro dia, ex: "14:00". Quem chega de viagem: a hora da chegada. Quem JÁ ESTÁ no destino: a hora de agora (roteiro para hoje) ou "08:00" (roteiro que começa amanhã ou depois), SEM perguntar. Nunca "00:00".',
          },
          perfil_do_turista: {
            type: 'string',
            description: `Classificação interna do perfil do turista. DEVE incluir explicitamente o tipo de rota, grupo, estilo de orçamento e venues prioritários.

Exemplos obrigatórios por perfil:
- Negócios: "Turista de negócios, solo, agenda eficiente, foco em coworkings e hubs de negócios, networking, orçamento equilibrado"
- Inovação/Tech: "Turista de inovação, solo, foco em hubs de tecnologia, startups, parques tecnológicos (ex: PaqTcPB, UFCG), orçamento equilibrado"
- Praia: "Turista de lazer, casal, foco em praias e piscinas naturais, vida marítima, orçamento econômico"
- Gastronomia: "Turista gastronômico, família, foco em restaurantes locais, mercados, experiências culinárias, orçamento equilibrado"
- Cultura: "Turista cultural, solo, foco em museus, centros históricos, patrimônio, orçamento econômico"
- Aventura: "Turista de aventura, casal, foco em trilhas, esportes radicais, natureza, orçamento equilibrado"
- Lazer geral: "Turista de lazer, família com 2 crianças, foco em parques, praias calmas, atividades para crianças, orçamento equilibrado"
NUNCA escreva apenas "viajante econômico" sem especificar o tipo de experiência priorizada.`,
          },
          sozinho_ou_acompanhado: {
            type: 'string',
            description: 'Composição do grupo, do jeito que o cliente disse, com o número de pessoas. Ex: "solo", "casal", "2 adultos: com uma amiga", "4 adultos: grupo de amigos", "2 adultos: mãe e filha", "família com 2 adultos e 2 crianças". NUNCA escreva "casal" se ele não disse que é casal (namorado, namorada, marido, esposa): amigo, amiga, irmã, mãe, filho ou colega NÃO é casal. Vale o mesmo dentro de perfil_do_turista.',
          },
          nome_turista: {
            type: 'string',
            description: 'Você não vê o nome do cliente (o sistema guarda). Passe exatamente "{{nome}}" se ele já informou o nome, ou "não informado".',
          },
          hotel_hospedagem: {
            type: 'string',
            description: 'Hotel ou bairro onde o cliente vai ficar. Ex: "Hotel Tambaú", "Manaíra", "não informado"',
          },
          horario_volta: {
            type: 'string',
            description: 'Horário aproximado de partida no último dia. Ex: "08:00", "14:00", "20:00". Use "não informado" se o cliente não souber.',
          },
          cidade_origem: {
            type: 'string',
            description: 'Cidade de onde o cliente vai partir. Ex: "Recife - PE", "São Paulo - SP". Use "não informado" se não foi dito.',
          },
          transporte_volta: {
            type: 'string',
            enum: ['aviao', 'carro', 'onibus', 'carona', 'local', 'nao_informado'],
            description: 'Como o cliente volta no último dia: "aviao", "carro" (carro próprio ou alugado), "onibus", "carona" (carona combinada, de aplicativo de carona ou com conhecidos) ou "local" (mora ou já está na cidade, sem viagem de volta). Use "nao_informado" se ele não disse. NUNCA suponha avião. Se for natural, pergunte junto com o horário de volta.',
          },
          lugares_pedidos: {
            type: 'array',
            items: { type: 'string' },
            description: 'TODOS os lugares, bairros, passeios ou tipos de lugar que o cliente pediu para ter no roteiro, em qualquer mensagem desta conversa, inclusive os que VOCÊ sugeriu e ele aceitou ("monta com esses"). Um por item, com o nome do lugar. Ex.: ["Casa de Anne Frank", "Red Light District", "coffee shop", "Votivkirche"]. Lista vazia se ele não pediu nenhum lugar.',
          },
          nao_quer: {
            type: 'string',
            description: 'O que o cliente disse que NÃO quer no roteiro, com as palavras dele. Ex.: "shows e peças de teatro", "museus", "lugares caros", "nada de praia". Deixe vazio se ele não disse.',
          },
          como_se_desloca: {
            type: 'string',
            enum: ['transporte_publico', 'a_pe', 'carro', 'app_ou_taxi', 'nao_informado'],
            description: 'Como o cliente vai andar pela cidade, se ele disse: "transporte_publico" (ônibus, metrô, bonde, "deslocamento barato"), "a_pe", "carro" (próprio ou alugado), "app_ou_taxi" (Uber, 99, táxi, "estou sem carro"). Use "nao_informado" se ele não disse.',
          },
          outros_pedidos: {
            type: 'string',
            description: 'Outros pedidos do cliente para ESTE roteiro que não cabem nos outros campos, com as palavras dele, em uma frase. Ex.: "lugares instagramáveis", "quer começar às 9h e ficar na rua até 22h", "incluir a programação de Natal da cidade", "ritmo tranquilo, com criança pequena". Deixe vazio se não houver.',
          },
        },
        required: [
          'destino',
          'data_chegada',
          'data_saida',
          'horario_chegada',
          'perfil_do_turista',
          'sozinho_ou_acompanhado',
          'nome_turista',
          'hotel_hospedagem',
          'horario_volta',
          'cidade_origem',
        ],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_meus_creditos',
      description:
        'Consulta o saldo de créditos grátis e estatísticas de indicações do cliente. Use quando o cliente perguntar sobre créditos, roteiros grátis, indicações feitas ou quantas pessoas usaram o link dele.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'trocar_parada',
      description:
        'Troca UMA parada do roteiro do cliente por outra opção (só com a Guia ativa). Use quando ele pedir para trocar ou substituir uma parada, por exemplo "troca o museu de amanhã por praia" ou "não quero mais o restaurante X". Para INCLUIR um lugar que ele pediu ("adiciona o memorial X", "faltou a Casa de Anne Frank"), escolha a parada do roteiro que menos combina com o que ele quer e troque por esse lugar. Se ele pediu VÁRIAS mudanças na mesma mensagem, chame esta ferramenta uma vez para CADA mudança, todas de uma vez. Se não der para saber QUAL parada, pergunte antes de chamar. Não serve para tirar uma parada sem repor nem para mudar horários.',
      parameters: {
        type: 'object',
        properties: {
          parada: { type: 'string', description: 'Nome da parada a trocar, como aparece no roteiro do cliente' },
          dia: { type: 'integer', description: 'Número do dia no roteiro (1, 2, 3...), se der para saber pela conversa (hoje, amanhã)' },
          pedido: { type: 'string', description: 'O que o cliente quer no lugar, com as palavras dele (ex.: "praia", "algo coberto", "um lugar mais barato"). Se ele pediu um lugar pelo nome, escreva o nome ("Casa de Anne Frank"). Deixe vazio se ele não disse.' },
        },
        required: ['parada'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ativar_guia',
      description:
        'Envia o link para ativar a Sol Guia. Use quando o cliente pedir para ativar, quiser o acompanhamento em tempo real, perguntar sobre a Sol Guia ou quiser saber como ativar.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'reenviar_roteiro',
      description:
        'Reenvia o link interativo e o PDF do último roteiro JÁ GERADO do cliente. Use SOMENTE quando ele pedir o roteiro pronto de novo ("me manda o roteiro", "mostra meu último roteiro", "perdi o PDF", "cadê o link"). Não use para criar ou alterar roteiro.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pedir_foto_story',
      description:
        'Pede ao cliente uma foto para gerar uma imagem personalizada da viagem para compartilhar no Instagram/Stories. Use quando o cliente pedir explicitamente para gerar uma foto do Instagram, story, ou imagem da viagem.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'buscar_sugestao_confiavel',
      description:
        'Busca em tempo real (Google Search) por lugares/estabelecimentos reais e atualmente abertos perto do cliente. SEMPRE use em vez de responder de memória quando o cliente pedir recomendação de lugar específico em tempo real no modo Sol Guia (ex: "o que tem perto de mim agora", "onde jantar perto daqui", "farmácia aberta agora"). Use TAMBÉM quando ele perguntar o que fica perto da hospedagem ou do endereço dele, a distância ou o tempo a pé até um lugar ("qual a praia mais perto do nosso endereço?"), bares ou restaurantes com alguma característica ("bar com música ao vivo"), programação e eventos da cidade, e horários ou onde comprar passagem de trem, ônibus e ingresso: nada disso você sabe de memória. NÃO use para perguntas sobre o roteiro já planejado.',
      parameters: {
        type: 'object',
        properties: {
          pergunta: {
            type: 'string',
            description: 'O que o cliente pediu NESTA mensagem, com as palavras dele, sem acrescentar nada. NÃO inclua bairro, ponto de referência nem cidade que ele não disse (o sistema já sabe a posição do celular). NÃO inclua coordenadas. NÃO acrescente exigências de conversas antigas (coberto, por causa da chuva, barato, tipo de comida) se ele não pediu agora. Ex.: cliente diz "o que tem de bom perto de mim agora?" → "o que tem de bom perto de mim agora"; cliente diz "e pra jantar?" depois de falar de Tambaú → "onde jantar em Tambaú". Se a mensagem dele só faz sentido junto com a anterior ("sim, quero", "gostaria do link", "e os horários?"), escreva a pergunta COMPLETA com o assunto da conversa (ex.: "onde comprar passagem de trem de Viena para Bratislava").',
          },
        },
        required: ['pergunta'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'roteiro_personalizado',
      description:
        'Gera novo link de pagamento com número de dias específico. Use quando o cliente quiser mudar o número de dias — tanto ANTES de pagar (fase 4) quanto depois (fase 5).',
      parameters: {
        type: 'object',
        properties: {
          dias_roteiro: {
            type: 'number',
            description: 'Número de dias do roteiro: 1, 2, 3, 5, 7, 10 ou 15',
            enum: [1, 2, 3, 5, 7, 10, 15],
          },
        },
        required: ['dias_roteiro'],
      },
    },
  },
]

export interface GerarRoteirArgs {
  destino: string
  data_chegada: string
  data_saida: string
  horario_chegada: string
  perfil_do_turista: string
  sozinho_ou_acompanhado: string
  nome_turista: string
  hotel_hospedagem: string
  horario_volta: string
  cidade_origem: string
  transporte_volta?: string
  lugares_pedidos?: string[]
  nao_quer?: string
  como_se_desloca?: string
  outros_pedidos?: string
}

export interface RoteiroPersonalizadoArgs {
  dias_roteiro: number
}

export interface BuscarSugestaoArgs {
  pergunta: string
}
