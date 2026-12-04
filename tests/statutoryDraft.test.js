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
  assert.doesNotMatch(html,/Provisions and contingent liabilities or assets: Not supplied/);
  assert.match(html,/Recorded effective tax rate.*13\.00%/);
  assert.doesNotMatch(html,/Authorisation process \/ supporting records: Not supplied/);
  assert.doesNotMatch(html,/Evidence outstanding before issue|Missing or unsupported/);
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
 const rendered = [...html.matchAll(/<article class="note-cluster" id="note-(\d+)">/g)].map(([,n])=>Number(n));
 assert.deepEqual(rendered,m.notes.map((_,i)=>i+1));
 for (const [,n] of html.matchAll(/href="#note-(\d+)"/g)) assert.ok(rendered.includes(Number(n)));
 assert.doesNotMatch(html,/Material accounting policies and judgements|Other evidence-dependent disclosures/);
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

test('PPE class schedule appears only when the supported register ties to postings',()=>{
 const given={...result,bs:{...result.bs,ppe_cost:80000,ppe_accDep:26000},
   is:{...result.is,dep:8000},tb:[...result.tb,
   {acc:'fixed_asset',op:60000,dr:20000,cr:0,cl:80000},{acc:'accumulated_depreciation',op:-18000,dr:0,cr:8000,cl:-26000}]};
 const ppeRegister=[
  {category:'OFFICE',label:'Office equipment',acquisitionDate:'2023-01-01',cost:60000,openDep:18000,currentDep:6000,closeDep:24000},
  {category:'OFFICE',label:'Office equipment',acquisitionDate:'2025-07-10',cost:20000,openDep:0,currentDep:2000,closeDep:2000}
 ];
 const model = buildStatutoryDraft({...base,result:given,ppeRegister});
 const breakdown = model.notes.find(n=>n.title.includes('PPE gross cost')).schedules[0];
 assert.equal(breakdown.title,'Office equipment');
 assert.deepEqual(breakdown.rows.map(r=>r.values),[[60000,-18000,42000],[20000,0,20000],[0,-8000,-8000],[80000,-26000,54000]]);
 assert.match(renderStatutoryDraftHtml(model), /<h3>Office equipment<\/h3>/);
 const bad=[{...ppeRegister[0],disposed:true},ppeRegister[1]];
 assert.doesNotMatch(renderStatutoryDraftHtml(buildStatutoryDraft({...base,result:given,ppeRegister:bad})),/<h3>Office equipment<\/h3>/);
});

test('statutory notes reconcile category and aged schedules without printing counterparty identifiers', () => {
  const fixture = {
    ...result, bs:{...result.bs,tr:20000,or:5000,py_tr:18000,py_or:4000,tp:8000,op:3000,inv:22000,ltBorr:20000},
    is:{...result.is,details:{SALE_A:100000,SALE_B:24000}},
    tb:[...result.tb,{acc:'trade_receivables',op:18000,dr:12000,cr:10000,cl:20000},
      {acc:'bank_operating',cl:75000},{acc:'cash_on_hand',cl:3000},{acc:'bank_charges',cl:91}],
  };
  const schedules = {
    tradeReceivables:[
      { customerName:'Private customer id',invoiceDate:'2026-05-01',dueDate:'2026-06-20',amount:'14000',paid:'2000'},
      { invoiceDate:'2026-06-15',dueDate:'2026-07-10',amount:8000,paid:0},
    ],
    otherDebtors:[{type:'PREPAID',amount:'2000'},{type:'DEPOSIT',amount:1500},{type:'RELATED_PARTY',amount:1500}],
    otherCreditors:[{type:'ACCRUAL',amount:2400},{type:'ADVANCE_RECEIVED',amount:600}],
    inventoryLedger:[{category:'MERCHANDISE',qty:5,unitCost:4000},{category:'FINISHED_GOODS',qty:2,unitCost:1000}],
    longTermBorrowings:[{loanType:'TERM_LOAN',openingBalance:30000,drawdown:0,repayment:10000}],
  };
  const opts={...base,result:fixture,schedules,bankLabels:{bank_operating:'Operating bank'},
    profitRules:{SALE_A:{type:'revenue',label:'Equipment sales'},SALE_B:{type:'revenue',label:'Service revenue'}},
    disclosures:{receivablesComment:{status:'provided',reference:'WP-AR-05',text:'Standard terms are 30 days.',textBm:'Terma biasa ialah 30 hari.'}}};
  const m = buildStatutoryDraft(opts);
  const en=renderStatutoryDraftHtml(m), word=renderStatutoryDraftHtml(m,'word');
  const bm=renderStatutoryDraftHtml(buildStatutoryDraft({...opts,lang:'BM'}));
  for(const html of [en,word]){
    const n5=html.match(/<h2>\d+\. Trade and other receivables<\/h2>([\s\S]*?)<\/article>/)[1];
    assert.match(n5, /2026 · RM.*2025 · RM/);
    for(const [label,current,prior] of [
      ['Trade receivables','20,000.00','18,000.00'],['Prepayments','2,000.00','—'],
      ['Deposits paid','1,500.00','—'],['Amounts due from related parties','1,500.00','—'],
      ['Other receivables and prepayments','5,000.00','4,000.00'],
      ['Total trade and other receivables','25,000.00','22,000.00'],
    ]) assert.ok(n5.includes(label+'</span>') && new RegExp(label+'</span><span[^>]*>'+current+'</span><span[^>]*>'+prior+'</span>').test(n5),label);
    assert.match(n5, /<p[^>]*>.*Standard terms are 30 days\. Source reference: WP-AR-05/);
    for(const [label,amount] of [['Accruals','2,400.00'],['Advances received','600.00'],['Term loans','20,000.00'],
      ['Cash at bank as recorded','75,000.00'],['Cash on hand','3,000.00'],['Merchandise','20,000.00'],['Finished goods','2,000.00'],
      ['Equipment sales','100,000.00'],['Service revenue','24,000.00']]) assert.match(html,new RegExp(label+'</span><span[^>]*>'+amount+'</span>'));
    const receivablesNo = m.notes.find(n=>n.title.includes('Trade and other receivables')).title.split('.')[0];
    assert.match(html,new RegExp('href="#note-'+receivablesNo+'"'));
    assert.doesNotMatch(html,/Evidence outstanding before issue|Not supplied or not supported/);
    assert.doesNotMatch(html,/Private customer id|bank_charges|Operating bank|Trade receivables ageing|Trade payables ledger movement|Capital allowance absorbed in estimator|<table(?:\s|>)/i);
  }
  assert.match(bm,/Prabayaran<\/span><span[^>]*>2,000\.00/);
  assert.match(bm,/Deposit dibayar<\/span><span[^>]*>1,500\.00/);
  assert.match(bm,/Terma biasa ialah 30 hari/);
  assert.deepEqual(get(m,'position','Other receivables'),[5000,4000]);
  const sheets = statutoryDraftWorkbookRows(m);
  assert.deepEqual(sheets.find(x=>x.name==='Notes').rows.find(([line])=>line==='Deposits paid'),['Deposits paid',1500,null]);
  const wp=sheets.find(x=>x.name==='Working Papers').rows;
  assert.deepEqual(wp.find(([line])=>line==='Operating bank'),['Operating bank',75000,null]);
  assert.deepEqual(wp.find(([line])=>line==='1–30 days past due'),['1–30 days past due',12000,null]);
  assert.deepEqual(wp.find(([line])=>line==='Posted debits'),['Posted debits',12000,null]);
  assert.deepEqual(wp.find(([line])=>line==='Capital allowance absorbed in estimator'),['Capital allowance absorbed in estimator',-12000,null]);
});

test('mismatched or future-dated receivable details are not presented as reconciled or nil', () => {
  const fixture={...result,bs:{...result.bs,tr:20000,or:5000}};
  const m=buildStatutoryDraft({...base,result:fixture,schedules:{
    tradeReceivables:[{invoiceDate:'2026-07-01',dueDate:'2026-07-10',amount:20000,paid:0}],
    otherDebtors:[{type:'DEPOSIT',amount:3000}],
  }});
  const html=renderStatutoryDraftHtml(m);
  assert.ok(statutoryDraftWorkbookRows(m).find(x=>x.name==='Working Papers').rows.some(([x])=>x?.includes('Trade receivables ageing: no usable breakdown was supplied')));
  assert.ok(statutoryDraftWorkbookRows(m).find(x=>x.name==='Working Papers').rows.some(([x])=>x?.includes('the schedule totals RM 3,000.00 and does not reconcile to the statement balance of RM 5,000.00')));
  assert.doesNotMatch(html,/the schedule totals RM 3,000/);
  assert.doesNotMatch(html,/Not past due<\/span>|Deposits paid<\/span>/);
  assert.deepEqual(get(m,'position','Other receivables'),[5000,null]);
});


test('revenue compares only reconciled category schedules and retains the reported total',()=>{
  const fixture={...result,is:{...result.is,details:{SALES:100000,SERVICE_REVENUE:24000}}};
  const profitRules={SALES:{type:'revenue'},SERVICE_REVENUE:{type:'revenue'}};
  const opts={...base,standard:'MFRS',result:fixture,profitRules};
  const disclosure=model=>model.notes.find(n=>n.title.includes('Revenue and material expenses')).rows.filter(r=>['Sales','Services','Total revenue'].includes(r.label)).map(r=>r.values);
  assert.deepEqual(disclosure(buildStatutoryDraft({...opts,priorRevenue:{SALES:80000,SERVICE_REVENUE:20000}})),[[100000,80000],[24000,20000],[124000,100000]]);
  assert.deepEqual(disclosure(buildStatutoryDraft({...opts,priorRevenue:{SALES:70000}})),[[100000,null],[24000,null],[124000,100000]]);
  assert.deepEqual(disclosure(buildStatutoryDraft({...opts,result:{...fixture,is:{...fixture.is,details:{SALES:100000}}}})),[[124000,100000]]);
});
