import { strictCalendarDate } from './reportingPeriod.js';

export const blankPriorPeriod = () => ({ scope:'', start:'', end:'' });

export function normalizePriorPeriod(value) {
  const date = v => strictCalendarDate(v) ? v : '';
  return { scope: typeof value?.scope === 'string' ? value.scope : '', start:date(value?.start), end:date(value?.end) };
}

export function priorPeriodScope(workspaceId, name, registration, current, year) {
  return current && Number.isInteger(Number(year)) && Number(year) >= 1900
    ? JSON.stringify([workspaceId, name.trim().toLowerCase(), registration.trim().toLowerCase(), current.start, current.end, Number(year)]) : '';
}

export function checkPriorPeriod(value, current, priorYear) {
  if (!value?.start && !value?.end) return { dates:null, valid:true };
  const {start,end} = value;
  const valid = Boolean(strictCalendarDate(start) && strictCalendarDate(end) &&
    strictCalendarDate(current?.start) && start <= end && end < current.start &&
    end.slice(0,4) === String(priorYear));
  return { dates:valid ? {start,end} : null, valid };
}

const compact = value => [value.slice(8),value.slice(5,7),value.slice(0,4)].join('.');
const number = new Intl.NumberFormat('en-MY',{maximumFractionDigits:2});
export const statutoryAmount = value => !Number.isFinite(value) ? '—' :
  value < 0 && Math.round(-value*100) > 0 ? '(' + number.format(-value) + ')' : number.format(Math.abs(value));

export const statutoryNilMessage = lang => lang==='ms'
  ? 'Tanda sengkang bermaksud maklumat tidak dibekalkan; jumlah sifar dipaparkan sebagai 0.'
  : 'A dash indicates information not supplied; nil amounts are shown as 0.';

const heading = (name, range = null, unit = 'RM') => ({ name, range, unit });
export function amountHeadings(model, { flow = false, columns } = {}) {
  if (columns) return columns.map(label => {
    const match = /^(.*?)\s*\((RM|Units|Unit)\)$/.exec(label);
    return match ? heading(match[1],null,match[2]) : heading(label);
  });
  return [
    heading(model.years.current, flow ? model.reportingDates?.current : null),
    heading(model.years.prior || (model.lang==='ms'?'Tempoh terdahulu':'Prior period'),
      flow ? model.reportingDates?.prior : null),
  ];
}

export function headingLines(label, lang) {
  return [
    ...(label.range ? [compact(label.range.start),lang==='ms'?'hingga':'to',compact(label.range.end)] : [label.name]),
    label.unit,
  ];
}

export const statementHeadingOptions = section => ({
  flow:['profit','cash'].includes(section.key),
  ...(section.key==='equity' ? {columns:section.columns} : {}),
});
