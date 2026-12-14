// Run with npm run build, then point this script to the compiled folder.
// Requires Playwright in the testing environment, not in the app bundle.
const {chromium}=require(process.env.ASHCORE_PLAYWRIGHT || 'playwright');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..');
const fixture=n=>JSON.parse(fs.readFileSync(repo+'/tests/fixtures/accrual/'+n+'-input.json'));
const report={};
(async()=>{
 const base=path.resolve(process.argv[2] || path.join(repo,'docs'));
 const srv=http.createServer((req,res)=>{
   const pathname=new URL(req.url,'http://127.0.0.1').pathname;
   const relative=pathname==='/'?'index.html':pathname.slice(1);
   if (!/^(?:index\.html|vite\.svg|assets\/[a-zA-Z0-9_.-]+)$/.test(relative)) {res.writeHead(404);res.end();return;}
   const f=path.join(base,relative);
   if (!fs.existsSync(f)) {res.writeHead(404);res.end();return;}
   res.setHeader('Content-Type',f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.svg')?'image/svg+xml':'text/html');
   res.end(fs.readFileSync(f));
 });
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));
 let browser;
 try{
 browser=await chromium.launch({...(process.env.ASHCORE_CHROMIUM ? {executablePath:process.env.ASHCORE_CHROMIUM} : {}),headless:true,args:['--no-sandbox']});
 const url='http://127.0.0.1:'+srv.address().port+'/';
 const errs=[],dialogs=[];
 const create=async viewport=>{const p=await browser.newPage({viewport,acceptDownloads:true});p.setDefaultTimeout(8000);p.on('pageerror',e=>errs.push(e.message));p.on('dialog',async d=>{dialogs.push({type:d.type(),msg:d.message()});await d.accept();});await p.goto(url);return p;};
 const main=p=>p.locator('main');
 const nav=(p,n)=>p.locator('nav').first().getByRole('button',{name:n}).click();
 const prior=p=>nav(p,/Prior FS/);
 const load=async(p,data)=>{const [f]=await Promise.all([p.waitForEvent('filechooser'),p.getByRole('button',{name:/📂 Load/}).click()]);await f.setFiles({name:'synthetic-qa.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});await p.getByText(data.companyName,{exact:false}).first().waitFor();};
 const save=async p=>{const [f]=await Promise.all([p.waitForEvent('download'),p.getByRole('button',{name:/Save$/}).click()]);return JSON.parse(fs.readFileSync(await f.path(),'utf8'));};
 const generate=async p=>{await nav(p,/Opening/);await main(p).getByRole('button',{name:/Generate FS/}).click();await main(p).getByText('Journal Entries',{exact:true}).waitFor();return (await save(p)).res;};
 const clean=res=>{assert.deepEqual(res.postingIssues,[]);assert.deepEqual(res.controlIssues,[]);assert.equal(Math.round(res.tb.reduce((sum,r)=>sum+r.cl,0)*100),0,'TB');assert.equal(Math.round((res.bs.totA-res.bs.totL-res.bs.totE)*100),0,'BS');assert.equal(Math.round((res.cf.closingCash-res.bs.cash)*100),0,'CF close');};
 const money=(res,rev,profit,cash)=>{assert.equal(res.is.rev,rev);assert.equal(res.is.pbt,profit);assert.equal(res.bs.cash,cash);};
 const dims=async p=>{const v=await main(p).evaluate(e=>({w:window.innerWidth,doc:document.documentElement.scrollWidth,priorWidth:e.querySelector('.prior-financial-statements').clientWidth,priorScroll:e.querySelector('.prior-financial-statements').scrollWidth})); assert(v.doc<=v.w&&v.priorScroll<=v.priorWidth+1,JSON.stringify(v));return v;};
 const out=process.env.ASHCORE_QA_OUTPUT || path.join(require('os').tmpdir(),'ashcore-prior-qa');fs.mkdirSync(out,{recursive:true});

 // CASE 1: first-year fixture, including old comparative values from a previously
 // entered file. Hidden fields must not leak into the new entity's cash opening.
 const first=fixture('SDN-Y1'), prev=fixture('SDN-Y2');
 first.priorBSItems=prev.priorBSItems;
 first.priorISItems=prev.priorISItems;
 first.priorOpeningApplied=true;
 let p=await create({width:390,height:844});await load(p,first);await prior(p);await main(p).getByText(/first accounting period/i).waitFor();
 assert.equal(await main(p).getByText('Prior-year reporting details',{exact:false}).count(),0);
 assert.equal(await main(p).getByRole('button',{name:/apply opening/i}).count(),0);await dims(p);
 await main(p).getByRole('button',{name:/Continue to Banks/}).click();assert.equal(await main(p).locator('.prior-financial-statements').count(),0);
 let r=await generate(p);clean(r);money(r,120000,56000,145000);assert.equal(r.bs.py_cash,0);assert.equal(r.cf.openingCash,0);assert.equal((await save(p)).priorOpeningApplied,false);
 report.first={revenue:r.is.rev,pbt:r.is.pbt,openingCash:r.cf.openingCash,closingCash:r.bs.cash,pass:true};await p.close();

 // CASE 2: one bank, use a matching ledger carried forward from the reviewed prior balance sheet.
 const second=fixture('SDN-Y2');second.ob={};
 p=await create({width:1440,height:900});await load(p,second);await prior(p);
 assert(!(await main(p).getByLabel('Prior period start').isVisible()));
 assert(await main(p).getByRole('button',{name:'Manual Entry'}).isVisible());
 const order=await main(p).evaluate(e=>!!(e.querySelector('#prior-review').compareDocumentPosition(e.querySelector('.prior-optional'))&Node.DOCUMENT_POSITION_FOLLOWING));assert(order);
 await main(p).getByRole('button',{name:'Upload Prior FS',exact:true}).click();await main(p).getByLabel('Upload prior financial statements').waitFor();
 await main(p).getByRole('button',{name:'Manual Entry',exact:true}).click();
 await main(p).getByRole('link',{name:/Review opening balances/}).press('Enter');
 assert.equal(await p.evaluate(()=>document.activeElement.id),'prior-review');
 await main(p).getByRole('button',{name:'Apply opening balances',exact:true}).click();
 await main(p).getByText('Applied. The prior balance sheet matches Opening.',{exact:true}).waitFor();
 let s=await save(p);assert.equal(s.ob.bank_uat_bank,145000);assert.equal(s.ob.trade_receivables,20000);assert.equal(s.ob.accumulated_depreciation,-4000);assert.equal(s.ob.retained_profits,-48800);
 await main(p).getByText('Prior-year reporting details',{exact:false}).click();
 await main(p).getByLabel('Prior period start').fill('2024-01-01');await main(p).getByText(/Dates are not used until both/).waitFor();
 await main(p).getByLabel('Prior period end').fill('2024-12-31');assert.equal(await main(p).getByText(/Dates are not used until both/).count(),0);
 assert(await main(p).getByText('Applied. The prior balance sheet matches Opening.',{exact:true}).isVisible());
 r=await generate(p);clean(r);money(r,150000,54000,180800);assert.equal(r.cf.openingCash,145000);
 report.second={revenue:r.is.rev,pbt:r.is.pbt,openingCash:r.cf.openingCash,closingCash:r.bs.cash,pass:true};await p.close();

 // CASE 3: multi-bank sample, control accounts, separate historical cash flow.
 p=await create({width:1440,height:900});await p.getByRole('button',{name:'Sample',exact:true}).click();
 const sample=await save(p); const missing={...sample,ob:{}};await load(p,missing);await prior(p);
 assert(await main(p).getByRole('button',{name:'Apply opening balances',exact:true}).isDisabled());await main(p).getByText(/Prior cash cannot be allocated automatically across banks/).waitFor();
 const badSplit={...sample,ob:{...sample.ob,bank_maybank:69999}};await load(p,badSplit);await prior(p);
 assert(await main(p).getByRole('button',{name:'Apply opening balances',exact:true}).isDisabled());await main(p).getByText(/do not match prior-year cash/).waitFor();
 await load(p,sample);await prior(p);
 const apply=main(p).getByRole('button',{name:'Apply opening balances',exact:true});await apply.click();
 await main(p).getByText('Applied. The prior balance sheet matches Opening.',{exact:true}).waitFor();
 const corrected=await save(p);
 assert.deepEqual([corrected.ob.bank_maybank,corrected.ob.bank_cimb,corrected.ob.trade_receivables],[70000,30000,45000]);
 const ar=main(p).getByLabel(/Trade Receivables.*amount \(RM\)/i).first(), ret=main(p).getByLabel(/Retained Profits.*amount \(RM\)/i).first(), wasRet=Number(await ret.inputValue());
 await ar.fill('46000');await ret.fill(String(wasRet+1000));
 const stale=()=>main(p).getByText('Changes not applied.',{exact:true});await stale().waitFor();
 const savedStale=await save(p);assert.equal(savedStale.ob.trade_receivables,45000);
 // Reopen the saved stale session and confirm it cannot generate a new report.
 await load(p,savedStale);await nav(p,/Opening/);await main(p).getByText(/Prior-year changes not applied/).waitFor();
 await main(p).getByRole('button',{name:/Generate FS/}).click();await stale().waitFor();assert.equal((await save(p)).res,null);
 await main(p).getByRole('button',{name:'Reapply opening balances',exact:true}).click();
 s=await save(p);assert.equal(s.ob.trade_receivables,46000);assert.equal(s.ob.retained_profits,-wasRet-1000);assert.deepEqual([s.ob.bank_maybank,s.ob.bank_cimb],[70000,30000]);assert.equal(await stale().count(),0);
 // Undo synthetic comparison edits and reapply before testing the seeded accounting results.
 await ar.fill('45000');await ret.fill(String(wasRet));await main(p).getByRole('button',{name:'Reapply opening balances',exact:true}).click();
 await main(p).getByText('Prior-year reporting details',{exact:false}).click();
 const cf=main(p).getByRole('group',{name:/Optional prior cash-flow/});
 const caps=['Prior opening cash (RM)','Prior operating cash flow (RM)','Prior investing cash flow (RM)','Prior financing cash flow (RM)','Prior closing cash (RM)'];
 for(const [i,v] of [80000,35000,-25000,10000,100000].entries())await cf.getByLabel(caps[i],{exact:true}).fill(String(v));
 await cf.getByLabel('Prior cash-flow source reference').fill('Synthetic prior cash-flow statement');
 await cf.getByRole('checkbox').check();await cf.getByText(/totals reconcile/).waitFor();
 await cf.getByLabel(caps[0],{exact:true}).fill('79999');assert.equal(await cf.getByRole('checkbox').isChecked(),false);
 await cf.getByRole('checkbox').check();await cf.getByText(/must equal prior closing cash/).waitFor();
 await cf.getByLabel(caps[0],{exact:true}).fill('80000');await cf.getByRole('checkbox').check();await cf.getByText(/totals reconcile/).waitFor();
 await p.setViewportSize({width:390,height:844});await dims(p);
 const sz=await cf.getByLabel(caps[0],{exact:true}).evaluate(e=>({font:parseInt(getComputedStyle(e).fontSize),height:e.clientHeight}));assert(sz.font>=16&&sz.height>=38,JSON.stringify(sz));
 await p.screenshot({path:out+'/Ashcore-Prior-FS-mobile.png'});
 await p.setViewportSize({width:1440,height:900});
 await main(p).getByText('Prior-year reporting details',{exact:false}).click();await p.evaluate(()=>window.scrollTo(0,0));await p.screenshot({path:out+'/Ashcore-Prior-FS-desktop.png'});
 r=await generate(p);clean(r);assert.equal(r.bs.cash,334000);assert.equal(r.cf.openingCash,100000);assert.equal(r.cf.closingCash,334000);
 // Confirm an editable statutory draft is still produced with the reconciled comparative.
 await p.getByRole('button',{name:'Export',exact:true}).click();const dlg=p.getByRole('dialog',{name:'Export centre'});await dlg.waitFor();
 const [word]=await Promise.all([p.waitForEvent('download'),dlg.getByRole('button',{name:'Word (.docx)',exact:true}).click()]);const wordPath=await word.path();assert.equal(fs.readFileSync(wordPath).subarray(0,2).toString(),'PK');
 const {execFileSync}=require('child_process');const xml=execFileSync('unzip',['-p',wordPath,'word/document.xml'],{encoding:'utf8'}).replace(/<[^>]*>/g,' ');
 for(const n of ['80,000','35,000','25,000','10,000','100,000'])assert(xml.includes(n),'Word comparative contains '+n);
 report.complex={banks:[70000,30000],openingCash:r.cf.openingCash,closingCash:r.bs.cash,correctedReceivables:46000,priorCash:100000,pass:true};
 await p.close();
 assert.deepEqual(errs,[]);
 console.log(JSON.stringify(report,null,2));fs.writeFileSync(out+'/ashcore-prior-results.json',JSON.stringify(report,null,2));
 }finally{await browser?.close();srv.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
