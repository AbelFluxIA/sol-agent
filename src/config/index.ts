// src/config/index.ts
import 'dotenv/config'

function required(key: string): string {
  const value = process.env[key]
  if (!value) throw new Error(`❌ Variável de ambiente obrigatória não definida: ${key}`)
  return value
}

export const config = {
  port: Number(process.env.PORT) || 3000,

  // TEMPORÁRIO — pra demonstração/teste sem cobrar. Libera roteiro e Sol Guia sem pagamento real.
  // DESLIGAR (remover DEMO_FREE_MODE do .env ou setar =false) assim que a demo terminar.
  demoFreeMode: process.env.DEMO_FREE_MODE === 'true',

  // V2 para todo mundo (decisão do Abel em 19/12/2026): diário, criadores, importar de vídeo ou link e câmera direta
  // deixam de ser só da equipe. Desligado (ou ausente), a V2 volta a aparecer só para a equipe com os recursos desbloqueados.
  v2ParaTodos: process.env.V2_PARA_TODOS === 'true',

  openai: {
    apiKey: required('OPENAI_API_KEY'),
    model: process.env.OPENAI_MODEL || 'gpt-5.4-mini',
    // Modelos "reasoning" (ex: gpt-5.6-luna) exigem esse parâmetro quando usados com function tools
    // no endpoint /v1/chat/completions — deixar undefined em modelos que não o suportam (ex: gpt-4.1-mini)
    reasoningEffort: process.env.OPENAI_REASONING_EFFORT || undefined,
  },

  // Meta WhatsApp Business API (API oficial)
  meta: {
    accessToken: required('META_ACCESS_TOKEN'),       // Token permanente gerado no Meta for Developers
    phoneNumberId: required('META_PHONE_NUMBER_ID'),  // ID do número no painel Meta
    verifyToken: required('META_VERIFY_TOKEN'),       // token que você inventa para verificar webhook
    appSecret: process.env.META_APP_SECRET || '',     // App Secret do app Meta: confere a assinatura dos webhooks
  },

  // Sessão do app (JWT). Sem valor fixo de reserva: faltando, o servidor não sobe.
  jwtSecret: required('JWT_SECRET'),

  // Segredo das rotas internas (/internal/*, /test/*). Vazio = rotas desligadas.
  adminSecret: process.env.ZYNK_ADMIN_SECRET || '',

  // Telefones (só dígitos) que veem a tela de administração do app e liberam recursos para testes
  adminPhones: (process.env.ADMIN_PHONES || '').split(',').map(v => v.replace(/\D/g, '')).filter(Boolean),

  // Conta do revisor das lojas (Apple/Google): número e código fixos, sem WhatsApp.
  // Só existe quando as duas variáveis estão definidas.
  // loginPhone/loginCode: o par que o revisor digita (decisão D-368). É só uma porta de entrada para a conta
  // interna acima: nenhuma conta nem mensagem de WhatsApp existe para esse número.
  revisor: {
    phone: (process.env.REVISOR_PHONE || '').replace(/\D/g, ''),
    code: process.env.REVISOR_CODE || '',
    loginPhone: (process.env.REVISOR_LOGIN_PHONE || '').replace(/\D/g, ''),
    loginCode: process.env.REVISOR_LOGIN_CODE || '',
  },

  // Estimativa de gasto por dia do roteiro: faixa do carro de aplicativo, em reais.
  // Não existe tabela oficial (o preço muda por cidade, horário e demanda). O ponto de partida é a média de
  // mercado de ~R$ 3,3 por km (levantamento Data Gaudium citado na imprensa); a faixa vai de ~25% abaixo a ~35% acima.
  estimativa: {
    appKmMin: Number(process.env.ESTIMATIVA_APP_KM_MIN) || 2.5,
    appKmMax: Number(process.env.ESTIMATIVA_APP_KM_MAX) || 4.5,
    appMinimaMin: Number(process.env.ESTIMATIVA_APP_MINIMA_MIN) || 8,
    appMinimaMax: Number(process.env.ESTIMATIVA_APP_MINIMA_MAX) || 14,
  },

  // Google Gemini (para gerar roteiros — usa API do Google AI Studio)
  google: {
    apiKey: required('GOOGLE_API_KEY'),
    model: process.env.GOOGLE_MODEL || 'gemini-2.5-flash',
  },

  // Fotos dos locais do roteiro (Google Places API New). Sem chave, fica desligado.
  // Teto de fotos cobradas por dia (US$ 7 a cada 1.000 depois das 1.000 grátis do mês).
  googlePlaces: {
    apiKey: process.env.GOOGLE_PLACES_KEY || '',
    fotosPorDia: Number(process.env.GOOGLE_PLACES_FOTOS_DIA ?? 150),
    fotosPorPessoaDia: Number(process.env.GOOGLE_PLACES_FOTOS_PESSOA_DIA ?? 60),
    // Conferência dos lugares do roteiro e "aberto agora" no app (cada consulta é cobrada pelo Google)
    conferenciasPorDia: Number(process.env.GOOGLE_PLACES_CONFERENCIAS_DIA ?? 800),
    infoPorPessoaDia: Number(process.env.GOOGLE_PLACES_INFO_PESSOA_DIA ?? 80),
  },

  supabase: {
    url: required('SUPABASE_URL'),
    anonKey: required('SUPABASE_ANON_KEY'),
    serviceKey: required('SUPABASE_SERVICE_KEY'),
  },

  abacatePay: {
    token: required('ABACATEPAY_TOKEN'),
    webhookSecret: process.env.ABACATEPAY_WEBHOOK_SECRET || '',
  },

  // Parâmetros de negócio (Regras Vigentes do app, seção Parâmetros). Mudam por
  // variável de ambiente, sem nova versão do app; o app só mostra.
  regras: {
    roteirosGratisSemana: Number(process.env.FREE_ROTEIROS_PER_WEEK ?? 2),
    diaRoteiroPreco: Number(process.env.ROTEIRO_DAY_PRICE_BRL ?? 4.9),
    maxDiasSemGuia: Number(process.env.ROTEIRO_MAX_DAYS ?? 5), // RA-ROT-24; dias além do grátis são pagos (RA-ROT-02)
    // Cota da Guia (RA-ROT-03, D-665): até 31/12/2026, 30 por semana; de 01/01/2027 em diante, 7 por semana e 30 por mês.
    // O valor muda sozinho na data (GUIA_COTA_NOVA_DESDE), para o app, para a Sol e para a cobrança ao mesmo tempo.
    guiaCotaNovaDesde: process.env.GUIA_COTA_NOVA_DESDE || '2027-01-01',
    guiaRoteirosSemanaAntiga: Number(process.env.GUIA_ROTEIROS_PER_WEEK_ANTIGA ?? 30),
    guiaRoteirosSemanaNova: Number(process.env.GUIA_ROTEIROS_PER_WEEK ?? 7),
    guiaRoteirosMes: Number(process.env.GUIA_ROTEIROS_PER_MONTH ?? 30),
    get guiaRoteirosSemana(): number {
      const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
      return hoje >= this.guiaCotaNovaDesde ? this.guiaRoteirosSemanaNova : this.guiaRoteirosSemanaAntiga
    },
    maxDiasComGuia: Number(process.env.GUIA_ROTEIRO_MAX_DAYS ?? 7),
    guiaPrecoDia: Number(process.env.SOL_GUIA_PRICE_PER_DAY_BRL ?? 9.9),
    guiaPrecoMes: Number(process.env.GUIA_MONTH_PRICE_BRL ?? 29.9),
    chatMensagensDia: Number(process.env.SOL_CHAT_FREE_MESSAGES_PER_DAY ?? 30), // 0 desliga
    guiaMensagensDia: Number(process.env.GUIA_MAX_MESSAGES_PER_DAY ?? 100),
    tradutorMensagensDia: Number(process.env.TRANSLATE_MAX_MESSAGES_PER_DAY ?? 50),
  },

  // Conversa por voz em tempo real (V2 · VOZ, Gemini Live; RA-VOZ-11, D-510). Quem usa: "equipe" (ADMIN_PHONES),
  // "todos" ou "nao". Tempo: sem a Guia, 2 minutos por mês (D-555); com a Guia, uso justo por dia (D-490).
  voz: {
    ligadaPara: (process.env.VOZ_LIGADA || 'equipe') as 'equipe' | 'todos' | 'nao',
    modelo: process.env.VOZ_MODELO || 'gemini-live-1',
    nomeDaVoz: process.env.VOZ_NOME_DA_VOZ || 'Kore',
    gratisMinMes: Number(process.env.VOZ_GRATIS_MIN_MES ?? 2),
    guiaMinDia: Number(process.env.VOZ_GUIA_MIN_DIA ?? 30),
    sessaoMaxMin: Number(process.env.VOZ_SESSAO_MAX_MIN ?? 10),
  },

  // Endereço público do app/painel (links de roteiro, mural e conta enviados ao cliente)
  appPublicUrl: (process.env.APP_PUBLIC_URL || 'https://painel.tripsol.com.br').replace(/\/+$/, ''),

  // Número do WhatsApp da Sol (formato internacional sem +, ex: 5583999999999)
  whatsappNumber: process.env.WHATSAPP_NUMBER || '',

  // Links de pagamento por número de dias
  zynk: {
    webhookUrl: process.env.ZYNK_WEBHOOK_URL || '',
    phoneNumberId: process.env.META_PHONE_NUMBER_ID || '',
  },

  // Link de pagamento para Sol Guia (R$29,90)
  companionPaymentLink: process.env.COMPANION_PAYMENT_LINK || '',

  paymentLinks: {
    1:  process.env.PAYMENT_LINK_1  || '',
    2:  process.env.PAYMENT_LINK_2  || '',
    3:  process.env.PAYMENT_LINK_3  || '',
    5:  process.env.PAYMENT_LINK_5  || '',
    7:  process.env.PAYMENT_LINK_7  || '',
    10: process.env.PAYMENT_LINK_10 || '',
    15: process.env.PAYMENT_LINK_15 || '',
  } as Record<number, string>,
}
