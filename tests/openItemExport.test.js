import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exportOpenItems,csvCell} from '../src/openItemExport.js';
test('customer and supplier ageing exports include paid and closing amounts tied to the selected reporting date',()=>{
 const ar=exportOpenItems([{customerName:'Client',customerCode:'C1',invoiceNo:'A',amount:10000,paid:6000,dueDate:'2024-02-20'}],'2024-02-29');
 assert.deepEqual(ar.data[0].slice(6),[10000,6000,4000,'Part paid',9,'2024-02-29']);
 assert.deepEqual(ar.data.at(-1).slice(6,9),[10000,6000,4000]);
 const ap=exportOpenItems([{supplierName:'Vendor',supplierCode:'S1',invoiceNo:'B',amount:2500,paid:2000,dueDate:'2024-02-20'},{supplierName:'Vendor',supplierCode:'S1',invoiceNo:'C',amount:500,paid:400,dueDate:'2024-02-20'}],'2024-02-29','supplier');
 assert.deepEqual(ap.data.at(-1).slice(6,9),[3000,2400,600]);
});

test('CSV preserves numeric negatives and prevents imported text from becoming formulas',()=>{
  assert.equal(csvCell(-20),'-20');
  assert.equal(csvCell('=1+1'),"'=1+1");
  assert.equal(csvCell('   +1'),"'   +1");
  assert.equal(csvCell('with,comma'),'"with,comma"');
});
