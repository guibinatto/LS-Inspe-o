/* Comissões: sigilo e funcionamento sem a senha.
   - o painel não leva recebimento nem comissão em claro (só CFG.comissaoCifra, cifrado);
   - a aba fechada não mostra valor nenhum; nunca entra nos relatórios prontos;
   - o relatório não depende de a senha existir (sem chave, a aba pede para criar).
   Uso: LANG=C.UTF-8 node testes/comissoes.js <painel.html> */
const { chromium } = require('playwright'), path = require('path'), fs = require('fs');
(async () => {
  const arq = path.resolve(process.argv[2]), html = fs.readFileSync(arq, 'utf8'), ok = [], t = (c, m) => ok.push([!!c, m]);
  const cfg = JSON.parse((html.match(/<script id="seed-config"[^>]*>([\s\S]*?)<\/script>/) || [, '{}'])[1] || '{}');
  const X = cfg.comissaoCifra;
  t(!X || (X.k && X.iv && X.c && Object.keys(X).every(k => ['v', 'em', 'k', 'iv', 'c'].includes(k))), 'comissões só cifradas na configuração' + (X ? ` (${X.c.length} caracteres)` : ' (ainda sem dados)'));
  t(!/"nValPago"|"cNumDocFiscal"|"dDtPagamento"|"comissaoAberta"/.test(html), 'nenhum recebimento do Omie em claro na página');
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1400, height: 900 } }), erros = [];
  p.on('pageerror', e => erros.push(e.message));
  await p.goto('file://' + arq); await p.waitForFunction(() => typeof F !== 'undefined' && F.todas, null, { timeout: 60000 });
  const r = await p.evaluate(async () => {
    const o = []; irTela('comissoes'); await new Promise(r => setTimeout(r, 80));
    const txt = document.getElementById('tela').innerText;
    o.push([!COM.dados && !/R\$\s?\d/.test(txt), 'aba fechada não mostra valores']);
    o.push([!TELAS_REL().some(x => x.id === 'comissoes'), 'aba fora dos relatórios prontos e da apresentação']);
    return o; });
  r.forEach(x => ok.push(x));
  ok.forEach(([c, m]) => console.log((c ? '✓ ' : '✗ ') + m));
  console.log(`${ok.filter(x => x[0]).length}/${ok.length} verificações`);
  console.log('ERROS JS: ' + (erros.length ? erros.join(' | ') : 'nenhum'));
  await b.close(); process.exit(ok.every(x => x[0]) && !erros.length ? 0 : 1);
})();
