import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ledgerCode,chartLabelMap,closingTrialBalance,priorOpeningBalances,sameOpeningBalances,clearSettlementHint} from '../src/ledgerAccounts.js';
test('balanced prior accounts retain two named bank balances and petty cash',()=>{
 const p={bank:80000,share_capital:60000,retained_profits:20000};
 const b=[{name:'Main'},{name:'Reserve'}];
 const split={bank_main:60000,bank_reserve:18000,cash_on_hand:2000};
 assert.deepEqual(priorOpeningBalances(p,split,b).balances,{...split,share_capital:-60000,retained_profits:-20000});
 assert.match(priorOpeningBalances(p,{},b).issue,/cannot be allocated/);
 assert.match(priorOpeningBalances(p,{...split,cash_on_hand:0},b).issue,/do not match/);
 assert.equal(priorOpeningBalances(p,{},[b[0]]).balances.bank_main,80000);
 assert.match(priorOpeningBalances({...p,retained_profits:19000},{},[b[0]]).issue,/balanced/);
 assert.match(priorOpeningBalances({...p,ppe:900},{},[b[0]]).issue,/separately/);
});
test('mapped opening includes balances formerly skipped by prior import',()=>{
 const r=priorOpeningBalances({bank:100,investments:10,intangibles:20,tax_prepaid:3,deferred_tax:8,gst_sst:5,share_capital:110,reserves:10},{},[{name:'Test'}]);
 assert.deepEqual(r.balances,{bank_test:100,investments:10,intangibles:20,tax_prepaid:3,deferred_tax:-8,gst_sst:-5,share_capital:-110,reserves:-10});
});
test('exports all opening, movement and closing sides using the common resolver',()=>{
 const code = k=>ledgerCode(k,{bank_charges:'8000',service_revenue:'4020',epf:'6020'});
 assert.equal(code('fixed_asset'),'1000'); assert.equal(code('accumulated_depreciation'),'1100');
 assert.equal(code('bank_charges'),'8000'); assert.equal(code('gst_sst'),'2820');assert.equal(code('petty-other'),null);
 assert.deepEqual(chartLabelMap({'4020':'  Consulting  ','no':'x','1234':[]}),{'4020':'Consulting'});
 const data=closingTrialBalance([{acc:'bank_test',op:5000,dr:1200,cr:0,cl:6200},{acc:'share_capital',op:-5000,dr:0,cr:0,cl:-5000},{acc:'service_revenue',op:0,dr:0,cr:1200,cl:-1200}],code,k=>k);
 assert.deepEqual(data[0],['1920','bank_test','bank_test',5000,0,1200,0,6200,0]);
 assert.deepEqual(data.at(-1),['','TOTAL','',5000,5000,1200,1200,6200,6200]);
});
test('explicit settlement hints honor transaction direction; vague references stay for manual review',()=>{
 assert.equal(clearSettlementHint('Supplier B partial settlement stock invoice',-16000),'PAY_SUPPLIER');
 assert.equal(clearSettlementHint('Short term loan principal repayment',-10000),'LOAN_REPAY_ST');
 assert.equal(clearSettlementHint('Receipt from opening customer receivable',18000),'RECEIPT_DEBTOR');
 assert.equal(clearSettlementHint('Receipt from opening customer receivable',-18000),null);
 assert.equal(clearSettlementHint('Transfer to Vendor B',-18000),null);
});

test('applied openings compare account by account rather than comparing net totals',()=>{
 const applied={bank_main:70000,bank_reserve:30000,trade_receivables:45000,retained_profits:-145000};
 assert.equal(sameOpeningBalances(applied,{...applied, cash_on_hand:0}),true);
 assert.equal(sameOpeningBalances(applied,{...applied, trade_receivables:46000,retained_profits:-146000}),false);
 assert.equal(sameOpeningBalances(applied,{...applied, bank_main:71000,bank_reserve:29000}),false);
 assert.equal(sameOpeningBalances(applied,{...applied, bank_main:'not a balance'}),false);
 assert.equal(sameOpeningBalances(null,applied),false);
});
