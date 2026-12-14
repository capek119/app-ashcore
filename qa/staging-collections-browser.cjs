const {chromium}=require(process.env.ASHCORE_PLAYWRIGHT||'playwright');
const fs=require('node:fs'), http=require('node:http'), path=require('node:path'), assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'), samples=process.env.ASHCORE_SAMPLES||path.join(root,'..','deliver');
const build=process.argv[2];
(async()=>{
 const server=build&&!build.endsWith('.html')?http.createServer((req,res)=>{
   const u=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
   if(!/^(?:index\.html|vite\.svg|assets\/[\w.-]+)$/.test(u)||!fs.existsSync(path.join(build,u))){res.writeHead(404);res.end();return;}
   res.setHeader('Content-Type',u.endsWith('.js')?'text/javascript':u.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(path.join(build,u)));
 }):null;
 if(server)await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url=server?'http://127.0.0.1:'+server.address().port+'/':require('node:url').pathToFileURL(build).href;
 const b=await chromium.launch({executablePath:await require(process.env.ASHCORE_CHROMIUM_PACKAGE||path.join(root,'..','browser','node_modules','@sparticuz','chromium')).executablePath(),args:['--no-sandbox']});
 const errors=[], outbound=[];
 try{
  const p=await b.newPage({viewport:{width:1440,height:950},acceptDownloads:true});
  p.setDefaultTimeout(8000);
  p.on("console",msg=>{if(msg.type()==="error")console.error("browser:",msg.text().slice(0,330));});
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith('http://127.0.0.1:'))outbound.push(r.url());});
  const dialogs=[];p.on('dialog',async d=>{dialogs.push(d.message());if(process.env.ASHCORE_QA_DEBUG)console.log("dialog:",d.message().slice(0,220));await d.accept();});
  await p.context().setOffline(!server);
  await p.goto(url);
  const main=p.locator('main'), nav=p.locator('nav').first();
  const go=n=>nav.getByRole('button',{name:n}).click();
  const upload=async(locator,file)=>{const [f]=await Promise.all([p.waitForEvent('filechooser'),locator.click()]);await f.setFiles(file);};
  const load=async file=>{await upload(p.getByRole('button',{name:/📂 Load/}),file);await p.getByText('Synthetic Two-Month Demo',{exact:false}).first().waitFor();};
  const fixture=n=>path.join(samples,n);
  const download=async button=>{const [d]=await Promise.all([p.waitForEvent('download'),button.click()]);const file=await d.path();assert(fs.statSync(file).size>30);return {file,suggested:d.suggestedFilename()};};
  const save=async()=>{const d=await download(p.getByRole('button',{name:/💾 Save/}));const f=JSON.parse(fs.readFileSync(d.file,'utf8'));return {workspace:f.workspace||f,...d};};
  const customers=async()=>{await go(/Subledger/);await p.getByRole('navigation',{name:'Registers'}).getByRole('button',{name:'Customers',exact:true}).click();};
  const summary=async(starts)=>{const s=main.locator('summary').filter({hasText:starts}).first();if(!(await s.locator('..').getAttribute('open')!==null))await s.click();};
  const generate=async()=>{await go(/Opening/);await main.getByRole('button',{name:/Generate FS/}).click();await main.getByText('Journal Entries',{exact:true}).waitFor();return (await save()).workspace.res;};
  const clean=res=>{assert.deepEqual(res.postingIssues,[]);assert.deepEqual(res.controlIssues,[]);assert.equal(Math.round(res.tb.reduce((sum,r)=>sum+r.cl,0)*100),0);assert.equal(Math.round((res.bs.totA-res.bs.totL-res.bs.totE)*100),0);assert.equal(res.cf.closingCash,res.bs.cash);};

  await load(fixture('1-Synthetic-Client.json'));
  await go(/Prior FS/);await main.getByText(/first accounting period/i).waitFor();assert.equal(await main.getByText('Prior-year reporting details',{exact:false}).count(),0);
  await go(/Banks/);await main.getByText('UAT Bank',{exact:true}).first().waitFor();
  await customers();await summary('1. Import customer invoices');
  const fileInput=main.getByLabel('Invoice CSV or Excel',{exact:true});
  const invoiceFile=process.env.ASHCORE_TEST_XLSX==='1'?'2-January-Credit-Invoices.xlsx':'2-January-Credit-Invoices.csv';
  await fileInput.setInputFiles(fixture(invoiceFile));
  await main.getByRole('region',{name:'Invoice import review'}).waitFor();
  await main.getByRole('button',{name:'Confirm invoice import'}).click();
  await main.getByRole('region',{name:'Customers table'}).getByLabel('Document reference',{exact:true}).waitFor();
  assert.equal(await main.getByRole('region',{name:'Customers table'}).getByLabel('Document reference',{exact:true}).inputValue(),'INV-2024-1001');
  await fileInput.setInputFiles(fixture(invoiceFile));
  await main.getByText(/already exists in this client/).waitFor();
  assert(!(await main.getByRole('button',{name:'Confirm invoice import'}).isEnabled()));
  let res=await generate();clean(res);assert.equal(res.is.rev,10000);assert.equal(res.bs.tr,10000);assert.equal(res.bs.cash,0);
  await go(/Upload/);const selects=main.getByRole('combobox');await selects.nth(0).selectOption({label:'UAT Bank'});await selects.nth(1).selectOption({label:'Feb 2024'});
  const bankFile=main.locator('input[type=file]').first();
  await bankFile.setInputFiles(fixture('3-February-Bank.csv'));await nav.getByRole('button',{name:/Review \(2\)/}).waitFor();
  await bankFile.setInputFiles(fixture('3-February-Bank.csv'));await main.getByText(/Already imported/).first().waitFor();assert.equal(await nav.getByRole('button',{name:/Review \(2\)/}).count(),1);
  await go(/Review/);await main.getByText('Review Transactions (2)',{exact:true}).waitFor();
  await go(/Classify/);await main.getByText(/Review auto-classifications/).waitFor();
  await go(/Cash \(/);await main.getByText(/Add Cash Voucher/).first().waitFor();
  await go(/Opening/);await main.getByRole('button',{name:/Generate FS/}).click();
  await main.getByText(/possible customer receipt\(s\) still need review/).first().waitFor();
  await summary('2. Review and allocate bank receipts');await main.getByRole('button',{name:'Find receipt matches'}).click();await main.getByText(/part payment/).first().waitFor();
  await main.getByRole('button',{name:'Review receipt 1',exact:true}).click();await main.getByLabel('Reviewed by').fill('QA Reviewer');
  if(process.env.ASHCORE_UX_DIR){await main.getByLabel('Reviewed by').scrollIntoViewIfNeeded();await main.locator('.collections-box').screenshot({path:path.join(process.env.ASHCORE_UX_DIR,'collections-desktop.png')});}
  await main.getByLabel('Evidence reference',{exact:true}).fill('Synthetic remittance QA');await main.getByLabel(/I verified the payer and amounts/).check();await main.getByRole('button',{name:'Approve receipt allocation',exact:true}).click();await main.getByText(/receipt allocated/i).waitFor();
  const paid=main.getByRole('region',{name:'Customers table'}).getByLabel('Paid (RM)',{exact:true});
  assert.equal(await paid.inputValue(),'6000');assert.equal(await paid.getAttribute('readonly'),'');
  await go(/Classify/);await main.getByText(/Bank rows with an approved allocation are locked here/).waitFor();
  assert.equal(await main.locator('select[disabled]').filter({has:p.locator('option[value=RECEIPT_DEBTOR]')}).first().inputValue(),'RECEIPT_DEBTOR');
  res=await generate();clean(res);assert.equal(res.is.rev,12000);assert.equal(res.bs.tr,4000);assert.equal(res.bs.cash,8000);
  const revDate=(date)=>res.jes.filter(j=>String(j.date).startsWith(date)).flatMap(j=>j.entries).filter(e=>e.acc==='sales').reduce((x,e)=>x+e.cr-e.dr,0);
  assert.equal(revDate('2024-01'),10000);assert.equal(revDate('2024-02'),2000);
  if(process.env.ASHCORE_TEST_SUPPLIERS==='1'){
    const suppliers=async()=>{await go(/Subledger/);await p.getByRole('navigation',{name:'Registers'}).getByRole('button',{name:'Suppliers',exact:true}).click();};
    await suppliers();await summary('1. Import supplier bills');
    await main.getByLabel('Bill CSV or Excel',{exact:true}).setInputFiles(fixture('4-January-Supplier-Bills.csv'));
    await main.getByRole('region',{name:'Bill import review'}).waitFor();await main.getByRole('button',{name:'Confirm bill import'}).click();
    let ap=await generate();clean(ap);assert.equal(ap.bs.tp,3000);
    await go(/Upload/);const sels=main.getByRole('combobox');await sels.nth(0).selectOption({label:'UAT Bank'});await sels.nth(1).selectOption({label:'Feb 2024'});
    await main.locator('input[type=file]').first().setInputFiles(fixture('5-February-Supplier-Payment.csv'));await nav.getByRole('button',{name:/Review \(3\)/}).waitFor();
    await go(/Opening/);await main.getByRole('button',{name:/Generate FS/}).click();await main.getByText(/possible supplier payment\(s\) still need review/).first().waitFor();
    await summary('2. Review and allocate bank payments');await main.getByRole('button',{name:'Find payment matches'}).click();await main.getByRole('button',{name:'Review payment 1',exact:true}).click();
    await main.getByRole('combobox',{name:'Bill 1',exact:true}).selectOption({label:await main.getByRole('combobox',{name:'Bill 1',exact:true}).locator('option').filter({hasText:'BILL-2024-1101'}).textContent()});await main.getByRole('spinbutton',{name:'Amount 1 (RM)',exact:true}).fill('2000');
    await main.getByRole('button',{name:'Split across another bill',exact:true}).click();
    await main.getByRole('combobox',{name:'Bill 2',exact:true}).selectOption({label:await main.getByRole('combobox',{name:'Bill 2',exact:true}).locator('option').filter({hasText:'BILL-2024-1102'}).textContent()});await main.getByRole('spinbutton',{name:'Amount 2 (RM)',exact:true}).fill('400');
    await main.getByLabel('Reviewed by').fill('QA Supplier');await main.getByLabel('Evidence reference',{exact:true}).fill('Synthetic remittance QA');await main.getByLabel(/I verified the payee and amounts/).check();await main.getByRole('button',{name:'Approve payment allocation',exact:true}).click();await main.getByText(/payment allocated/).waitFor();
    ap=await generate();clean(ap);assert.equal(ap.bs.tp,600);assert.equal(ap.bs.tr,4000);assert.equal(ap.bs.cash,5600);assert.equal(ap.is.rev,12000);
    const rent=(date)=>ap.jes.filter(j=>String(j.date).startsWith(date)).flatMap(j=>j.entries).filter(e=>e.acc==='rent').reduce((total,e)=>total+e.dr-e.cr,0);
    assert.equal(rent('2024-01'),3000);assert.equal(rent('2024-02'),0);
    console.log('PASS offline supplier workflow: bill upload, unallocated-payment gate, one bank payment split across bills, RM600 closing AP, no February duplicate expense.');
  }
  await go(/\bTB\b/);await main.getByText('BALANCED',{exact:true}).waitFor();
  await download(main.getByRole('button',{name:/Export TB \(Excel\)/}));
  const csv=await download(main.getByRole('button',{name:/Export TB \(CSV\)/}));
  assert.match(fs.readFileSync(csv.file,'utf8'),/Closing Debit/);
  for(const n of [/P&L/,/\bBS\b/,/\bCF\b/,/Tax/,/Dashboard/,/Snaps/]){await go(n);assert((await main.innerText()).length>100);}
  await main.getByRole('button',{name:/Save Snapshot/}).click();await p.getByRole('button',{name:'Save',exact:true}).click();await nav.getByRole('button',{name:/Snaps \(1\)/}).waitFor();
  for(const [section,button] of [['Statutory accounts','Word (.docx)'],['Tax computation','Excel'],['Management accounts','PowerPoint']]){
    await p.getByRole('button',{name:'Export',exact:true}).click();const d=p.getByRole('dialog',{name:'Export centre'});
    if(process.env.ASHCORE_QA_DEBUG)console.log("export check",section,button);
    const pdf=await download(d.getByRole('region',{name:section,exact:true}).getByRole('button',{name:button,exact:true}));
    assert.equal(fs.readFileSync(pdf.file).subarray(0,2).toString(),'PK');
  }
  await p.getByRole('button',{name:'Export',exact:true}).click();
  const html=await download(p.getByRole('dialog',{name:'Export centre'}).getByRole('region',{name:'Statutory accounts',exact:true}).getByRole('button',{name:'HTML',exact:true}));
  assert.match(fs.readFileSync(html.file,'utf8'),/Synthetic Two-Month Demo/);
  if(process.env.ASHCORE_TEST_SUPPLIERS==='1'){
    await go(/Subledger/);const book=await download(main.getByRole('button',{name:/Export All \(Excel\)/}));
    const XLSX=require('xlsx'),wb=XLSX.readFile(book.file);
    const extract=sheet=>XLSX.utils.sheet_to_json(wb.Sheets[sheet],{header:1}).at(-1).slice(6,9);
    assert.deepEqual(extract('Trade Receivables'),[10000,6000,4000]);
    assert.deepEqual(extract('Trade Payables'),[3000,2400,600]);
    console.log('PASS combined Excel ageing agrees with both subledger balances.');
  }
  if(process.env.ASHCORE_TEST_CLOSE==='1'){
    await go(/Subledger/);const close=main.getByRole('group',{name:'Monthly close review'});
    await close.locator('summary').click();await close.getByLabel('Close month',{exact:true}).selectOption('2024-02');
    const car=close.getByRole('region',{name:'Customers monthly close'}),cap=close.getByRole('region',{name:'Suppliers monthly close'});
    assert.match(await car.innerText(),/Opening detail:[\s\S]*10,000\.00/);assert.match(await car.innerText(),/Closing detail:[\s\S]*4,000\.00/);
    assert.match(await cap.innerText(),/Opening detail:[\s\S]*3,000\.00/);assert.match(await cap.innerText(),/Closing detail:[\s\S]*600\.00/);
    const archive=close.getByRole('button',{name:'Archive reviewed month',exact:true});assert(!(await archive.isEnabled()));
    await close.getByLabel('Close reviewer',{exact:true}).fill('QA Close');
    await close.getByRole('checkbox').check();await archive.click();await close.getByText(/balances archived/).waitFor();
    if(process.env.ASHCORE_UX_DIR)await close.screenshot({path:path.join(process.env.ASHCORE_UX_DIR,'monthly-close-desktop.png')});
    const snapshot=(await save()).workspace.offlineCloseArchives[0];
    assert.deepEqual([snapshot.customers.opening,snapshot.customers.settled,snapshot.customers.total,snapshot.suppliers.opening,snapshot.suppliers.settled,snapshot.suppliers.total],[1000000,600000,400000,300000,240000,60000]);
    assert(Math.abs(snapshot.customers.difference)+Math.abs(snapshot.suppliers.difference)===0);
    console.log('PASS February monthly close: AR & AP tie, reviewer gate, immutable month-end copy saved.');
  }
  await customers();
  await summary('Customer movements and ageing');
  await main.getByLabel('Customer ageing reporting month').selectOption('2024-01');
  let age=main.getByRole('region',{name:'Customer ageing table'});
  const values=async ()=>(await age.locator('tfoot td').allTextContents()).slice(0,6);
  assert.deepEqual(await values(),['0.00','10,000.00','0.00','10,000.00','10,000.00','0.00']);
  await main.getByLabel('Customer ageing reporting month').selectOption('2024-02');
  assert.deepEqual(await values(),['10,000.00','0.00','6,000.00','4,000.00','0.00','4,000.00']);
  await p.getByRole('navigation',{name:'Registers'}).getByRole('button',{name:'Suppliers',exact:true}).click();
  await summary('Supplier movements and ageing');
  await main.getByLabel('Supplier ageing reporting month').selectOption('2024-02');
  age=main.getByRole('region',{name:'Supplier ageing table'});
  assert.deepEqual(await values(),['3,000.00','0.00','2,400.00','600.00','0.00','600.00']);
  console.log('PASS February AR/AP ageing by due date and dated allocations; January unchanged.');
  const capturePack=async(lang)=>{
    await p.getByRole('button',{name:'Export',exact:true}).click();
    const exp=p.getByRole('dialog',{name:'Export centre'});
    await exp.getByRole('button',{name:lang==='BM'?'Bahasa Malaysia':'English',exact:true}).click();
    const archive=await download(exp.getByRole('region',{name:'Internal review pack'}).getByRole('button',{name:'Download ZIP'}));
    if(process.env.ASHCORE_ARTIFACTS) fs.copyFileSync(archive.file,path.join(process.env.ASHCORE_ARTIFACTS,archive.suggested));
    console.log('PASS downloaded ten-file candidate in '+lang+' ('+fs.statSync(archive.file).size+' bytes)');
  };
  if(process.env.ASHCORE_TEST_PACK==='1')await capturePack('EN');
  const saved=await save();assert.equal(saved.workspace.tradeReceivables[0].paid,0);assert.equal(saved.workspace.customerReceiptLinks.length,1);
  await load({name:'offline-saved.json',mimeType:'application/json',buffer:fs.readFileSync(saved.file)});
  await customers();assert.equal(await main.getByRole('region',{name:'Customers table'}).getByLabel('Paid (RM)',{exact:true}).inputValue(),'6000');
  res=await generate();clean(res);assert.equal(res.bs.tr,4000);if(process.env.ASHCORE_TEST_SUPPLIERS==='1'){assert.equal(res.bs.tp,600);assert.equal((await save()).workspace.supplierPaymentLinks.length,1);}
  if(process.env.ASHCORE_TEST_PACK==='1')await capturePack('BM');
  await customers();await summary('2. Review and allocate bank receipts');await main.getByLabel('Reviewed by').fill('QA Reviewer');await summary('3. Check receipts before close');
  await main.getByRole('button',{name:'Reverse allocation',exact:true}).click();await main.getByText(/Allocation reversed/).waitFor();
  const revoked=await save();if(process.env.ASHCORE_TEST_CLOSE==='1')assert.equal(revoked.workspace.offlineCloseArchives[0].customers.total,400000);assert.equal(revoked.workspace.customerReceiptLinks[0].voidedBy,'QA Reviewer');assert.equal(await main.getByRole('region',{name:'Customers table'}).getByLabel('Paid (RM)',{exact:true}).inputValue(),'0');
  await go(/Opening/);await main.getByRole('button',{name:/Generate FS/}).click();await main.getByText(/possible customer receipt\(s\) still need review/).first().waitFor();
  await p.setViewportSize({width:390,height:844});const dimensions=await main.evaluate(m=>({page:document.documentElement.scrollWidth,width:innerWidth,box:m.querySelector('.collections-box').getBoundingClientRect().width}));assert(dimensions.page<=dimensions.width,JSON.stringify(dimensions));
  const field=main.getByLabel('Reviewed by',{exact:true});
  assert((await field.boundingBox()).height>=44,'Mobile reviewer control is a usable height');
  if(process.env.ASHCORE_UX_DIR){await summary('2. Review and allocate bank receipts');await main.locator('.collections-box').screenshot({path:path.join(process.env.ASHCORE_UX_DIR,'collections-mobile.png')});}
  assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
  console.log('PASS offline customer workflow: import/duplicate, bank CSV/duplicate, review/classify/cash, missing allocation gate, annual and monthly revenue evidence, GL tie, TB/P&L/BS/CF/tax/dashboard, snapshot, Excel/Word/PowerPoint, save/reopen, reversal and mobile.');
 }finally{await b.close();if(server)server.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
