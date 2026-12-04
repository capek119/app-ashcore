const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const textMonths = [
  'jan january januari', 'feb february februari', 'mar march mac', 'apr april', 'may mei',
  'jun june', 'jul july julai', 'aug august ogo ogos', 'sep sept september', 'oct october okt oktober',
  'nov november', 'dec december dis disember',
].map(str => str.split(' '));
const iso = (y, m, d) => [y, m, d].map((n, i) => String(n).padStart(i ? 2 : 4, '0')).join('-');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function validParts(y, m, d) {
  return Number.isInteger(y) && y >= 1900 && y <= 9999 && m >= 1 && m <= 12 &&
    d >= 1 && d <= lastDay(y, m) ? iso(y, m, d) : null;
}

export function strictCalendarDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return validParts(...date.split('-').map(Number));
}

export function getReportingPeriod({ currentYear, financialYearEnd, isNewCompany, reportingPeriodStart, reportingPeriodEnd }) {
  if (isNewCompany || reportingPeriodStart || reportingPeriodEnd) {
    const start = strictCalendarDate(reportingPeriodStart);
    const end = strictCalendarDate(reportingPeriodEnd);
    return start && end && start <= end ? { start, end } : null;
  }
  const year = Number(currentYear);
  const month = Number(financialYearEnd);
  if (!Number.isInteger(year) || year < 1901 || year > 9999 ||
      !Number.isInteger(month) || month < 1 || month > 12) return null;
  return {
    start: month === 12 ? iso(year, 1, 1) : iso(year - 1, month + 1, 1),
    end: iso(year, month, lastDay(year, month)),
  };
}

export function reportingPeriodMonths(period) {
  if (!period) return [];
  const [startYear, startMonth] = period.start.split('-').map(Number);
  const [endYear, endMonth] = period.end.split('-').map(Number);
  const result = [];
  for (let y = startYear, m = startMonth; y * 12 + m <= endYear * 12 + endMonth;) {
    result.push({ key: iso(y, m, 1).slice(0, 7), label: `${monthNames[m - 1]} ${y}`, year: y, month: m, name: monthNames[m - 1] });
    if (m === 12) { m = 1; y++; } else m++;
  }
  return result;
}

export function findOutOfPeriodTransactions(transactions, period) {
  return transactions.filter(tx => {
    const date = strictCalendarDate(tx?.date);
    return !period || !date || date < period.start || date > period.end;
  });
}

/** Malaysian day/month order for text; never guess current date or year. */
export function parseBankPostedDate(value, period) {
  const text = String(value ?? '').trim();
  let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i);
  if (m) return validParts(Number(m[1]), Number(m[2]), Number(m[3]));
  m = text.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2}|\d{4}))?$/);
  if (!m) m = text.match(/^(\d{1,2})[\s/.-]*([a-z]{3,9})(?:[\s/.-]+(\d{2}|\d{4}))?$/i);
  if (!m) return null;
  const day = Number(m[1]);
  const month = /^\d+$/.test(m[2]) ? Number(m[2]) :
    textMonths.findIndex(names => names.includes(m[2].toLowerCase())) + 1;
  if (m[3]) {
    const n = Number(m[3]);
    const year = m[3].length === 4 ? n : n > 50 ? 1900 + n : 2000 + n;
    return validParts(year, month, day);
  }
  const matches = reportingPeriodMonths(period).filter(x => x.month === month)
    .map(x => validParts(x.year, month, day))
    .filter(date => date && date >= period.start && date <= period.end);
  return matches.length === 1 ? matches[0] : null;
}

/** Keep native/formatted Excel dates in ISO before formatting can swap day/month. */
export function excelBankSheetToCsv(xlsx, sheet) {
  const normalised = { ...sheet };
  for (const address of Object.keys(normalised)) {
    const cell = normalised[address];
    if (cell?.t !== 'd' || !(cell.v instanceof Date) || !Number.isFinite(cell.v.valueOf())) continue;
    normalised[address] = { t: 's', v: cell.v.toISOString().slice(0, 10) };
  }
  return xlsx.utils.sheet_to_csv(normalised);
}
