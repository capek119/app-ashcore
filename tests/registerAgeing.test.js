import test from 'node:test';
import assert from 'node:assert/strict';
import { registerAgeing } from '../src/registerAgeing.js';
const period={start:'2024-01-01',end:'2024-04-17'};
const row=(id,invoiceDate,dueDate,amount,extra={})=>({id,customerName:'Sun',customerCode:'SUN',invoiceDate,dueDate,amount,...extra});
const rows=[row('1','2023-12-31','2024-01-31',10000),row('2','2024-02-01','2024-02-30',800,{paid:20}),row('3','2024-02-03','2024-04-10',-100),row('4','2024-03-04','2024-04-30',1000),row('5','2024-04-18','2024-04-30',9999)];
const txs=[{date:'2024-01-31'},{date:'2024-02-29'},{date:'2024-04-18'}];
const state={byIndex:new Map([[0,{parts:[{id:'1',cents:200000}]}],[1,{parts:[{id:'1',cents:300000}]}],[2,{parts:[{id:'4',cents:100000}]}]])};
test('opening, posted movement, credits and undated payments are separate',()=>{
 const feb=registerAgeing({key:'2024-02',period,rows,txs,state});
 assert.deepEqual(feb.totals,{opening:800000,issued:70000,settled:300000,closing:570000,current:0,days30:500000,days60:0,days90:0,older:0,credits:-10000,unaged:80000});
 assert.match(feb.issues.join(' '),/Manual Paid/);
 assert.match(feb.issues.join(' '),/Unaged/);
 const apr=registerAgeing({key:'2024-04',period,rows,txs,state});
 assert.equal(apr.span.end,'2024-04-17');
 assert.equal(apr.totals.closing,670000);
 assert.equal(apr.totals.current,100000);
 assert.equal(apr.totals.days90,500000);
});
test('supplier age and settlement are grouped by explicit supplier code',()=>{
 const a={...rows[0],supplierCode:'V001',supplierName:'Vendor I'};
 const b={...rows[3],supplierCode:'V002',supplierName:'Vendor I'};
 const result=registerAgeing({key:'2024-03',period,rows:[a,b],txs,state:{byIndex:new Map([[1,state.byIndex.get(1)]])},mode:'supplier'});
 assert.equal(result.parties.length,2);
 assert.equal(result.parties[0].opening,700000);
 assert.equal(result.parties[1].issued,100000);
 assert.equal(result.totals.closing,800000);
});
