import { strictCalendarDate } from './reportingPeriod.js';
export const moneyCents = value => value == null || typeof value==='boolean' || String(value).trim()==='' || !Number.isFinite(Number(value)) || !Number.isSafeInteger(Math.round(Number(value)*100)) ? null : Math.round(Number(value)*100);
const trim = value => String(value??'').trim();
const normal = value => trim(value).normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu,'');
const add = (map,k,v) => { if(map.has(k)) map.get(k).push(v); else map.set(k,[v]); };
const validPeriod = p => strictCalendarDate(p?.start)&&strictCalendarDate(p?.end)&&p.start<=p.end;
export const customerReceiptKey = t => JSON.stringify([normal(t.bankAccount),trim(t.bankAccount).toUpperCase(),trim(t.date),moneyCents(t.amount),trim(t.description),trim(t.payerReference||t.bankNarration||'')]);
const bankCode = v => trim(v).toUpperCase();
const customerClasses = new Set(['','SUSPENSE','UNCLASSIFIED','RECEIPT_DEBTOR','SALES','SERVICE_REVENUE']);
const supplierBaseClasses=new Set(['','SUSPENSE','UNCLASSIFIED','PAY_SUPPLIER']);
const isAllowed=(mode,code,expenseAccounts)=>mode==='supplier'
  ? supplierBaseClasses.has(code)||expenseAccounts?.has(code.toLowerCase())
  : customerClasses.has(code);
export const paymentNeedsOverride=(mode,code,expenseAccounts)=>mode==='supplier'
  ? Boolean(expenseAccounts?.has(bankCode(code).toLowerCase()))
  : ['SALES','SERVICE_REVENUE'].includes(bankCode(code));
export const partyName=(r,mode)=>mode==='supplier'?r.supplierName:r.customerName;
export const partyCode=(r,mode)=>mode==='supplier'?r.supplierCode:r.customerCode;
const invoiceFingerprint = (invoice,mode) => JSON.stringify([String(invoice.id),normal(partyCode(invoice,mode)),normal(partyName(invoice,mode)),normal(invoice.invoiceNo),trim(invoice.invoiceDate),moneyCents(invoice.amount),trim(invoice.postingAccount),trim(invoice.importKind)]);
const positivePaid = invoice => invoice.paid==null||invoice.paid===''?0:moneyCents(invoice.paid);

export function parseInvoiceRows(matrix, {period, existing, kind, revenueAccounts, makeId,mode='customer'}) {
  if (!validPeriod(period)) throw Error('Set the current reporting period first.');
  if (!['opening','current'].includes(kind)) throw Error('Choose opening balances or current credit invoices.');
  if (!Array.isArray(matrix)||matrix.length<2||matrix.length>5001) throw Error('Use the template and import up to 5,000 rows at a time.');
  const headers=matrix[0].map(x=>trim(x).toLowerCase());
  const party=mode==='supplier'?'supplier':'customer', accountField=mode==='supplier'?'expense_account':'revenue_account';
  const required=[party+'_code',party+'_name','invoice_number','invoice_date','due_date','amount_myr'];
  if(kind==='current')required.push(accountField);
  if(new Set(headers).size!==headers.length||required.some(k=>!headers.includes(k))) throw Error('Required columns: '+required.join(', ')+'.');
  const index=Object.fromEntries(headers.map((x,i)=>[x,i]));
  const codeNames=new Map();
  const occupied=new Set(existing.filter(x=>normal(x.invoiceNo)).map(x=>normal(x.invoiceNo)));
  for (const x of existing) if(normal(partyCode(x,mode))) add(codeNames,normal(partyCode(x,mode)),trim(partyName(x,mode)).toUpperCase());
  const rows=[],errors=[];
  for(let i=1;i<matrix.length;i++){
    const line=matrix[i];
    if(!line.some(x=>trim(x)))continue;
    const g=name=>trim(line[index[name]]);
    const customerCode=g(party+'_code'),customerName=g(party+'_name'),invoiceNo=g('invoice_number');
    const invoiceDate=strictCalendarDate(g('invoice_date')), dueDate=strictCalendarDate(g('due_date'));
    const amt=g('amount_myr');
    const minor=/^\d+(?:\.\d{1,2})?$/.test(amt)?moneyCents(amt):null;
    const account=kind==='opening'?'':g(accountField);
    const currency=g('currency');
    let issue='';
    if(!normal(customerCode)||customerCode.length>50||!customerName||customerName.length>180||!normal(invoiceNo)||invoiceNo.length>80) issue='Enter a '+party+' code, name and unique invoice number.';
    else if(!invoiceDate||!dueDate||dueDate<invoiceDate) issue='Enter valid YYYY-MM-DD invoice and due dates.';
    else if(kind==='opening' ? invoiceDate>=period.start : invoiceDate<period.start||invoiceDate>period.end)issue=kind==='opening'?'Opening invoice dates must be before the current period.':'Current invoice dates must be within the reporting period.';
    else if(minor==null||minor<=0||(currency&&currency.toUpperCase()!=='MYR')) issue='Enter a positive MYR amount with at most two decimal places.';
    else if(kind==='current'&&!revenueAccounts.has(account))issue='Select a valid posting account from the template.';
    else if(kind==='opening'&&g(accountField))issue='Leave the posting account blank for opening items.';
    else if(occupied.has(normal(invoiceNo)))issue='This invoice reference already exists in this client or in this file.';
    else if((codeNames.get(normal(customerCode))||[]).some(name=>name!==customerName.toUpperCase()))issue='This '+party+' code is already linked to a different name.';
    if(issue){errors.push('Row '+(i+1)+': '+issue);continue;}
    occupied.add(normal(invoiceNo));add(codeNames,normal(customerCode),customerName.toUpperCase());
    rows.push({id:makeId(),...(mode==='supplier'?{supplierCode:customerCode,supplierName:customerName}:{customerCode,customerName}),invoiceNo,invoiceDate,dueDate,amount:minor/100,paid:0,postingAccount:account,importKind:kind});
  }
  if(!rows.length&&!errors.length)errors.push('No invoice rows found.');
  return {rows,errors}; // Caller commits only if the entire preview is valid.
}

export function normalizeReceiptLinks(value) {
  if(value==null)return [];
  if(!Array.isArray(value)||value.length>15000||value.some(a=>!a||typeof a!=='object'||
    typeof a.key!=='string'||a.key.length>1500||typeof a.previousClass!=='string'||a.previousClass.length>100||
    typeof a.reviewedBy!=='string'||!a.reviewedBy.trim()||a.reviewedBy.length>100||
    (a.evidenceReference!=null&&(typeof a.evidenceReference!=='string'||!a.evidenceReference.trim()||a.evidenceReference.length>200))||
    typeof a.approvedAt!=='string'||!Number.isFinite(Date.parse(a.approvedAt))||
    (a.voidedAt!=null&&(typeof a.voidedAt!=='string'||!Number.isFinite(Date.parse(a.voidedAt))||typeof a.voidedBy!=='string'||!a.voidedBy.trim()||a.voidedBy.length>100))||
    !Array.isArray(a.parts)||!a.parts.length||a.parts.length>100||a.parts.some(b=>!b||typeof b.id!=='string'||b.id.length>100||
      typeof b.fingerprint!=='string'||b.fingerprint.length>900||!Number.isSafeInteger(b.cents)||b.cents<=0)))throw Error('Invalid session field: customerReceiptLinks');
  return value.map(a=>({key:a.key,previousClass:a.previousClass,reviewedBy:a.reviewedBy,approvedAt:a.approvedAt,...(a.evidenceReference?{evidenceReference:a.evidenceReference}:{}),...(a.voidedAt?{voidedAt:a.voidedAt,voidedBy:a.voidedBy}:{}),
    parts:a.parts.map(p=>({id:p.id,fingerprint:p.fingerprint,cents:p.cents}))}));
}

export function retireAutomaticReceiptLinks(value, now = new Date().toISOString()) {
  return normalizeReceiptLinks(value).map(link => !link.voidedAt && link.reviewedBy.trim().toLowerCase() === 'ashcore · exact reference'
    ? {...link, voidedAt:now, voidedBy:'System migration - needs fresh review'} : link);
}

// Projects each approved bank row once, using integer cents. A stale approval
// is never reassigned by amount or description; it blocks regeneration.
export function validateReceiptLinks({links,transactions,invoices,period,banks,mode='customer',expenseAccounts}) {
  const txByKey=new Map(),invoiceById=new Map(), bankNames=new Set(banks.map(b=>trim(b.name).toUpperCase()));
  if(links.length){
    for(const [idx,tx] of transactions.entries())add(txByKey,customerReceiptKey(tx),{tx,idx});
    for(const invoice of invoices)add(invoiceById,String(invoice.id),invoice);
  }
  const issues=[],paid=new Map(),byIndex=new Map(),seen=new Set(),linkedIds=new Set();
  for(const link of links) {
    if(link.voidedAt)continue;
    const hit=txByKey.get(link.key)||[], tx=hit[0]?.tx;
    let error='';
    if(seen.has(link.key))error='the bank receipt was approved more than once';
    else if(hit.length!==1)error='the bank receipt is missing or identical rows exist';
    else if(!bankNames.has(trim(tx.bankAccount).toUpperCase()))error='the bank account is missing';
    else if(!validPeriod(period)||!strictCalendarDate(tx.date)||tx.date<period.start||tx.date>period.end)error='the bank date is outside the reporting period';
    else if(!isAllowed(mode,bankCode(tx.classification),expenseAccounts)||bankCode(tx.classification)!==link.previousClass)error='the bank classification changed after approval';
    else if(link.parts.reduce((sum,p)=>sum+p.cents,0)!==(mode==='supplier'?-1:1)*moneyCents(tx.amount))error='the allocations do not account for the full bank amount';
    seen.add(link.key);
    const ids=new Set(), customers=new Set();
    for(const part of link.parts){
      linkedIds.add(part.id);
      if(error)continue;
      const found=invoiceById.get(part.id)||[], inv=found[0];
      if(ids.has(part.id)) {error='an invoice appears twice in the allocation';continue;}
      ids.add(part.id);
      if(found.length!==1||invoiceFingerprint(inv,mode)!==part.fingerprint){error='an invoice was deleted or changed after approval';continue;}
      if(!strictCalendarDate(inv.invoiceDate)||inv.invoiceDate>tx.date){error='an invoice date is missing or after the receipt';continue;}
      const legacyPaid=positivePaid(inv), invoiceAmount=moneyCents(inv.amount);
      if(legacyPaid!==0){error='a manual Paid value could count the receipt twice';continue;}
      if(invoiceAmount==null||invoiceAmount<=0||part.cents+(paid.get(part.id)||0)>invoiceAmount){error='allocation exceeds the unpaid amount';continue;}
      customers.add(normal(partyCode(inv,mode)));
    }
    if(!error&&link.parts.length>1&&(customers.size!==1||customers.has('')))error='a split needs invoices with the same explicit '+mode+' code';
    if(error){issues.push(`Approved ${mode==='supplier'?'supplier payment':'customer receipt'} ${trim(tx?.reference)||''}: ${error}. Undo and review the allocation.`);continue;}
    byIndex.set(hit[0].idx,link);
    for(const part of link.parts)paid.set(part.id,(paid.get(part.id)||0)+part.cents);
  }
  return {issues,paid,byIndex,linkedIds,transactions:transactions.map((tx,idx)=>byIndex.has(idx)?{...tx,classification:mode==='supplier'?'PAY_SUPPLIER':'RECEIPT_DEBTOR'}:tx)};
}

export function proposeReceiptLink({index,parts,reviewedBy,evidenceReference,evidenceVerified,replaceSales,asClass,...context}) {
  const {links,transactions,invoices,mode='customer',expenseAccounts}=context;
  const tx=transactions[index];
  const approver=trim(reviewedBy);
  if(!tx||!approver||approver.length>100||!Array.isArray(parts)||!parts.length||parts.length>100) throw Error('Choose a bank receipt and invoice, then enter your review name.');
  const evidence=trim(evidenceReference);
  if(approver.toLowerCase()==='ashcore · exact reference'||evidenceVerified!==true||!evidence||evidence.length>200)
    throw Error('Enter a supporting evidence reference and verify the payer/payee and amount before approving.');
  if(!isAllowed(mode,bankCode(asClass),expenseAccounts))throw Error('Review this bank line in Classify first. Loans, deposits and transfers are not invoice settlements.');
  if(paymentNeedsOverride(mode,asClass,expenseAccounts)&&!replaceSales)throw Error('This bank line is treated as '+(mode==='supplier'?'a cost':'revenue')+'. Review and explicitly approve the change to an invoice settlement.');
  const selected=parts.map(p=>{
    const invoice=invoices.find(a=>String(a.id)===String(p.id));
    const amount=trim(p.amount),c=/^\d+(?:\.\d{1,2})?$/.test(amount)?moneyCents(amount):null;
    if(!invoice||c==null||c<=0)throw Error('Every allocated amount must be positive and tied to an invoice.');
    return {id:String(invoice.id),fingerprint:invoiceFingerprint(invoice,mode),cents:c};
  });
  const link={key:customerReceiptKey(tx),previousClass:bankCode(tx.classification),reviewedBy:approver,evidenceReference:evidence,approvedAt:new Date().toISOString(),parts:selected};
  const next=[...links,link];
  const check=validateReceiptLinks({...context,links:next});
  if(check.issues.length)throw Error(check.issues[0]);
  return next;
}
