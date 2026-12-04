const isRecord = value => value !== null && typeof value === 'object' &&
  !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const isScalar = value => value == null || ['string', 'number', 'boolean'].includes(typeof value);
const isText = value => value == null || typeof value === 'string';
const isNumeric = value => value == null || value === '' ||
  ((typeof value === 'number' || typeof value === 'string') && Number.isFinite(Number(value)));

const SESSION_ROWS = [
  'txs', 'cashTxs', 'banks', 'ppeRegister', 'caScheduleItems', 'priorISItems', 'priorBSItems',
  'inventoryLedger', 'tradeReceivables', 'tradePayables', 'otherDebtors', 'otherCreditors',
  'cashBankLedger', 'shortTermBorrowings', 'longTermBorrowings', 'manualJournals',
];
const safeFlatRow = row => isRecord(row) && Object.values(row).every(isScalar);

// Validate all rows before the caller sets any state. Old sessions may omit
// optional rows/fields. Unrecognized top-level keys remain forward-compatible.
export function validateSessionCollections(data) {
  if (!isRecord(data)) throw new Error('Invalid Ashcore session structure');
  for (const key of SESSION_ROWS) {
    if (data[key] == null) continue;
    if (!Array.isArray(data[key]) || !data[key].every(safeFlatRow)) {
      throw new Error('Invalid Ashcore session rows: ' + key);
    }
  }
  for (const row of data.inventoryLedger ?? []) {
    if (![row.itemCode, row.description, row.category].every(isText) ||
      ![row.qty, row.unitCost, row.totalCost].every(isNumeric)) {
      throw new Error('Invalid quantities, unit costs or text in Inventory');
    }
  }
  for (const row of data.banks ?? []) {
    if (typeof row.id !== 'string' || !row.id || typeof row.name !== 'string' || !row.name) {
      throw new Error('Invalid bank account row');
    }
  }
  for (const row of data.cashBankLedger ?? []) {
    if (![row.accountName, row.bankName].every(isText)) throw new Error('Invalid cash/bank account row');
  }
  for (const row of [...(data.txs ?? []), ...(data.cashTxs ?? [])]) {
    if (![row.description, row.bankAccount].every(isText) || !isNumeric(row.amount)) {
      throw new Error('Invalid transaction description, bank, or amount');
    }
  }
  if (data.ob != null && (!isRecord(data.ob) || !Object.values(data.ob).every(isNumeric))) {
    throw new Error('Invalid opening balances');
  }
  if (data.bankStatements != null && (!isRecord(data.bankStatements) ||
    !Object.values(data.bankStatements).every(bank => isRecord(bank) && Object.values(bank).every(isRecord)))) {
    throw new Error('Invalid bank statement index');
  }
  if (data.taxSettings != null && (!isRecord(data.taxSettings) ||
    ['corporateDeductions', 'personalDeductions', 'addBackExpenses', 'taxRebates', 'sdnBhd', 'enterprise']
      .some(key => data.taxSettings[key] != null && !isRecord(data.taxSettings[key])))) {
    throw new Error('Invalid tax settings');
  }
}

const DAY = 86400000;
function parseIsoDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : null;
}

export function reportAsOfDate(year, fyeMonth, explicitEnd) {
  if (explicitEnd) return parseIsoDay(explicitEnd) === null ? null : explicitEnd;
  const y = Number(year), month = Number(fyeMonth);
  if (!Number.isInteger(y) || y < 1901 || y > 9999 || !Number.isInteger(month) || month < 1 || month > 12) return null;
  return new Date(Date.UTC(y, month, 0)).toISOString().slice(0, 10);
}

export function calculateOpenItemAgeing(items, asOf, partyField) {
  const end = parseIsoDay(asOf);
  const ageing = { current: 0, d30: 0, d60: 0, d90: 0, over90: 0, undated: 0, total: 0 };
  const totalsByName = new Map();
  for (const item of items) {
    const invoice = parseIsoDay(item.invoiceDate);
    if (end !== null && invoice !== null && invoice > end) continue;
    const close = Math.round(((Number(item.amount) || 0) - (Number(item.paid) || 0)) * 100);
    // Open item ageing only. Negative balances require credit/reclassification review.
    if (close <= 0) continue;
    const due = parseIsoDay(item.dueDate);
    const days = end === null || due === null || invoice === null ? null : (end - due) / DAY;
    const bucket = days === null ? 'undated' : days <= 0 ? 'current' : days <= 30 ? 'd30' :
      days <= 60 ? 'd60' : days <= 90 ? 'd90' : 'over90';
    ageing[bucket] += close;
    ageing.total += close;
    const name = String(item[partyField] || item.description || '—');
    totalsByName.set(name, (totalsByName.get(name) || 0) + close);
  }
  for (const key of Object.keys(ageing)) ageing[key] /= 100;
  const top = [...totalsByName].sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([name, cents]) => ({ name, balance: cents / 100 }));
  return { ageing, top };
}
