import assert from 'node:assert/strict';
import test from 'node:test';
import { annualActualCheck, cashOutlook, growthFromPositiveBase, monthlyComparison } from '../src/managementPlanning.js';

test('actual comparison distinguishes missing from zero and checks a complete annual tie-out', () => {
  const months = [{ key: '2025-12' }, { key: '2026-01' }];
  const plan = { months: { '2025-12': { revenueActual: '125.16', revenueBudget: '100.14', revenueForecast: 0 } } };
  const rows = monthlyComparison(months, plan, 'revenue');
  assert.deepEqual([rows[0].vsBudget, rows[0].vsForecast, rows[1].vsBudget], [25.02, 125.16, null]);
  assert.equal(annualActualCheck(rows, 125.16), null);
  plan.months['2026-01'] = { revenueActual: 0 };
  assert.equal(annualActualCheck(monthlyComparison(months, plan, 'revenue'), 125.16), 0);
  assert.equal(growthFromPositiveBase(10, 0), null);
  assert.equal(growthFromPositiveBase(10, -5), null);
  assert.equal(growthFromPositiveBase(120, 100), 20);
});

test('cash outlook rolls across years, propagates incomplete data and identifies a shortfall', () => {
  const plan = { outlook: { start: '2025-12', opening: '200', months: {
    '2025-12': { receipts: '25', payments: '75' }, '2026-01': { receipts: '0', payments: '200' },
    '2026-02': { receipts: '100' },
  } } };
  assert.deepEqual(cashOutlook(plan).map(x => [x.key, x.opening, x.closing]), [
    ['2025-12', 200, 150], ['2026-01', 150, -50], ['2026-02', -50, null],
  ]);
  plan.outlook.months['2025-12'].payments = -5;
  assert.equal(cashOutlook(plan)[1].opening, null);
  assert.deepEqual(cashOutlook({ outlook: { start: '2025-99' } }), []);
});
