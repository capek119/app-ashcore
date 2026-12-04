import { namedBankKey } from './ledgerAccounts.js';

// A cash-transfer voucher is not a second cashflow. It is evidence for one
// bank statement line and does not post until somebody explicitly links it.
export const isPettyCashVoucher = tx =>
  tx.source === 'Cash' || tx.source === 'CashVoucher' || tx.cashLedger === 'PETTY_CASH';

const sameText = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
const cents = amount => {
  if (amount == null || String(amount).trim() === '') return null;
  const n = Number(amount);
  const scaled = n * 100;
  const minorUnits = Math.round(scaled);
  return Number.isFinite(n) && Number.isSafeInteger(minorUnits) &&
    Math.abs(scaled - minorUnits) < 0.00001 && minorUnits !== 0 ? minorUnits : null;
};
const hasDate = date => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
};
const accountCode = bank => namedBankKey(bank.name);
const bankFor = (tx, banks) => {
  const matching = tx.statementBankId != null
    ? banks.filter(b => sameText(b.id, tx.statementBankId))
    : banks.filter(b => sameText(b.name, tx.bankAccount));
  if (matching.length !== 1) return null;
  const bank = matching[0];
  // A legacy row with an ambiguous bank ledger name cannot be posted safely.
  const hasName = candidate => typeof candidate?.name === 'string' && candidate.name.trim();
  if (!hasName(bank) || banks.filter(other => hasName(other) && accountCode(other) === accountCode(bank)).length !== 1) return null;
  return bank;
};

export function transferStatementKey(tx, bank) {
  return JSON.stringify([String(bank.id), tx.date, cents(tx.amount),
    String(tx.reference ?? '').trim(), String(tx.description ?? '').trim()]);
}

function statementIndex(rows, banks, isTransfer) {
  const indexed = rows.flatMap(({ tx, index }) => {
    if (isPettyCashVoucher(tx) || !isTransfer(tx)) return [];
    const bank = bankFor(tx, banks);
    const key = bank && hasDate(tx.date) && cents(tx.amount) != null ? transferStatementKey(tx, bank) : null;
    // The parser generates synthetic references per file. Different generated
    // references do not establish unique underlying bank transactions.
    const evidence = key ? JSON.stringify([String(bank.id), tx.date, cents(tx.amount),
      String(tx.description ?? '').trim().replace(/\s+/g, ' ').toLowerCase()]) : null;
    return [{ tx, index, bank, key, evidence }];
  });
  const counts = new Map();
  for (const { evidence } of indexed) if (evidence) counts.set(evidence, (counts.get(evidence) || 0) + 1);
  return indexed.map(entry => ({ ...entry, ambiguous: Boolean(entry.evidence && counts.get(entry.evidence) > 1) }));
}

function exactCandidate(voucher, entry) {
  const amount = cents(voucher.amount);
  if (!entry.key || amount == null || !hasDate(voucher.date) ||
      voucher.date !== entry.tx.date || !sameText(voucher.transferBankId, entry.bank.id)) return false;
  if (voucher.transferDirection === 'bank_to_cash' && amount <= 0) return false;
  if (voucher.transferDirection === 'cash_to_bank' && amount >= 0) return false;
  if (!['bank_to_cash', 'cash_to_bank'].includes(voucher.transferDirection)) return false;
  return cents(entry.tx.amount) === -amount;
}

export function cashTransferCandidates(voucher, statementRows, banks, isTransfer) {
  return statementIndex(statementRows.map((tx, index) => ({ tx, index })), banks, isTransfer)
    .filter(entry => exactCandidate(voucher, entry));
}

export function matchCashTransfers(transactions, banks, isTransfer) {
  const rows = transactions.map((tx, index) => ({ tx, index }));
  const statements = statementIndex(rows, banks, isTransfer);
  const vouchers = rows.filter(({ tx }) => isPettyCashVoucher(tx) && (tx.transferDirection || isTransfer(tx)));
  const byStatement = new Map();
  const consumedVouchers = new Set(vouchers.map(x => x.index));
  const issues = [];
  const blockedBankIndices = new Set();
  const voucherKeyCounts = new Map();
  for (const {tx} of vouchers) if (tx.transferStatementKey) {
    voucherKeyCounts.set(tx.transferStatementKey, (voucherKeyCounts.get(tx.transferStatementKey) || 0) + 1);
  }
  for (const row of vouchers) {
    const { tx } = row;
    const label = ['Cash transfer voucher', tx.reference || `line ${row.index + 1}`, tx.date].filter(Boolean).join(' ');
    if (!tx.transferStatementKey) {
      issues.push(`${label}: select and confirm its named bank statement row on the Cash tab.`);
      continue;
    }
    const sameKey = statements.filter(x => x.key === tx.transferStatementKey);
    if (sameKey.length !== 1 || sameKey[0].ambiguous || voucherKeyCounts.get(tx.transferStatementKey) !== 1) {
      issues.push(`${label}: confirmed bank row is missing, ambiguous, or linked to more than one voucher.`);
      continue;
    }
    const entry = sameKey[0];
    if (!exactCandidate(tx, entry)) {
      issues.push(`${label}: confirmed bank row no longer matches the bank, date, amount and direction.`);
      continue;
    }
    byStatement.set(entry.index, { voucher: tx, bank: entry.bank, bankAccount: accountCode(entry.bank) });
  }
  for (const row of statements) {
    if (byStatement.has(row.index)) continue;
    if (!row.key) blockedBankIndices.add(row.index);
    const label = [row.bank?.name || row.tx.bankAccount || 'unknown bank', row.tx.date, row.tx.reference || `line ${row.index + 1}`].filter(Boolean).join(' ');
    issues.push(`Bank cash-transfer row ${label}: no unique confirmed petty-cash voucher.`);
  }
  return { statements, byStatement, consumedVouchers, blockedBankIndices, issues };
}

export function matchedCashTransferJournal(statement, match) {
  const { voucher, bank, bankAccount } = match;
  const amount = Math.abs(cents(statement.amount)) / 100;
  const withdrawal = voucher.transferDirection === 'bank_to_cash';
  return {
    date: statement.date,
    desc: voucher.description || statement.description || 'Bank and petty-cash transfer',
    ref: voucher.reference || statement.reference || '',
    bankReference: statement.reference || '',
    bankDescription: statement.description || '',
    entries: [
      { acc: withdrawal ? 'cash_on_hand' : bankAccount, dr: amount, cr: 0 },
      { acc: withdrawal ? bankAccount : 'cash_on_hand', dr: 0, cr: amount },
    ],
    cls: 'CASH_TRANSFER',
    source: 'Matched bank and cash voucher',
    bank: bank.name,
    documentType: 'CV/BT',
  };
}
