// Internal book tie-out only: saved register amounts and legacy "reconciled"
// markers are not independent, period-specific bank statements or cash counts.
const cashKey = key => key === 'bank' || key === 'cash_on_hand' || key.startsWith('bank_');
const profitAndLoss = new Set(['expense', 'finance', 'revenue', 'cogs', 'other_income', 'other_expense']);
const sen = value => typeof value === 'number' && Number.isSafeInteger(Math.round(value * 100))
  ? Math.round(value * 100) : null;
const rm = value => value === null ? null : value / 100;
const total = (items, field) => items.some(item => item[field] === null)
  ? null : items.reduce((sum, item) => sum + item[field], 0);

export function cashBookSchedule({ tb, balanceSheetCash, bankNames = new Map(), bankNumber = new Map(), ruleType, codeFor, period }) {
  const headers = ['GL Code', 'Account', 'Period start', 'Period end', 'Book opening (RM)',
    'Book movement (RM)', 'Book closing (RM)', 'Balance sheet cash (RM)', 'Book tie-out',
    'External difference (RM)', 'External reconciliation', 'Account number'];
  const rows = [];
  const status = 'REVIEW: not reconciled to a bank statement or cash count';
  const dates = [period?.start ?? null, period?.end ?? null];
  if (!Array.isArray(tb)) {
    return [headers, [null, 'TOTAL', ...dates, null, null, null, null,
      'Generate current statements to calculate book balances', null, status]];
  }
  const seen = new Set();
  let duplicates = false;
  const items = [];
  for (const row of tb) {
    const key = row.acc.toLowerCase();
    if (!cashKey(key) || profitAndLoss.has(ruleType(key))) continue;
    if (seen.has(key)) {
      duplicates = true;
      continue;
    }
    seen.add(key);
    const opening = sen(row.op);
    const closing = sen(row.cl);
    const movement = opening === null || closing === null ? null : closing - opening;
    items.push({ opening, movement, closing });
    const label = bankNames.get(key) || (key === 'cash_on_hand' ? 'Cash on hand' : key === 'bank' ? 'Bank' : key);
    rows.push([codeFor(key), label, ...dates, rm(opening), rm(movement), rm(closing), null, null, null, status, bankNumber.get(key) || null]);
  }
  const closing = duplicates ? null : total(items, 'closing');
  const opening = duplicates ? null : total(items, 'opening');
  const movement = duplicates ? null : total(items, 'movement');
  const bs = sen(balanceSheetCash);
  const tie = duplicates ? 'REVIEW: duplicate GL cash account' :
    closing === null || bs === null ? 'REVIEW: incomplete book balances' :
    closing === bs ? 'Ties to balance sheet' : 'REVIEW: book closing does not tie to balance sheet';
  return [headers, ...rows, [null, 'TOTAL', ...dates, rm(opening), rm(movement), rm(closing), rm(bs), tie, null, status, null]];
}
