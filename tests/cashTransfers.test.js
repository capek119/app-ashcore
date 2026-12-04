import test from 'node:test';
import assert from 'node:assert/strict';
import { cashTransferCandidates, matchCashTransfers, matchedCashTransferJournal, transferStatementKey } from '../src/cashTransfers.js';

const may = { id: 'maybank', name: 'Maybank' };
const cimb = { id: 'cimb', name: 'CIMB' };
const banks = [may, cimb];
const isTransfer = tx => tx.classification === 'CASH_TRANSFER';
const statement = (amount = -1000, changes = {}) => ({
  statementBankId: 'maybank', bankAccount: 'Maybank', date: '2024-08-05',
  reference: 'MAY-Aug-1', description: 'ATM transaction', amount, classification: 'CASH_TRANSFER', ...changes
});
const voucher = (row, amount = 1000, changes = {}) => ({
  source: 'Cash', cashLedger: 'PETTY_CASH', date: '2024-08-05', reference: 'CV-1',
  description: 'Petty cash transfer', transferDirection: amount > 0 ? 'bank_to_cash' : 'cash_to_bank',
  transferBankId: 'maybank', transferStatementKey: row && transferStatementKey(row, may),
  amount, classification: 'CASH_TRANSFER', ...changes
});
const resolve = rows => matchCashTransfers(rows, banks, isTransfer);
test('successful withdrawal posts named bank and petty cash once with both references', () => {
  const bank = statement(), cash = voucher(bank), r = resolve([bank, cash]);
  assert.deepEqual(r.issues, []);
  assert.deepEqual([...r.consumedVouchers], [1]);
  assert.equal(r.byStatement.size, 1);
  const journal = matchedCashTransferJournal(bank, r.byStatement.get(0));
  assert.equal(journal.ref, 'CV-1');
  assert.equal(journal.bankReference, 'MAY-Aug-1');
  assert.deepEqual(journal.entries, [{ acc: 'cash_on_hand', dr: 1000, cr: 0 }, { acc: 'bank_maybank', dr: 0, cr: 1000 }]);
});
test('equal and opposite confirmed withdrawal and deposit stay two separate named-bank journals', () => {
  const out = statement();
  const into = statement(1000, { reference: 'MAY-Aug-2', description: 'Cash deposit' });
  const r = resolve([out, into, voucher(out), voucher(into, -1000, { reference: 'CV-2' })]);
  assert.deepEqual(r.issues, []);
  assert.equal(r.byStatement.size, 2);
  assert.deepEqual(matchedCashTransferJournal(into, r.byStatement.get(1)).entries,
    [{ acc: 'bank_maybank', dr: 1000, cr: 0 }, { acc: 'cash_on_hand', dr: 0, cr: 1000 }]);
});
test('same bank, date, amount, direction and transfer classification are mandatory', () => {
  const bank = statement(), cash = voucher(bank);
  const alterations = [
    { transferBankId: 'cimb' }, { date: '2024-08-06' }, { amount: 999.99 },
    { transferDirection: 'cash_to_bank' }, { amount: -1000 },
  ];
  for (const changes of alterations) {
    const r = resolve([bank, { ...cash, ...changes }]);
    assert.equal(r.byStatement.size, 0);
    assert.equal(r.issues.length, 2);
  }
  assert.deepEqual(cashTransferCandidates(cash, [statement(-1000, { classification: 'OTHER_INCOME' })], banks, isTransfer), []);
  assert.deepEqual(cashTransferCandidates(cash, [statement(-1000, { statementBankId: 'cimb' })], banks, isTransfer), []);
  assert.equal(cashTransferCandidates(cash, [statement(-1000, { statementBankId: undefined })], banks, isTransfer).length, 1);
});
test('unconfirmed legacy or matched-looking cash voucher does not post; equal bank rows each block', () => {
  const cash = voucher(undefined, 1000, { transferBankId: '' });
  const r = resolve([statement(), statement(1000, { reference: 'MAY-Aug-2' }), cash]);
  assert.equal(r.issues.length, 3);
  assert.equal(r.byStatement.size, 0);
  assert.deepEqual([...r.consumedVouchers], [2]);
});
test('ambiguous identical source rows or a second voucher against the same row block individually', () => {
  const bank = statement(), cash = voucher(bank);
  let r = resolve([bank, { ...bank }, cash]);
  assert.equal(r.byStatement.size, 0);
  assert.equal(r.issues.length, 3);
  r = resolve([bank, cash, { ...cash, reference: 'CV-2' }]);
  assert.equal(r.byStatement.size, 0);
  assert.equal(r.issues.length, 3);
});
test('changing synthetic references cannot disambiguate identical statement evidence', () => {
  const a = statement(), b = { ...a, reference: 'MAY-Aug-4' };
  const r = resolve([a,b,voucher(a),voucher(b,1000,{reference:'CV-2'})]);
  assert.equal(r.byStatement.size, 0);
  assert.equal(r.issues.length, 4);
});
test('distinct statement evidence allows selecting an explicit one-to-one match', () => {
  const a = statement(), b = { ...a, reference: 'MAY-Aug-4', description: 'ATM transaction, KL branch #2' };
  const r = resolve([a,b,voucher(a),voucher(b,1000,{reference:'CV-2'})]);
  assert.deepEqual(r.issues, []);
  assert.equal(r.byStatement.size, 2);
});
test('missing/ambiguous bank identity is blocked without booking any default bank', () => {
  const noBank = statement(-1000, { statementBankId: 'missing' });
  const r = resolve([noBank, voucher(undefined)]);
  assert.deepEqual([...r.blockedBankIndices], [0]);
  assert.equal(r.issues.length, 2);
});
