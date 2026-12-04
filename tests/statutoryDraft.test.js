import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStatutoryDraft, priorFinancialEvidence, renderStatutoryDraftHtml, statutoryDraftFramework, statutoryDraftWorkbookRows } from '../src/statutoryDraft.js';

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
  for (const sample of [html,word]) {
    assert.match(sample, /href="#statement-position"/);
    assert.match(sample, /href="#note-4"/);
    assert.doesNotMatch(sample,/<table(?:\s|>)/i);
    assert.match(sample, /Property, plant and equipment/);
    assert.match(sample, /Net cash from investing activities/);
  }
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

test('MFRS, MPERS and unverified/enterprise reporting bases are distinguished in all exports', () => {
  assert.equal(statutoryDraftFramework('MFRS', 'SDN_BHD').key, 'MFRS');
  assert.equal(statutoryDraftFramework('MFRS', 'BERHAD').key, 'MFRS');
  assert.equal(statutoryDraftFramework('MPERS', 'SDN_BHD').key, 'MPERS');
  assert.equal(statutoryDraftFramework('MPERS', 'BERHAD').key, 'unconfirmed');
  assert.equal(statutoryDraftFramework('MPERS-Micro', 'SDN_BHD').key, 'unconfirmed');
  assert.equal(statutoryDraftFramework('', 'SDN_BHD').key, 'unconfirmed');
  assert.equal(statutoryDraftFramework('MFRS', 'ENTERPRISE').key, 'not-applicable');
  const mfrs = buildStatutoryDraft({...base, standard:'MFRS'});
  const html = renderStatutoryDraftHtml(mfrs);
  assert.match(html, /MFRS \(IFRS Accounting Standards equivalent\)/);
  assert.match(html, /An MFRS\/IFRS compliance statement is not provided/);
  assert.doesNotMatch(html, /prepared in accordance with/);
  assert.match(renderStatutoryDraftHtml(mfrs, 'word'), /MFRS \(IFRS Accounting Standards equivalent\)/);
  assert.deepEqual(statutoryDraftWorkbookRows(mfrs)[0].rows[4], [mfrs.basisLabel]);
  const mpersBm = buildStatutoryDraft({...base, lang:'BM'});
  assert.match(renderStatutoryDraftHtml(mpersBm), /Ia bukan IFRS penuh/);
  const unconfirmed = buildStatutoryDraft({...base, standard:'MPERS-Micro'});
  assert.match(renderStatutoryDraftHtml(unconfirmed), /Reporting framework not confirmed/);
  const business = buildStatutoryDraft({...base, standard:'MFRS', companyType:'ENTERPRISE'});
  assert.match(renderStatutoryDraftHtml(business), /Business accounts only/);
  assert.doesNotMatch(renderStatutoryDraftHtml(business), /Accounting Standards equivalent|Directors’ report/);
});

test('MFRS statutory notes extract posted PPE and tax balances and attribute checked disclosures', () => {
  const disclosed = { ...result,
    bs: {...result.bs, tr:20000, or:2500, inv:12000, tp:8000, op:4000, borr:15000, ltBorr:0, taxPrepaid:0, defTax:0},
    tb: [...result.tb,
      {acc:'fixed_asset',op:60000,dr:20000,cr:0,cl:80000},
      {acc:'accumulated_depreciation',op:-18000,dr:0,cr:8000,cl:-26000},
      {acc:'tax_expense',op:0,dr:3900,cr:0,cl:3900},
    ],
  };
  const disclosures = {
    goingConcern: {status:'provided',text:'Funding under review <avoid markup>.',textBm:'Pembiayaan sedang disemak.',reference:'Forecast A1'},
    commitments: {status:'none',reference:'Minutes A2'},
    contingencies: {status:'none',reference:''},
    loanSecurity: {status:'provided',text:'Specific collateral from the facility agreement.',reference:'Loan A3'},
    relatedParties: {status:'pending',text:'Do not emit pending text.',reference:'Pending ref'},
    deferredTax: {status:'not-applicable',text:'No temporary differences identified by preparer.',reference:'Tax A4'},
    approval: {status:'none',reference:'No approval'},
  };
  const m = buildStatutoryDraft({...base,standard:'MFRS',result:disclosed,disclosures});
  const noteRow = label => m.notes.flatMap(n=>n.rows??[]).find(x=>x.label===label)?.values;
  assert.deepEqual(noteRow('Opening as posted'),[60000,-18000,42000]);
  assert.deepEqual(noteRow('Posted debit movements'),[20000,0,20000]);
  assert.deepEqual(noteRow('Posted credit movements'),[0,-8000,-8000]);
  assert.deepEqual(noteRow('Closing as reported'),[80000,-26000,54000]);
  assert.deepEqual(noteRow('Current tax expense / (credit) posted to current tax account'),[3900,null]);
  assert.deepEqual(noteRow('Deferred tax expense / (credit) posted to deferred tax account'),[null,null]);
  assert.deepEqual(noteRow('Trade receivables'),[20000,null]);
  const html = renderStatutoryDraftHtml(m);
  assert.match(html,/pre-2027 periods ordinarily starts with MFRS 101 \/ IAS 1/);
  assert.match(html,/Funding under review &lt;avoid markup&gt;/);
  assert.match(html,/Commitments: Preparer reported no items after review. .*Minutes A2/);
  assert.match(html,/Provisions and contingent liabilities or assets: Not supplied/);
  assert.match(html,/Recorded effective tax rate.*13\.00%/);
  assert.match(html,/Authorisation process \/ supporting records: Not supplied/);
  assert.match(html,/Evidence outstanding before issue/);
  assert.doesNotMatch(html,/Do not emit pending text|Pending ref/);
  const bmp = renderStatutoryDraftHtml(buildStatutoryDraft({...base,lang:'BM',standard:'MFRS',result:disclosed,disclosures}));
  assert.match(bmp,/Pembiayaan sedang disemak/);
  assert.match(bmp,/Teks asal penyedia; tidak diterjemahkan/);
  assert.doesNotMatch(bmp,/Funding under review/);
  const notes = statutoryDraftWorkbookRows(m).find(s=>s.name==='Notes').rows;
  assert.deepEqual(notes.find(row=>row[0]==='Opening as posted'),['Opening as posted',60000,-18000,42000]);
  const future = renderStatutoryDraftHtml(buildStatutoryDraft({...base,standard:'MFRS',period:{start:'2027-01-01',end:'2027-12-31'}}));
  assert.match(future,/MFRS 18 \/ IFRS 18 applies for annual periods/);
  assert.match(future,/has not implemented or validated/);
});

test('numbered notes and draft presentation contain no HTML table and keep missing OCI separate from reviewed nil',()=>{
 const m=buildStatutoryDraft({...base,standard:'MFRS'});
 const html=renderStatutoryDraftHtml(m);
 assert.doesNotMatch(html,/<table(?:\s|>)/i);
 assert.match(html,/id="contents"/);
 assert.match(html,/id="note-4"/);assert.match(html,/id="note-11"/);
 assert.deepEqual(get(m,'profit','Other comprehensive income'),[null,null]);
 const n=buildStatutoryDraft({...base,standard:'MFRS',disclosures:{otherComprehensiveIncome:{status:'none',reference:'Signed OCI checklist'}}});
 assert.deepEqual(get(n,'profit','Other comprehensive income'),[0,null]);
 assert.deepEqual(get(n,'profit','Total comprehensive income'),[26100,null]);
 assert.match(renderStatutoryDraftHtml(n),/Signed OCI checklist/);
});
test('an omitted individual prior SOFP line is not represented as nil',()=>{
 const m=buildStatutoryDraft({...base,priorFields:['CASH_BANK'],result:{...result,bs:{...result.bs,tr:1000,py_tr:0}}});
 assert.deepEqual(get(m,'position','Trade receivables'),[1000,null]);
 assert.deepEqual(get(m,'position','Cash and bank balances'),[78000,80000]);
});

test('PPE class narrative appears only when the supported register ties to postings',()=>{
 const given={...result,bs:{...result.bs,ppe_cost:80000,ppe_accDep:26000},
   is:{...result.is,dep:8000},tb:[...result.tb,
   {acc:'fixed_asset',op:60000,dr:20000,cr:0,cl:80000},{acc:'accumulated_depreciation',op:-18000,dr:0,cr:8000,cl:-26000}]};
 const ppeRegister=[
  {category:'OFFICE',label:'Office equipment',acquisitionDate:'2023-01-01',cost:60000,openDep:18000,currentDep:6000,closeDep:24000},
  {category:'OFFICE',label:'Office equipment',acquisitionDate:'2025-07-10',cost:20000,openDep:0,currentDep:2000,closeDep:2000}
 ];
 assert.match(renderStatutoryDraftHtml(buildStatutoryDraft({...base,result:given,ppeRegister})),/Office equipment: Opening cost RM 60,000.00; additions RM 20,000.00; closing cost RM 80,000.00/);
 const bad=[{...ppeRegister[0],disposed:true},ppeRegister[1]];
 assert.match(renderStatutoryDraftHtml(buildStatutoryDraft({...base,result:given,ppeRegister:bad})),/A class-level register reconciliation was not available/);
});
