import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const require = createRequire(resolve(process.env.PLAYWRIGHT_DEPS_DIR || '.', 'package.json'));
const { chromium } = require('playwright-core');
let options = { headless: true };
if (process.env.ASHCORE_SERVERLESS_CHROMIUM === '1') {
  const sp = require('@sparticuz/chromium');
  options = { ...options, executablePath: await sp.default.executablePath(), args:sp.default.args };
}
const b = await chromium.launch(options);
const dir = fileURLToPath(new URL('../tests/fixtures/accrual', import.meta.url));
const out = mkdtempSync(resolve(tmpdir(),'ashcore-retest-'));
console.log('Evidence directory:',out);
const cases={};
for(const line of readFileSync(dir+'/expected.csv','utf8').trim().split(/\r?\n/).slice(1)){
 const [c,k,v]=line.split(','); (cases[c] ??= {})[k]=+v;
}
const actual = ({is,bs,cf,taxComputation:t}) => ({
 revenue:is.rev,cogs:is.cos,opex:is.adm-is.dep,dep:is.dep,interest:is.fin,pbt:is.pbt,
 ar:bs.tr,inventory:bs.inv,ap:bs.tp,ppe:bs.ppe,loan:bs.stBorr+bs.ltBorr,cash:bs.cash,priorCash:cf.openingCash,
 bsAssets:bs.totA,bsEquity:bs.totE,bsGap:bs.totA-bs.totL-bs.totE,cfo:cf.netOperating,cfi:cf.netInvesting,
 cff:cf.netFinancing,cfClose:cf.closingCash,cfGap:cf.difference,ca:t.capitalAllowance,taxBase:t.taxableIncome,
 taxExpense:is.tax,netTax:t.netTax,taxPayable:bs.taxPay,taxPaid:cf.taxPaid
});
let failures=0;
const tested={};
const ctx=await b.newContext({acceptDownloads:true});
const page=await ctx.newPage();
page.setDefaultTimeout(8000);
let dialogs=[];let pageErrors=[];
page.on('pageerror',e=>pageErrors.push(String(e)));
page.on('dialog',async d=>{dialogs.push(d.message());await d.accept()});
const url=process.env.ASHCORE_TEST_URL || 'http://127.0.0.1:4173';
async function loadData(data){
 await page.goto(url);
 dialogs=[];pageErrors=[];
 await page.locator('input[accept=".json"]').setInputFiles({name:'input.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
 await page.getByRole('button',{name:/Opening$/}).click();
}
async function generate(){
 await page.getByRole('button',{name:/Generate FS/}).click();
 await page.getByText('Journal Entries',{exact:true}).waitFor();
}
async function save(name){
 const [d]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/Save$/,exact:false}).filter({hasText:'💾'}).click()]);
 await d.saveAs(out+'/'+name+'-output.json');
 return JSON.parse(readFileSync(out+'/'+name+'-output.json','utf8'));
}
for(const [name,expected] of Object.entries(cases)){
 try{
 const data=JSON.parse(readFileSync(`${dir}/${name}-input.json`));
 await loadData(data); await generate();
 const {res}=await save(name);
 tested[name] = { data, res };
 const a=actual(res); 
 const diffs=Object.entries(expected).filter(([k,v])=>Math.abs(a[k]-v)>=0.01 || !Number.isFinite(a[k]));
 console.log(name,{pbt:a.pbt,tax:a.netTax,cash:a.cash, diffs:diffs.map(([k,v])=>[k,v,a[k]]),control:res.controlIssues,posting:res.postingIssues,errors:pageErrors});
 if(diffs.length || res.controlIssues.length || res.postingIssues.length || pageErrors.length){failures++;continue;}
 assert.equal(res.tb.reduce((sum,r)=>sum+r.cl,0),0);
 for (const [acct,v] of [['trade_receivables',a.ar],['trade_payables',-a.ap],['inventory',a.inventory],['tax_payable',-a.taxPayable]]){
  assert.ok(Math.abs((res.tb.find(row=>row.acc===acct)?.cl||0)-v)<0.01,acct);
 }
 assert.equal(res.jes.find(j=>j.ref==='SL-DEP:close').date,data.currentYear+'-12-31');
 if(a.taxExpense) assert.equal(res.jes.find(j=>j.ref==='SL-TAX:close').entries[0].dr,a.taxExpense);
 await page.getByRole('button',{name:'Export',exact:true}).click();
 assert.deepEqual(dialogs,[]);
 }catch(e){failures++;console.log('FAILED',name,e.message,dialogs,pageErrors);}
}
try {
 for (const entity of ['SDN','SOLE','BHD']) {
   const y1 = tested[entity+'-Y1'].res;
   const y2 = tested[entity+'-Y2'].data.ob;
   for (const [acct, v] of [
     ['bank_uat_bank', y1.bs.cash], ['inventory', y1.bs.inv], ['trade_receivables', y1.bs.tr],
     ['trade_payables', -y1.bs.tp], ['short_term_loan', -y1.bs.stBorr], ['fixed_asset', y1.bs.ppe_cost],
     ['accumulated_depreciation', -y1.bs.ppe_accDep], ['retained_profits', -y1.is.np], ['tax_payable', -y1.bs.taxPay]
   ]) assert.equal(y2[acct] || 0, v || 0, entity + ' carry-forward: ' + acct);
 }
 console.log('All three Year 1 closings agree with the independently supplied Year 2 openings');
 const d = JSON.parse(readFileSync(dir+'/SDN-Y1-input.json'));
 d.otherDebtors = [{id:'OD-1',description:'Unsupported matched debtor',type:'OTHER',amount:1000}];
 d.otherCreditors = [{id:'OC-1',description:'Unsupported matched creditor',type:'OTHER',amount:1000}];
 await loadData(d); await generate();
 const {res} = await save('NEGATIVE-offset-controls');
 assert.equal(res.cf.difference,0);
 assert.equal(res.bs.totA-res.bs.totL-res.bs.totE,0);
 assert.equal(res.controlIssues.length,2);
 await page.getByRole('button',{name:'Export',exact:true}).click();
 assert.match(dialogs.at(-1), /Export is blocked/);
 console.log('Offsetting receivable/payable differences block export even when the statements balance');
 const reloaded = tested['SDN-Y1'].data;
 reloaded.txs[0].date = '2025-01-01';
 await loadData(reloaded);
 await page.getByRole('button',{name:/Generate FS/}).click();
 assert.match(dialogs.at(-1), /out-of-period dates/);
 console.log('Saved out-of-period transaction blocked at generation');
} catch (e) { failures++; console.error(e); }
await b.close();
process.exitCode=failures?1:0;
