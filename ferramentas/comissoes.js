/* Comissões dos vendedores — POR VENDA (pedido de venda e ordem de serviço do Omie), gravadas CIFRADAS no painel.

   node ferramentas/comissoes.js <pasta-omie> <painel.html>

   Lê (só leitura, já coletado por omie_coletar.py): omie-pedidos.json, omie-os.json, omie-vendedores.json,
   omie-clientes.json. NÃO lê contas a receber: o painel não mostra quem pagou ou não. A comissão é paga
   pelo financeiro no recebimento; o painel diz, para cada venda, o vendedor, a família e o % de cada item
   e quanto de comissão ela gera. Regras (ARQUITETURA.md, "Comissões"):
   - venda = pedido de venda (produto) ou OS (serviço/locação), não cancelados, pela data de inclusão;
   - cada item paga o % da sua FAMÍLIA (3 primeiros dígitos do código: 004-… = CMB); item sem família de
     venda no código usa a família do pedido no Controle de Pedidos; OS = família 011 (serviço) ou 020 (locação);
   - tabela: a nova (CFG.comissao.tabelas.nova) só para os vendedores de CFG.comissao.novaPara com PROPOSTA
     criada a partir de CFG.comissao.corte (data da 1ª proposta do negócio no Ploomes ligado à venda; sem ligação, a data da venda); o resto
     segue a antiga. A nova é sobre a venda LÍQUIDA (sem ICMS/PIS/COFINS/ISS do Omie; sem cálculo, 11%), a antiga
     sobre o bruto;
   - vendedor: o do Controle de Pedidos pela OV; na falta, o do Omie;
   - o que não fecha (sem vendedor, mais de um, família sem %) vai para PENDÊNCIAS, sem comissão;
   - gerencial (CFG.comissao.gerencial): % sobre todas as vendas — o painel separa (pacote.ger);
   - parcelas da condição de pagamento (parc: vencimento e %), faturamento (dtFat) e previsão de entrega
     (dtPrev): o painel estima quando a comissão é paga (dia 15 do mês seguinte ao vencimento de cada parcela).
   As tabelas de % ficam na configuração do painel (CFG.comissao.tabelas), não no código.

   Sigilo: o resultado é cifrado com a CHAVE PÚBLICA que o dono criou no painel (CFG.comissao.chave,
   RSA-OAEP 3072 + AES-256-GCM). Só a senha abre; o painel publicado nunca leva os valores em claro.
   Sem chave criada, não grava nada. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const [pasta, arqPainel] = process.argv.slice(2);
if (!pasta || !arqPainel) { console.error('uso: node ferramentas/comissoes.js <pasta-omie> <painel.html>'); process.exit(2); }
const RXC = /(<script id="seed-config"[^>]*>)([\s\S]*?)(<\/script>)/;
const html = fs.readFileSync(arqPainel, 'utf8'), mc = html.match(RXC);
if (!mc) { console.error('FALHA: bloco seed-config não encontrado'); process.exit(1); }
const CFG = JSON.parse(mc[2].trim() || '{}'), CO = CFG.comissao || {};
const ler = n => { const a = path.join(pasta, `omie-${n}.json`); return fs.existsSync(a) ? JSON.parse(fs.readFileSync(a, 'utf8')) : null; };
const peds = ler('pedidos'), oss = ler('os') || [];
if (!peds) { console.log('comissões: sem omie-pedidos.json — painel mantém a versão anterior'); process.exit(0); }
if (!CO.chave || !CO.chave.pub) { console.log('comissões: senha ainda não criada no painel — nada gravado'); process.exit(0); }

const vends = ler('vendedores') || [], clis = ler('clientes') || [];
const dBR = s => { const m = String(s || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const nomeVend = new Map(vends.map(v => [String(v.codigo), String(v.nome || '').trim()]));
const nomeCli = new Map(clis.map(c => [String(c.codigo_cliente_omie), String(c.nome_fantasia || c.razao_social || '').trim()]));
/* tabelas: {antiga:[{cod:'004',abrev:'CMB',desc,pct}], nova:[…]} — vêm da planilha de comissão por família */
const TABL = CO.tabelas || {}, corte = CO.corte || null;
const TAB = {}; for (const q of ['antiga', 'nova']) { TAB[q] = {}; for (const t of TABL[q] || []) TAB[q][t.cod] = +t.pct; }
const ABREV = {}; for (const q of ['antiga', 'nova']) for (const t of TABL[q] || []) if (t.abrev && !ABREV[t.abrev]) ABREV[t.abrev] = t.cod;
for (const t of TABL.nova || []) if (t.abrev) ABREV[t.abrev] = t.cod;   /* a sigla nova vale sobre a antiga */
/* item com código de família de venda (001…021); o resto (componentes 033-…, PRD…, kits 2xx) usa a família do pedido */
const fam = cod => { const m = String(cod || '').match(/^(\d{3})-/); return m && (TAB.nova[m[1]] != null || TAB.antiga[m[1]] != null) ? m[1] : null; };
/* Controle de Pedidos (no painel): vendedor responsável e família do pedido, pela OV */
const CTRL = new Map();
let SEED = {};
try { const md = html.match(/<script id="seed-dados"[^>]*>([\s\S]*?)<\/script>/), M = SEED = md && md[1].trim() ? JSON.parse(md[1]) : {}, P = M.pedidos || { cols: [], rows: [] };
  const ix = c => P.cols.indexOf(c), iO = ix('OV'), iF = ix('FAMILIA'), iV = ix('Vendedor');
  for (const r of P.rows || []) { const ov = String(r[iO] || '').trim(); if (!ov) continue;
    let v = r[iV]; try { v = JSON.parse(v); } catch (e) {} v = (Array.isArray(v) ? v : [v]).filter(Boolean).map(x => String(x).trim());
    CTRL.set(ov, { fam: String(r[iF] || '').trim(), vend: v }); } } catch (e) { console.log('comissões: Controle de Pedidos ilegível —', e.message); }
/* Data da PROPOSTA de cada venda (regra de 29/09/26: o corte da tabela nova vale para propostas criadas a
   partir de CFG.comissao.corte, não para o pedido). Venda do Omie → venda do Ploomes (nº do pedido/OS) →
   negócio → primeira revisão da proposta (data de criação); sem proposta, a criação do negócio. */
const tabObj = B => (B && B.cols ? B.rows.map(r => Object.fromEntries(B.cols.map((c, i) => [c, r[i]]))) : []);
const PROP = new Map();
try { const ng = new Map(tabObj(SEED.negocios).map(n => [String(n.Id), n])), pc = new Map();
  for (const x of tabObj(SEED.propCab)) { const k = String(x['Código'] || ''), d = x['Data da criação'] || x.Data; if (k && d && (!pc.has(k) || d < pc.get(k))) pc.set(k, d); }
  const porNum = new Map(); for (const n of ng.values()) { const k = String(n['Número do pedido'] || '').trim(); if (k) porNum.set(k, n); }
  const liga = (k, v) => { const n = v && v['Id do Negócio'] ? ng.get(String(v['Id do Negócio'])) : porNum.get(k); if (!n) return;
    const d = pc.get(String(n['Código da Proposta'] || '')) || n['Data de criação']; if (d) PROP.set(k, String(d).slice(0, 10)); };
  for (const v of tabObj(SEED.vendasOmie)) { const p = String(v['Número Venda de Produto (Omie)'] || '').trim(), o = String(v['Número Ordem de Serviço (Omie)'] || '').trim();
    if (p) liga(p, v); if (o) liga('OS' + o, v); }
  for (const k of porNum.keys()) if (!PROP.has(k)) liga(k, null);
} catch (e) { console.log('comissões: propostas do Ploomes ilegíveis —', e.message); }
/* a quem vale a tabela nova (vendedores PJ) — CFG.comissao.novaPara; sem lista, vale para todos.
   Os nomes passam pelo mesmo dicionário do painel (VEND/vendedor()): "Fábio Elias" = "Fábio Dalagnolo". */
let vendC = v => String(v || '').trim();
try { const i = html.indexOf('const VEND={'), fimTx = "return t.replace(/\\s+/g,' '); }", f = html.indexOf(fimTx, i);
  if (i < 0 || f < 0) throw new Error('dicionário de vendedores não encontrado');
  const norm = s => (s == null ? '' : String(s)).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
  vendC = new Function('norm', html.slice(i, f + fimTx.length) + '\nreturn vendedor;')(norm);
} catch (e) { console.log('comissões: nomes de vendedor sem o dicionário do painel —', e.message); }
const NOVA = new Set((CO.novaPara || []).map(n => vendC(n)));
const temNova = v => !NOVA.size || NOVA.has(vendC(v));
/* parcelas da condição de pagamento (Omie): [{dt:'aaaa-mm-dd', pct}] somando 100 */
const parcelas = (L, fDt, fPct, fVal) => { const P = (L || []).map(x => ({ dt: dBR(fDt(x)), pct: +fPct(x) || 0, v: +fVal(x) || 0 })).filter(x => x.dt);
  if (!P.length) return [];
  let t = P.reduce((a, x) => a + x.pct, 0); if (!(t > 0)) { t = P.reduce((a, x) => a + x.v, 0); P.forEach(x => { x.pct = t > 0 ? x.v / t * 100 : 100 / P.length; }); t = 100; }
  return P.map(x => ({ dt: x.dt, pct: Math.round(x.pct / t * 10000) / 100 })); };
const IMP_EST = 11;   /* % de impostos de venda quando o Omie ainda não calculou (referência do e-mail de 02/09/26) */
const NAO_VEND = /financeiro|via api|^api$|^admin/i;
const r2 = v => Math.round(v * 100) / 100;

/* vendas: pedidos de produto e ordens de serviço */
/* NF-e de saída de cada pedido (Omie, notas): o financeiro identifica o recebimento pela NF.
   A NFS-e das ordens de serviço não vem na listagem do Omie: a conferência casa OS por cliente e valor. */
const NFP = new Map();
for (const n of ler('notas') || []) { const id = n.ide || {}, cp = n.compl || {};
  if (id.tpNF !== '1' || !cp.nIdPedido || id.dCan || id.cDeneg === 'S') continue;
  const k = String(cp.nIdPedido), a = NFP.get(k) || []; a.push(String(+id.nNF)); NFP.set(k, a); }
const vendas = [];
for (const p of peds) { const cab = p.cabecalho || {}, inf = p.infoCadastro || {};
  if (inf.cancelado === 'S' || cab.etapa === '00') continue;
  vendas.push({ tipo: 'Pedido', ov: String(cab.numero_pedido || ''), nfs: NFP.get(String(cab.codigo_pedido || '')) || [], parc: parcelas((p.lista_parcelas || {}).parcela, x => x.data_vencimento, x => x.percentual, x => x.valor), dt: dBR(inf.dInc), dtFat: inf.faturado === 'S' ? dBR(inf.dFat) : null, dtPrev: dBR(cab.data_previsao), cliC: cab.codigo_cliente, codV: (p.informacoes_adicionais || {}).codVend,
    imp: (T => { const m = +T.valor_mercadorias || 0, i = (+T.valor_icms || 0) + (+T.valor_pis || 0) + (+T.valor_cofins || 0) + (+T.valor_iss || 0); return m > 0 && i > 0 ? i / m * 100 : null; })(p.total_pedido || {}),
    itens: (p.det || []).map(x => ({ cod: (x.produto || {}).codigo || '', desc: (x.produto || {}).descricao || '', v: +(x.produto || {}).valor_total || 0 })).filter(x => x.v > 0) }); }
for (const o of oss) { const cab = o.Cabecalho || {}, inf = o.InfoCadastro || {}, ad = o.InformacoesAdicionais || {};
  if (inf.cCancelada === 'S' || cab.cEtapa === '00') continue;
  const f = ad.cCodCateg === '1.01.03' ? '020' : '011';
  const iOS = (o.ServicosPrestados || []).reduce((t, x) => { const i = x.impostos || {}; return t + (+i.nValorISS || 0) + (+i.nValorPIS || 0) + (+i.nValorCOFINS || 0); }, 0);
  vendas.push({ tipo: 'OS', ov: String(cab.cNumOS || ''), parc: parcelas(o.Parcelas, x => x.dDtVenc, x => x.nPercentual, x => x.nValor), dt: dBR(inf.dDtInc), dtFat: inf.cFaturada === 'S' ? dBR(inf.dDtFat) : null, dtPrev: dBR(cab.dDtPrevisao), cliC: cab.nCodCli, codV: cab.nCodVend, imp: iOS > 0 && +cab.nValorTotal > 0 ? iOS / cab.nValorTotal * 100 : null,
    itens: [{ cod: f + '-', desc: ((o.ServicosPrestados || [])[0] || {}).cDescServ || (f === '020' ? 'Locação' : 'Serviço'), v: +cab.nValorTotal || 0 }].filter(x => x.v > 0) }); }

/* mesmo pedido lançado mais de uma vez no Omie (mesmo número e mesmo valor, não cancelado — ex.: 500095 três
   vezes) é UMA venda: vale a 1ª inclusão; NF, faturamento e parcelas vêm da cópia faturada. Mesmo número com
   valor diferente são vendas distintas e ficam separadas. */
{ const tot = s => Math.round(s.itens.reduce((t, x) => t + x.v, 0) * 100), G = new Map();
  for (const s of vendas) { const k = s.tipo + '|' + s.ov + '|' + tot(s), a = G.get(k); if (!a) { G.set(k, s); continue; }
    const fa = [a, s].filter(x => x.dtFat).sort((x, y) => x.dtFat.localeCompare(y.dtFat))[0];
    const m = Object.assign({}, fa || a, { dt: [a.dt, s.dt].filter(Boolean).sort()[0], nfs: [...new Set([...(a.nfs || []), ...(s.nfs || [])])], dup: (a.dup || 1) + 1 });
    G.set(k, m); }
  const antes = vendas.length; vendas.splice(0, vendas.length, ...G.values());
  if (vendas.length < antes) console.log(`comissões: ${antes - vendas.length} lançamento(s) repetido(s) do mesmo pedido no Omie contado(s) uma vez só`); }
const linhas = [], pend = [], ger = [];
for (const s of vendas) {
  if (!s.dt || !s.itens.length) continue;
  const valor = r2(s.itens.reduce((t, x) => t + x.v, 0));
  const ct = s.tipo === 'Pedido' ? CTRL.get(s.ov) : null;
  const vOmie = nomeVend.get(String(s.codV || '')) || '';
  /* "Fabio e Robson" (dois nomes curtos) é pedido dividido; "Lucas Marcius Boschilia e Santos" é um nome só */
  const vs = ct && ct.vend.length ? ct.vend : (vOmie ? (/^\S+ e \S+$/i.test(vOmie) ? vOmie.split(/ e /i) : [vOmie]) : []);
  const vend = vs.join(' e '), origemV = ct && ct.vend.length ? 'Controle de Pedidos' : 'Omie';
  const famPed = ct && ct.fam ? ABREV[ct.fam.toUpperCase()] || null : null;
  /* tabela: a nova só para quem está em novaPara, com PROPOSTA criada a partir do corte; venda anterior ao corte é sempre antiga */
  /* sem proposta ligada no Ploomes, vale a data da própria venda (marcado em dtPropFonte) */
  const dtPropL = PROP.get(s.tipo === 'OS' ? 'OS' + s.ov : s.ov) || null, dtProp = dtPropL || s.dt, elegivel = !!corte && temNova(vend) && s.dt >= corte;
  const qual = elegivel && dtProp && dtProp >= corte ? 'nova' : 'antiga', T = TAB[qual] || {};
  /* tabela nova: % sobre a venda LÍQUIDA (sem ICMS, PIS, COFINS, ISS); antiga: sobre o valor bruto */
  const liq = qual === 'nova', pImp = liq ? (s.imp != null ? s.imp : IMP_EST) : 0, impEst = liq && s.imp == null;
  const base = { tipo: s.tipo, ov: s.ov, nfs: s.nfs || [], dt: s.dt, dtFat: s.dtFat, dtPrev: s.dtPrev, parc: s.parc, dtProp, dtPropFonte: dtPropL ? 'Ploomes' : 'venda', cli: nomeCli.get(String(s.cliC)) || '', vend, origemV, famPed: ct ? ct.fam : '', tabela: qual,
    sobre: liq ? 'líquido' : 'bruto', imp: liq ? r2(pImp) : null, impEst, valor };
  ger.push({ tipo: s.tipo, ov: s.ov, nfs: s.nfs || [], dt: s.dt, dtFat: s.dtFat, dtPrev: s.dtPrev, parc: s.parc, cli: base.cli, vend, valor });   /* gerencial: toda venda */
  if (!vend) { pend.push(Object.assign(base, { motivo: 'Sem vendedor no Controle de Pedidos nem no Omie' })); continue; }
  if (vs.length > 1) { pend.push(Object.assign(base, { motivo: 'Mais de um vendedor na venda — definir a divisão da comissão' })); continue; }
  if (NAO_VEND.test(vend)) { pend.push(Object.assign(base, { motivo: `Vendedor "${vend}" no Omie não é um vendedor — corrigir no pedido` })); continue; }
  const partes = s.itens.map(x => { const f = fam(x.cod) || famPed, pct = f != null && T[f] != null ? +T[f] : null, b = r2(x.v * (1 - pImp / 100));
    return { cod: x.cod, desc: x.desc, fam: f, pelaOV: !fam(x.cod) && !!famPed, pct, base: b, com: pct == null ? 0 : r2(b * pct / 100) }; });
  const semPct = partes.filter(p => p.pct == null);
  linhas.push(Object.assign({}, base, { partes, base: r2(partes.reduce((t, p) => t + (p.pct == null ? 0 : p.base), 0)), com: r2(partes.reduce((t, p) => t + p.com, 0)) }));
  if (semPct.length) pend.push(Object.assign({}, base, { valor: r2(semPct.reduce((t, p) => t + p.base, 0)),
    motivo: `Família sem % na tabela ${qual}: ${[...new Set(semPct.map(p => p.fam || p.cod || '?'))].join(', ')}` }));
}
const pacote = { v: 2, base: 'venda', geradoEm: new Date().toISOString(), corte, linhas, pend, ger };

/* cifra: AES-256-GCM com chave aleatória; a chave vai cifrada com RSA-OAEP-SHA256 (WebCrypto abre) */
const pub = crypto.createPublicKey({ key: Buffer.from(CO.chave.pub, 'base64'), format: 'der', type: 'spki' });
const k = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv('aes-256-gcm', k, iv);
const c = Buffer.concat([ci.update(JSON.stringify(pacote), 'utf8'), ci.final(), ci.getAuthTag()]);
const kc = crypto.publicEncrypt({ key: pub, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, k);
CFG.comissaoCifra = { v: 1, em: pacote.geradoEm, k: kc.toString('base64'), iv: iv.toString('base64'), c: c.toString('base64') };
const novo = html.replace(RXC, (_, a, __, b) => a + JSON.stringify(CFG).replace(/</g, '\\u003c') + b);
fs.writeFileSync(arqPainel, novo);
const tc = linhas.reduce((s, l) => s + l.com, 0);
console.log(`comissões: ${linhas.length} vendas comissionadas · comissão R$ ${tc.toFixed(2)} · ${pend.length} pendências · cifrado (${c.length} bytes)`);
