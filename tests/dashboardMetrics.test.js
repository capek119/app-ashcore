import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cashBridge,chartScale,displayDelta,operatingComparison,positiveBaseRatio} from '../src/dashboardMetrics.js';

test('Year 4 cash bridge preserves signs and ends at actual cash',()=>{
 const cf={openingCash:80000,netOperating:28000,netInvesting:-20000,netFinancing:-10000,closingCash:78000};
 const rows=cashBridge(cf);
 assert.deepEqual(rows.map(r=>[r.from,r.to]),[[0,80000],[80000,108000],[108000,88000],[88000,78000],[0,78000]]);
 assert.deepEqual(rows.map(r=>r.kind),['total','in','out','out','total']);
 assert.equal(cashBridge({...cf,closingCash:76000}).at(-1).to,76000);
 assert.deepEqual(cashBridge({...cf,netInvesting:undefined}),[]);
});
test('comparisons do not invent prior values or unsafe rates',()=>{
 const is={rev:124000,py_rev:100000,gp:62000,pbt:30000,np:26100,py_np:0};
 assert.equal(operatingComparison(is,false)[0].prior,null);
 assert.equal(operatingComparison(is,true)[3].prior,0);
 assert.equal(displayDelta(124000,100000,true).percent,.24);
 assert.equal(displayDelta(124000,100000,false),null);
 assert.deepEqual(displayDelta(2000,-500,true),{amount:2500,percent:null});
 assert.equal(positiveBaseRatio(62000,124000),.5);
 assert.equal(positiveBaseRatio(62000,0),null);
});
test('a signed axis spans zero, losses and positive values',()=>{
 const s=chartScale([-4000,12000,500,null]);
 assert.equal(s.percentage(-4000),0);
 assert.equal(s.percentage(0),25);
 assert.equal(s.percentage(12000),100);
 assert.equal(chartScale([0,0]).percentage(0),0);
});
