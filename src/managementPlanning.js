export const moneyValue = value => value == null || String(value).trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const amount = (value, nonnegative = false) => {
  const result = moneyValue(value);
  return nonnegative && result !== null && result < 0 ? null : result;
};
const roundMoney = value => Number(value.toFixed(2));
const diff = (value, comparison) => value === null || comparison === null ? null : roundMoney(value - comparison);
export const growthFromPositiveBase = (current, prior) => prior > 0 ? (current - prior) / prior * 100 : null;
const fields = metric => [metric + 'Actual', metric + 'Budget', metric + 'Forecast'];
export function monthlyComparison(months, plan, metric) {
  return months.map(month => {
    const saved = plan?.months?.[month.key];
    const [actual, budget, forecast] = fields(metric).map(field => amount(saved?.[field]));
    return { ...month, actual, budget, forecast, vsBudget: diff(actual, budget), vsForecast: diff(actual, forecast) };
  });
}
export function annualActualCheck(rows, ledger) {
  if (!rows.length || rows.some(row => row.actual === null)) return null;
  return diff(roundMoney(rows.reduce((sum, row) => sum + row.actual, 0)), moneyValue(ledger));
}
export function cashOutlook(plan) {
  const start = plan?.outlook?.start;
  if (typeof start !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(start)) return [];
  let [year, month] = start.split('-').map(Number);
  if (year < 1900 || year > 9998) return [];
  let opening = moneyValue(plan.outlook.opening);
  return Array.from({ length: 3 }, () => {
    const key = String(year) + '-' + String(month).padStart(2, '0');
    if (++month === 13) { month = 1; year++; }
    const saved = plan.outlook.months?.[key];
    const receipts = amount(saved?.receipts, true);
    const payments = amount(saved?.payments, true);
    const closing = [opening, receipts, payments].some(x => x === null) ? null : roundMoney(opening + receipts - payments);
    const row = { key, opening, receipts, payments, closing };
    opening = closing;
    return row;
  });
}
