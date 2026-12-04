// Schedules describe or substantiate ledger balances. They never replace them.
const amountInCents = value => {
  if ((typeof value !== 'string' && typeof value !== 'number') || String(value).trim() === '') return NaN;
  const num = Number(value);
  const cents = Math.round(num * 100);
  return Number.isSafeInteger(cents) && Math.abs(num * 100 - cents) < 0.0001 ? cents : NaN;
};

export const moneyRound = value => Math.round(value * 100) / 100;
export const pair = ({ date, ref, desc, debit, credit, amount, source }) => ({
  date, ref, desc, source, bank: 'N/A', cls: ref.split(':')[0],
  entries: [{ acc: debit, dr: amount, cr: 0 }, { acc: credit, dr: 0, cr: amount }]
});

export function dateInPeriod(date, period) {
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date)) return false;
  const d = new Date(date + 'T00:00:00Z');
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === date && !!period
    && date >= period.start && date <= period.end;
}

export function documentPostings({ receivables = [], payables = [], journals = [], period, invoiceAccounts, journalAccounts }) {
  const entries = [], issues = [], seen = new Set();
  for (const [rows, kind, control, name] of [
    [receivables, 'AR', 'trade_receivables', 'customerName'],
    [payables, 'AP', 'trade_payables', 'supplierName']
  ]) {
    for (const row of rows) {
      if (!row.postingAccount) continue; // Existing schedules are reconciliation-only until reviewed.
      const who = String(row[name] || '').trim();
      const number = String(row.invoiceNo || '').trim();
      const key = JSON.stringify([kind, who.toLowerCase(), number.toLowerCase()]);
      if (seen.has(key)) {
        issues.push(`${kind}: duplicate document ${number} for ${who}.`);
        continue;
      }
      seen.add(key);
      const cents = amountInCents(row.amount);
      if (!who || !number || !cents || !invoiceAccounts[kind].has(row.postingAccount) || !dateInPeriod(row.invoiceDate, period)) {
        issues.push(`${kind} ${number || '(no number)'}: posting needs a name, unique document number, valid amount, posting account and in-period date.`);
        continue;
      }
      const counterpart = row.postingAccount;
      const accounts = kind === 'AR' ? [control, counterpart] : [counterpart, control];
      if (cents < 0) accounts.reverse(); // Credit note; retain its own unique reference.
      entries.push(pair({ date: row.invoiceDate, ref: `SL-${kind}:${who}/${number}`, desc: `${who} ${number}`,
        debit: accounts[0], credit: accounts[1], amount: Math.abs(cents) / 100, source: 'Invoice' }));
    }
  }
  for (const row of journals) {
    const ref = String(row.ref || '').trim();
    const desc = String(row.desc || '').trim();
    const key = JSON.stringify(['GL', ref.toLowerCase()]);
    const cents = amountInCents(row.amount);
    if (!ref || !desc || seen.has(key) || !(cents > 0) || row.debit === row.credit ||
      !journalAccounts.has(row.debit) || !journalAccounts.has(row.credit) || !dateInPeriod(row.date, period)) {
      issues.push(`Journal ${ref || '(no reference)'}: enter a unique reference, description, two different allowed accounts, positive amount and in-period date.`);
      continue;
    }
    seen.add(key);
    entries.push(pair({ date: row.date, ref: `GL:${ref}`, desc, debit: row.debit, credit: row.credit, amount: cents / 100, source: 'Manual journal' }));
  }
  return { entries, issues };
}

export function inventoryPosting(tb, count, period) {
  if (count == null) return { entry: null };
  const cents = amountInCents(count);
  if (!(cents >= 0)) return { entry: null, issue: 'Inventory count must be a non-negative value.' };
  const delta = moneyRound(cents / 100 - (tb.find(row => row.acc === 'inventory')?.cl || 0));
  if (!delta) return { entry: null };
  return { entry: pair({ date: period.end, ref: 'SL-STOCK:count', desc: 'Periodic inventory adjustment to closing count',
    debit: delta > 0 ? 'inventory' : 'purchase', credit: delta > 0 ? 'purchase' : 'inventory',
    amount: Math.abs(delta), source: 'Subledger' }) };
}

export function controlDifferences(tb, controls) {
  const ledger = new Map(tb.map(row => [row.acc, row.cl]));
  const result = [];
  for (const { label, accounts, expected, sign = 1 } of controls) {
    const posted = moneyRound(sign * accounts.reduce((sum, account) => sum + (ledger.get(account) ?? 0), 0));
    const difference = moneyRound(posted - expected);
    if (!Number.isFinite(difference) || difference !== 0) result.push({ label, posted, expected, difference });
  }
  return result;
}
