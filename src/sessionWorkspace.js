import { normalizePriorPeriod } from './statutoryLayout.js';
import { normalizeDisclosureWorkspace } from './disclosureNotes.js';
import { normalizePriorCashDraft } from './statutoryDraft.js';
import { validateSessionCollections } from './reportControls.js';
import { strictCalendarDate } from './reportingPeriod.js';

export const SESSION_VERSION = '2.2';

export const SESSION_ARRAY_FIELDS = [
  'priorISItems', 'priorBSItems', 'banks', 'txs', 'cashTxs', 'ppeRegister',
  'inventoryLedger', 'tradeReceivables', 'tradePayables', 'otherDebtors', 'otherCreditors',
  'cashBankLedger', 'shortTermBorrowings', 'longTermBorrowings', 'caScheduleItems',
  'fsSnapshots', 'adjustmentLog', 'manualJournals',
];
const textFields = ['companyName', 'companyRegNo', 'companyType', 'accountingStandard'];
const dateFields = ['incorporationDate', 'reportingPeriodStart', 'reportingPeriodEnd'];
const monetaryFields = ['paidUpCapital', 'grossBusinessIncome'];
const moneyGroups = ['sdnBhd', 'berhad', 'corporateDeductions', 'personalDeductions', 'addBackExpenses', 'taxRebates'];
const isRecord = x => x != null && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype;
const validKey = x => !['__proto__', 'prototype', 'constructor'].includes(x);
const moneyValue = x => x == null || x === '' ||
  (['string', 'number'].includes(typeof x) && String(x).trim() !== '' && Number.isFinite(Number(x)));

export function newWorkspaceId() {
  return globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function requireValue(valid, key) {
  if (!valid) throw new Error(`Invalid session field: ${key}`);
}

function assertPlainJsonValue(value, key, depth = 0) {
  requireValue(depth < 20, key);
  if (value == null || typeof value === 'string' || typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))) return;
  if (Array.isArray(value)) {
    for (const item of value) assertPlainJsonValue(item, key, depth + 1);
    return;
  }
  requireValue(isRecord(value), key);
  for (const [name, item] of Object.entries(value)) {
    requireValue(validKey(name), key);
    assertPlainJsonValue(item, key, depth + 1);
  }
}

// Accepted older 2.0/2.1 missing keys become defaults, not values from an open client.
export function normalizeWorkspace(data, {
  year = new Date().getFullYear(), types, defaultTax, defaultSme,
  defaultPriorIS = [], defaultPriorBS = [], createId = newWorkspaceId,
}) {
  assertPlainJsonValue(data, 'session');
  validateSessionCollections(data);
  const out = { version: SESSION_VERSION };
  if (data.workspaceId != null && data.workspaceId !== '') {
    requireValue(typeof data.workspaceId === 'string' && /^[A-Za-z0-9-]{12,100}$/.test(data.workspaceId), 'workspaceId');
  }
  out.workspaceId = data.workspaceId || createId();
  for (const key of textFields) {
    requireValue(data[key] == null || typeof data[key] === 'string', key);
    out[key] = data[key] ?? '';
  }
  requireValue(!out.companyType || types.includes(out.companyType), 'companyType');
  requireValue(data.isNewCompany == null || typeof data.isNewCompany === 'boolean', 'isNewCompany');
  out.isNewCompany = data.isNewCompany === true;
  requireValue(data.priorOpeningApplied == null || typeof data.priorOpeningApplied === 'boolean', 'priorOpeningApplied');
  out.priorOpeningApplied = !out.isNewCompany && data.priorOpeningApplied === true;
  for (const key of dateFields) {
    requireValue(data[key] == null || data[key] === '' || strictCalendarDate(data[key]), key);
    out[key] = data[key] ?? '';
  }
  if (!out.isNewCompany) {
    // These fields belong to the custom first-period workflow only. This also
    // repairs older files saved after a false toggle with stale hidden dates.
    out.reportingPeriodStart = '';
    out.reportingPeriodEnd = '';
  }
  const fiscalYear = (key, fallback) => {
    if (data[key] == null || data[key] === '') return fallback;
    const raw = data[key];
    const value = Number(raw);
    requireValue(['string', 'number'].includes(typeof raw) && Number.isInteger(value) && value >= 1900 && value <= 9999, key);
    return value;
  };
  out.currentYear = fiscalYear('currentYear', year);
  out.priorFSYear = fiscalYear('priorFSYear', out.currentYear - 1);
  out.priorStatutoryPeriod = normalizePriorPeriod(data.priorStatutoryPeriod);
  out.priorCashFlow = normalizePriorCashDraft(data.priorCashFlow);
  out.statutoryDisclosures = normalizeDisclosureWorkspace(data.statutoryDisclosures);
  const fiscalMonth = data.financialYearEnd == null || data.financialYearEnd === '' ? 12 : Number(data.financialYearEnd);
  requireValue(Number.isInteger(fiscalMonth) && fiscalMonth >= 1 && fiscalMonth <= 12 &&
    !['object', 'boolean'].includes(typeof (data.financialYearEnd ?? 12)), 'financialYearEnd');
  out.financialYearEnd = String(fiscalMonth);
  for (const key of monetaryFields) {
    requireValue(moneyValue(data[key]), key);
    out[key] = data[key] ?? '';
  }
  for (const key of SESSION_ARRAY_FIELDS) {
    requireValue(data[key] == null || (Array.isArray(data[key]) && data[key].every(isRecord)), key);
    out[key] = data[key] ?? (key === 'priorISItems' ? defaultPriorIS : key === 'priorBSItems' ? defaultPriorBS : []);
  }
  out.ob = data.ob ?? {};
  out.bankStatements = data.bankStatements ?? {};
  const bankIds = out.banks.map(b => b.id);
  requireValue(new Set(bankIds).size === bankIds.length, 'duplicate bank identifiers');

  requireValue(data.smeReview == null || isRecord(data.smeReview), 'smeReview');
  const review = data.smeReview ?? {};
  for (const key of ['confirmed', 'incorporatedResident', 'groupCleared']) {
    requireValue(review[key] == null || typeof review[key] === 'boolean', `smeReview.${key}`);
  }
  requireValue(moneyValue(review.assessmentYear) && moneyValue(review.foreignOwnership), 'smeReview');
  out.smeReview = {
    ...defaultSme, confirmed: review.confirmed === true,
    incorporatedResident: review.incorporatedResident === true, groupCleared: review.groupCleared === true,
    assessmentYear: review.assessmentYear ?? '', foreignOwnership: review.foreignOwnership ?? '',
  };
  out.enterpriseTaxProfile = data.enterpriseTaxProfile === 'resident-sole' ? 'resident-sole' : 'unconfirmed';
  requireValue(data.chartLabels == null || isRecord(data.chartLabels), 'chartLabels');
  const labelEntries = Object.entries(data.chartLabels ?? {});
  requireValue(labelEntries.length <= 500 && labelEntries.every(([key, label]) =>
    /^[A-Za-z0-9_-]{1,64}$/.test(key) && validKey(key) && typeof label === 'string' && label.length <= 140), 'chartLabels');
  out.chartLabels = Object.fromEntries(labelEntries.map(([key, label]) => [key, label.trim()]).filter(([, label]) => label));

  const plan = data.managementPlan ?? {};
  requireValue(isRecord(plan), 'managementPlan');
  const validMonth = x => typeof x === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(x);
  const validatePlanMonths = (months, keys, name) => {
    if (months == null) return;
    requireValue(isRecord(months), name);
    const entries = Object.entries(months);
    requireValue(entries.length <= 240 && entries.every(([month, fields]) =>
      validMonth(month) && isRecord(fields) && Object.entries(fields).every(([key, val]) =>
        keys.includes(key) && moneyValue(val))), name);
  };
  validatePlanMonths(plan.months, [
    'revenueActual', 'revenueBudget', 'revenueForecast', 'pbtActual', 'pbtBudget', 'pbtForecast',
  ], 'managementPlan.months');
  if (plan.outlook != null) {
    requireValue(isRecord(plan.outlook), 'managementPlan.outlook');
    requireValue(plan.outlook.start == null || plan.outlook.start === '' || validMonth(plan.outlook.start),
      'managementPlan.outlook.start');
    requireValue(moneyValue(plan.outlook.opening), 'managementPlan.outlook.opening');
    validatePlanMonths(plan.outlook.months, ['receipts', 'payments'], 'managementPlan.outlook.months');
  }
  out.managementPlan = plan;

  const settings = data.taxSettings ?? {};
  const taxSettings = { ...defaultTax };
  for (const group of moneyGroups) {
    requireValue(settings[group] == null || isRecord(settings[group]), `taxSettings.${group}`);
    const entries = Object.entries(settings[group] ?? {});
    requireValue(entries.every(([, val]) => moneyValue(val)), `taxSettings.${group}`);
    taxSettings[group] = { ...defaultTax[group], ...Object.fromEntries(entries.map(([key, val]) => [key, val ?? ''])) };
  }
  requireValue(moneyValue(settings.nonSmeRate), 'taxSettings.nonSmeRate');
  if (settings.nonSmeRate != null && settings.nonSmeRate !== '') taxSettings.nonSmeRate = Number(settings.nonSmeRate);
  for (const [group, keys] of Object.entries({ sdnBhd: ['tier1Limit', 'tier2Limit', 'tier1Rate', 'tier2Rate', 'tier3Rate'], berhad: ['rate'] })) {
    for (const key of keys) {
      const v = taxSettings[group][key];
      taxSettings[group][key] = v == null || v === '' ? defaultTax[group][key] : Number(v);
    }
  }
  // Legacy/unbounded Infinity was emitted as null by JSON; the top band is
  // intentionally null, all bounded band limits must be explicit.
  const brackets = settings.enterprise?.brackets;
  if (['2.1', SESSION_VERSION].includes(data.version) && Array.isArray(brackets) &&
      brackets.length === defaultTax.enterprise.brackets.length &&
      brackets.every((b, i) => isRecord(b) && moneyValue(b.rate) && b.rate != null && b.rate !== '' &&
        (i === brackets.length - 1 || (moneyValue(b.limit) && Number(b.limit) > 0)))) {
    taxSettings.enterprise = {
      brackets: brackets.map((b, i) => ({
        ...defaultTax.enterprise.brackets[i], rate: Number(b.rate),
        limit: i === brackets.length - 1 ? null : Number(b.limit),
      })),
    };
  }
  out.taxSettings = taxSettings;

  // Existing files may already have been contaminated by the old merge-on-load
  // path. Do not make old, mismatched or unverifiable snapshots viewable under
  // a new client. The original file is untouched, and the app reports exclusions.
  const identifiedSnapshots = out.fsSnapshots.filter(s => snapshotMatchesWorkspace(s, out));
  out.excludedSnapshots = out.fsSnapshots.length - identifiedSnapshots.length;
  out.fsSnapshots = identifiedSnapshots;
  for (const adj of out.adjustmentLog) {
    for (const key of ['category', 'type', 'periodLabel', 'description']) {
      requireValue(adj[key] == null || typeof adj[key] === 'string', `adjustmentLog.${key}`);
    }
  }
  out.hadSavedResult = data.res != null;
  return out;
}

export function snapshotMatchesWorkspace(s, out) {
    const meta = s.snapshotMeta;
    if (!isRecord(meta) || !isRecord(s.snapshotRes) || Number(meta.currentYear) !== out.currentYear) return false;
    if (String(meta.financialYearEnd || '') && Number(meta.financialYearEnd) !== Number(out.financialYearEnd)) return false;
    if (meta.workspaceId && meta.workspaceId !== out.workspaceId) return false;
    if (out.companyRegNo && meta.companyRegNo && out.companyRegNo !== meta.companyRegNo) return false;
    const owned = meta.workspaceId === out.workspaceId ||
      (out.companyRegNo && meta.companyRegNo ? out.companyRegNo === meta.companyRegNo :
        out.companyName && meta.companyName === out.companyName);
    return owned && ['jes', 'tb', 'susp'].every(key => Array.isArray(s.snapshotRes[key])) &&
      ['is', 'bs', 'cf'].every(key => isRecord(s.snapshotRes[key]));
}
