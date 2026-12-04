import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dateInPeriod, documentPostings, inventoryPosting, controlDifferences} from '../src/accrualPostings.js';
const period = { start:'2025-01-01', end:'2025-12-31' };
const base = { period, invoiceAccounts:{ AR:new Set(['sales']), AP:new Set(['purchase','rent']) }, journalAccounts:new Set(['rent','other_payables']) };
const sale = { customerName:'A', invoiceNo:'A-1', invoiceDate:'2025-02-10', amount:1000, paid:400, postingAccount:'sales' };
test('invoice posts the full sale, not the outstanding amount; a credit note reverses it',()=>{
  const { entries, issues } = documentPostings({ ...base, receivables:[sale, {...sale, invoiceNo:'CN-1', amount:-200}] });
  assert.equal(issues.length,0);
  assert.deepEqual(entries[0].entries, [{acc:'trade_receivables',dr:1000,cr:0},{acc:'sales',dr:0,cr:1000}]);
  assert.deepEqual(entries[1].entries, [{acc:'sales',dr:200,cr:0},{acc:'trade_receivables',dr:0,cr:200}]);
});
test('opening invoices are schedules, while duplicates and impossible posting dates fail closed',()=>{
  const {entries, issues} = documentPostings({ ...base, receivables:[
    {...sale, invoiceNo:'Opening', invoiceDate:'2024-12-01', postingAccount:''},
    sale, {...sale, customerName:'a', invoiceNo:'a-1'},
    {...sale, invoiceNo:'BAD', invoiceDate:'2025-02-29'}
  ]});
  assert.equal(entries.length,1);
  assert.equal(issues.length,2);
  assert.equal(dateInPeriod('2025-04-31',period), false);
});
test('supplier invoice, general journal and zero-stock count create balanced postings',()=>{
  const {entries,issues}=documentPostings({...base,payables:[{supplierName:'S',invoiceNo:'1',invoiceDate:'2025-01-01',amount:100,postingAccount:'purchase'}],
    journals:[{date:'2025-12-31',ref:'Accrual',desc:'Rental accrual',amount:'10.31',debit:'rent',credit:'other_payables'}]});
  assert.equal(issues.length,0);
  assert.equal(entries[0].entries[1].acc,'trade_payables');
  assert.equal(entries[1].entries[1].cr,10.31);
  const {entry}=inventoryPosting([{acc:'inventory',cl:40}],0,period);
  assert.deepEqual(entry.entries,[{acc:'purchase',dr:40,cr:0},{acc:'inventory',dr:0,cr:40}]);
});
test('offsetting control differences do not cancel; creditor debits retain their sign',()=>{
  const diffs=controlDifferences([{acc:'other_receivables',cl:12000},{acc:'other_payables',cl:-9000},{acc:'trade_payables',cl:48000}],[
    {label:'other debtors',accounts:['other_receivables'],expected:13000},
    {label:'other creditors',accounts:['other_payables'],expected:10000,sign:-1},
    {label:'trade creditors',accounts:['trade_payables'],expected:12000,sign:-1}
  ]);
  assert.deepEqual(diffs.map(x=>x.difference),[-1000,-1000,-60000]);
});
