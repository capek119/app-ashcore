import { moneyCents, partyName, partyCode } from './customerCollections.js';
import { strictCalendarDate } from './reportingPeriod.js';
import { closeMonthRange } from './offlineClose.js';

export const ageingFields = ['opening','issued','settled','closing','current','days30','days60','days90','older','credits','unaged'];
const zero = () => Object.fromEntries(ageingFields.map(key => [key, 0]));
const clean = x => String(x ?? '').trim();
const normalize = x => clean(x).replace(/\s+/g,' ').toUpperCase();

export function registerAgeing({key, period, rows, txs, state, mode = 'customer'}) {
  const span = closeMonthRange(period, key);
  if (!span) return null;
  const issues = new Set();
  const byId = new Map(), duplicate = new Set(), groups = new Map();
  for (const row of rows) {
    const id = clean(row.id);
    if (byId.has(id)) duplicate.add(id);
    byId.set(id,row);
  }
  const dated = new Map();
  for (const [i, link] of state.byIndex) {
    const date = strictCalendarDate(txs[i]?.date);
    if (!date) {issues.add('An approved settlement has no valid bank date.'); continue;}
    if (date > span.end) continue;
    for (const part of link.parts) {
      const id = clean(part.id);
      if (!id || !byId.has(id) || duplicate.has(id) || !Number.isSafeInteger(part.cents) || part.cents <= 0) {
        issues.add('An approved settlement cannot be assigned to one valid document.');
        continue;
      }
      const item = dated.get(id) ?? {before:0, during:0};
      if (date < span.start) item.before += part.cents; else item.during += part.cents;
      dated.set(id,item);
    }
  }
  for (const row of rows) {
    const date = strictCalendarDate(row.invoiceDate);
    if (date && date > span.end) continue;
    const id = clean(row.id);
    const name = clean(partyName(row,mode)), code = clean(partyCode(row,mode));
    const groupKey = code ? 'code:'+normalize(code) : name ? 'name:'+normalize(name) : 'unknown';
    const group = groups.get(groupKey) ?? {key:groupKey,name:name || 'Unknown party',code,...zero()};
    groups.set(groupKey,group);
    if (!code && !name) issues.add('A document has no counterparty name or code.');
    if (code && name && normalize(group.name)!==normalize(name)) issues.add('One party code has conflicting names; confirm the grouping.');
    const amount = moneyCents(row.amount);
    if (amount == null) {issues.add('A document has an invalid amount.'); continue;}
    if (moneyCents(row.paid ?? 0) !== 0) issues.add('Manual Paid values have no settlement dates and are excluded from this monthly view.');
    if (duplicate.has(id)) issues.add('Duplicate document IDs prevent reliable payment allocation.');
    const payment = dated.get(id) ?? {before:0,during:0};
    if (!date) {
      issues.add('A document has no valid issue date and is excluded from this monthly view.');
      continue;
    }
    if (date < span.start) group.opening += amount;
    else group.issued += amount;
    group.opening -= payment.before;
    group.settled += payment.during;
    const balance = amount - payment.before - payment.during;
    group.closing += balance;
    if (!balance) continue;
    if (balance < 0) {group.credits += balance; continue;}
    const due = strictCalendarDate(row.dueDate);
    if (!due || due < date) {
      group.unaged += balance;
      issues.add('An open document has a missing or invalid due date and is shown as Unaged.');
      continue;
    }
    const days = Math.floor((Date.parse(span.end) - Date.parse(due))/86400000);
    group[days <= 0 ? 'current' : days <= 30 ? 'days30' : days <= 60 ? 'days60' : days <= 90 ? 'days90' : 'older'] += balance;
  }
  const parties = [...groups.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.code.localeCompare(b.code));
  const totals = zero();
  for (const group of parties) for (const field of ageingFields) totals[field] += group[field];
  return {span,parties,totals,issues:[...issues]};
}
