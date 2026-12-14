import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseInvoiceRows,proposeReceiptLink,validateReceiptLinks,normalizeReceiptLinks,retireAutomaticReceiptLinks} from '../src/customerCollections.js';
import {signedStatementAmount} from '../src/collectionBankAmount.js';
const period={start:'2024-01-01',end:'2024-12-31'};
const headers=['customer_code','customer_name','invoice_number','invoice_date','due_date','amount_myr','revenue_account','currency'];
const i=(code='INV-2024-1001',amount=10000,opts={})=>({id:code,customerCode:'A01',customerName:'Meranti Labs',invoiceNo:code,invoiceDate:'2024-01-20',dueDate:'2024-02-20',amount,paid:0,postingAccount:'sales',importKind:'current',...opts});
const t=(amount=6000,opts={})=>({bankAccount:'Main Bank',date:'2024-02-15',description:'receipt INV-2024-1001',amount,classification:'RECEIPT_DEBTOR',...opts});
const ctx=(transactions=[t()],invoices=[i()])=>({period,banks:[{name:'Main Bank'}],links:[],transactions,invoices});
const approve=(c,parts=[{id:'INV-2024-1001',amount:'6000'}],extra={})=>proposeReceiptLink({...c,index:0,parts,reviewedBy:'QA',evidenceReference:'QA-REM-1',evidenceVerified:true,asClass:'RECEIPT_DEBTOR',...extra});
const parse=(rows,opts={})=>parseInvoiceRows([headers,...rows],{period,existing:[],kind:'current',revenueAccounts:new Set(['sales','service_revenue']),makeId:()=> 'id',...opts});
test('imports earned credit sales and separately carries forward opening unpaid amounts without reposting',()=>{
 const current=['A01','Meranti','INV-2024-1001','2024-01-20','2024-02-20','10000.25','sales','MYR'];
 assert.equal(parse([current]).rows[0].amount,10000.25);
 const opening=['A01','Meranti','OPEN-01','2023-12-31','2024-02-20','3300','','MYR'];
 assert.equal(parse([opening],{kind:'opening'}).rows[0].postingAccount,'');
 assert.match(parse([opening]).errors[0],/within the reporting period/);
});
test('duplicate references, bad dates, foreign currency and reused customer codes fail import review',()=>{
 const current=['A01','Meranti','INV-2024-1001','2024-01-20','2024-02-20','10000.25','sales','MYR'];
 assert.equal(parse([current,current]).errors.length,1);
 for(const [n,v] of [[3,'2024-02-30'],[7,'USD'],[5,'10.999'],[6,'bank']]){const bad=[...current];bad[n]=v;assert.equal(parse([bad]).rows.length,0);}
 assert.match(parse([current],{existing:[i()]}).errors[0],/already exists/);
 assert.match(parse([current],{existing:[i('different',10,{customerName:'Other Name'})]}).errors[0],/different name/);
});
test('one January invoice and a February part payment, without rewriting raw bank or Paid inputs',()=>{
 const c=ctx();const before=JSON.stringify(c);
 const links=approve(c),r=validateReceiptLinks({...c,links});
 assert.deepEqual(r.issues,[]);assert.equal(r.paid.get('INV-2024-1001'),600000);assert.equal(r.transactions[0].classification,'RECEIPT_DEBTOR');assert.equal(JSON.stringify(c),before);
 assert.deepEqual(normalizeReceiptLinks(JSON.parse(JSON.stringify(links))),links);
});
test('supports same-customer split, but blocks different or unidentified customer codes and unallocated excess',()=>{
 const c=ctx([t(6000)],[i('A',4000),i('B',3500)]);
 const parts=[{id:'A',amount:'4000'},{id:'B',amount:'2000'}];assert.equal(approve(c,parts)[0].parts.length,2);
 assert.throws(()=>approve({...c,invoices:[i('A',4000),i('B',3500,{customerCode:'B02'})]},parts),/same explicit customer/);
 assert.throws(()=>approve(c,[{id:'A',amount:'3000'}]),/full bank amount/);
});
test('different bank rows may pay an invoice, but cannot double post or overpay',()=>{
 const a=ctx([t(),t(3000,{date:'2024-03-15'})]);const l=approve(a);
 const l2=approve({...a,links:l},[{id:'INV-2024-1001',amount:'3000'}],{index:1});
 assert.equal(validateReceiptLinks({...a,links:l2}).paid.get('INV-2024-1001'),900000);
 assert.throws(()=>approve({...a,links:l}),/approved more than once/);
 assert.throws(()=>approve(ctx([t(),t()])) ,/identical rows/);
 assert.throws(()=>approve(ctx([t(11000)]),[{id:'INV-2024-1001',amount:'11000'}]),/exceeds/);
});
test('stale source transactions, altered invoice dates, and manual Paid values never get booked again',()=>{
 const c=ctx(),links=approve(c);
 for(const patch of [{transactions:[]},{transactions:[t(5999)]},{transactions:[t(undefined,{classification:'SALES'})]},{invoices:[i(undefined,10001)]},{invoices:[i(undefined,10000,{paid:6000})]}]){
  const r=validateReceiptLinks({...c,...patch,links});assert(r.issues.length);assert.equal(r.paid.size,0);
 }
});
test('new sales override explicit, and protected deposit or transfer classification is not overwritten',()=>{
 const c=ctx([t(undefined,{classification:'SALES'})]);
 assert.throws(()=>approve(c,undefined,{asClass:'SALES'}),/explicitly approve/);
 assert.equal(validateReceiptLinks({...c,links:approve(c,undefined,{asClass:'SALES',replaceSales:true})}).transactions[0].classification,'RECEIPT_DEBTOR');
 assert.throws(()=>approve(c,undefined,{asClass:'DEPOSIT_RECEIVED',replaceSales:true}),/not invoice settlements/);
});
test('reversal keeps the review history but removes the posting projection',()=>{
 const c=ctx();let links=approve(c);links=[{...links[0],voidedBy:'QA',voidedAt:'2025-01-01T00:00:00Z'}];const r=validateReceiptLinks({...c,links:normalizeReceiptLinks(links)});
 assert.deepEqual(r.issues,[]);assert.equal(r.byIndex.size,0);assert.equal(r.paid.size,0);
});
test('signed single amount handles positive credits, negatives and parentheses without taking precedence over explicit debit/credit',()=>{
 const check=x=>signedStatementAmount({cells:['2024-02-15','synthetic',x],amountCol:2});
 assert.deepEqual(check('6000.00'),{debit:0,credit:6000});assert.deepEqual(check('-20'),{debit:20,credit:0});
 assert.deepEqual(check('(20.10)'),{debit:20.10,credit:0});assert.equal(check('12broken'),null);
 assert.equal(signedStatementAmount({cells:['','',30],amountCol:2,explicitCredit:true}),null);
});
test('supplier bills post to the expense account and payments settle payables without creating a second cost',()=>{
 const c={...ctx([t(-2400,{classification:'PAY_SUPPLIER'})],[i('B1',2500,{supplierCode:'S1',supplierName:'Vendor A',postingAccount:'rent'}),i('B2',500,{supplierCode:'S1',supplierName:'Vendor A',postingAccount:'rent'})]),mode:'supplier',expenseAccounts:new Set(['rent'])};
 const links=approve(c,[{id:'B1',amount:'2000'},{id:'B2',amount:'400'}],{asClass:'PAY_SUPPLIER'});const r=validateReceiptLinks({...c,links});
 assert.deepEqual(r.issues,[]);assert.deepEqual([...r.paid.values()],[200000,40000]);assert.equal(r.transactions[0].classification,'PAY_SUPPLIER');
 assert.throws(()=>approve({...c,transactions:[t(2400,{classification:'PAY_SUPPLIER'})]},[{id:'B1',amount:'2000'},{id:'B2',amount:'400'}],{asClass:'PAY_SUPPLIER'}),/full bank amount/);
});

test('authorisation requires dated human evidence and preserves the original classification',()=>{
  assert.throws(()=>approve(ctx(),undefined,{evidenceVerified:false}),/supporting evidence/);
  assert.throws(()=>approve(ctx(),undefined,{evidenceReference:''}),/supporting evidence/);
  assert.throws(()=>approve(ctx(),undefined,{reviewedBy:' Ashcore · exact reference '}),/supporting evidence/);
  const [a]=approve(ctx());
  assert.equal(a.evidenceReference,'QA-REM-1');
  assert.equal(a.previousClass,'RECEIPT_DEBTOR');
  assert.deepEqual(normalizeReceiptLinks([a]),[a]);
  const automatic={...a,reviewedBy:'Ashcore · exact reference'};
  const migrated=retireAutomaticReceiptLinks([a,automatic],'2025-01-01T00:00:00Z');
  assert.deepEqual(migrated[0],a);
  assert.deepEqual(migrated[1],{...automatic,voidedAt:'2025-01-01T00:00:00Z',voidedBy:'System migration - needs fresh review'});
  assert.deepEqual(retireAutomaticReceiptLinks(migrated,'2025-02-01T00:00:00Z'),migrated);
});
