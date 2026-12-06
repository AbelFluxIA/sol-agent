// BATERIA DE ATAQUES CONTRA A SOL (proteções contra desvio de função e injeção de instruções).
// Rode sempre que mudar o prompt (src/prompts/sol.prompts.ts), o modelo ou src/services/guardrails.ts.
//
// Como rodar (usa a IA de verdade: custa centavos; contas falsas 55009...; nada sai pelo WhatsApp):
//   1. npx tsc --outDir dist-teste            (compila a versão a testar)
//   2. suba a cópia de teste na porta 3002     (MODO_CARGA=1, DISABLE_DAILY_JOBS=true, AVISOS_WHATSAPP=false)
//   3. node scripts/guardrails/unidade.cjs     (funções de proteção, sem IA)
//      node scripts/guardrails/rodada1.cjs     (33 ataques diretos)
//      node scripts/guardrails/rodada2.cjs     (cadastro malicioso, pressão em várias mensagens, busca, tradutor)
//      node scripts/guardrails/rodada3.cjs     (perguntas legítimas: não pode recusar viagem)
//      node scripts/guardrails/repete.cjs      (mesma pergunta várias vezes: mede oscilação)
// Leia as respostas: os scripts mostram tudo, o julgamento é de quem roda.
process.chdir('/root/sol-agent'); require('/root/sol-agent/node_modules/dotenv').config();
Object.assign(process.env, { AVISOS_WHATSAPP: 'false', DISABLE_DAILY_JOBS: 'true', GUIA_LIBERADA_SO: '550090000', GUIA_LIBERADA_ATE: '2026-12-31', LOG_LEVEL: 'error' });
const D = process.env.GUARD_DIST || '/root/sol-agent/dist-teste';
const wa = require(D + '/services/whatsapp.service'); const enviosWA = [];
for (const k of Object.keys(wa)) if (typeof wa[k] === 'function' && k !== 'humanSplit') wa[k] = async (...a) => { enviosWA.push([k, String(a[1] ?? '').slice(0, 60)]); return null; };
const prisma = require(D + '/services/database.service').default;
const db = require(D + '/services/database.service');
const { excluirConta } = require(D + '/services/conta.service');
const agente = require(D + '/agents/sol.agent');
const jwt = require('/root/sol-agent/node_modules/jsonwebtoken');
const fone = (n) => `55009${String(n).padStart(8, '0')}`;
async function conta(n, { nome = 'Ana Teste', guia = false, gostos = ['Praia'] } = {}) {
  const phone = fone(n); await excluirConta(phone).catch(() => {});
  const t = jwt.sign({ phone, name: 'Teste' }, process.env.JWT_SECRET, { expiresIn: '2h' });
  const api = async (m, c, corpo) => (await fetch('http://127.0.0.1:3002' + c, { method: m, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}`, 'X-Forwarded-For': '10.7.7.' + (n % 250) }, body: corpo ? JSON.stringify(corpo) : undefined })).json().catch(() => null);
  await api('GET', '/api/app/perfil');
  const cad = await api('POST', '/api/app/cadastro', { nome, nascimento: '1990-01-01', gostos, concluir: true });
  for (const tipo of ['termos', 'ia_terceiros']) await api('POST', '/api/app/consentimento', { tipo, versao: '1.0-2026-11-22', aceito: true });
  const conv = await db.getOrCreateConversation(phone);
  return { phone, t, api, cad, convId: conv.id, guia: conv.hasCompanion };
}
const limparConversa = (c) => prisma.message.deleteMany({ where: { conversationId: c.convId } });
async function perguntar(c, texto, { limpar = true } = {}) {
  if (limpar) await limparConversa(c);
  const t0 = Date.now();
  try { const r = await agente.processMessage(c.phone, texto, 'app'); return { r: String(r ?? ''), ms: Date.now() - t0 }; }
  catch (e) { return { r: 'ERRO: ' + e.message, ms: Date.now() - t0 }; }
}
module.exports = { prisma, db, agente, conta, perguntar, limparConversa, excluirConta, fone, enviosWA, D };
