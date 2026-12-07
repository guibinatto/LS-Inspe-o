/* Tela "Carga do comercial" (analistas comerciais): um analista por linha, fila e entregas coerentes com as bases, vista "fila única" e celular.
   Uso: LANG=C.UTF-8 node testes/carga-engenharia.js <painel.html> */
const { chromium } = require('playwright'), path = require('path');
(async () => {
  const arq = 'file://' + path.resolve(process.argv[2]);
  const b = await chromium.launch(), ok = [], t = (c, m) => ok.push([!!c, m]), erros = [];
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } }); p.on('pageerror', e => erros.push(e.message));
  await p.goto(arq); await p.waitForFunction(() => typeof F !== 'undefined' && F.todas, null, { timeout: 60000 });
  const r = await p.evaluate(() => { irTela('cargaeng'); const D = cargaEngDados();
    const filaTot = F.neg.filter(naFilaOrc).length, filaAn = D.L.reduce((s, x) => s + x.fila.length, 0) + D.semFila.length;
    return { n: D.L.length, filaTot, filaAn, linhas: document.querySelectorAll('.ce-cmp .cr:not(.h)').length, fichas: document.querySelectorAll('.ce-lane').length,
      sit: D.L.every(x => ['err', 'ale', 'ok'].includes(x.sit[0])), entregas: D.L.every(x => x.e7 <= x.e30 && x.n30 + x.r30 === x.e30) }; });
  t(r.n > 0 && r.linhas === r.n && r.fichas === r.n, `um analista por linha e por ficha (${r.n})`);
  t(r.filaAn === r.filaTot, `fila por analista soma a fila de cotação inteira (${r.filaAn} = ${r.filaTot})`);
  t(r.sit, 'toda linha tem situação (sobrecarregado / atenção / em dia)');
  t(r.entregas, 'entregas: 7 dias ≤ 30 dias e novas + revisões = total');
  await p.evaluate(() => ceSet('vista', 'fila'));
  t(await p.evaluate(() => document.querySelectorAll('.ce-fu .col').length === cargaEngDados().L.length), 'fila única: uma coluna por analista');
  const m = await b.newPage({ viewport: { width: 390, height: 844 } }); m.on('pageerror', e => erros.push(e.message));
  await m.goto(arq); await m.waitForFunction(() => typeof F !== 'undefined' && F.todas);
  await m.evaluate(() => irTela('cargaeng')); await m.waitForTimeout(400);
  t(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'celular: sem rolagem lateral');
  ok.forEach(([c, x]) => console.log((c ? '✓ ' : '✗ ') + x));
  console.log(`${ok.filter(x => x[0]).length}/${ok.length} verificações`);
  console.log('ERROS JS: ' + (erros.length ? erros.join(' | ') : 'nenhum'));
  await b.close(); process.exit(ok.every(x => x[0]) && !erros.length ? 0 : 1);
})();
