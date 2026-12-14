import {test} from 'node:test';
import assert from 'node:assert/strict';
import {suggestReceiptMatches} from '../src/receiptMatching.js';

const p={start:'2025-01-01',end:'2025-12-31'};
const inv=(invoiceNo='INV-2025-101',opt={})=>({invoiceNo,customerName:'Meranti Studio',amount:4200,paid:0,invoiceDate:'2024-12-20',...opt});
const bank=(description='Payment INV 2025 101',opt={})=>({classification:'RECEIPT_DEBTOR',bankAccount:'UAT Bank',reference:'UAT-Feb-1',date:'2025-02-18',amount:4200,description,...opt});
const match=(invoices,transactions)=>suggestReceiptMatches({period:p,invoices,transactions});

test('unique invoice reference, counterparty and exact amount produce a read-only suggestion',()=>{
 const invoices=[inv()], transactions=[bank('Meranti Studio Payment INV 2025 101')];const before=JSON.stringify([invoices,transactions]);const [r]=match(invoices,transactions);
 assert.equal(r.state,'suggested');assert.deepEqual(r.allocations,[{invoiceNo:'INV-2025-101',cents:420000}]);assert.equal(JSON.stringify([invoices,transactions]),before);
});
test('part payments need review and cannot write off the open remainder',()=>{const [r]=match([inv()],[bank(undefined,{amount:1700})]);assert.equal(r.state,'review');assert.equal(r.allocations[0].cents,170000);assert.equal(r.invoices[0].open-r.allocations[0].cents,250000);});
test('a bulk receipt with distinct references and the exact sum stays in review',()=>{const [r]=match([inv(),inv('INV-2025-102',{amount:2300})],[bank('INV-2025-101 / INV-2025-102',{amount:6500})]);assert.equal(r.state,'review');assert.deepEqual(r.allocations.map(a=>a.cents),[420000,230000]);});
test('grouping across customers is not proposed without remittance',()=>{const [r]=match([inv(),inv('INV-2025-102',{amount:2300,customerName:'Other Buyer'})],[bank('INV-2025-101 / INV-2025-102',{amount:6500})]);assert.deepEqual(r.allocations,[]);assert.match(r.reason,/different/);});
test('a duplicate invoice reference remains ambiguous even when one invoice is paid',()=>{const [r]=match([inv(),inv(undefined,{paid:4200})],[bank()]);assert.equal(r.state,'review');assert.match(r.reason,/more than once/);});
test('same amount alone never produces a suggestion',()=>{const [r]=match([inv()],[bank('DuitNow reference not provided')]);assert.equal(r.state,'unmatched');assert.deepEqual(r.invoices,[]);});
test('exact customer and amount is a review hint, never an automatic match',()=>{const [r]=match([inv()],[bank('Meranti Studio transfer')]);assert.equal(r.state,'review');assert.match(r.reason,/did not quote/);});
test('amount, chronology and existing paid flags prevent unsafe allocations',()=>{
 for(const [invoice,tx,re] of [[inv(),bank(undefined,{amount:5000}),/exceeds/],[inv(undefined,{invoiceDate:'2025-03-01'}),bank(),/after/],[inv(undefined,{paid:200}),bank(undefined,{amount:4000}),/recorded earlier/],[inv(undefined,{invoiceDate:''}),bank(),/missing/]]){
   const [r]=match([invoice],[tx]);assert.deepEqual(r.allocations,[]);assert.match(r.reason,re);
 }
});
test('generated statement reference and embedded substring are not invoice evidence',()=>{
 for(const description of ['No invoice here','INV20251011']){const [r]=match([inv()],[bank(description,{reference:'INV-2025-101'})]);assert.equal(r.state,'unmatched');}
});
test('negative rows, invalid or other-period dates and transfers are not considered',()=>{
 assert.deepEqual(match([inv()],[bank(undefined,{amount:-4200}),bank(undefined,{date:'2026-02-18'}),bank(undefined,{date:'2025-02-30'}),bank(undefined,{classification:'CASH_TRANSFER'})]),[]);
});
test('a bank row currently reflected as revenue is a conflict, not a posting instruction',()=>{const [r]=match([inv()],[bank(undefined,{classification:'SALES'})]);assert.equal(r.state,'review');assert.deepEqual(r.allocations,[]);assert.match(r.reason,/classified as revenue/);});
test('competing or identical bank receipts are withheld',()=>{
 const duplicates=match([inv()],[bank(),bank()]);assert(duplicates.every(r=>r.state==='review'&&r.allocations.length===0&&/Identical/.test(r.reason)));
 const competing=match([inv()],[bank(),bank(undefined,{date:'2025-02-19',amount:1000})]);assert(competing.every(r=>r.state==='review'&&r.allocations.length===0&&/together exceed/.test(r.reason)));
});

test('a named conflict never pre-fills; absent corroboration is review only',()=>{
 const [r]=match([inv()],[bank(undefined,{payerName:'Other Buyer'})]);
 assert.equal(r.state,'review');assert.deepEqual(r.allocations,[]);assert.match(r.reason,/differs/);
 assert.equal(match([inv()],[bank()])[0].state,'review');
});
