import {test} from 'node:test';
import assert from 'node:assert/strict';
import {closeMonthRange,monthlyCollectionsSummary,normalizeCloseArchives} from '../src/offlineClose.js';
const period={start:'2024-01-15',end:'2024-12-20'};
const sample={period,rows:[{invoiceDate:'2024-01-20',amount:10000,paid:0,postingAccount:'sales'}],txs:[{date:'2024-02-15'}],state:{byIndex:new Map([[0,{parts:[{cents:600000}]}]])},account:'trade_receivables',sign:1,result:{tb:[{acc:'trade_receivables',op:0}],jes:[{date:'2024-01-20',entries:[{acc:'trade_receivables',dr:10000,cr:0}]},{date:'2024-02-15',entries:[{acc:'trade_receivables',dr:0,cr:6000}]}]}};
test('supports partial reporting months and rejects invalid month keys',()=>{
 assert.deepEqual(closeMonthRange(period,'2024-01'),{start:'2024-01-15',end:'2024-01-31'});assert.deepEqual(closeMonthRange(period,'2024-12'),{start:'2024-12-01',end:'2024-12-20'});assert.equal(closeMonthRange(period,'2024-13'),null);
});
test('January credit sales carry into February, February settlements do not reduce January receivables',()=>{
 const jan=monthlyCollectionsSummary({...sample,key:'2024-01'}), feb=monthlyCollectionsSummary({...sample,key:'2024-02'});
 assert.deepEqual([jan.opening,jan.documents,jan.settled,jan.total,jan.gl],[0,1000000,0,1000000,1000000]);
 assert.deepEqual([feb.opening,feb.documents,feb.settled,feb.total,feb.gl],[1000000,0,600000,400000,400000]);
 assert.deepEqual(feb.issues,[]);
});
test('AP uses credit opening and payment debits with no new cost',()=>{
 const ap=monthlyCollectionsSummary({key:'2024-02',period,rows:[{invoiceDate:'2024-01-20',amount:3000,paid:0,postingAccount:'rent'}],txs:[{date:'2024-02-15'}],state:{byIndex:new Map([[0,{parts:[{cents:240000}]}]])},account:'trade_payables',sign:-1,result:{tb:[{acc:'trade_payables',op:0}],jes:[{date:'2024-01-20',entries:[{acc:'trade_payables',dr:0,cr:3000}]},{date:'2024-02-15',entries:[{acc:'trade_payables',dr:2400,cr:0}]}]}});
 assert.deepEqual([ap.opening,ap.settled,ap.total,ap.gl],[300000,240000,60000,60000]);
 assert.deepEqual(ap.issues,[]);
});
test('overstated or unstamped data and stale generated GL cannot pass close',()=>{
 const bad=monthlyCollectionsSummary({...sample,key:'2024-02',rows:[{invoiceDate:'2024-01-20',amount:12000,paid:100,postingAccount:'sales'}]});
 assert(bad.issues.some(x=>/Manual Paid/.test(x)));
 assert(bad.issues.some(x=>/Opening detail/.test(x)));
 assert(bad.issues.some(x=>/Closing detail/.test(x)));
 assert.equal(monthlyCollectionsSummary({...sample,key:'2024-02',result:null}).gl,null);
});
test('only checked and internally consistent archived copies can be loaded as archival evidence',()=>{
 const {issues,...side}=monthlyCollectionsSummary({...sample,key:'2024-02'});
 const entry={id:'x',month:'2024-02',start:'2024-02-01',end:'2024-02-29',reviewedBy:'QA',reviewedAt:'2025-01-01T00:00:00Z',customers:side,suppliers:side};
 assert.deepEqual(normalizeCloseArchives([entry]),[entry]);
 assert.throws(()=>normalizeCloseArchives([{...entry,customers:{...side,difference:100}}]),/Invalid offline monthly/);
});
