import test from 'node:test';
import assert from 'node:assert/strict';
import { getCaBasisPeriod, calculateAssetCapitalAllowance, summariseCapitalAllowance } from '../src/capitalAllowance.js';

const year = getCaBasisPeriod({ currentYear: 2025, financialYearEnd: 6 });
const rates = { OFFICE_EQUIPMENT: { ia: 20, aa: 10 }, HEAVY_MACHINERY: { ia: 20, aa: 20 }, MOTOR_VEHICLES: { ia: 20, aa: 20 }, COMPUTER_EQUIPMENT: {}, SMALL_VALUE: {} };
const base = { id: 'case', category: 'OFFICE_EQUIPMENT', cost: 10000,
  acquisitionDate: '2024-10-01', firstUseDate: '2024-10-11', confirmedBasisEnd: '2025-06-30' };
const calc = overrides => calculateAssetCapitalAllowance({ ...base, ...overrides }, year, rates);

test('non-calendar periods use their actual opening and closing dates, including leap day', () => {
  assert.deepEqual(year, { start: '2024-07-01', end: '2025-06-30' });
  assert.deepEqual(getCaBasisPeriod({ currentYear: 2024, financialYearEnd: 2 }), { start: '2023-03-01', end: '2024-02-29' });
  assert.equal(getCaBasisPeriod({ currentYear: 2024, isNewCompany: true, reportingPeriodStart: '2023-01-01', reportingPeriodEnd: '2024-03-31' }), null);
});
test('a qualifying asset bought and used within the non-calendar period gets IA plus AA', () => {
  const r = calc();
  assert.deepEqual([r.ia, r.aa, r.totalCA, r.openingResidual, r.closingResidual], [2000, 1000, 3000, 0, 7000]);
});
test('a date beyond period end in the same calendar year does not accrue CA', () => {
  const r = calc({ acquisitionDate: '2025-07-01', firstUseDate: '2025-07-01' });
  assert.equal(r.isFutureYear, true);
  assert.equal(r.totalCA, 0);
});
test('historic assets require an explicit tax residual and cap annual allowance', () => {
  const history = { acquisitionDate: '2021-01-01', firstUseDate: '2021-01-01' };
  assert.match(calc(history).warning, /opening tax residual/);
  const r = calc({ ...history, openingTaxResidual: 450 });
  assert.deepEqual([r.ia, r.aa, r.totalCA, r.closingResidual], [0, 450, 450, 0]);
  assert.equal(calc({ ...history, openingTaxResidual: 0 }).totalCA, 0);
  assert.match(calc({ ...history, openingTaxResidual: 15000 }).warning, /opening tax residual/);
});
test('missing facts, explicit zero and categories do not silently produce CA', () => {
  assert.equal(calc({ cost: 0, acquisitionDate: '' }).totalCA, 0);
  assert.match(calc({ cost: '' }).warning, /qualifying cost/);
  assert.match(calc({ acquisitionDate: '2025-02-31' }).warning, /valid acquisition/);
  assert.match(calc({ firstUseDate: '' }).warning, /first qualifying/);
  assert.match(calc({ confirmedBasisEnd: '2024-06-30' }).warning, /at the end/);
  assert.match(calc({ category: 'MOTOR_VEHICLES' }).warning, /vehicle qualifying/);
  assert.match(calc({ category: 'COMPUTER_EQUIPMENT' }).warning, /verified IA and AA/);
  assert.match(calc({ category: 'UNKNOWN' }).warning, /recognised tax category/);
  assert.match(calc({ category: 'SMALL_VALUE' }).warning, /Special category/);
  assert.equal(calc({ category: 'HEAVY_MACHINERY' }).totalCA, 4000);
});
test('in-period disposal stays visible for review rather than automatically allowing CA', () => {
  assert.match(calc({ disposed: true, disposalDate: '2025-05-01' }).warning, /balancing allowance or charge/);
  assert.equal(calc({ disposed: true, disposalDate: '2025-08-01' }).totalCA, 3000);
  assert.match(calc({ staleLink: true }).warning, /Linked PPE asset/);
});
test('summary distinguishes computed and applied CA, counts PPE and preserves a zero override', () => {
  const items = [{ ...base, sourceType: 'PPE' }, { id: 'flag', cost: '' }];
  const r = summariseCapitalAllowance(items, year, rates, '7000');
  assert.deepEqual([r.itemCount, r.issueCount, r.computedCA, r.appliedCA, r.overrideActive], [2, 1, 3000, 7000, true]);
  assert.equal(summariseCapitalAllowance(items, year, rates, '0').appliedCA, 0);
  assert.equal(summariseCapitalAllowance(items, year, rates, '').appliedCA, 3000);
});

test('duplicate asset identifiers suppress both rows until reviewed', () => {
  const duplicate = { ...base, id: 'duplicate', assetId: 'PPE-01' };
  const s = summariseCapitalAllowance([duplicate, { ...duplicate, id: 'duplicate2' }], year, rates, '');
  assert.deepEqual([s.itemCount, s.issueCount, s.computedCA], [2, 2, 0]);
  assert.match(s.issues[0].warning, /Duplicate tax asset/);
});
