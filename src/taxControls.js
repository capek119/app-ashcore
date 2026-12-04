// Resident individual baseline (HASiL YA 2023–2025). Later years require verification.
export const RESIDENT_RATE_TABLE = Object.freeze([
  [5000, 0], [15000, 1], [15000, 3], [15000, 6], [20000, 11], [30000, 19],
  [300000, 25], [200000, 26], [1400000, 28], [null, 30],
].map(([limit, rate]) => Object.freeze({ limit, rate })));

export const verifiedResidentYear = year => [2023, 2024, 2025].includes(Number(year));

export function residentTax(income, brackets = RESIDENT_RATE_TABLE) {
  let remaining = nonNegative(income);
  let cumulative = 0;
  let grossTax = 0;
  const result = [];
  for (const [index, { limit, rate }] of brackets.entries()) {
    if (remaining <= 0) break;
    const last = index === brackets.length - 1;
    const amount = Math.min(remaining, last ? remaining : nonNegative(limit));
    if (!amount) continue;
    const safeRate = Math.min(100, nonNegative(rate));
    const tax = amount * safeRate / 100;
    result.push({ range: `Next RM${amount.toLocaleString('en-MY')}`, amount, rate: safeRate, tax });
    remaining -= amount;
    cumulative += amount;
    grossTax += tax;
  }
  return { grossTax: Math.round(grossTax), brackets: result, taxedIncome: cumulative };
}

export function nonNegative(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function smeEligibility({year, capital, income, confirmed, incorporatedResident, groupCleared, foreignOwnership}) {
  const provided = v => v !== null && v !== undefined && String(v).trim() !== '' && Number.isFinite(Number(v));
  return Number(year) >= 2023 && confirmed === true && incorporatedResident === true && groupCleared === true &&
    provided(capital) && Number(capital) >= 0 && Number(capital) <= 2500000 &&
    provided(income) && Number(income) >= 0 && Number(income) <= 50000000 &&
    (Number(year) === 2023 || (provided(foreignOwnership) && Number(foreignOwnership) >= 0 && Number(foreignOwnership) <= 20));
}

export function depreciationAddBack(actual, override) {
  // Entering a value replaces the posted amount; it is not added a second time.
  return override != null && String(override).trim() !== '' ? nonNegative(override) : nonNegative(actual);
}

export function splitAllowance(available, adjustedBusinessIncome) {
  const total = nonNegative(available);
  const absorbed = Math.min(total, nonNegative(adjustedBusinessIncome));
  return { absorbed, unabsorbed: total - absorbed };
}

export function personalRebates(income, grossTax, zakatPaid, spouseConfirmed = false) {
  const individual = nonNegative(income) <= 35000 ? Math.min(400, nonNegative(grossTax)) : 0;
  const remaining = Math.max(0, grossTax - individual);
  const spouse = spouseConfirmed && nonNegative(income) <= 35000 ? Math.min(400, remaining) : 0;
  const zakat = Math.min(nonNegative(zakatPaid), Math.max(0, remaining - spouse));
  return { individual, spouse, zakat, netTax: Math.max(0, remaining - spouse - zakat) };
}
