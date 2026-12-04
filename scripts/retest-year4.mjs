import XLSX from 'xlsx';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { writeFileSync,readFileSync,mkdtempSync,mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const require = createRequire(resolve(process.env.PLAYWRIGHT_DEPS_DIR || '.', 'package.json'));
const { chromium } = require('playwright-core');
const engine = { headless:true };
if (process.env.ASHCORE_SERVERLESS_CHROMIUM === '1') {
  const sp = require('@sparticuz/chromium').default;
  Object.assign(engine,{executablePath:await sp.executablePath(),args:sp.args});
}
const b=await chromium.launch(engine);
const ctx=await b.newContext({acceptDownloads:true,viewport:{width:1440,height:960}});
const page=await ctx.newPage();page.setDefaultTimeout(6000);
const url=process.env.ASHCORE_TEST_URL || 'http://127.0.0.1:4173';
const out=process.env.ASHCORE_EVIDENCE_DIR || mkdtempSync(resolve(tmpdir(),'ashcore-year4-'));
mkdirSync(out+'/inputs',{recursive:true});mkdirSync(out+'/exports',{recursive:true});
console.log('Evidence directory:',out);
const checks=[];const dialogs=[];const errors=[];const cls=[];
const print=(a,o)=>{const row={step:a,observed:o};checks.push(row);console.log(JSON.stringify(row));writeFileSync(out+'/Browser-Checks.json',JSON.stringify(checks,null,2));};
page.on('dialog',async d=>{dialogs.push(d.message());await d.accept();});
page.on('pageerror',e=>{errors.push(String(e));console.error(e);});
const btn=name=>page.getByRole('button',{name});const exact=name=>page.getByRole('button',{name,exact:true});
const nav=name=>page.locator('nav').getByRole('button',{name}).click();
const esc=v=>v.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const parent=loc=>loc.locator('..');
const wait=()=>page.waitForTimeout(180);
const load=async data=>{await page.locator('input[accept=".json"]').setInputFiles({name:'session.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});await wait();};
const save=async name=>{const [dl]=await Promise.all([page.waitForEvent('download'),btn(/💾 Save/).click()]);await dl.saveAs(out+'/'+name+'.json');return JSON.parse(readFileSync(out+'/'+name+'.json','utf8'));};
const cashLedger=[{id:'bank-c',accountName:'Synthetic current',bankName:'Control Bank',accountNo:'SYN123',openingBalance:80000,closingBalance:75000,reconciled:true}];
const start={version:'2.1',companyName:'Meranti Office Supply Sdn Bhd (Synthetic)',companyRegNo:'SYNTHETIC-ONLY',companyType:'SDN_BHD',accountingStandard:'MPERS',financialYearEnd:'12',currentYear:2025,priorFSYear:2024,isNewCompany:false,incorporationDate:'2022-01-01',effectiveTaxYear:2025,
paidUpCapital:'60000',grossBusinessIncome:'124000',smeReview:{confirmed:true,assessmentYear:'2025',incorporatedResident:true,groupCleared:true,foreignOwnership:'0'},
banks:[{id:'control',name:'Control Bank',accNo:'SYN123'}],bankStatements:{},txs:[],cashTxs:[],ob:{},
ppeRegister:[],inventoryLedger:[],tradeReceivables:[],tradePayables:[],otherDebtors:[],otherCreditors:[],cashBankLedger:cashLedger,shortTermBorrowings:[],longTermBorrowings:[],caScheduleItems:[],fsSnapshots:[],adjustmentLog:[],manualJournals:[]};
const priorBS={'PPE - At Cost':60000,'PPE - Accumulated Depreciation':18000,'Inventory':20000,'Trade Receivables':18000,'Cash & Bank':80000,'Short Term Borrowings':30000,'Trade Payables':12000,'Other Payables':4000,'Tax Payable':3000,'Share Capital':60000,'Retained Profits':51000};
const priorIS={'Sales Revenue':100000,'Purchases':53000,'Rental':18000,'Depreciation':6000,'Interest Expense':3000,'Tax Expense':3000};
const t=[
 ['2025-01-02','Counter sales batch 01',0,90000,'SALES'],
 ['2025-01-03','Receipt from opening customer receivable',0,18000,'RECEIPT_DEBTOR'],
 ['2025-01-04','Cash stock purchase',40000,0,'PURCHASE'],
 ['2025-01-05','Pay supplier opening invoice',12000,0,'PAY_SUPPLIER'],
 ['2025-01-06','Pay creditor opening accrual',4000,0,'PAY_CREDITOR'],
 ['2025-01-07','Capitalised office equipment invoice',20000,0,'FIXED_ASSET'],
 ['2025-06-05','Customer B partial settlement credit invoice',0,10000,'RECEIPT_DEBTOR'],
 ['2025-06-06','Supplier B partial settlement stock invoice',16000,0,'PAY_SUPPLIER'],
 ['2025-06-07','Premises rent',15000,0,'RENT'],
 ['2025-06-08','Loan interest',3000,0,'INTEREST_EXP'],
 ['2025-06-09','Short term loan principal repayment',10000,0,'LOAN_REPAY_ST'],
 ['2025-06-10','Income tax prior YA balance',3000,0,'TAX_PAYMENT']
];
writeFileSync(out+'/inputs/Starter-Identity-and-Bank.json',JSON.stringify(start,null,2));
writeFileSync(out+'/inputs/FY2024-Prior-Accounts.json',JSON.stringify({income:priorIS,balance:priorBS},null,2));
const csv=list=>'Date,Description,Debit,Credit\n'+list.map(r=>r.slice(0,4).join(',')).join('\n')+'\n';
const rawfile=(name,list)=>{const body=csv(list);writeFileSync(out+'/inputs/'+name,body);return {name,mimeType:'text/csv',buffer:Buffer.from(body)};};
async function upload(name,month, rows){
 await nav(/Upload/);
 const main=page.locator('main');
 await main.locator('select').nth(0).selectOption('control');
 await main.locator('select').nth(1).selectOption({label:month[0]+month.slice(1).toLowerCase()+' 2025'});
 const file=rawfile(name,rows);
 await main.locator('input[type=file]').setInputFiles(file);
 await page.getByText(new RegExp(esc(name)+': added')).last().waitFor();
 return file;
}
async function voucher(type,desc,amt,ref,classification,date='2025-06-12'){
 await nav(/^💵 Cash/);
 await page.locator('main input[type=date]').fill(date);
 await page.locator('main select').first().selectOption(type);
 await page.getByPlaceholder('e.g. Office supplies').fill(desc);
 await page.locator('main input[type=text]').nth(1).fill(ref);
 await page.getByPlaceholder('0.00',{exact:true}).fill(String(amt));
 if(classification)await page.locator('main select').nth(1).selectOption(classification);
 else if(type.includes('bank'))await page.getByLabel('New transfer bank').selectOption('control');
 await exact('+ Add Cash Voucher').click();
}
async function invoice(people,kind,n,name,number,date,due,amt,paid,acct){
 await exact(kind==='AR'?'+ Add Customer':'+ Add Supplier').click();
 const el=page.getByPlaceholder(people,{exact:true}).nth(n);await el.fill(name);
 const r=parent(el);
 await r.getByPlaceholder('INV#').fill(number);
 await r.locator('input[type=number]').nth(0).fill(String(amt));
 await r.locator('input[type=number]').nth(1).fill(String(paid));
 await r.getByLabel(kind+' document date').fill(date);
 await r.getByLabel(kind+' due date').fill(due);
 if(acct) await r.getByLabel(kind+' posting account').selectOption(acct);
 await page.waitForTimeout(12);
}
async function asset(i,name,cost,acc,date){
 await exact('+ Add Asset').click();
 const el=page.getByPlaceholder('Asset name').nth(i);await el.fill(name);
 const r=parent(el);await r.locator('select').first().selectOption('OFFICE_EQUIPMENT');
 await r.locator('input[type=date]').fill(date);
 await r.locator('input[type=number]').nth(0).fill(String(cost));
 await r.locator('input[type=number]').nth(1).fill(String(acc));
 await r.locator('input[type=checkbox]').check();
}
async function generate(){
 await nav(/Opening$/);await btn(/Generate FS/).click();await page.getByText('Journal Entries',{exact:true}).waitFor();
}
async function viewTax(){
 await nav(/^💵 Tax$/);await page.getByRole('heading',{name:'Capital Allowance Schedule'}).waitFor();
 return page.getByRole('region',{name:'Capital Allowance Schedule'});
}
try{
 await page.goto(url);await load(start);
 await nav(/Prior FS/);
 for(const [label,value] of Object.entries({...priorIS,...priorBS})){
   const field=page.locator('main input').filter({visible:true}).and(page.locator('input[value='+JSON.stringify(label)+']'));
   await parent(field.first()).locator('input[type=number]').fill(String(value));
 }
 for (const [label, value] of [
   ['Prior opening cash (RM)','65000'],['Prior operating cash flow (RM)','30000'],
   ['Prior investing cash flow (RM)','-10000'],['Prior financing cash flow (RM)','-5000'],
   ['Prior closing cash (RM)','80000'],['Prior cash-flow source reference','Synthetic FY2024 signed cash-flow control'],
 ]) await page.getByLabel(label,{exact:true}).fill(value);
 await page.getByLabel('Confirm these totals against the sourced prior cash-flow statement',{exact:true}).check();
 await page.getByText('Prior cash-flow totals reconcile to prior balance sheet cash.',{exact:true}).waitFor();
 await btn(/Apply Prior Year Balances to Opening Balances/).click();
 const priorSave=await save('Stage-1-Applied-Prior-Accounts');
 assert.equal(Object.values(priorSave.ob).reduce((a,b)=>a+b,0),0);
 assert.equal(priorSave.ob.accumulated_depreciation,-18000);assert.equal(priorSave.ob.bank_control_bank,80000);
 print('FY2024 prior accounts manually keyed then applied',priorSave.ob);
 const jan=await upload('2025-01-Control-Bank.csv','JAN',t.slice(0,6));
 await upload('2025-06-Control-Bank.csv','JUN',t.slice(6));
 await nav(/Classify/);
 for(const [date,desc,debit,credit,wanted] of t){
  const row=parent(page.locator('span[title='+JSON.stringify(desc)+']').last()); const s=row.locator('select');
  const guessed=await s.inputValue();if(guessed!==wanted)await s.selectOption(wanted);
  cls.push({desc,guessed,wanted,manual:guessed!==wanted,net:credit-debit});
 }
 print('Actual raw CSV classification suggestions reviewed in UI',cls);
 assert.equal(cls.filter(row=>row.manual).length,0,'the previously missed explicit settlement descriptions now map to the correct accounts');
 const csave=await save('Stage-2-Bank-Classified');assert.equal(csave.txs.length,t.length);
 await voucher('in','Petty cash sales',4000,'CV-SALE','SALES');
 await voucher('out','Petty cash office supplies',1000,'CV-SPEND','OFFICE_SUPPLIES');
 await nav(/Subledger$/);
 await asset(0,'Opening office fittings',60000,18000,'2022-01-01');
 await asset(1,'New office fittings',20000,0,'2025-01-02');
 await exact('+ Add Item').click();
 const stock=parent(page.getByPlaceholder('SKU'));await stock.getByPlaceholder('SKU').fill('OF-01');await stock.getByPlaceholder('Item name').fill('Closing count at cost');await stock.locator('input[type=number]').nth(0).fill('220');await stock.locator('input[type=number]').nth(1).fill('100');
 await invoice('Customer','AR',0,'Opening Customer','AR-2024','2024-12-01','2025-01-15',18000,18000,'');
 await invoice('Customer','AR',1,'Customer B','AR-2025','2025-05-10','2025-06-10',30000,10000,'sales');
 await invoice('Supplier','AP',0,'Opening Supplier','AP-2024','2024-12-01','2025-01-15',12000,12000,'');
 await invoice('Supplier','AP',1,'Supplier B','AP-2025','2025-05-15','2025-06-15',24000,16000,'purchase');
 await parent(page.getByText('📑 Other Creditors',{exact:true})).getByRole('button',{name:'+ Add',exact:true}).click();
 const c=parent(page.getByPlaceholder('Description',{exact:true}).last());await c.getByPlaceholder('Description',{exact:true}).fill('Accrued FY2025 audit fees');await c.locator('select').selectOption('ACCRUAL');await c.locator('input[type=number]').fill('5000');
 await exact('+ Add Loan').first().click();
 const l=parent(page.getByPlaceholder('Lender name'));await l.getByPlaceholder('Lender name').fill('Control Bank');await l.locator('select').selectOption('SHORT_TERM_LOAN');await l.locator('input[type=number]').nth(0).fill('30000');await l.locator('input[type=number]').nth(2).fill('10000');
 for(const [f,v] of [['date','2025-12-31'],['ref','ACCRUAL-Y4'],['desc','Accrued FY2025 audit fees'],['amount','5000']]) await page.getByLabel('Journal '+f,{exact:true}).fill(v);
 await page.getByLabel('Journal debit',{exact:true}).selectOption('audit_fee');await page.getByLabel('Journal credit',{exact:true}).selectOption('other_payables');await exact('Add journal').click();
 await generate();
 const pre=await save('Stage-3-Before-CA-Confirmation');
 print('Before CA verification: no allowance taken',{ca:pre.res.taxComputation.capitalAllowance,warnings:pre.res.postingIssues,controls:pre.res.controlIssues});
 const tax=await viewTax();
 for(const [i,name,first] of [[0,'Opening office fittings','2022-01-01'],[1,'New office fittings','2025-01-02']]){
   const row=tax.getByText('PPE · '+name,{exact:true}).locator('../..');
   await row.getByLabel('First qualifying business use').fill(first);
   if(i===0)await row.getByLabel('Opening tax residual (RM)').fill('30000');
   await row.getByLabel('Owned and in qualifying business use at period end').check();
 }
 const taxLines=await tax.innerText();
 writeFileSync(out+'/CA-Schedule.txt',taxLines);
 await generate();
 const clean=await save('Meranti-FY2025-Baseline');
 const {res:r}=clean, tb=Object.fromEntries(r.tb.map(o=>[o.acc,o.cl]));
 const observed={revenue:r.is.rev,cogs:r.is.cos,admin:r.is.adm,dep:r.is.dep,fin:r.is.fin,pbt:r.is.pbt,
    ca:r.taxComputation.capitalAllowance,taxBase:r.taxComputation.taxableIncome,tax:r.is.tax,pat:r.is.np,
    totalAssets:r.bs.totA,totalLiab:r.bs.totL,equity:r.bs.totE,
    cash:r.bs.cash,openCash:r.cf.openingCash,cfo:r.cf.netOperating,cfi:r.cf.netInvesting,cff:r.cf.netFinancing,
    cashClose:r.cf.closingCash,tbZero:r.tb.reduce((s,x)=>s+x.cl,0),bsGap:r.bs.totA-r.bs.totL-r.bs.totE,cfGap:r.cf.difference};
 const expected={revenue:124000,cogs:62000,admin:29000,dep:8000,fin:3000,pbt:30000,
   ca:12000,taxBase:26000,tax:3900,pat:26100,totalAssets:174000,totalLiab:36900,equity:137100,
   cash:78000,openCash:80000,cfo:28000,cfi:-20000,cff:-10000,cashClose:78000,tbZero:0,bsGap:0,cfGap:0};
 const diffs=Object.keys(expected).filter(k=>Math.abs(expected[k]-observed[k])>=0.01||!Number.isFinite(observed[k])).map(k=>({metric:k,expected:expected[k],observed:observed[k]}));
 print('Independent reconciliation to browser-generated TB, IS, BS, CF and CA',{expected,observed,diffs,tb,controlIssues:r.controlIssues,postingIssues:r.postingIssues,caSchedule:taxLines});
 assert.deepEqual(diffs,[]);assert.deepEqual(r.controlIssues,[]);assert.deepEqual(r.postingIssues,[]);
 print('Cash journals',r.jes.filter(j=>j.source==='Cash'));
 for(const [tab,name] of [[/^⚖️ TB$/,'Trial-Balance'],[/^📈 P&L$/,'Income-Statement'],[/^📊 BS$/,'Balance-Sheet'],[/^💸 CF$/,'Cash-Flow'],[/^📊 Dashboard$/,'Dashboard']]){
   await nav(tab);await wait();const v=await page.locator('main').innerText();
   writeFileSync(out+'/'+name+'.txt',v);if(name==='Dashboard')await page.screenshot({path:out+'/Dashboard.png',fullPage:true});
 }
 await viewTax();await page.screenshot({path:out+'/CA-Schedule.png',fullPage:true});
 for(const [label,suffix] of [[/English \(\.doc\)/,'Statutory-EN.doc'],[/Bahasa Malaysia \(\.doc\)/,'Statutory-BM.doc'],[/English \(\.xlsx\)/,'Statements-EN.xlsx'],[/Bahasa Malaysia \(\.xlsx\)/,'Statements-BM.xlsx'],[/English \(\.html\)/,'Statutory-EN.html'],[/Bahasa Malaysia \(\.html\)/,'Statutory-BM.html'],[/PowerPoint EN/,'Management-EN.pptx'],[/PowerPoint BM/,'Management-BM.pptx']]){
  try{
   if(!await page.getByText(label).first().isVisible())await exact('Export').click();
   const [d]=await Promise.all([page.waitForEvent('download',{timeout:4000}),page.getByText(label).first().click({timeout:3500})]);await d.saveAs(out+'/exports/'+suffix);print('Downloaded '+suffix,d.suggestedFilename());
  }catch(e){print('Export failed '+suffix,{error:e.message,dialogs:[...dialogs]});throw e;}
 }
 for(const [label,suffix] of [[/English \(Print\/PDF\)/,'MA-EN.pdf'],[/Bahasa Malaysia \(Print\/PDF\)/,'MA-BM.pdf'],[/English \(\.pdf\)/,'Statutory-EN.pdf'],[/Bahasa Malaysia \(\.pdf\)/,'Statutory-BM.pdf'],[/^🇬🇧 PDF English$/,'Management-EN.pdf'],[/^🇲🇾 PDF Bahasa Malaysia$/,'Management-BM.pdf']]){
  try{
   if(!await page.getByText(label).first().isVisible())await exact('Export').click();
   await page.getByText(label).first().click({timeout:3000});
   const iframe=page.locator('iframe').last();
   await iframe.waitFor();
   const doc=await iframe.contentFrame().locator('html').evaluate(x=>x.outerHTML);
   const printPage=await ctx.newPage();await printPage.setContent(doc);await printPage.pdf({path:out+'/exports/'+suffix,format:'A4',printBackground:true});await printPage.close();
   print('PDF preview opened and printed '+suffix,{draft:/DRAFT|DRAF/i.test(doc),bytes:doc.length});
   const close=exact('✕ Close');if(await close.count()) await close.click({timeout:1500}).catch(()=>{});
  }catch(e){print('PDF check '+suffix,{error:e.message,dialogs:[...dialogs]});throw e;}
 }
 // Exercise the same combined imported bank row and voucher as the original failed UAT.
 await page.goto(url);
 clean.cashBankLedger=clean.cashBankLedger.map(row=>({...row,closingBalance:73000})); await load(clean);
 await upload('2025-09-Control-Bank-Transfer.csv','SEP',[['2025-09-01','Petty cash float top-up',2000,0]]);
 await nav(/Classify/);
 await parent(page.locator('span[title="Petty cash float top-up"]').last()).locator('select').selectOption('CASH_TRANSFER');
 await voucher('bank_to_cash','Float from Control Bank',2000,'FLOAT-01',null,'2025-09-01');
 await generate();
 const pending=await save('Meranti-FY2025-Pending-Transfer');
 assert.equal(pending.res.postingIssues.filter(x=>/Bank cash-transfer row|Cash transfer voucher/.test(x)).length,2);
 await exact('Export').click();
 assert.match(dialogs.at(-1),/Export is blocked/);
 print('Pending bank plus voucher blocks export before matching',pending.res.postingIssues);
 await nav(/^💵 Cash/);
 const match=page.getByLabel('Confirm bank statement row FLOAT-01',{exact:true}); assert.equal(await match.locator('option').count(),2);
 await match.selectOption({index:1});
 await generate();
 const tr=await save('Meranti-FY2025-Matched-Transfer');
 assert.deepEqual(tr.res.postingIssues,[]);assert.deepEqual(tr.res.controlIssues,[]);
 assert.equal(tr.res.bs.cash,78000);assert.equal(tr.res.cf.closingCash,78000);
 assert.equal(tr.res.tb.find(row=>row.acc==='bank_control_bank').cl,73000);
 assert.equal(tr.res.tb.find(row=>row.acc==='cash_on_hand').cl,5000);
 assert.equal(tr.res.jes.filter(j=>j.source==='Matched bank and cash voucher').length,1);
 print('Matched transfer: exactly one journal, balances and cash flow agree',{bank:73000,petty:5000,cf:78000,matched:tr.res.jes.filter(j=>j.source==='Matched bank and cash voucher')});
 await nav(/^⚖️ TB$/);
 let [f]=await Promise.all([page.waitForEvent('download'),btn(/Export TB \(Excel\)/).click()]);await f.saveAs(out+'/exports/Trial-Balance.xlsx');
 await nav(/Subledger$/);
 const rr=page.getByRole('region',{name:'Subledger roll-forward'});const tbl=await rr.innerText();
 assert.match(tbl,/GL net movement/);assert.match(tbl,/20,000/);writeFileSync(out+'/Roll-Forward.txt',tbl);
 [f]=await Promise.all([page.waitForEvent('download'),btn(/Export COA/).click()]);await f.saveAs(out+'/exports/Chart-of-Accounts.xlsx');
 const dual={...tr,banks:[...tr.banks,{id:'reserve',name:'Reserve Bank',accNo:'synthetic'}],ob:{...tr.ob,bank_control_bank:60000,bank_reserve_bank:18000,cash_on_hand:2000}};
 await page.goto(url);await load(dual);
 await nav(/Prior FS/);await btn(/Apply Prior Year Balances to Opening Balances/).click();
 const after=await save('Meranti-MultiBank-Opening');
 for(const [key,value] of Object.entries({bank_control_bank:60000,bank_reserve_bank:18000,cash_on_hand:2000}))assert.equal(after.ob[key],value);
 print('Prior Apply preserved explicit two-bank and petty-cash opening allocation',{main:60000,reserve:18000,petty:2000});
 const rows=(name,sheet)=>XLSX.utils.sheet_to_json(XLSX.read(readFileSync(out+'/exports/'+name),{type:'buffer'}).Sheets[sheet],{header:1,defval:null});
 const tbrows=rows('Trial-Balance.xlsx','Trial Balance');
 const coa=rows('Chart-of-Accounts.xlsx','COA');
 const cfrows=rows('Statements-EN.xlsx','Cash Flow');
 const bmrows=rows('Statements-BM.xlsx','Aliran Tunai');
 assert.deepEqual(cfrows.find(row=>row[0]==='Net cash from operating activities').slice(1,3),[28000,30000]);
 assert.deepEqual(cfrows.find(row=>row[0]==='Net cash from investing activities').slice(1,3),[-20000,-10000]);
 assert.deepEqual(cfrows.find(row=>row[0]==='Net cash from financing activities').slice(1,3),[-10000,-5000]);
 assert.deepEqual(bmrows.find(row=>row[0]==='Tunai bersih daripada aktiviti operasi').slice(1,3),[28000,30000]);
 for (const f of ['Statutory-EN.html','Statutory-EN.doc']) {
  const text=readFileSync(out+'/exports/'+f,'utf8');
  assert.match(text,/31 December 2025/);
  for(const value of ['28,000.00','20,000.00','10,000.00','78,000.00','65,000.00','80,000.00']) assert.ok(text.includes(value), f+': '+value);
  assert.doesNotMatch(text,/undefined december|is secured by a charge|no material reconciling items/i);
 }
 print('Verified FY2024 comparative cash totals and FY2025 export tie-out', {priorOpening:65000,priorOperating:30000,priorInvesting:-10000,priorFinancing:-5000,priorClosing:80000});
 assert.deepEqual(tbrows.find(row=>row[2]==='fixed_asset').slice(3,9),[60000,0,20000,0,80000,0]);
 assert.equal(String(tbrows.find(row=>row[2]==='accumulated_depreciation')[0]),'1100');
 assert.equal(tbrows.find(row=>row[2]==='share_capital')[8],60000);
 assert.equal(tbrows.find(row=>row[2]==='bank_control_bank')[7],73000);
 for(const code of ['4020','6020','2820']) assert.ok(coa.some(row=>String(row[0])===code));
 assert.ok(!tbrows.some(row=>row[0]==='UNMAPPED'));
 await load(after); await nav(/Subledger$/); await page.getByText('Client chart labels and account codes',{exact:true}).click();
 await page.getByLabel('Chart label 4020',{exact:true}).fill('Service sales - Meranti');
 const withLabel=await save('Meranti-Client-Chart-Labels'); assert.equal(withLabel.chartLabels['4020'],'Service sales - Meranti');
 print('Full chart and closing TB export verified; client label saved',{codes:['4020','6020','2820'],fixedAssetCloseDebit:80000,capitalCloseCredit:60000,bankCloseDebit:73000});
 assert.deepEqual(errors,[]);
 print('Browser runtime errors',errors);
}catch(e){print('Harness stopped',{error:e.message,dialogs,errors});await page.screenshot({path:out+'/Failure.png',fullPage:true});process.exitCode=1;}
await b.close();
