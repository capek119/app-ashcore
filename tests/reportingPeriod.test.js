import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { excelBankSheetToCsv, findOutOfPeriodTransactions, getReportingPeriod, parseBankPostedDate, reportingPeriodMonths } from '../src/reportingPeriod.js';

const standard = getReportingPeriod({ currentYear: 2025, financialYearEnd: 6 });
const custom = getReportingPeriod({ isNewCompany: true, reportingPeriodStart: '2025-04-12', reportingPeriodEnd: '2025-09-30' });

test('year-end and custom periods enumerate the right year and month without timezone shifts', () => {
  assert.deepEqual(standard, { start: '2024-07-01', end: '2025-06-30' });
  assert.equal(reportingPeriodMonths(standard).length, 12);
  assert.deepEqual(reportingPeriodMonths(custom).map(m => m.label), ['Apr 2025', 'May 2025', 'Jun 2025', 'Jul 2025', 'Aug 2025', 'Sep 2025']);
  assert.equal(getReportingPeriod({ isNewCompany: true, reportingPeriodStart: '2025-02-29', reportingPeriodEnd: '2025-09-30' }), null);
});

test('preserves explicit year, infers only dates inside an unambiguous reporting period, rejects invalid dates', () => {
  for (const text of ['12/04/2025','12-Apr-25','12 April 2025','2025-04-12T23:21:00+08:00','12/4']) {
    assert.equal(parseBankPostedDate(text, custom), '2025-04-12');
  }
  assert.equal(parseBankPostedDate('10 Dis', standard), '2024-12-10');
  assert.equal(parseBankPostedDate('11/04', custom), null);
  assert.equal(parseBankPostedDate('12/04/2024', custom), '2024-04-12');
  for (const text of ['', 'not a date', '31/04/2025', '29/02/2025', '45759', '12 Marching 2025']) {
    assert.equal(parseBankPostedDate(text, custom), null);
  }
  assert.equal(parseBankPostedDate('01/01', { start:'2024-01-01', end:'2025-06-30' }), null);
});

test('blocks saved cash and bank rows beyond exact reporting bounds, including impossible calendar dates', () => {
  const rows=['2025-04-11','2025-04-12','2025-09-30','2025-12-03','2025-09-31',''].map(date => ({date}));
  assert.deepEqual(findOutOfPeriodTransactions(rows, custom).map(tx => tx.date), ['2025-04-11','2025-12-03','2025-09-31','']);
});

test('normalises a native Excel date irrespective of workbook display order', () => {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Posted Date', 'Description', 'Debit', 'Credit'],
    [new Date(Date.UTC(2025, 3, 12)), 'Sales receipt', null, 1000],
  ]);
  sheet.A2.z = 'm/d/yy';
  XLSX.utils.book_append_sheet(book, sheet, 'Bank');
  const reloaded = XLSX.read(XLSX.write(book, { type:'buffer', bookType:'xlsx' }), {cellDates:true});
  assert.match(excelBankSheetToCsv(XLSX, reloaded.Sheets.Bank), /2025-04-12,Sales receipt,,1000/);
});
