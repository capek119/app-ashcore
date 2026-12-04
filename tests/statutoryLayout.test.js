import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amountHeadings, checkPriorPeriod, headingLines, normalizePriorPeriod, priorPeriodScope, statutoryAmount } from '../src/statutoryLayout.js';
import { buildStatutoryDraft,renderStatutoryDraftHtml } from '../src/statutoryDraft.js';

const current = {start:'2024-10-01',end:'2025-09-30'};
const prior = {start:'2023-08-17',end:'2024-09-30'};
const build = (p, lang='EN') => buildStatutoryDraft({
  result:{is:{rev:1200.27},bs:{cash:1200.27},cf:{closingCash:1200.27},tb:[]},
  companyName:'Test',companyType:'SDN_BHD',standard:'MPERS',period:current,priorPeriod:p,priorYear:2024,lang,
});

test('dates use actual non-calendar periods and display a warning for a longer comparator',()=>{
  const draft = build(prior);
  const [now,before] = amountHeadings(draft,{flow:true});
  assert.deepEqual(headingLines(now,'en'),['01.10.2024','to','30.09.2025','RM']);
  assert.deepEqual(headingLines(before,'ms'),['17.08.2023','hingga','30.09.2024','RM']);
  assert.deepEqual(amountHeadings(draft).map(h=>headingLines(h,'en')),[['2025','RM'],['2024','RM']]);
  assert.match(renderStatutoryDraftHtml(draft),/periods cover different lengths/);
  assert.doesNotMatch(renderStatutoryDraftHtml(build({start:'2023-10-01',end:'2024-09-30'})),/periods cover different lengths/);
});

test('unknown, impossible, future, and mismatched prior dates never produce a fabricated range',()=>{
  for (const value of [null,{start:'2023-02-29',end:prior.end},{start:'2024-10-01',end:'2024-10-01'},
    {start:'2023-09-01',end:'2023-09-30'},{end:prior.end},{start:'2024-06-10',end:'2024-06-08'}]) {
    assert.equal(checkPriorPeriod(value,current,2024).dates,null);
    assert.deepEqual(headingLines(amountHeadings(build(value),{flow:true})[1],'en'),['2024','RM']);
  }
  assert.equal(checkPriorPeriod({},current,2024).valid,true);
  assert.equal(checkPriorPeriod({end:prior.end},current,2024).valid,false);
  assert.equal(normalizePriorPeriod({start:'2022-02-29',end:prior.end}).start,'');
});

test('confirmed period input is scoped to workspace, entity and reporting years',()=>{
  const scope = (...args)=>priorPeriodScope(...args);
  const base = scope('work','ABC','123',current,2024);
  assert.notEqual(base,scope('work2','ABC','123',current,2024));
  assert.notEqual(base,scope('work','ABC','321',current,2024));
  assert.notEqual(base,scope('work','ABC','123',current,2023));
  assert.notEqual(base,scope('work','ABC','123',{...current,end:'2025-08-31'},2024));
});

test('whole RM figures suppress trailing zeros without losing cents or showing missing as zero',()=>{
  assert.equal(statutoryAmount(1200),'1,200');
  assert.equal(statutoryAmount(-1200.05),'(1,200.05)');
  assert.equal(statutoryAmount(0),'0');
  assert.equal(statutoryAmount(null),'—');
  assert.deepEqual(amountHeadings(build(null),{columns:['Number of shares (Units)','Ordinary share capital (RM)']})
    .map(h=>headingLines(h,'en')),[['Number of shares','Units'],['Ordinary share capital','RM']]);
});
