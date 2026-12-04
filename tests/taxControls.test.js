import test from 'node:test';
import assert from 'node:assert/strict';
import { RESIDENT_RATE_TABLE, residentTax, smeEligibility, depreciationAddBack, splitAllowance, personalRebates } from '../src/taxControls.js';

test('resident tax matches HASiL boundary examples including after save/reload', () => {
  const rates = JSON.parse(JSON.stringify(RESIDENT_RATE_TABLE));
  for (const [income,tax] of [[35000,600],[400000,84400],[600000,136400],[2000000,528400],[2500000,678400]]) {
    assert.equal(residentTax(income,rates).grossTax,tax);
  }
});
test('preferential corporate rate requires explicit evidence and respects thresholds', () => {
  const eligible = {year:2025,capital:2500000,income:50000000,confirmed:true,incorporatedResident:true,groupCleared:true,foreignOwnership:20};
  assert.equal(smeEligibility(eligible), true);
  for (const override of [{confirmed:false},{incorporatedResident:false},{groupCleared:false},{foreignOwnership:20.01},{income:''},{capital:2500001},{income:50000001}]) {
    assert.equal(smeEligibility({...eligible,...override}),false);
  }
});
test('posted depreciation reverses once; allowance above business profit stays unabsorbed', () => {
  assert.equal(depreciationAddBack(10000,''),10000);
  assert.equal(depreciationAddBack(10000,'10000'),10000);
  assert.equal(depreciationAddBack(10000,'0'),0);
  assert.deepEqual(splitAllowance(10000,-5000),{absorbed:0, unabsorbed:10000});
  assert.deepEqual(splitAllowance(10000,3000),{absorbed:3000, unabsorbed:7000});
});
test('personal rebates respect the threshold and cannot create a negative liability', () => {
  assert.equal(personalRebates(35000,600,0).netTax,200);
  assert.equal(personalRebates(35001,600,0).netTax,600);
  assert.equal(personalRebates(35000,600,1000).netTax,0);
});
