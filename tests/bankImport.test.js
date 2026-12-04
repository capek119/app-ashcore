import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planStatementImport } from '../src/bankImport.js';

const scope = {bankId: 'b1', bankName: 'Maybank', month: 'Feb'};
const sale = { bankAccount:'Maybank', month:'Feb', date:'2024-02-05', description:'Sales invoice 100', amount:1000 };
const rent = { ...sale, description:'Office rental', amount:-250 };
const fees = { ...sale, date:'2024-02-10', description:'Fees', amount:-40 };
const plan = (rows, transactions = [], statement = undefined, actualScope = scope) =>
  planStatementImport({ rows, transactions, statement, scope:actualScope, file:'test.csv' });

test('preserves repeated genuine rows within one statement; rejects a repeat even if sorted and renamed', () => {
  const first = plan([sale, sale, rent]);
  assert.equal(first.status, 'imported');
  assert.equal(first.rows.length, 3);
  assert.equal(first.statement.txCount, 3);
  const repeated = plan([rent, { ...sale, source:'renamed.xlsx' }, sale], first.rows, first.statement);
  assert.equal(repeated.status, 'duplicate');
});

test('does not silently append, drop or replace a partially overlapping statement', () => {
  const first = plan([sale, rent]);
  assert.deepEqual(plan([sale, fees], first.rows, first.statement), { status:'overlap' });
});

test('permits disjoint batches and counts unique imports cumulatively', () => {
  const first = plan([sale, rent]);
  const second = plan([fees], first.rows, first.statement);
  assert.equal(second.status, 'imported');
  assert.equal(second.statement.txCount, 3);
  assert.equal(second.statement.importedRowKeys.length, 3);
});

test('handles legacy sessions and persisted identities after editing a transaction', () => {
  assert.equal(plan([sale, rent], [sale, rent]).status, 'duplicate');
  const first = plan([sale, rent]);
  const restored = JSON.parse(JSON.stringify(first));
  const edited = restored.rows.map(row => ({ ...row, description: 'Edited', amount: 10 }));
  assert.equal(plan([sale, rent], edited, restored.statement).status, 'duplicate');
});

test('bank/month scope and explicit clearing allow legitimate imports', () => {
  const first = plan([sale, rent]);
  assert.equal(plan([sale], first.rows, undefined, { ...scope, bankId:'b2' }).status, 'imported');
  assert.equal(plan([sale], first.rows, undefined, { ...scope, month:'Mar' }).status, 'imported');
  assert.equal(plan([sale], []).status, 'imported');
  assert.equal(plan([]).status, 'empty');
});
