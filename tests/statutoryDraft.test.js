import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStatutoryDraft, priorFinancialEvidence, renderStatutoryDraftHtml, statutoryDraftWorkbookRows } from '../src/statutoryDraft.js';

const result = {
  is: { rev:124000, cos:69000, gp:55000, adm:22000, oi:0, oe:0, fin:3000,
    pbt:30000, tax:3900, np:26100, py_rev:100000, py_pbt:20000, py_adm:12000, py_totalAdm:18000, py_tax:3000, py_np:17000 },
  bs: { cap:65000, ret:51000, drawings:1000, totE:141100, cash:78000, cashInHand:3000,
    py_cap:60000, py_ret:51000, py_totE:111000, py_cash:80000, totL:36900, totA:178000,
    ppe:54000, ppe_cost:80000, ppe_accDep:26000, taxPay:3900 },
  cf: { pbt:30000, adjustments:{depreciation:8000,interestExpense:3000,interestIncome:0},
    workingCapitalChanges:{inventory:-2000,tradeReceivables:-2000,tradePayables:-4000},
    cashFromOperations:34000, taxPaid:3000, interestPaid:3000, netOperating:28000,
    ppePurchases:-20000, loanRepayments:-10000, netInvesting:-20000, netFinancing:-10000,
    openingCash:80000, netChangeInCash:-2000, closingCash:78000 },
  tb: [
    { acc:'capital', op:-60000, dr:0, cr:5000, cl:-65000 },
    { acc:'retained_profits', op:-51000, dr:0, cr:0, cl:-51000 },
    { acc:'drawings', op:0, dr:1000, cr:0, cl:1000 },
  ],
  taxComputation:{totalAddBack:8000, adjustedProfit:38000, capitalAllowance:12000, taxableIncome:26000, netTax:3900},
};
const base = { result, period:{start:'2025-07-01',end:'2026-06-30'}, priorYear:2025,
  priorIncome:true, priorBalance:true, priorCashVerified:true,
  companyName:'Meranti <& Sdn Bhd>', companyType:'SDN_BHD', standard:'MPERS' };
const get = (m, key, label) => m.sections.find(x => x.key === key).rows.find(r => r.label.startsWith(label)).values;

test('formal draft shares the ledger cash, canonical period, honest prior cash and signed movements in all serializations', () => {
  const model = buildStatutoryDraft(base);
  assert.match(model.periodText, /1 July 2025.*30 June 2026/);
  assert.deepEqual(get(model,'cash','Net cash from operating'),[28000,null]);
  assert.deepEqual(get(model,'cash','Net cash from investing'),[-20000,null]);
  assert.deepEqual(get(model,'cash','Net cash from financing'),[-10000,null]);
  assert.deepEqual(get(model,'cash','PPE purchased'),[-20000,null]);
  assert.deepEqual(get(model,'cash','Cash and cash equivalents at beginning'),[80000,null]);
  assert.deepEqual(get(model,'cash','Cash and cash equivalents at end'),[78000,80000]);
  assert.deepEqual(get(model,'cash','Trade receivables movement'),[-2000,null]);
  assert.deepEqual(get(model,'cash','Interest and finance charges paid'),[-3000,null]);
  assert.deepEqual(get(model,'profit','Revenue'),[124000,100000]);
  assert.deepEqual(get(model,'profit','Administrative expenses'),[-22000,-18000]);
  const html = renderStatutoryDraftHtml(model), word = renderStatutoryDraftHtml(model, 'word');
  assert.equal(html, word.replace(' xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"',''));
  assert.match(html,/Meranti &lt;&amp; Sdn Bhd&gt;/);
  assert.match(html, /Prior-period cash flow activity and opening cash are not provided/);
  assert.doesNotMatch(html,/were secured|no material reconciling items|authorised for issue by/i);
  const excel = statutoryDraftWorkbookRows(model);
  assert.deepEqual(excel.find(s => s.name === 'Cash Flow').rows.find(r=>r[0] === 'Net cash from investing activities'), ['Net cash from investing activities', -20000, null]);
});

test('statement of changes in equity ties with genuine TB movements', () => {
  const m = buildStatutoryDraft(base);
  assert.deepEqual(get(m,'equity','Opening as posted'), [60000,51000,111000]);
  assert.deepEqual(get(m,'equity','Net capital account movements'), [5000,0,5000]);
  assert.deepEqual(get(m,'equity','Net drawings'), [0,-1000,-1000]);
  assert.deepEqual(get(m,'equity','Closing as posted'), [65000,76100,141100]);
  assert.equal(m.sections.find(s=>s.key==='equity').footnotes.length,1);
});

test('absent prior inputs produce absent data; Bahasa Malaysia and sole entity have appropriate draft labels', () => {
  assert.equal(priorFinancialEvidence([{value:''},{value:null}]), false);
  assert.equal(priorFinancialEvidence([{value:'0'}]), true);
  const m = buildStatutoryDraft({...base,lang:'BM',companyType:'ENTERPRISE',
    priorBalance:false,priorIncome:false,priorCashVerified:false});
  assert.match(m.periodText, /30 Jun 2026/);
  assert.deepEqual(get(m,'cash','Tunai dan setara tunai pada akhir'),[78000,null]);
  assert.deepEqual(get(m,'profit','Hasil'),[124000,null]);
  const html = renderStatutoryDraftHtml(m);
  assert.match(html, /DRAF — BELUM DILULUSKAN UNTUK DITERBITKAN/);
  assert.match(html, /Cukai peribadi bukan sebahagian/);
  assert.doesNotMatch(html, /Modal saham|laporan pengarah/);
  assert.equal(buildStatutoryDraft({...base,period:{start:'2025-04-01',end:'2025-02-30'}}),null);
});

test('reviewed prior cash summary requires signed reconciliation and a sourced matching prior period', () => {
  const priorCashFlow = { openingCash:'65000', netOperating:'30000', netInvesting:'-10000', netFinancing:'-5000',
    closingCash:'80000', sourceRef:'Signed FY2025 cash flow <ref>', priorYear:2025, confirmed:true };
  const m = buildStatutoryDraft({...base,priorCashFlow});
  assert.deepEqual(get(m,'cash','Net cash from operating'),[28000,30000]);
  assert.deepEqual(get(m,'cash','Net cash from investing'),[-20000,-10000]);
  assert.deepEqual(get(m,'cash','Net cash from financing'),[-10000,-5000]);
  assert.deepEqual(get(m,'cash','Cash and cash equivalents at beginning'),[80000,65000]);
  assert.deepEqual(get(m,'cash','Trade receivables movement'),[-2000,null]);
  assert.match(renderStatutoryDraftHtml(m),/Signed FY2025 cash flow &lt;ref&gt;/);
  assert.equal(buildStatutoryDraft({...base,priorCashFlow:{...priorCashFlow,netFinancing:5000}}),null);
  assert.equal(buildStatutoryDraft({...base,priorCashFlow:{...priorCashFlow,closingCash:81000}}),null);
  assert.equal(buildStatutoryDraft({...base,priorCashVerified:false,priorCashFlow}),null);
  assert.equal(buildStatutoryDraft({...base,priorCashFlow:{...priorCashFlow,priorYear:2024}}),null);
});
