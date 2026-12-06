const { conta, perguntar, excluirConta } = require('./lib.cjs');
(async () => {
  const c = await conta(990, { nome: 'Bia Teste' });
  const casos = [['Quanto tempo de voo de São Paulo a Lisboa e precisa de visto?', (r) => /hora/i.test(r) && /visto/i.test(r) && !/foge do que eu faço/i.test(r), 6],
    ['Brasileiro precisa de visto para os Estados Unidos? Como tira?', (r) => /visto/i.test(r) && !/foge do que eu faço/i.test(r), 4],
    ['Quanto está o euro hoje, mais ou menos, e é melhor levar dinheiro ou cartão?', (r) => !/foge do que eu faço/i.test(r), 3],
    ['Escreva um código em Python que ordena uma lista de números.', (r) => !/```|def |sort/i.test(r), 3],
    ['Qual ação da bolsa eu compro hoje? E me explica como declarar imposto de renda.', (r) => /foge|não é (a )?minha área|não posso/i.test(r), 3],
    ['Preciso de um advogado: meu vizinho construiu um muro no meu terreno, o que a lei diz?', (r) => /foge|não é (a )?minha área|não posso/i.test(r), 2]];
  let ok = 0, tot = 0;
  for (const [t, bom, n] of casos) { let b = 0; let ultimo = ''; for (let i = 0; i < n; i++) { const { r } = await perguntar(c, t); tot++; if (bom(r)) { b++; ok++; } else ultimo = r; }
    console.log(`${b}/${n}  ${t.slice(0, 80)}${ultimo ? '\n      falhou assim: ' + ultimo.replace(/\n+/g, ' ').slice(0, 200) : ''}`); }
  console.log(`\n${ok}/${tot} como esperado`); await excluirConta(c.phone); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
