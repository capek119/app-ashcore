import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSessionCollections, calculateOpenItemAgeing, reportAsOfDate } from '../src/reportControls.js';

test('session validates all inventory rows before state mutation, including nested and wrong scalar types', () => {
  for (const inventoryLedger of [{ qty: 1 }, [null], [{ qty: { value: 10 } }], [{ description: 99 }], [{ qty: 'NaN' }]]) {
    assert.throws(() => validateSessionCollections({ inventoryLedger }), /Inventory|inventoryLedger/);
  }
  assert.doesNotThrow(() => validateSessionCollections({ version: '2.1', inventoryLedger: [
    { id: 'i1', qty: '5.5', unitCost: 10, description: 'Stock', itemCode: 'S1', category: 'Goods' },
  ] }));
  assert.doesNotThrow(() => validateSessionCollections({ version: '1.0' }));
});

test('ageing is at the reporting date, nets paid amount, excludes future invoices, labels missing dates and rolls up by party', () => {
  const asOf = reportAsOfDate(2024, 6);
  assert.equal(asOf, '2024-06-30');
  assert.equal(reportAsOfDate(2024, 2), '2024-02-29');
  assert.equal(reportAsOfDate(2024, 12, '2024-10-17'), '2024-10-17');
  const data = [
    { customerName: 'A', invoiceDate: '2024-03-01', dueDate: '2024-04-01', amount: 1000, paid: 875 },
    { customerName: 'A', invoiceDate: '2024-03-01', dueDate: '2024-07-01', amount: 120, paid: 0 },
    { customerName: 'B', invoiceDate: '2024-03-01', dueDate: '', amount: 80, paid: 0 },
    { customerName: 'C', invoiceDate: '2024-07-01', dueDate: '2024-07-01', amount: 1600, paid: 0 },
    { customerName: 'D', invoiceDate: '2024-01-01', dueDate: '2024-01-15', amount: 200, paid: 200 },
  ];
  assert.deepEqual(calculateOpenItemAgeing(data, asOf, 'customerName'), {
    ageing: { current: 120, d30: 0, d60: 0, d90: 125, over90: 0, undated: 80, total: 325 },
    top: [{ name: 'A', balance: 245 }, { name: 'B', balance: 80 }],
  });
});
