import test from 'node:test';
import assert from 'node:assert/strict';
import { cashBookSchedule } from '../src/cashBookSchedule.js';

const entries = [
  { acc: 'bank_uat', op: 0, cl: 5900 },
  { acc: 'cash_on_hand', op: 0, cl: 250, reconciled: false },
  { acc: 'bank_charges', op: 0, cl: 500 },
];
const run = (tb, balanceSheetCash) => cashBookSchedule({
  tb, balanceSheetCash, ruleType: key => key === 'bank_charges' ? 'expense' : undefined,
  codeFor: key => key === 'cash_on_hand' ? '1910' : '1920', bankNames: new Map([['bank_uat', 'UAT Bank']]),
});

test('all book cash ties to balance sheet; expense account excluded; external difference remains blank', () => {
  const result = run(entries, 6150);
  assert.equal(result.length, 4);
  assert.deepEqual(result[2].slice(0, 2), ['1910', 'Cash on hand']);
  assert.deepEqual(result.at(-1).slice(4, 10), [0, 6150, 6150, 6150, 'Ties to balance sheet', null]);
  assert.match(result.at(-1)[10], /^REVIEW:/);
  assert.deepEqual(result, run(entries.map(row => ({...row, reconciled:true})), 6150));
});

test('unavailable or duplicate book evidence does not display a zero or sign-off', () => {
  const number = run(null, 6150).at(-1);
  assert.deepEqual(number.slice(4, 8), [null, null, null, null]);
  assert.match(run([...entries, entries[0]], 6150).at(-1)[8], /duplicate/);
  assert.match(run([{...entries[0], cl:null}], 5900).at(-1)[8], /incomplete/);
  assert.match(run(entries, 5900).at(-1)[8], /does not tie/);
});

test('negative balances and penny arithmetic stay signed', () => {
  const result = run([{acc:'cash_on_hand', op:0.19, cl:-19.2}, {acc:'bank', op:9, cl:20.3}], 1.1);
  assert.deepEqual(result.at(-1).slice(4, 9), [9.19,-8.09,1.1,1.1,'Ties to balance sheet']);
});
