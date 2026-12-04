import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import * as accrual from '../src/accrualPostings.js';
import { ledgerCode,clearSettlementHint } from '../src/ledgerAccounts.js';
import * as transfer from '../src/cashTransfers.js';
import { newPriorCashDraft } from '../src/statutoryDraft.js';

// Run the production ledger from App.jsx without a DOM. Keep these tests on the
// existing implementation until the engine is extracted from the React file.
const appSource = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const section = (start, end) => {
  const from = appSource.indexOf(start);
  const to = appSource.indexOf(end, from);
  assert.ok(from >= 0 && to > from, 'locate production ledger section');
  return appSource.slice(from, to);
};
const { engine, sampleTxs } = vm.runInNewContext(
  section('const FS_STRUCTURE =', '// CSV/Text Parser') +
  section('const sampleTxs =', 'export default function App()') +
  '\n({ engine: FSEngine, sampleTxs });', { ...accrual, ...transfer, ledgerCode, clearSettlementHint }
);
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

test('sample journals reconcile with the prior balance sheet and both cash flow totals', () => {
  // Read the component Sample action itself rather than copying the expected
  // opening balances and future fixture changes into the test.
  const load = section('  const loadSample = () => {', '  const addOb');
  let sampleOpening, samplePrior;
  const receive = {
    generateInitialPriorIS: () => [],
    generateInitialPriorBS: () => [
      'PPE_COST', 'PPE_ACC_DEP', 'INVENTORY', 'TRADE_RECEIVABLES', 'OTHER_RECEIVABLES',
      'CASH_BANK', 'SHORT_TERM_LOAN', 'TRADE_PAYABLES', 'OTHER_PAYABLES',
      'TAX_PAYABLE', 'SHARE_CAPITAL', 'RETAINED_PROFITS'
    ].map(id => ({ id })),
    sampleBanks: [{ id:'maybank',name:'Maybank' }, { id:'cimb',name:'CIMB' }],
    sampleTxs,
    newPriorCashDraft,
    MONTHS: ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'],
    setOb: (opening) => { sampleOpening = opening; },
    setPriorBSItems: (items) => { samplePrior = Object.fromEntries(items.map(({id,value}) => [id, Number(value)])); },
  };
  for (const [, name] of load.matchAll(/\b(set\w+)\(/g)) receive[name] ??= () => {};
  vm.runInNewContext(load + '\nloadSample();', receive);
  const prior = {
    ppe_cost:samplePrior.PPE_COST, ppe_acc_dep:samplePrior.PPE_ACC_DEP,
    inventory:samplePrior.INVENTORY, trade_receivables:samplePrior.TRADE_RECEIVABLES,
    other_receivables:samplePrior.OTHER_RECEIVABLES, bank:samplePrior.CASH_BANK,
    loan:samplePrior.SHORT_TERM_LOAN, trade_payables:samplePrior.TRADE_PAYABLES,
    other_payables:samplePrior.OTHER_PAYABLES, tax_payable:samplePrior.TAX_PAYABLE,
    share_capital:samplePrior.SHARE_CAPITAL, retained_profits:samplePrior.RETAINED_PROFITS
  };
  const results = engine.process(sampleTxs, sampleOpening, null, prior, () => 17475, {
    depreciation:18850, period:{start:'2024-01-01',end:'2024-12-31'}, inventoryCount:35000, controls:[]
  });
  assert.equal(sampleTxs.length, 31);
  assert.equal(sum(results.tb, 'cl'), 0);
  assert.equal(results.bs.py_totA, 284000);
  assert.equal(results.bs.py_diff, 0);
  assert.equal(results.bs.totA - results.bs.totL - results.bs.totE, 0);
  assert.equal(results.cf.loanProceeds, 100000);
  assert.equal(results.cf.loanRepayments, -15000);
  assert.equal(results.cf.closingCash, 334000);
  assert.equal(results.cf.cashPerBS, 334000);
  assert.equal(results.cf.difference, 0);
});
test('cash flow reports gross cash movements, excludes a non-cash loan transfer and respects posted opening cash', () => {
  const opening = { bank:0, loan:-10000, trade_payables:-500 };
  const jes = [
    { entries:[{ acc:'bank', dr:600, cr:0 }, { acc:'short_term_loan', dr:0, cr:600 }] },
    { entries:[{ acc:'bank', dr:0, cr:700 }, { acc:'short_term_loan', dr:700, cr:0 }] },
    { entries:[{ acc:'loan', dr:200, cr:0 }, { acc:'long_term_loan', dr:0, cr:200 }] },
  ];
  const { cf, bs } = engine.genFS(engine.buildTB(jes, opening), null,
    { bank:9000, trade_payables:0 }, opening, jes);
  assert.equal(cf.openingCash, 0);
  assert.equal(cf.loanProceeds, 600);
  assert.equal(cf.loanRepayments, -700);
  assert.equal(cf.workingCapitalChanges.tradePayables, 0);
  assert.equal(cf.difference, 0);
  assert.equal(bs.stBorr, 9700);
  assert.equal(bs.ltBorr, 200);
});
