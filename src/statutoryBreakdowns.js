// Supporting schedules never overwrite statement figures. A complete category
// analysis is presented only when the supplied schedule reconciles to its line.
const numeric = value => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
  Number.isFinite(Number(value)) && Math.abs(Number(value)) <= Number.MAX_SAFE_INTEGER / 100 ? Number(value) : null;
const cents = value => Number.isFinite(value) ? Math.round(value * 100) : null;

export function analyseSchedule(rows = [], statement, read) {
  if (!rows.length) return { status:'missing' };
  const groups = new Map();
  let sum = 0;
  for (const row of rows) {
    const [key, value] = read(row);
    if (!key || !Number.isFinite(value)) return {status:'invalid'};
    sum += value;
    groups.set(key, (groups.get(key) || 0) + value);
  }
  if (!Number.isSafeInteger(cents(sum)) || !Number.isSafeInteger(cents(statement))) return {status:'invalid'};
  const difference = (cents(statement) - cents(sum)) / 100;
  if (difference !== 0) return {status:'unreconciled', schedule: cents(sum) / 100, difference};
  const grouped = [...groups].map(([key,value])=>[key,cents(value)]);
  if (grouped.reduce((sum,[,value])=>sum+value,0)!==cents(statement)) return {status:'invalid'};
  return {status:'matched', items:grouped.filter(([,value])=>value!==0).map(([key,value])=>[key,value/100])};
}

export const otherBalance = row => [typeof row.type === 'string' ? row.type : '', numeric(row.amount)];

export const stockBalance = row => {
  const qty = numeric(row.qty), cost = numeric(row.unitCost);
  return [row.category || 'UNCLASSIFIED', qty === null || cost === null || qty < 0 || cost < 0 ? null : qty * cost];
};

const validDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0,10) === value;
};

export function tradeSchedule(rows, statement, periodEnd) {
  return analyseSchedule(rows, statement, row => {
    const amount = numeric(row.amount), paid = numeric(row.paid);
    if (amount === null || paid === null) return [null,null];
    // An undated or future-dated open item is not reliable period-end evidence.
    const balance = amount - paid;
    if (!balance) return ['OPEN',0];
    if (!validDate(row.invoiceDate) || row.invoiceDate > periodEnd) return [null,null];
    // Contra balances/credit notes need allocation before gross amounts or
    // ageing can be inferred. No counterparty identifiers are printed.
    if (balance < 0) return ['CREDITS',balance];
    if (!validDate(row.dueDate) || row.dueDate < row.invoiceDate) return ['UNDATED',balance];
    const days = (Date.parse(periodEnd) - Date.parse(row.dueDate))/86400000;
    return [days <= 0 ? 'CURRENT' : days <= 30 ? 'D30' : days <= 90 ? 'D90' : 'D90PLUS',balance];
  });
}

export function loanBalance(row) {
  const parts = [row.openingBalance,row.drawdown,row.repayment].map(numeric);
  return [row.loanType, parts.includes(null) || parts.some(v=>v<0) ? null : parts[0]+parts[1]-parts[2]];
}
