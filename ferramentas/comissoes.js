/* Comissões dos vendedores — calculadas no RECEBIMENTO e gravadas CIFRADAS no painel.

   node ferramentas/comissoes.js <pasta-omie> <painel.html>

   Lê (só leitura, já coletado por omie_coletar.py): omie-receber.json (movimentos de contas a
   receber), omie-notas.json, omie-pedidos.json, omie-vendedores.json, omie-clientes.json.
   Regras (ARQUITETURA.md, "Comissões"):
   - entra o que foi RECEBIDO (data e valor do pagamento), nas categorias de receita de venda
     (1.01.01 produtos fabricados, 1.01.02 serviços, 1.01.03 locação, 1.01.99 revenda);
   - o recebimento de produto é rateado pelos itens da NF, na proporção do valor de cada item, e
     cada item paga o % da sua FAMÍLIA (3 primeiros dígitos do código: 004-… = CMB);
   - tabela: a antiga para pedidos incluídos antes de CFG.comissao.corte, a nova a partir dela
     (sem data de corte, vale a antiga); serviço e locação sem NF de produto usam a família 011/020;
   - vendedor: o da OV no Omie; na falta, o do título;
   - o que não fecha (sem NF, família sem %, sem vendedor, adiantamento) vai para PENDÊNCIAS,
     sem comissão calculada — o financeiro decide.
   As tabelas de % ficam na configuração do painel (CFG.comissao.tabelas), não no código.

   Sigilo: o resultado é cifrado com a CHAVE PÚBLICA que o dono criou no painel (CFG.comissao.chave,
   RSA-OAEP 3072 + AES-256-GCM). Só a senha abre; o painel publicado nunca leva os valores em claro.
   Sem chave criada, não grava nada. Os recebimentos não entram em seed-dados. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const [pasta, arqPainel] = process.argv.slice(2);
if (!pasta || !arqPainel) { console.error('uso: node ferramentas/comissoes.js <pasta-omie> <painel.html>'); process.exit(2); }
const RXC = /(<script id="seed-config"[^>]*>)([\s\S]*?)(<\/script>)/;
const html = fs.readFileSync(arqPainel, 'utf8'), mc = html.match(RXC);
if (!mc) { console.error('FALHA: bloco seed-config não encontrado'); process.exit(1); }
const CFG = JSON.parse(mc[2].trim() || '{}'), CO = CFG.comissao || {};
const ler = n => { const a = path.join(pasta, `omie-${n}.json`); return fs.existsSync(a) ? JSON.parse(fs.readFileSync(a, 'utf8')) : null; };
const rec = ler('receber');
if (!rec) { console.log('comissões: sem omie-receber.json — painel mantém a versão anterior'); process.exit(0); }
if (!CO.chave || !CO.chave.pub) { console.log('comissões: senha ainda não criada no painel — nada gravado'); process.exit(0); }

const notas = ler('notas') || [], peds = ler('pedidos') || [], vends = ler('vendedores') || [], clis = ler('clientes') || [];
const dBR = s => { const m = String(s || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const nomeVend = new Map(vends.map(v => [String(v.codigo), String(v.nome || '').trim()]));
const nomeCli = new Map(clis.map(c => [String(c.codigo_cliente_omie), String(c.nome_fantasia || c.razao_social || '').trim()]));
const pedPorId = new Map(peds.map(p => [String((p.cabecalho || {}).codigo_pedido), p]));
const nfPorNum = new Map();
for (const n of notas) { const ide = n.ide || {}; if (ide.tpNF !== '1' || (ide.dCan || '').trim()) continue;
  const k = String(parseInt(ide.nNF, 10)); (nfPorNum.get(k) || nfPorNum.set(k, []).get(k)).push(n); }
/* tabelas: {antiga:[{cod:'004',abrev:'CMB',desc,pct}], nova:[…]} — vêm da planilha de comissão por família */
const TABL = CO.tabelas || {}, corte = CO.corte || null;
const TAB = {}; for (const q of ['antiga', 'nova']) { TAB[q] = {}; for (const t of TABL[q] || []) TAB[q][t.cod] = +t.pct; }
const ABREV = {}; for (const q of ['antiga', 'nova']) for (const t of TABL[q] || []) if (t.abrev && !ABREV[t.abrev]) ABREV[t.abrev] = t.cod;
for (const t of TABL.nova || []) if (t.abrev) ABREV[t.abrev] = t.cod;   /* a sigla nova vale sobre a antiga */
/* item com código de família de venda (001…021); o resto (componentes 033-…, PRD…, kits 2xx) usa a família do pedido */
const fam = cod => { const m = String(cod || '').match(/^(\d{3})-/); return m && (TAB.nova[m[1]] != null || TAB.antiga[m[1]] != null) ? m[1] : null; };
/* Controle de Pedidos (no painel): vendedor responsável e família do pedido, pela OV */
const CTRL = new Map();
try { const md = html.match(/<script id="seed-dados"[^>]*>([\s\S]*?)<\/script>/), M = md && md[1].trim() ? JSON.parse(md[1]) : {}, P = M.pedidos || { cols: [], rows: [] };
  const ix = c => P.cols.indexOf(c), iO = ix('OV'), iF = ix('FAMILIA'), iV = ix('Vendedor');
  for (const r of P.rows || []) { const ov = String(r[iO] || '').trim(); if (!ov) continue;
    let v = r[iV]; try { v = JSON.parse(v); } catch (e) {} v = (Array.isArray(v) ? v : [v]).filter(Boolean).map(x => String(x).trim());
    CTRL.set(ov, { fam: String(r[iF] || '').trim(), vend: v }); } } catch (e) { console.log('comissões: Controle de Pedidos ilegível —', e.message); }
const NAO_VEND = /financeiro|via api|^api$|^admin/i;
const CAT_OK = { '1.01.01': 'Venda de produtos fabricados', '1.01.02': 'Serviços prestados', '1.01.03': 'Locação', '1.01.99': 'Revenda de mercadorias' };
const CAT_FAM = { '1.01.02': '011', '1.01.03': '020' };   /* serviço e locação sem NF de produto */
const r2 = v => Math.round(v * 100) / 100;

const linhas = [], pend = [], ger = [];
for (const m of rec) {
  const d = m.detalhes || {}, z = m.resumo || {};
  if (d.cStatus === 'CANCELADO') continue;
  const pago = +z.nValPago || 0; if (pago <= 0) continue;
  const base = { tit: String(d.nCodTitulo || ''), doc: String(d.cNumDocFiscal || ''), parc: d.cNumParcela || '', tipo: d.cTipo || '',
    cat: d.cCodCateg || '', dtPag: dBR(d.dDtPagamento), dtEmi: dBR(d.dDtEmissao), dtVenc: dBR(d.dDtVenc), pago: r2(pago),
    cli: nomeCli.get(String(d.nCodCliente)) || d.cCPFCNPJCliente || '' };
  if (d.cCodCateg === '1.04.01') { pend.push(Object.assign(base, { motivo: 'Adiantamento de cliente — definir se comissiona e de qual pedido' })); continue; }
  if (!CAT_OK[d.cCodCateg]) continue;   /* rendimento, empréstimo, antecipação, reembolso: não é venda */
  /* NF de produto pelo número do documento (e o mesmo cliente, quando a NF traz o código) */
  let nf = null;
  if (/^\d+$/.test(base.doc) && d.cTipo !== 'NFS') {
    const cand = nfPorNum.get(String(parseInt(base.doc, 10))) || [];
    nf = cand.find(n => String(((n.nfDestInt || {}).nCodCli) || '') === String(d.nCodCliente)) || (cand.length === 1 ? cand[0] : null);
  }
  const ped = nf ? pedPorId.get(String((nf.compl || {}).nIdPedido)) : null;
  const ov = ped ? String(ped.cabecalho.numero_pedido) : '';
  const dtPed = ped ? dBR((ped.infoCadastro || {}).dInc) : null;
  const codV = ped ? String((ped.informacoes_adicionais || {}).codVend || '') : '';
  const ct = ov ? CTRL.get(ov) : null;
  const vOmie = nomeVend.get(codV) || nomeVend.get(String(d.cCodVendedor || '')) || '';
  /* "Fabio e Robson" (dois nomes curtos) é pedido dividido; "Lucas Marcius Boschilia e Santos" é um nome só */
  const vs = ct && ct.vend.length ? ct.vend : (vOmie ? (/^\S+ e \S+$/i.test(vOmie) ? vOmie.split(/ e /i) : [vOmie]) : []);
  const vend = vs.join(' e '), origemV = ct && ct.vend.length ? 'Controle de Pedidos' : 'Omie';
  const famPed = ct && ct.fam ? ABREV[ct.fam.toUpperCase()] || null : null;
  const ref = dtPed || base.dtEmi, qual = corte && ref && ref >= corte ? 'nova' : 'antiga', T = TAB[qual] || {};
  Object.assign(base, { ov, dtPed, vend, origemV, famPed: ct ? ct.fam : '', tabela: qual });
  /* comissão gerencial: % sobre todo recebimento de venda, sem depender de vendedor, NF ou família */
  ger.push({ dtPag: base.dtPag, cli: base.cli, tipo: base.tipo, doc: base.doc, parc: base.parc, cat: base.cat, ov, vend, pago: base.pago });
  if (!vend) { pend.push(Object.assign(base, { motivo: 'Sem vendedor na OV nem no título' })); continue; }
  if (vs.length > 1) { pend.push(Object.assign(base, { motivo: 'Mais de um vendedor no pedido — definir a divisão da comissão' })); continue; }
  if (NAO_VEND.test(vend)) { pend.push(Object.assign(base, { motivo: `Vendedor "${vend}" no Omie não é um vendedor — corrigir na OV/título` })); continue; }
  let itens;
  if (nf) itens = (nf.det || []).map(x => ({ cod: (x.prod || {}).cProd || '', desc: (x.prod || {}).xProd || '', v: +(x.prod || {}).vTotItem || 0 })).filter(x => x.v > 0);
  else if (CAT_FAM[d.cCodCateg]) itens = [{ cod: CAT_FAM[d.cCodCateg] + '-', desc: CAT_OK[d.cCodCateg], v: 1 }];
  else { pend.push(Object.assign(base, { motivo: 'NF de produto não encontrada no Omie (não dá para saber as famílias)' })); continue; }
  const tot = itens.reduce((s, x) => s + x.v, 0) || 1;
  const partes = itens.map(x => { const f = fam(x.cod) || famPed, pct = f != null && T[f] != null ? +T[f] : null, b = r2(pago * x.v / tot);
    return { cod: x.cod, desc: x.desc, fam: f, pelaOV: !fam(x.cod) && !!famPed, pct, base: b, com: pct == null ? 0 : r2(b * pct / 100) }; });
  const semPct = partes.filter(p => p.pct == null);
  linhas.push(Object.assign(base, { partes, base: r2(partes.reduce((s, p) => s + (p.pct == null ? 0 : p.base), 0)), com: r2(partes.reduce((s, p) => s + p.com, 0)) }));
  if (semPct.length) pend.push(Object.assign({}, base, { partes: undefined, pago: r2(semPct.reduce((s, p) => s + p.base, 0)),
    motivo: `Família sem % na tabela ${qual}: ${[...new Set(semPct.map(p => p.fam || p.cod || '?'))].join(', ')}` }));
}
const pacote = { v: 1, geradoEm: new Date().toISOString(), corte, linhas, pend, ger };

/* cifra: AES-256-GCM com chave aleatória; a chave vai cifrada com RSA-OAEP-SHA256 (WebCrypto abre) */
const pub = crypto.createPublicKey({ key: Buffer.from(CO.chave.pub, 'base64'), format: 'der', type: 'spki' });
const k = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv('aes-256-gcm', k, iv);
const c = Buffer.concat([ci.update(JSON.stringify(pacote), 'utf8'), ci.final(), ci.getAuthTag()]);
const kc = crypto.publicEncrypt({ key: pub, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, k);
CFG.comissaoCifra = { v: 1, em: pacote.geradoEm, k: kc.toString('base64'), iv: iv.toString('base64'), c: c.toString('base64') };
const novo = html.replace(RXC, (_, a, __, b) => a + JSON.stringify(CFG).replace(/</g, '\\u003c') + b);
fs.writeFileSync(arqPainel, novo);
const tc = linhas.reduce((s, l) => s + l.com, 0);
console.log(`comissões: ${linhas.length} recebimentos comissionados · comissão R$ ${tc.toFixed(2)} · ${pend.length} pendências · cifrado (${c.length} bytes)`);
