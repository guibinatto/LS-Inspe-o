/* Bloco "Propostas por empresa" (tela Propostas e conversão): soma bate com o recorte, drill abre, "ver todas" e celular.
   Uso: LANG=C.UTF-8 node testes/propostas-empresa.js <painel.html> */
const { chromium } = require('playwright'), path = require('path');
(async () => {
  const arq = 'file://' + path.resolve(process.argv[2]);
  const b = await chromium.launch(), ok = [], t = (c, m) => ok.push([!!c, m]), erros = [];
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } }); p.on('pageerror', e => erros.push(e.message));
  await p.goto(arq); await p.waitForFunction(() => typeof F !== 'undefined' && F.todas, null, { timeout: 60000 });
  const r = await p.evaluate(() => { irTela('propostas'); const P = propostasRecorte(false, true), L = propEmpresaDados(P), s = f => L.reduce((a, x) => a + f(x), 0);
    return { n: P.length, sn: s(x => x.n), t: Math.round(P.reduce((a, x) => a + x.val, 0)), st: Math.round(s(x => x.t)), emp: L.length,
      coer: L.every(x => x.g.length + x.pe.length + x.ab.length <= x.n), ord: L.every((x, i) => !i || L[i - 1].n >= x.n),
      linhas: document.querySelectorAll('.pem tbody tr').length }; });
  t(r.emp > 0 && r.sn === r.n, `soma das empresas = propostas do recorte (${r.sn} = ${r.n})`);
  t(r.st === r.t, 'soma em R$ bate com o recorte');
  t(r.coer, 'ganhas + perdidas + em aberto ≤ propostas em cada empresa');
  t(r.ord, 'ordenado por quantidade');
  t(r.linhas === Math.min(20, r.emp), `mostra as 20 primeiras (${r.linhas})`);
  await p.evaluate(() => document.querySelector('.pem .pem-a').click());
  t(await p.evaluate(() => document.querySelector('#dr-p-emp').innerText.length > 20), 'clique abre as propostas da empresa');
  await p.evaluate(() => pemSet('p-emp', 'todas', true));
  t(await p.evaluate(() => document.querySelectorAll('.pem tbody tr').length) === r.emp, 'ver todas mostra todas as empresas');
  await p.evaluate(() => { pemSet('p-emp', 'todas', false); pemSet('p-emp', 'ord', 't'); });
  t(await p.evaluate(() => { const L = propEmpresaDados(propostasRecorte(false, true)); return L.every((x, i) => !i || L[i - 1].t >= x.t); }), 'ordenar por valor');
  /* clicar no nome filtra o painel inteiro por aquele cliente (etiqueta no topo) */
  const fc = await p.evaluate(async () => { pemSet('p-emp', 'ord', 'n'); const a = document.querySelector('.pem .pem-n'), nome = a.textContent; a.click();
    await new Promise(r => setTimeout(r, 400)); const P = propostasRecorte(false, true);
    const r = { nome, n: P.length, um: new Set(P.map(p => p.cli)).size === 1, neg: F.neg.every(n => n.cli === nome || norm(n.cli) === norm(nome)), chip: /Cliente/.test(document.getElementById('filtros').innerText) };
    limparDims(); await new Promise(r => setTimeout(r, 300)); r.volta = propostasRecorte(false, true).length; return r; });
  t(fc.um && fc.neg && fc.chip, `clicar no nome filtra o painel por ${fc.nome} (${fc.n} propostas) e mostra a etiqueta`);
  t(fc.volta === r.n, 'limpar o filtro volta ao recorte inteiro');
  /* consulta detalhada: buscar um cliente mostra a mesma tabela só com as propostas dele */
  const q = await p.evaluate(async () => { irTela('busca'); await new Promise(r => setTimeout(r, 300));
    const a0 = EST.ano; setAno('Tudo'); /* a consulta usa o período todo */
    const L = propEmpresaDados(propostasRecorte(false, true)), alvo = L.find(x => x.n >= 2) || L[0]; setAno(a0);
    pqEnt('cli', alvo.v[0].nCli, alvo.k); await new Promise(r => setTimeout(r, 300));
    const linhas = [...document.querySelectorAll('#pq-res .pem tbody tr')];
    return { n: alvo.n, linhas: linhas.length, txt: linhas[0] ? linhas[0].innerText : '' }; });
  t(q.linhas >= 1 && new RegExp('\\b' + q.n + '\\b').test(q.txt), `consulta por cliente mostra a tabela com as propostas dele (${q.n})`);
  const m = await b.newPage({ viewport: { width: 390, height: 844 } }); m.on('pageerror', e => erros.push(e.message));
  await m.goto(arq); await m.waitForFunction(() => typeof F !== 'undefined' && F.todas, null, { timeout: 60000 });
  await m.evaluate(() => irTela('propostas')); await m.waitForTimeout(400);
  t(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'celular: sem rolagem lateral');
  ok.forEach(([c, x]) => console.log((c ? '✓ ' : '✗ ') + x));
  console.log(`${ok.filter(x => x[0]).length}/${ok.length} verificações`);
  console.log('ERROS JS: ' + (erros.length ? erros.join(' | ') : 'nenhum'));
  await b.close(); process.exit(ok.every(x => x[0]) && !erros.length ? 0 : 1);
})();
