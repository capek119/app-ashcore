export const finite = value => typeof value === 'number' && Number.isFinite(value) ? value : null;

export function positiveBaseRatio(numerator, denominator) {
  const n = finite(numerator), d = finite(denominator);
  return n != null && d != null && d > 0 ? n / d : null;
}

export function operatingComparison(is, hasPrior = false) {
  return [
    { label: 'Revenue', current: finite(is.rev), prior: hasPrior ? finite(is.py_rev) : null },
    { label: 'Gross profit', current: finite(is.gp), prior: hasPrior ? finite(is.py_gp) : null },
    { label: 'Profit before tax', current: finite(is.pbt), prior: hasPrior ? finite(is.py_pbt) : null },
    { label: 'Profit after tax', current: finite(is.np), prior: hasPrior ? finite(is.py_np) : null },
  ];
}

// Preserve signed data. The plotted closing point uses the reported ending cash,
// not an inferred balance, so a mismatch can be surfaced instead of concealed.
export function cashBridge(cf = {}) {
  const opening = finite(cf.openingCash), closing = finite(cf.closingCash);
  const movements = [cf.netOperating, cf.netInvesting, cf.netFinancing].map(finite);
  if (opening == null || closing == null || movements.some(v => v == null)) return [];
  let running = opening;
  const rows = [{ label: 'Opening cash', value: opening, from: 0, to: opening, kind: 'total' }];
  for (const [i, label] of ['Operating', 'Investing', 'Financing'].entries()) {
    const value = movements[i];
    rows.push({ label, value, from: running, to: running + value, kind: value < 0 ? 'out' : 'in' });
    running += value;
  }
  rows.push({ label: 'Closing cash', value: closing, from: 0, to: closing, kind: 'total' });
  return rows;
}

export function chartScale(values) {
  const actual = values.map(finite).filter(v => v != null);
  const min = Math.min(0, ...actual), max = Math.max(0, ...actual);
  const extent = max - min;
  return { min, max, percentage: value => extent ? (value - min) / extent * 100 : 0 };
}

export function displayDelta(current, prior, comparable) {
  if (!comparable || finite(current) == null || finite(prior) == null) return null;
  const amount = current - prior;
  return { amount, percent: positiveBaseRatio(amount, prior) };
}
