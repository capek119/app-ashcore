// Draft Schedule 3 working-paper calculation. This supports ordinary, qualifying
// plant and machinery only. Asset-level residual expenditure is not the same
// as unabsorbed allowances carried forward at business-source level.
// References: HASiL PR 5/2014 (ownership/use), PR 6/2015 (qualifying
// expenditure), PR 12/2014 (ordinary rates), and Schedule 3 (disposals).
const dateParts = value => {
  const raw = typeof value === 'string' ? value : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, m, d] = raw.split('-').map(Number);
  const check = new Date(Date.UTC(y, m - 1, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() + 1 === m &&
    check.getUTCDate() === d ? raw : null;
};
const iso = (y, m, d) => [y, m, d].map((n, i) => String(n).padStart(i ? 2 : 4, '0')).join('-');
const money = x => Math.round((x + Number.EPSILON) * 100) / 100;
export function nonnegativeNumber(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') ||
      String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER / 100 ? n : null;
}

export function getCaBasisPeriod({ currentYear, financialYearEnd, isNewCompany, reportingPeriodStart, reportingPeriodEnd }) {
  const year = Number(currentYear);
  if (!Number.isInteger(year) || year < 1901 || year > 9999) return null;
  if (isNewCompany || reportingPeriodStart || reportingPeriodEnd) {
    const start = dateParts(reportingPeriodStart);
    const end = dateParts(reportingPeriodEnd);
    if (!start || !end || start > end || Number(end.slice(0, 4)) !== year) return null;
    // A long first period is not automatically a single tax basis period.
    const [y, m, d] = start.split('-').map(Number);
    const anniversary = new Date(Date.UTC(y + 1, m - 1, d)).toISOString().slice(0, 10);
    if (end >= anniversary) return null;
    return { start, end };
  }
  const month = Number(financialYearEnd);
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return {
    start: month === 12 ? iso(year, 1, 1) : iso(year - 1, month + 1, 1),
    end: iso(year, month, new Date(Date.UTC(year, month, 0)).getUTCDate())
  };
}

export function calculateAssetCapitalAllowance(item, period, rateTable) {
  const zero = {
    ia: 0, aa: 0, totalCA: 0, isCurrentYear: false, isFutureYear: false,
    rates: null, openingResidual: null, closingResidual: null, warning: null
  };
  const blocked = warning => ({ ...zero, warning });
  if (!period) return blocked('Confirm the tax basis period. Extended first periods require separate review.');

  const acquisition = dateParts(item.acquisitionDate);
  if (item.duplicate) return blocked('Duplicate tax asset identifier; reconcile the entries before claiming.');
  if (item.staleLink) return blocked('Linked PPE asset is missing or excluded; remove or reconcile this override.');
  const disposed = item.disposed === true || Boolean(item.disposalDate);
  if (disposed) {
    const disposal = dateParts(item.disposalDate);
    if (!disposal || (acquisition && disposal < acquisition)) return blocked('Enter a valid disposal date.');
    if (disposal < period.start) return zero;
    if (disposal <= period.end) return blocked('Disposal in this period: obtain the balancing allowance or charge separately.');
  }
  const costInput = nonnegativeNumber(item.cost);
  if (costInput === null) return blocked('Enter the qualifying cost; book cost is not substituted.');
  const cost = money(costInput);
  if (cost === 0) return { ...zero, openingResidual: 0, closingResidual: 0 };
  if (!acquisition) return blocked('Enter a valid acquisition date.');
  if (acquisition > period.end) return { ...zero, isFutureYear: true };
  if (item.category === 'LAND' || item.category === 'RENOVATION') return zero;
  if (!item.category || !Object.hasOwn(rateTable, item.category)) return blocked('Select a recognised tax category.');
  if (['BUILDING', 'ENVIRONMENTAL', 'SMALL_VALUE'].includes(item.category)) {
    return blocked('Special category: obtain a separately reviewed tax computation.');
  }
  if (item.category === 'MOTOR_VEHICLES' && item.qualifyingCostConfirmed !== true) {
    return blocked('Confirm vehicle qualifying expenditure after the applicable limit.');
  }
  const use = dateParts(item.firstUseDate);
  if (!use || use < acquisition) return blocked('Enter the first qualifying business-use date (not before acquisition).');
  if (use > period.end) return { ...zero, isFutureYear: true };
  if (item.confirmedBasisEnd !== period.end) return blocked('Confirm ownership and qualifying business use at the end of this basis period.');
  const isCurrentYear = use >= period.start;
  if (isCurrentYear && acquisition < period.start) {
    return blocked('Acquisition and first use fall in different basis periods; review the qualifying expenditure timing separately.');
  }

  // ICT rates depend on the year and the specific scheme. Do not apply a
  // generic accelerated rate to all computers.
  const rate = item.category === 'COMPUTER_EQUIPMENT'
    ? { ia: item.reviewedIaRate, aa: item.reviewedAaRate }
    : rateTable[item.category];
  const iaRate = nonnegativeNumber(rate?.ia);
  const aaRate = nonnegativeNumber(rate?.aa);
  if (iaRate === null || aaRate === null || iaRate > 100 || aaRate > 100) {
    return blocked('Enter verified IA and AA rates for this asset and assessment year.');
  }
  const openingInput = isCurrentYear ? 0 : nonnegativeNumber(item.openingTaxResidual);
  if (openingInput === null || openingInput > costInput) {
    return blocked('Enter opening tax residual expenditure, including 0 if fully relieved.');
  }
  const openingResidual = money(openingInput);
  const available = isCurrentYear ? cost : openingResidual;
  const ia = isCurrentYear ? money(Math.min(available, cost * iaRate / 100)) : 0;
  const aa = money(Math.min(Math.max(0, available - ia), cost * aaRate / 100));
  const totalCA = money(ia + aa);
  return {
    ...zero, ia, aa, totalCA, isCurrentYear, rates: { ia: iaRate, aa: aaRate },
    openingResidual, closingResidual: money(Math.max(0, available - totalCA))
  };
}

export function summariseCapitalAllowance(items, period, rateTable, manualOverride) {
  const keyCounts = new Map();
  const assetKey = item => item.assetId || item.id;
  for (const item of items) {
    const key = assetKey(item);
    if (key) keyCounts.set(key, (keyCounts.get(key) || 0) + 1);
  }
  const rows = items.map(item => {
    const duplicate = keyCounts.get(assetKey(item)) > 1;
    const calculation = calculateAssetCapitalAllowance(
      duplicate ? { ...item, duplicate: true } : item, period, rateTable
    );
    return { item, calculation };
  });
  const computedCA = money(rows.reduce((sum, row) => sum + row.calculation.totalCA, 0));
  const override = nonnegativeNumber(manualOverride);
  const overrideActive = override !== null;
  const issues = rows.filter(row => row.calculation.warning).map(row => ({
    id: row.item.id, description: row.item.description, warning: row.calculation.warning
  }));
  if (!period && items.length === 0) issues.push({ warning: 'Confirm the tax basis period.' });
  if (!overrideActive && manualOverride != null && String(manualOverride).trim() !== '') {
    issues.push({ warning: 'Enter a valid non-negative manual override or clear it.' });
  }
  return { rows, computedCA, appliedCA: overrideActive ? money(override) : computedCA,
    itemCount: rows.length, overrideActive, issues, issueCount: issues.length };
}
