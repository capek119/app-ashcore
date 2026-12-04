import { checkPriorPeriod } from './statutoryLayout.js';
import { analyseSchedule, otherBalance, stockBalance, tradeSchedule, loanBalance } from './statutoryBreakdowns.js';
import { reconcilePpeClasses } from './statutoryPpeClasses.js';
import { renderFormalStatutoryPack } from './statutoryPresentation.js';
import { strictCalendarDate } from './reportingPeriod.js';

const num = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const neg = value => num(value) === null ? null : -value;
const total = (...values) => values.every(v => num(v) !== null) ? values.reduce((a, b) => a + b, 0) : null;
const round = value => Math.round(value * 100) / 100;
const component = value => num(value) ?? 0; // optional mapped current-account components
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function asMoney(value) {
  if (num(value) === null) return '—';
  const amount = Math.abs(value).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return value < 0 ? '(' + amount + ')' : amount;
}
function formatDate(iso, ms) {
  if (!strictCalendarDate(iso)) return null;
  return new Intl.DateTimeFormat(ms ? 'ms-MY' : 'en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(iso + 'T00:00:00Z'));
}

export function priorFinancialEvidence(items = []) {
  return items.some(row => row?.value != null && ['string','number'].includes(typeof row.value) &&
    String(row.value).trim() !== '' && Number.isFinite(Number(row.value)));
}

export const priorCashFields = ['openingCash', 'netOperating', 'netInvesting', 'netFinancing', 'closingCash'];
export const newPriorCashDraft = () => Object.fromEntries([
  ...priorCashFields.map(key => [key, '']), ['sourceRef', ''], ['priorYear', ''], ['confirmed', false],
]);

export function normalizePriorCashDraft(value) {
  const defaults = newPriorCashDraft();
  if (value == null) return defaults;
  const numberInput = v => v === '' || (['number', 'string'].includes(typeof v) && String(v).trim() !== '' &&
    Number.isFinite(Number(v)) && Math.abs(Number(v)) <= Number.MAX_SAFE_INTEGER / 100);
  if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype ||
    (value.confirmed != null && typeof value.confirmed !== 'boolean') ||
    (value.sourceRef != null && (typeof value.sourceRef !== 'string' || value.sourceRef.length > 200)) ||
    (value.priorYear != null && value.priorYear !== '' &&
      (!numberInput(value.priorYear) || !Number.isInteger(Number(value.priorYear)) || Number(value.priorYear) < 1900 || Number(value.priorYear) > 9999)) ||
    priorCashFields.some(key => value[key] != null && !numberInput(value[key]))) {
    throw new Error('Invalid session field: priorCashFlow');
  }
  for (const key of Object.keys(defaults)) defaults[key] = value[key] ?? defaults[key];
  return defaults;
}

export function verifyPriorCashFlow(value, priorYear, closingCash) {
  if (!value?.confirmed) return { status: 'not-provided' };
  const sourceRef = String(value.sourceRef ?? '').trim();
  const inputs = Object.fromEntries(priorCashFields.map(key => [key, value[key] === '' || value[key] == null ? null : Number(value[key])]));
  if (!sourceRef || Number(value.priorYear) !== Number(priorYear) || priorCashFields.some(key => num(inputs[key]) === null)) {
    return { status: 'invalid', reason: 'Enter all five amounts, a source reference and confirm the matching prior financial year.' };
  }
  if (num(closingCash) === null) return { status: 'invalid', reason: 'Enter the prior balance sheet cash amount before confirming its cash flow.' };
  if (Math.round(inputs.closingCash * 100) !== Math.round(closingCash * 100)) {
    return { status: 'invalid', reason: 'Prior closing cash must match the supplied prior balance sheet.' };
  }
  const netChange = round(inputs.netOperating + inputs.netInvesting + inputs.netFinancing);
  if (round(inputs.openingCash + netChange - inputs.closingCash) !== 0) {
    return { status: 'invalid', reason: 'Prior opening cash plus the three signed flow totals must equal prior closing cash.' };
  }
  return { status: 'verified', sourceRef, ...inputs, netChange };
}

function sumEquity(tb, codes, field) {
  return tb.filter(row => codes.includes(row.acc)).reduce((sum, row) => sum + component(row[field]), 0);
}

// Settings select a reporting basis for review, never a claim of compliance.
export function statutoryDraftFramework(standard, companyType) {
  const statutoryCompany = companyType === 'SDN_BHD' || companyType === 'BERHAD';
  if (statutoryCompany && standard === 'MFRS') {
    return { key: 'MFRS', label: 'MFRS (IFRS Accounting Standards equivalent)', statutoryCompany };
  }
  if (companyType === 'SDN_BHD' && standard === 'MPERS') {
    return { key: 'MPERS', label: 'MPERS (Malaysian Private Entities Reporting Standard)', statutoryCompany };
  }
  return statutoryCompany
    ? { key: 'unconfirmed', label: 'Reporting framework not confirmed for this entity', statutoryCompany }
    : { key: 'not-applicable', label: 'Business accounts only; no company statutory framework selected', statutoryCompany };
}

// Consumes the exact same generated financial result as the app. No calculation
// of an unsupported prior cash flow or unsupported note from closing balances.
export function buildStatutoryDraft({
  result, period, priorYear, priorPeriod, priorIncome = false, priorBalance = false, priorFields,
  priorCashVerified = false, priorCashFlow, companyName, companyRegNo,
  companyType, standard, disclosures, ppeRegister, schedules = {}, bankLabels = {}, profitRules = {}, priorRevenue = {}, lang = 'EN',
}) {
  if (!result?.is || !result?.bs || !result?.cf || !Array.isArray(result.tb) ||
    !strictCalendarDate(period?.start) || !strictCalendarDate(period?.end) || period.start > period.end) return null;
  const bm = lang === 'BM';
  const tr = (en, ms) => bm ? ms : en;
  const start = formatDate(period.start, bm), end = formatDate(period.end, bm);
  const year = period.end.slice(0, 4);
  const prior = String(priorYear ?? '');
  const confirmedPriorPeriod = checkPriorPeriod(priorPeriod, period, priorYear).dates;
  const span = value => (Date.parse(value.end) - Date.parse(value.start)) / 86400000 + 1;
  // A one-day difference between two full annual periods can be a leap day.
  const differentLengths = confirmedPriorPeriod && span(period) !== span(confirmedPriorPeriod)
    && ![span(period),span(confirmedPriorPeriod)].every(days => days === 365 || days === 366);
  const comparisonFootnotes = differentLengths ? [tr(
    'The current and prior periods cover different lengths and their amounts may not be directly comparable.',
    'Tempoh semasa dan terdahulu mempunyai tempoh berbeza dan amaunnya mungkin tidak dapat dibandingkan secara langsung.',
  )] : [];
  const who = companyName || tr('Company name not supplied', 'Nama syarikat tidak diberikan');
  const sole = companyType === 'ENTERPRISE';
  const framework = statutoryDraftFramework(standard, companyType);
  const basisLabel = framework.key === 'MFRS' ? tr('MFRS (IFRS Accounting Standards equivalent)', 'MFRS (setara dengan Piawaian Perakaunan IFRS)')
    : framework.key === 'MPERS' ? tr('MPERS (Malaysian Private Entities Reporting Standard)', 'MPERS (Piawaian Pelaporan Entiti Persendirian Malaysia)')
    : framework.statutoryCompany ? tr('Reporting framework not confirmed for this entity', 'Rangka kerja pelaporan belum disahkan bagi entiti ini')
    : tr('Business accounts only; no company statutory framework selected', 'Akaun perniagaan sahaja; tiada rangka kerja berkanun syarikat dipilih');
  const { is, bs, cf, tb } = result;
  const wc = cf.workingCapitalChanges || {}, adj = cf.adjustments || {};
  const noteFor = {
    'Revenue':3, 'Cost of sales':3, 'Other income':3, 'Administrative expenses':3, 'Other expenses':3, 'Finance costs':3,
    'Property, plant and equipment':4, 'Intangible assets':9, 'Investments':9, 'Inventories':12, 'Trade receivables':5,
    'Other receivables and prepayments':5, 'Cash and bank balances':11, 'Long-term borrowings':6, 'Short-term borrowings':6,
    'Trade payables':6, 'Other payables and accruals':6, 'Indirect tax balance':6, 'Income tax expense / (credit)':7,
    'Current tax recoverable':7, 'Current income tax payable':7, 'Deferred tax liability':7, 'Other reserves':10,
    'Depreciation adjustment':4, 'Inventory movement':12, 'Trade receivables movement':5, 'Other receivables movement':5,
    'Trade payables movement':6, 'Other payables movement':6, 'Income tax paid / (refunded), net cash movement':7,
    'PPE purchased for cash':4, 'Cash proceeds from disposal of PPE':4, 'Investments purchased for cash':9, 'Cash proceeds from disposal of investments':9,
    'Cash proceeds from borrowings':6, 'Cash repayment of borrowings':6, 'Net cash capital contributions / repayments':10,
    'Net drawings and other posted withdrawals':10, 'Dividends paid':10, 'Cash and cash equivalents at beginning of period':11,
    'Cash and cash equivalents at end of period':11, 'Other comprehensive income':10, 'Finance cost adjustment':3,
    'Interest income adjustment':3, 'Interest and finance charges paid, net cash movement':3, 'Interest received':3,
  };
  const comparativeField = {
    'Property, plant and equipment':['PPE_COST','PPE_ACC_DEP','PPE'],'PPE gross cost':['PPE_COST'],'Accumulated depreciation':['PPE_ACC_DEP'],
    'PPE carrying amount':['PPE_COST','PPE_ACC_DEP','PPE'],'Intangible assets':['INTANGIBLES'],'Investments':['INVESTMENTS'],
    'Inventories':['INVENTORY'],'Inventory':['INVENTORY'],'Trade receivables':['TRADE_RECEIVABLES'],
    'Other receivables and prepayments':['OTHER_RECEIVABLES'],'Current tax recoverable':['TAX_PREPAID'],
    'Cash and bank balances':['CASH_BANK'],'Total cash and bank':['CASH_BANK'],'Long-term borrowings':['LONG_TERM_LOAN'],
    'Long-term borrowings recorded':['LONG_TERM_LOAN'],'Short-term borrowings':['SHORT_TERM_LOAN'],'Short-term borrowings recorded':['SHORT_TERM_LOAN'],
    'Trade payables':['TRADE_PAYABLES'],'Other payables and accruals':['OTHER_PAYABLES'],'Current income tax payable':['TAX_PAYABLE'],
    'Indirect tax balance':['GST_SST_PAYABLE'],'Deferred tax liability':['DEFERRED_TAX'],'Other reserves':['RESERVES'],
    'Closing current tax payable':['TAX_PAYABLE'],'Closing current tax recoverable':['TAX_PREPAID'],
    'Closing deferred tax liability recorded':['DEFERRED_TAX'],
  };
  const shownPrior = (value, fields) => fields && priorFields && !fields.some(f => priorFields.includes(f)) ? null : num(value);
  const lc = (en, ms, cy, py, kind) => ({ label: tr(en, ms), values: [num(cy), shownPrior(py,comparativeField[en])], kind, note: noteFor[en] });
  const reviewedNil = key => disclosures?.[key]?.status === 'none' && typeof disclosures[key].reference === 'string' && Boolean(disclosures[key].reference.trim());
  const currentOCI = !sole && reviewedNil('otherComprehensiveIncome') ? 0 : null;
  const priorOCI = !sole && priorIncome && reviewedNil('priorOtherComprehensiveIncome') ? 0 : null;
  const heading = (en, ms) => lc(en, ms, null, null, 'heading');
  const ky = (value) => priorIncome ? value : null;
  const kb = (value) => priorBalance ? value : null;
  const currentCol = tr('Current period (RM)', 'Tempoh semasa (RM)');
  const priorCol = tr('Prior FY (RM)', 'TK terdahulu (RM)') + (prior ? ' · ' + prior : '');
  const periodCols = [currentCol, priorCol];

  const profit = [
    lc('Revenue', 'Hasil', is.rev, ky(is.py_rev)),
    lc('Cost of sales', 'Kos jualan', neg(is.cos), ky(neg(is.py_cos))),
    lc('Gross profit', 'Untung kasar', is.gp, ky(is.py_gp), 'subtotal'),
    lc('Other income', 'Pendapatan lain', is.oi, ky(is.py_oi)),
    lc('Administrative expenses', 'Perbelanjaan pentadbiran', neg(is.adm), ky(neg(is.py_totalAdm ?? is.py_adm))),
    lc('Other expenses', 'Perbelanjaan lain', neg(is.oe), ky(neg(is.py_oe))),
    lc('Finance costs', 'Kos kewangan', neg(is.fin), ky(neg(is.py_fin))),
    lc('Profit / (loss) before taxation', 'Untung / (rugi) sebelum cukai', is.pbt, ky(is.py_pbt), 'subtotal'),
    ...(!sole ? [lc('Income tax expense / (credit)', 'Perbelanjaan / (kredit) cukai pendapatan', neg(is.tax), ky(neg(is.py_tax)))] : []),
    lc('Profit / (loss) for the period', 'Untung / (rugi) bagi tempoh', is.np, ky(is.py_np), 'total'),
    ...(!sole ? [
      lc('Other comprehensive income', 'Pendapatan komprehensif lain', currentOCI, priorOCI),
      lc('Total comprehensive income / (loss)', 'Jumlah pendapatan / (kerugian) komprehensif', total(is.np,currentOCI), total(ky(is.py_np),priorOCI), 'total')
    ] : []),
  ];

  const capitalLabel = tr(sole ? 'Owner capital' : 'Share capital', sole ? 'Modal pemilik' : 'Modal saham');
  const retainedLabel = tr(sole ? 'Accumulated results' : 'Retained earnings', sole ? 'Keputusan terkumpul' : 'Pendapatan tertahan');
  const currentRetained = total(bs.ret, is.np, -component(bs.drawings));
  const position = [
    heading('Non-current assets', 'Aset bukan semasa'),
    lc('Property, plant and equipment', 'Hartanah, loji dan peralatan', bs.ppe, kb(bs.py_ppe)),
    lc('Intangible assets', 'Aset tak ketara', bs.intangibles, kb(bs.py_intangibles)),
    lc('Investments', 'Pelaburan', bs.investments, kb(bs.py_investments)),
    lc('Total non-current assets', 'Jumlah aset bukan semasa', bs.totNCA, kb(bs.py_totNCA), 'subtotal'),
    heading('Current assets', 'Aset semasa'),
    lc('Inventories', 'Inventori', bs.inv, kb(bs.py_inv)),
    lc('Trade receivables', 'Penghutang perdagangan', bs.tr, kb(bs.py_tr)),
    lc('Other receivables and prepayments', 'Penghutang lain dan prabayaran', bs.or, kb(bs.py_or)),
    lc('Current tax recoverable', 'Cukai semasa boleh diperoleh semula', component(bs.taxPrepaid), kb(bs.py_taxPrepaid)),
    lc('Cash and bank balances', 'Tunai dan baki bank', bs.cash, kb(bs.py_cash)),
    lc('Total current assets', 'Jumlah aset semasa', bs.totCA, kb(bs.py_totCA), 'subtotal'),
    lc('Total assets', 'Jumlah aset', bs.totA, kb(bs.py_totA), 'total'),
    heading('Equity', 'Ekuiti'),
    { label: capitalLabel, values: [num(bs.cap), kb(shownPrior(bs.py_cap,['SHARE_CAPITAL']))], note:10 },
    { label: retainedLabel, values: [currentRetained, kb(shownPrior(bs.py_ret,['RETAINED_PROFITS']))], note:10 },
    ...((num(bs.reserves) || (priorBalance && num(bs.py_reserves))) ? [lc('Other reserves', 'Rizab lain', component(bs.reserves), kb(bs.py_reserves))] : []),
    lc('Total equity', 'Jumlah ekuiti', bs.totE, kb(bs.py_totE), 'subtotal'),
    heading('Non-current liabilities', 'Liabiliti bukan semasa'),
    lc('Long-term borrowings', 'Pinjaman jangka panjang', bs.ltBorr, kb(bs.py_ltLoan)),
    lc('Deferred tax liability', 'Liabiliti cukai tertunda', bs.defTax, kb(bs.py_defTax)),
    lc('Total non-current liabilities', 'Jumlah liabiliti bukan semasa', bs.totNCL, kb(bs.py_totNCL), 'subtotal'),
    heading('Current liabilities', 'Liabiliti semasa'),
    lc('Short-term borrowings', 'Pinjaman jangka pendek', bs.borr, kb(bs.py_loan)),
    lc('Trade payables', 'Pemiutang perdagangan', bs.tp, kb(bs.py_tp)),
    lc('Other payables and accruals', 'Pemiutang lain dan akruan', bs.op, kb(bs.py_op)),
    lc('Current income tax payable', 'Cukai pendapatan semasa kena dibayar', bs.taxPay, kb(bs.py_taxPay)),
    lc('Indirect tax balance', 'Baki cukai tidak langsung', bs.gstSst, kb(bs.py_gstSst)),
    lc('Total current liabilities', 'Jumlah liabiliti semasa', bs.totCL, kb(bs.py_totCL), 'subtotal'),
    lc('Total liabilities', 'Jumlah liabiliti', bs.totL, kb(bs.py_totL), 'subtotal'),
    lc('Total equity and liabilities', 'Jumlah ekuiti dan liabiliti', total(bs.totE, bs.totL), kb(total(bs.py_totE, bs.py_totL)), 'total'),
  ];
  const priorCash = verifyPriorCashFlow(priorCashFlow, priorYear, priorCashVerified ? num(bs.py_cash) : null);
  if (priorCash.status === 'invalid') return null;
  const pc = key => priorCash.status === 'verified' ? priorCash[key] : null;
  const cash = [
    heading('Operating activities', 'Aktiviti operasi'),
    lc('Profit / (loss) before taxation', 'Untung / (rugi) sebelum cukai', cf.pbt, null),
    lc('Depreciation adjustment', 'Pelarasan susut nilai', adj.depreciation, null),
    lc('Finance cost adjustment', 'Pelarasan kos kewangan', adj.interestExpense, null),
    lc('Interest income adjustment', 'Pelarasan pendapatan faedah', adj.interestIncome, null),
    lc('Inventory movement', 'Perubahan inventori', wc.inventory, null),
    lc('Trade receivables movement', 'Perubahan penghutang perdagangan', wc.tradeReceivables, null),
    lc('Other receivables movement', 'Perubahan penghutang lain', wc.otherReceivables, null),
    lc('Trade payables movement', 'Perubahan pemiutang perdagangan', wc.tradePayables, null),
    lc('Other payables movement', 'Perubahan pemiutang lain', wc.otherPayables, null),
    lc('Cash generated from operations', 'Tunai dijana daripada operasi', cf.cashFromOperations, null, 'subtotal'),
    lc('Income tax paid / (refunded), net cash movement', 'Pergerakan tunai bersih cukai pendapatan', neg(cf.taxPaid), null),
    lc('Interest and finance charges paid, net cash movement', 'Pergerakan tunai bersih faedah dan caj kewangan', neg(cf.interestPaid), null),
    lc('Net cash from operating activities', 'Tunai bersih daripada aktiviti operasi', cf.netOperating, pc('netOperating'), 'subtotal'),
    heading('Investing activities', 'Aktiviti pelaburan'),
    lc('PPE purchased for cash', 'Pembelian tunai hartanah, loji dan peralatan', cf.ppePurchases, null),
    lc('Cash proceeds from disposal of PPE', 'Hasil tunai pelupusan hartanah, loji dan peralatan', cf.ppeDisposals, null),
    lc('Investments purchased for cash', 'Pembelian pelaburan secara tunai', cf.investmentPurchases, null),
    lc('Cash proceeds from disposal of investments', 'Hasil tunai pelupusan pelaburan', cf.investmentDisposals, null),
    lc('Interest received', 'Faedah diterima', cf.interestReceived, null),
    lc('Net cash from investing activities', 'Tunai bersih daripada aktiviti pelaburan', cf.netInvesting, pc('netInvesting'), 'subtotal'),
    heading('Financing activities', 'Aktiviti pembiayaan'),
    lc('Cash proceeds from borrowings', 'Hasil tunai daripada pinjaman', cf.loanProceeds, null),
    lc('Cash repayment of borrowings', 'Bayaran balik pinjaman secara tunai', cf.loanRepayments, null),
    lc('Net cash capital contributions / repayments', 'Sumbangan / bayaran balik modal tunai bersih', cf.capitalInjection, null),
    ...(component(cf.dividendsPaid) !== 0 ? [lc('Dividends paid', 'Dividen dibayar', cf.dividendsPaid, null)] : []),
    lc('Net drawings and other posted withdrawals', 'Ambilan bersih dan pengeluaran lain yang diposkan', cf.drawingsWithdrawals, null),
    lc('Net cash from financing activities', 'Tunai bersih daripada aktiviti pembiayaan', cf.netFinancing, pc('netFinancing'), 'subtotal'),
    lc('Net change in cash and cash equivalents', 'Perubahan bersih tunai dan setara tunai', cf.netChangeInCash, pc('netChange')),
    lc('Cash and cash equivalents at beginning of period', 'Tunai dan setara tunai pada awal tempoh', cf.openingCash, pc('openingCash')),
    lc('Cash and cash equivalents at end of period', 'Tunai dan setara tunai pada akhir tempoh', cf.closingCash, pc('closingCash') ?? kb(priorCashVerified ? bs.py_cash : null), 'total'),
  ];

  // Posted balances and movements, not an inferred prior-year opening balance.
  const capital = ['capital','share_capital'];
  const retained = ['retained_profits','retained_earnings'];
  const drawings = ['drawings'];
  const reserves = ['reserves'];
  const openingCap = -sumEquity(tb, capital, 'op');
  const openingRet = -sumEquity(tb, retained, 'op') - sumEquity(tb, drawings, 'op');
  const openingReserves = -sumEquity(tb, reserves, 'op');
  const movement = codes => sumEquity(tb, codes, 'cr') - sumEquity(tb, codes, 'dr');
  const showReserves = Boolean(openingReserves || movement(reserves) || num(bs.reserves) || (priorBalance && num(bs.py_reserves)));
  const eq = (label, c, r, t = total(c, r), kind, reserve = 0) => ({ label,
    values: [num(c), num(r), ...(showReserves ? [num(reserve)] : []), num(t)], kind, note:10 });
  const equity = [
    ...((priorBalance || priorIncome) ? [
      eq(tr('Prior FY close (reported; not a roll-forward)', 'Penutupan TK terdahulu (dilaporkan; bukan rekonsiliasi perubahan)'), kb(bs.py_cap), kb(bs.py_ret), kb(bs.py_totE), undefined, kb(bs.py_reserves)),
    ] : []),
    eq(tr('Opening as posted · ', 'Baki awal yang diposkan · ') + start, openingCap, openingRet, total(openingCap,openingRet,openingReserves), 'subtotal', openingReserves),
    eq(tr('Net capital account movements', 'Pergerakan bersih akaun modal'), movement(capital), 0),
    eq(tr('Profit / (loss) for the period', 'Untung / (rugi) bagi tempoh'), 0, is.np),
    eq(tr('Net drawings and posted withdrawals', 'Ambilan bersih dan pengeluaran yang diposkan'), 0, movement(drawings)),
    eq(tr('Other posted retained earnings movements', 'Pergerakan pendapatan tertahan lain yang diposkan'), 0, movement(retained)),
    ...(showReserves ? [eq(tr('Other posted reserve movements','Pergerakan rizab lain yang diposkan'),0,0,movement(reserves),undefined,movement(reserves))] : []),
    eq(tr('Closing as posted · ', 'Baki akhir yang diposkan · ') + end, bs.cap, currentRetained, bs.totE, 'total', component(bs.reserves)),
  ];
  const currentEqCalculated = total(openingCap, openingRet, openingReserves, movement(capital), is.np, movement(drawings), movement(retained), movement(reserves));
  const eqDifference = currentEqCalculated === null || num(bs.totE) === null ? null : round(currentEqCalculated - bs.totE);
  const compareEq = priorBalance && num(bs.py_totE) !== null ? round(openingCap + openingRet + openingReserves - bs.py_totE) : null;
  const equityNotes = [
    tr('Comparative opening equity and prior-year movements have not been provided; the prior closing balance is shown only where available.', 'Baki awal dan pergerakan ekuiti tahun terdahulu tidak diberikan; baki akhir terdahulu dipaparkan jika ada.'),
    ...((eqDifference !== null && eqDifference !== 0) ? [
      tr('Current equity roll-forward difference: RM ', 'Perbezaan rekonsiliasi ekuiti semasa: RM ') + asMoney(eqDifference),
    ] : []),
    ...((compareEq !== null && compareEq !== 0) ? [
      tr('Posted opening equity differs from prior reported closing by RM ', 'Baki awal ekuiti diposkan berbeza daripada baki akhir terdahulu sebanyak RM ') + asMoney(compareEq),
    ] : []),
  ];
  const tax = result.taxComputation;
  const evidence = (key, label) => {
    const entry = disclosures?.[key];
    const plain = value => typeof value === 'string' ? value.trim().slice(0, 6000) : '';
    const original = plain(entry?.text), translated = plain(entry?.textBm);
    const body = bm ? translated || original : original || translated;
    const fallback = bm && !translated && original ? '(Teks asal penyedia; tidak diterjemahkan) '
      : !bm && !original && translated ? '(Original wording from preparer; not translated) ' : '';
    const text = body ? fallback + body : '';
    const ref = typeof entry?.reference === 'string' ? entry.reference.trim().slice(0, 500) : '';
    const appendix = ref ? ' ' + tr('Source reference: ', 'Rujukan sumber: ') + ref + '.' : '';
    if (entry?.status === 'provided' && text && ref) return label + ': ' + tr('Provided by preparer. ', 'Dibekalkan oleh penyedia. ') + text + appendix;
    if (entry?.status === 'none' && ref && ['commitments','contingencies','relatedParties','subsequentEvents','loanSecurity','deferredTax','financialRisks','otherComprehensiveIncome','priorOtherComprehensiveIncome'].includes(key)) {
      return label + ': ' + tr('Preparer reported no items after review. ', 'Penyedia melaporkan tiada item selepas semakan. ') + text + appendix;
    }
    if (entry?.status === 'not-applicable' && text && ref && key !== 'approval' && key !== 'goingConcern') {
      return label + ': ' + tr('Preparer marked not applicable. ', 'Penyedia menandakan tidak berkenaan. ') + text + appendix;
    }
    return null;
  };
  const roll = (accounts, key, sign = 1) => {
    const matching = tb.filter(r => accounts.includes(r.acc));
    return matching.length > 0 && matching.every(r => num(r[key]) !== null)
      ? (round(sign * matching.reduce((sum, r) => sum + r[key], 0)) || 0) : null;
  };
  const openingDebt = roll(['loan','short_term_loan','long_term_loan','lt_loan'],'op',-1);
  const closingDebt = total(bs.borr,bs.ltBorr);
  const cashDebtDelta = total(cf.loanProceeds,cf.loanRepayments);
  const unallocatedDebtChange = total(closingDebt,neg(openingDebt),neg(cashDebtDelta));
  const cost = ['fixed_asset','ppe'];
  const accDep = ['accumulated_depreciation'];
  const ppeCol = [
    tr('Gross cost (RM)', 'Kos kasar (RM)'),
    tr('Accumulated depreciation, signed (RM)', 'Susut nilai terkumpul, bertanda (RM)'),
    tr('Net carrying amount (RM)', 'Amaun bawaan bersih (RM)'),
  ];
  const ppeRow = (label, c, d, kind) => ({ label, values:[c,d,total(c,d)], kind });
  const ppOpening = [roll(cost,'op'),roll(accDep,'op')];
  const ppDebit = [roll(cost,'dr'),roll(accDep,'dr')];
  const ppCredit = [roll(cost,'cr',-1),roll(accDep,'cr',-1)];
  const ppClosing = [num(bs.ppe_cost),neg(bs.ppe_accDep)];
  const ppeClasses = reconcilePpeClasses(ppeRegister, period, {opening:ppOpening[0],additions:ppDebit[0],openingDep:neg(ppOpening[1]),
    depreciation:num(result.is.dep),cost:ppClosing[0],closeDep:neg(ppClosing[1]),costCredits:ppCredit[0],accDepDebits:ppDebit[1]});

  const ppCheck = ppClosing.map((close,i) => {
    const derived = total(ppOpening[i],ppDebit[i],ppCredit[i]);
    return close === null || derived === null ? null : round(close-derived);
  });
  const ppRows = [
    ppeRow(tr('Opening as posted', 'Baki awal diposkan'), ...ppOpening),
    ppeRow(tr('Posted debit movements', 'Pergerakan debit diposkan'), ...ppDebit),
    ppeRow(tr('Posted credit movements', 'Pergerakan kredit diposkan'), ...ppCredit),
    ppeRow(tr('Closing as reported', 'Baki penutup dilaporkan'), ...ppClosing, 'subtotal'),
    ...(ppCheck.some(x => x !== null && x !== 0) ? [ppeRow(tr('Unreconciled difference', 'Perbezaan belum direkonsiliasi'), ...ppCheck, 'total')] : []),
  ];
  const actualTaxRate = (expense, pbt) => num(expense) === null || num(pbt) === null || pbt <= 0 ? null : round(expense / pbt * 100);
  const actualTaxRates = [actualTaxRate(is.tax, is.pbt), ky(actualTaxRate(is.py_tax,is.py_pbt))];
  const currentTaxExpense = roll(['tax_expense'],'cl');
  const deferredTaxExpense = roll(['deferred_tax_expense'],'cl');
  const classes = defs => Object.fromEntries(Object.entries(defs).map(([k,[en,ms]])=>[k,tr(en,ms)]));
  const ageing = classes({
    CURRENT:['Not past due','Belum lampau tempoh'], D30:['1–30 days past due','Lewat 1–30 hari'],
    D90:['31–90 days past due','Lewat 31–90 hari'], D90PLUS:['More than 90 days past due','Lewat lebih 90 hari'],
    UNDATED:['Outstanding without a usable due date','Belum dijelaskan tanpa tarikh matang yang sah'],
    CREDITS:['Credit balances or unallocated credits (review separately)','Baki kredit atau kredit belum diperuntukkan (semak berasingan)'],
  });
  const otherAr = classes({
    PREPAID:['Prepayments','Prabayaran'], DEPOSIT:['Deposits paid','Deposit dibayar'],
    ADVANCE:['Advances paid','Pendahuluan dibayar'], RELATED_PARTY:['Amounts due from related parties','Amaun terhutang daripada pihak berkaitan'],
    LOAN_RECEIVABLE:['Loans receivable','Pinjaman belum terima'], OTHER:['Other receivables','Penghutang lain'],
  });
  const otherAp = classes({
    ACCRUAL:['Accruals','Akruan'], DEPOSIT_RECEIVED:['Deposits received','Deposit diterima'],
    ADVANCE_RECEIVED:['Advances received','Pendahuluan diterima'], RELATED_PARTY:['Amounts due to related parties','Amaun terhutang kepada pihak berkaitan'],
    OTHER:['Other payables','Pemiutang lain'],
  });
  const stockLabels = classes({
    MERCHANDISE:['Merchandise','Barang dagangan'], RAW_MATERIALS:['Raw materials','Bahan mentah'],
    WORK_IN_PROGRESS:['Work in progress','Kerja dalam proses'], FINISHED_GOODS:['Finished goods','Barang siap'],
    CONSUMABLES:['Consumables','Bahan guna habis'], UNCLASSIFIED:['Unclassified inventory (review required)','Inventori tidak dikelaskan (semakan diperlukan)'],
  });
  const loanLabels = classes({
    BANK_OVERDRAFT:['Bank overdrafts','Overdraf bank'], SHORT_TERM_LOAN:['Short-term loans','Pinjaman jangka pendek'],
    HP_CURRENT:['Current hire purchase','Sewa beli semasa'], TRADE_FINANCING:['Trade financing','Pembiayaan perdagangan'],
    TERM_LOAN:['Term loans','Pinjaman berjangka'], HIRE_PURCHASE:['Hire purchase','Sewa beli'], MORTGAGE:['Mortgages','Gadai janji'],
    DIRECTORS_LOAN:['Directors’ loans','Pinjaman pengarah'], RELATED_PARTY_LOAN:['Related-party loans','Pinjaman pihak berkaitan'],
    OTHER:['Other facilities','Kemudahan lain'],
  });
  const rm = n => 'RM ' + asMoney(n);
  const analyseRows = (analysis,labels) => {
    const rank = new Map(Object.keys(labels).map((key,i)=>[key,i]));
    return [...analysis.items].sort(([a],[b])=>((rank.get(a)??Infinity)-(rank.get(b)??Infinity))||String(a).localeCompare(String(b))).map(([key,value])=>({
      label:Object.hasOwn(labels,key)?labels[key]:tr('Other or unclassified','Lain-lain atau tidak dikelaskan')+' ('+key+')',
      values:[value,null],kind:'indent',
    }));
  };
  const describe = (label, analysis, labels, reported, extra) => {
    if (analysis.status === 'missing' && !reported) return [];
    if (analysis.status !== 'matched') {
      return [label+': '+(
        analysis.status==='unreconciled' ? tr('the schedule totals ','jumlah jadual ialah ')+rm(analysis.schedule)+
          tr(' and does not reconcile to the statement balance of ',' dan tidak sepadan dengan baki penyata sebanyak ')+rm(reported)+
          tr(' (statement less schedule: ',' (penyata tolak jadual: ')+rm(analysis.difference)+
          tr('). No breakdown is presented. ','). Pecahan tidak dibentangkan. ')
        : tr('no usable breakdown was supplied; reconcile the source schedule before issue.','Tiada pecahan yang boleh digunakan; rekonsiliasi jadual sumber sebelum terbitan.'))];
    }
    if (!analysis.items.length) return [];
    const detail = analyseRows(analysis,labels);
    return [{title:label,rows:[...detail,{label:tr('Total','Jumlah'),values:[num(reported),null],kind:'subtotal'}]},...(extra?[extra]:[])];
  };
  const onlyMatched = (label, analysis, labels, reported) => analysis.status==='matched' ? describe(label,analysis,labels,reported) : [];
  const arAge = tradeSchedule(schedules.tradeReceivables,bs.tr,period.end);
  const apAge = tradeSchedule(schedules.tradePayables,bs.tp,period.end);
  const ageBasis = tr('Ageing uses due dates and the outstanding amounts entered in the period-end schedule; verify payment cut-off and credit allocations. It is not an impairment assessment.',
    'Pengumuran menggunakan tarikh matang dan amaun belum dijelaskan dalam jadual akhir tempoh; sahkan pisah batas bayaran dan peruntukan kredit. Ini bukan penilaian rosot nilai.');
  const classificationPrior = tr('The prior-period line totals, where supplied, are shown above; the prior breakdown must come from the supporting notes or schedules, not from the current register.',
    'Jumlah baris tempoh terdahulu dipaparkan jika diberikan; pecahan perbandingan perlu diperoleh daripada nota atau jadual sokongan, bukan daftar semasa.');
  const arOther = analyseSchedule(schedules.otherDebtors,bs.or,otherBalance);
  const apOther = analyseSchedule(schedules.otherCreditors,bs.op,otherBalance);
  const stock = analyseSchedule(schedules.inventoryLedger,bs.inv,row=>{const [key,value]=stockBalance(row);return [typeof key==='string'?key.trim().toUpperCase().replaceAll(' ','_'):'',value]});
  const bankRows = tb.filter(r=>r.acc==='bank'||r.acc==='cash_on_hand'||Object.hasOwn(bankLabels,r.acc));
  const cashNames = { ...bankLabels, bank:tr('Bank balance (unnamed account)','Baki bank (akaun tanpa nama)'),
    cash_on_hand:tr('Cash on hand','Tunai di tangan') };
  const cashDetails = analyseSchedule(bankRows,bs.cash,r=>[r.acc,r.cl]);
  const netArApMovement = (account, balance, sign, label) => {
    const [open,debit,credit] = ['op','dr','cr'].map(key=>roll([account],key));
    if (open===null||debit===null||credit===null||num(balance)===null||round(sign*(open+debit-credit)-balance)!==0||![open,debit,credit,balance].some(Boolean)) return [];
    return [{title:label,rows:[
      lc('Opening balance','Baki awal',sign*open,null),
      lc('Posted debits','Debit diposkan',debit,null),
      lc('Posted credits','Kredit diposkan',credit,null),
      lc('Closing balance','Baki akhir',balance,null,'subtotal'),
    ]}];
  };
  const incomeEntries = (group, values=is.details||{}) =>
    Object.entries(values).filter(([code])=>Object.hasOwn(profitRules,code)&&profitRules[code].type===group);
  const revenueEn = {SALES:'Sales',SERVICE_REVENUE:'Services'};
  const revenueBm = {SALES:'Jualan',SERVICE_REVENUE:'Perkhidmatan'};
  const nowRevenue = analyseSchedule(incomeEntries('revenue'),is.rev,entry=>entry);
  const thenRevenue = priorIncome ? analyseSchedule(incomeEntries('revenue',priorRevenue),is.py_rev,entry=>entry) : {status:'missing'};
  const nowStreams = new Map(nowRevenue.items), thenStreams = new Map(thenRevenue.items);
  const revenueCategories = [...new Set([...nowStreams.keys(),...thenStreams.keys()])].map(key=>({
    label:(bm?revenueBm:revenueEn)[key]||profitRules[key]?.label||key,
    values:[nowStreams.get(key)??null,thenStreams.get(key)??null],kind:'indent',
  }));
  const staffEntries = Object.entries(is.details||{}).filter(([key,value])=>profitRules[key]?.type==='expense'&&profitRules[key]?.group==='Staff'&&num(value)!==null);
  const recordedStaff = staffEntries.length ? round(staffEntries.reduce((sum,[,amount])=>sum+amount,0)) : null;
  const revenueCheck = tr('The breakdown uses reconciled revenue accounts. Confirm that the categories reflect how contractual revenue and cash flows differ; this schedule does not establish contract balances or performance obligations.',
    'Pecahan ini menggunakan akaun hasil yang direkonsiliasi. Sahkan kategori mencerminkan perbezaan hasil kontrak dan aliran tunai; jadual ini tidak mengesahkan baki kontrak atau obligasi pelaksanaan.');
  const profitAnalysis = [
    ['cogs',is.cos,'Cost of sales','Kos jualan'],
    ['expense',is.adm,'Administrative expenses','Perbelanjaan pentadbiran'],['other_income',is.oi,'Other income','Pendapatan lain'],
    ['other_expense',is.oe,'Other expenses','Perbelanjaan lain'],['finance',is.fin,'Finance costs','Kos kewangan'],
  ].flatMap(([group,amount,en,ms])=>{
    const entries=incomeEntries(group);
    return describe(tr(en+' by posted account',ms+' mengikut akaun diposkan'),analyseSchedule(entries,amount,entry=>entry),
      Object.fromEntries(entries.map(([code])=>[code,profitRules[code].label||code])),amount);
  });
  const noteComposition = (analysis, labels, en, ms, current, priorValue) => {
    const summary = lc(en,ms,current,priorValue,analysis.status==='matched'&&analysis.items.length?'subtotal':undefined);
    if (analysis.status!=='matched'||!analysis.items.length) return [summary];
    return [...analyseRows(analysis,labels),summary];
  };
  const noteClassRows = ppeClasses?.map(group=>({title:group.label,columns:ppeCol,rows:[
    ppeRow(tr('Opening balance','Baki awal'),group.opening,-group.openingDep),
    ppeRow(tr('Additions','Tambahan'),group.additions,0),
    ppeRow(tr('Depreciation charge','Caj susut nilai'),0,-group.depreciation),
    ppeRow(tr('Closing balance','Baki akhir'),group.cost,-group.closeDep,'subtotal'),
  ]}));
  const priorTrade = shownPrior(kb(bs.py_tr),comparativeField['Trade receivables']);
  const priorOtherAr = shownPrior(kb(bs.py_or),comparativeField['Other receivables and prepayments']);
  const priorTradePayables = shownPrior(kb(bs.py_tp),comparativeField['Trade payables']);
  const priorOtherAp = shownPrior(kb(bs.py_op),comparativeField['Other payables and accruals']);
  const notes = [
    { title: tr('1. Basis and approval status', '1. Asas dan status kelulusan'), paragraphs: [
      tr('Working draft only. Not approved for issue or statutory lodgement. Framework, recognition, measurement, completeness and disclosures have not been verified.', 'Draf kerja sahaja. Belum diluluskan untuk diterbitkan atau diserah simpan. Rangka kerja, pengiktirafan, pengukuran, kelengkapan dan pendedahan belum disahkan.'),
      tr('Reporting basis for review: ', 'Asas pelaporan untuk semakan: ') + basisLabel + '.',
      ...(framework.key === 'MFRS' ? [tr(
        'Malaysia adopts IFRS Accounting Standards through MFRS. This draft reuses the recorded ledger; selecting MFRS does not test or convert accounting policies, classification, measurement, presentation or disclosures. An MFRS/IFRS compliance statement is not provided.',
        'Malaysia menerima pakai Piawaian Perakaunan IFRS melalui MFRS. Draf ini menggunakan semula lejar yang direkodkan; pemilihan MFRS tidak menguji atau menukar dasar perakaunan, pengelasan, pengukuran, pembentangan atau pendedahan. Penyata pematuhan MFRS/IFRS tidak disediakan.',
      )] : framework.key === 'MPERS' ? [tr(
        'MPERS is a separate framework for qualifying Malaysian private entities, based on the IFRS for SMEs Accounting Standard. It is not full IFRS. Confirm eligibility and the applicable edition; the draft is not a declaration of MPERS compliance.',
        'MPERS ialah rangka kerja berasingan untuk entiti persendirian Malaysia yang layak, berasaskan Piawaian Perakaunan IFRS untuk PKS. Ia bukan IFRS penuh. Sahkan kelayakan dan edisi yang terpakai; draf ini bukan pengisytiharan pematuhan MPERS.',
      )] : []),
      ...(framework.key === 'MFRS' ? [period.start < '2027-01-01' ? tr(
        'Presentation review for pre-2027 periods ordinarily starts with MFRS 101 / IAS 1. This draft does not assume early adoption of MFRS 18 / IFRS 18.',
        'Semakan pembentangan bagi tempoh sebelum 2027 lazimnya berasaskan MFRS 101 / IAS 1. Draf ini tidak mengandaikan pemakaian awal MFRS 18 / IFRS 18.',
      ) : tr(
        'MFRS 18 / IFRS 18 applies for annual periods beginning on or after 1 January 2027. The app has not implemented or validated its presentation and reconciliation requirements.',
        'MFRS 18 / IFRS 18 terpakai untuk tempoh tahunan bermula pada atau selepas 1 Januari 2027. Keperluan pembentangan dan rekonsiliasinya belum dilaksanakan atau disahkan oleh aplikasi ini.',
      )] : []),
      evidence('principalActivities', tr('Principal activities', 'Aktiviti utama')),
      evidence('approval', tr('Authorisation process / supporting records', 'Proses kelulusan / rekod sokongan')),
      tr('Do not treat these working papers as evidence of approval or use them as signed financial statements.', 'Jangan anggap kertas kerja ini sebagai bukti kelulusan atau gunakannya sebagai penyata kewangan yang ditandatangani.'),
      ...(sole ? [tr('Personal taxes are not part of these business draft statements.', 'Cukai peribadi bukan sebahagian daripada penyata draf perniagaan ini.')]
        : [tr('Board approval, statutory declaration, directors’ report and auditor or audit-exemption documentation, as applicable, are not supplied by this draft.', 'Kelulusan lembaga, akuan berkanun, laporan pengarah dan dokumen juruaudit atau pengecualian audit, jika berkenaan, tidak disediakan dalam draf ini.')]),
    ] },
    { title: tr('2. Material accounting policies and judgements', '2. Dasar dan pertimbangan perakaunan material'), paragraphs: [
      evidence('basisOfMeasurement', tr('Measurement basis and currency assessment', 'Asas pengukuran dan penilaian mata wang')),
      evidence('accountingPolicies', tr('Material accounting policies', 'Dasar perakaunan material')),
      evidence('revenuePolicy', tr('Revenue recognition', 'Pengiktirafan hasil')),
      evidence('ppePolicy', tr('PPE measurement, depreciation and impairment', 'Pengukuran, susut nilai dan rosot nilai HLP')),
      evidence('inventoryPolicy', tr('Inventory measurement, cost formula and write-downs', 'Pengukuran, formula kos dan turun nilai inventori')),
      evidence('significantJudgements', tr('Significant judgements and estimation uncertainty', 'Pertimbangan penting dan ketidakpastian anggaran')),
      evidence('goingConcern', tr('Going concern assessment and material uncertainties', 'Penilaian usaha berterusan dan ketidakpastian material')),
    ] },
    { title: tr('3. Revenue and material expenses', '3. Hasil dan perbelanjaan material'), periodKind:'flow',
      rows: [
        heading('Revenue by recorded stream','Hasil mengikut aliran direkodkan'),
        ...revenueCategories,
        lc('Total revenue', 'Jumlah hasil', is.rev, ky(is.py_rev),'subtotal'),
        heading('Recorded expenses and other income','Perbelanjaan dan pendapatan lain direkodkan'),
        lc('Cost of sales as posted', 'Kos jualan diposkan', is.cos, ky(is.py_cos)),
        lc('Administrative expenses', 'Perbelanjaan pentadbiran', is.adm, ky(is.py_totalAdm ?? is.py_adm)),
        lc('Other income', 'Pendapatan lain', is.oi, ky(is.py_oi)),
        lc('Other expenses', 'Perbelanjaan lain', is.oe, ky(is.py_oe)),
        lc('Staff costs in recorded staff accounts','Kos kakitangan dalam akaun kakitangan direkodkan',recordedStaff,null),
        lc('Depreciation as posted in profit or loss', 'Susut nilai diposkan dalam untung rugi', is.dep ?? adj.depreciation, ky(is.py_dep)),
        lc('Finance costs as posted', 'Kos kewangan diposkan', is.fin, ky(is.py_fin)),
      ], paragraphs: [
        ...(revenueCategories.length||is.rev ? [revenueCheck] : []),
        evidence('revenueBreakdown', tr('Revenue and contract balances', 'Hasil dan baki kontrak')),
        ...(framework.key==='MFRS' ? [evidence('materialExpenses',tr('Material expenses and expense-by-nature disclosures','Perbelanjaan material dan pendedahan mengikut jenis'))] : []),
      ] },
    { title: tr('4. PPE gross cost and accumulated depreciation movements', '4. Pergerakan kos kasar dan susut nilai terkumpul HLP'),
      columns: ppeCol, rows: ppRows, paragraphs: [
        ...(noteClassRows??[]),

        ...(!noteClassRows&&ppRows.some(r=>r.values.some(v=>v!=null)) ? [tr('Movement rows reflect posted debits and credits.','Baris pergerakan mencerminkan debit dan kredit diposkan.')] : []),
      ] },
    { title: tr('5. Trade and other receivables','5. Penghutang perdagangan dan penghutang lain'),
      rows:[
        lc('Trade receivables', 'Penghutang perdagangan', bs.tr, kb(bs.py_tr)),
        ...noteComposition(arOther,otherAr,'Other receivables and prepayments','Penghutang lain dan prabayaran',bs.or,kb(bs.py_or)),
        lc('Total trade and other receivables','Jumlah penghutang perdagangan dan lain',total(bs.tr,bs.or),total(priorTrade,priorOtherAr),'total'),
      ], paragraphs:[
        ...(priorBalance ? [classificationPrior] : []),
        evidence('receivablesComment',tr('Credit terms, impairment and supplementary information','Terma kredit, rosot nilai dan maklumat tambahan')),
      ] },
    { title: tr('6. Payables, borrowings and financial risks', '6. Pemiutang, pinjaman dan risiko kewangan'),
      rows: [
        lc('Trade payables', 'Pemiutang perdagangan', bs.tp, kb(bs.py_tp)),
        ...noteComposition(apOther,otherAp,'Other payables and accruals','Pemiutang lain dan akruan',bs.op,kb(bs.py_op)),
        lc('Total trade and other payables','Jumlah pemiutang perdagangan dan lain',total(bs.tp,bs.op),total(priorTradePayables,priorOtherAp),'total'),
        heading('Borrowings and indirect tax','Pinjaman dan cukai tidak langsung'),
        lc('Short-term borrowings recorded', 'Pinjaman jangka pendek direkodkan', bs.borr, kb(bs.py_loan)),
        lc('Long-term borrowings recorded', 'Pinjaman jangka panjang direkodkan', bs.ltBorr, kb(bs.py_ltLoan)),
        lc('Indirect tax balance', 'Baki cukai tidak langsung', bs.gstSst, kb(bs.py_gstSst)),
        lc('Opening borrowings as posted','Pinjaman awal seperti diposkan',openingDebt,null),
        lc('Cash drawdowns recorded','Pengeluaran tunai pinjaman direkodkan',cf.loanProceeds,null),
        lc('Cash repayments recorded','Bayaran balik tunai direkodkan',cf.loanRepayments,null),
        lc('Closing total borrowings','Jumlah pinjaman penutup',closingDebt,kb(total(shownPrior(bs.py_loan,comparativeField['Short-term borrowings recorded']),shownPrior(bs.py_ltLoan,comparativeField['Long-term borrowings recorded']))),'subtotal'),
        ...(unallocatedDebtChange!==null&&unallocatedDebtChange!==0?[lc('Other financing movement to explain','Pergerakan pembiayaan lain untuk dijelaskan',unallocatedDebtChange,null)]:[]),
      ],
      paragraphs: [
        ...onlyMatched(tr('Short-term borrowings by facility type','Pinjaman jangka pendek mengikut jenis kemudahan'),analyseSchedule(schedules.shortTermBorrowings,bs.borr,loanBalance),loanLabels,bs.borr),
        ...onlyMatched(tr('Long-term borrowings by facility type','Pinjaman jangka panjang mengikut jenis kemudahan'),analyseSchedule(schedules.longTermBorrowings,bs.ltBorr,loanBalance),loanLabels,bs.ltBorr),
        ...(priorBalance ? [classificationPrior] : []),
        evidence('payablesComment',tr('Payables terms and supplementary information','Terma pemiutang dan maklumat tambahan')),
        evidence('loanSecurity', tr('Borrowing security, terms, maturities and covenants', 'Cagaran, syarat, tempoh matang dan kovenan pinjaman')),
        evidence('financialRisks', tr('Credit, liquidity and market risks', 'Risiko kredit, kecairan dan pasaran')),
      ] },
    ...(!sole ? [{
      title: tr('7. Income tax', '7. Cukai pendapatan'),
      rows: [
        lc('Accounting profit / (loss) before tax', 'Untung / (rugi) perakaunan sebelum cukai', is.pbt, ky(is.py_pbt)),
        lc('Current tax expense / (credit) posted to current tax account', 'Perbelanjaan / (kredit) diposkan ke akaun cukai semasa', currentTaxExpense, null),
        lc('Deferred tax expense / (credit) posted to deferred tax account', 'Perbelanjaan / (kredit) diposkan ke akaun cukai tertunda', deferredTaxExpense, null),
        lc('Tax expense / (credit) booked in P&L', 'Perbelanjaan / (kredit) cukai direkodkan dalam untung rugi', is.tax, ky(is.py_tax)),
        lc('Income tax payments / (refunds), net', 'Bayaran / (bayaran balik) cukai pendapatan bersih', cf.taxPaid, null),
        lc('Closing current tax recoverable', 'Cukai semasa boleh diperoleh semula pada penutupan', bs.taxPrepaid, kb(bs.py_taxPrepaid)),
        lc('Closing deferred tax liability recorded', 'Liabiliti cukai tertunda direkodkan pada penutupan', bs.defTax, kb(bs.py_defTax)),
        lc('Closing current tax payable', 'Cukai semasa kena dibayar pada penutupan', bs.taxPay, kb(bs.py_taxPay)),
      ],
      paragraphs: [
        ...(actualTaxRates[0] == null ? [] : [tr('Recorded effective tax rate (booked tax expense ÷ positive pre-tax profit): ', 'Kadar cukai efektif direkodkan (perbelanjaan cukai ÷ untung sebelum cukai positif): ') +
          actualTaxRates[0].toFixed(2) + '%' + (actualTaxRates[1] == null ? '.' : tr('; prior period ', '; tempoh terdahulu ') + actualTaxRates[1].toFixed(2) + '%.')]),
        evidence('taxReconciliation', tr('Applicable rate and reconciliation of tax expense', 'Kadar terpakai dan rekonsiliasi perbelanjaan cukai')),
        evidence('deferredTax', tr('Temporary differences, tax losses and deferred tax recognition', 'Perbezaan sementara, kerugian cukai dan pengiktirafan cukai tertunda')),
      ],
    }] : []),
    { title: tr('8. Other evidence-dependent disclosures', '8. Pendedahan lain yang bergantung pada bukti'), paragraphs: [
      evidence('commitments', tr('Commitments', 'Komitmen')),
      evidence('contingencies', tr('Provisions and contingent liabilities or assets', 'Peruntukan serta liabiliti atau aset luar jangka')),
      evidence('relatedParties', tr('Related parties, balances and transactions', 'Pihak berkaitan, baki dan urus niaga')),
      evidence('subsequentEvents', tr('Events after the reporting period', 'Peristiwa selepas tempoh pelaporan')),
    ] },
    ...([bs.intangibles,bs.investments,shownPrior(kb(bs.py_intangibles),comparativeField['Intangible assets']),shownPrior(kb(bs.py_investments),comparativeField['Investments'])].some(v=>num(v)!==null&&v!==0) ? [{ title: tr('9. Intangible assets and investments','9. Aset tak ketara dan pelaburan'), rows:[
      lc('Intangible assets','Aset tak ketara',bs.intangibles,kb(bs.py_intangibles)),
      lc('Investments','Pelaburan',bs.investments,kb(bs.py_investments)),
    ], paragraphs:[tr('Where material, reconcile asset classes to their registers and document the applicable recognition, impairment and measurement policies. The figures here are recorded balances, not a fair value or recoverability assessment.','Jika material, rekonsiliasi kelas aset dengan daftar dan dokumenkan dasar pengiktirafan, rosot nilai dan pengukuran. Amaun ini ialah baki direkodkan, bukan penilaian nilai saksama atau kebolehpulihan.')] }] : []),
    { title: sole ? tr('10. Owner capital and accumulated results','10. Modal pemilik dan keputusan terkumpul') : tr('10. Share capital, reserves and comprehensive income','10. Modal saham, rizab dan pendapatan komprehensif'), rows:[
      {label:capitalLabel,values:[num(bs.cap),kb(bs.py_cap)]},
      lc('Retained earnings or accumulated results','Pendapatan tertahan atau keputusan terkumpul',currentRetained,kb(bs.py_ret)),
      lc('Other reserves','Rizab lain',component(bs.reserves),kb(bs.py_reserves)),
    ], paragraphs:[
      ...(!sole ? [
        evidence('otherComprehensiveIncome', tr('Current-period other comprehensive income assessment','Penilaian pendapatan komprehensif lain tempoh semasa')),
        ...(priorIncome ? [evidence('priorOtherComprehensiveIncome',tr('Prior-period other comprehensive income assessment','Penilaian pendapatan komprehensif lain tempoh terdahulu'))] : []),
      ] : []),
      ...equityNotes,
    ] },
    { title: tr('11. Cash flow and cash equivalents','11. Aliran tunai dan setara tunai'), rows:[
      lc('Cash on hand','Tunai di tangan',num(bs.cashInHand)??(cashDetails.status==='matched'?0:null),null),
      lc('Cash at bank as recorded','Tunai di bank seperti direkodkan',num(bs.cash)===null||cashDetails.status!=='matched'?null:round(bs.cash-component(bs.cashInHand)),null),
      lc('Total cash and bank in the statement of financial position','Jumlah tunai dan bank dalam penyata kedudukan kewangan',bs.cash,kb(priorCashVerified?bs.py_cash:null),'subtotal'),
      lc('Cash and cash equivalents at end of period per cash flow','Tunai dan setara tunai pada akhir tempoh mengikut aliran tunai',cf.closingCash,pc('closingCash') ?? kb(priorCashVerified ? bs.py_cash : null)),
      lc('Difference: closing cash flow less balance sheet cash','Perbezaan: penutupan aliran tunai tolak tunai kunci kira-kira',cf.difference,null),
    ], paragraphs:[
      evidence('cashComment',tr('Cash restrictions and supplementary information','Sekatan tunai dan maklumat tambahan')),
      tr('The closing cash flow figure is compared with cash on the statement of financial position. Review any classifications, cash restrictions and non-cash financing changes not documented in the ledger.','Amaun penutupan aliran tunai dibandingkan dengan tunai pada penyata kedudukan kewangan. Semak pengelasan, sekatan tunai dan perubahan pembiayaan bukan tunai yang tidak didokumenkan dalam lejar.'),
    ] },
    { title: tr('12. Inventories','12. Inventori'), rows:[
      ...noteComposition(stock.items?.some(([key])=>!Object.hasOwn(stockLabels,key)||key==='UNCLASSIFIED')?{status:'missing'}:stock,stockLabels,'Inventories','Inventori',bs.inv,kb(bs.py_inv)),
    ], paragraphs:[
      ...(priorBalance ? [classificationPrior] : []),
      evidence('inventoryComment',tr('Write-downs, pledges and supplementary information','Turun nilai, cagaran dan maklumat tambahan')),
    ] },

  ];
  const workingPapers = [
    ...profitAnalysis,
    ...describe(tr('Stock count by recorded category','Kiraan stok mengikut kategori direkodkan'),stock,stockLabels,bs.inv),
    ...describe(tr('Other receivables and prepayments by class','Penghutang lain dan prabayaran mengikut kelas'),arOther,otherAr,bs.or),
    ...describe(tr('Other payables and accruals by class','Pemiutang lain dan akruan mengikut kelas'),apOther,otherAp,bs.op),
    ...describe(tr('Trade receivables ageing','Pengumuran penghutang perdagangan'),arAge,ageing,bs.tr,ageBasis),
    ...netArApMovement('trade_receivables',bs.tr,1,tr('Trade receivables ledger movement','Pergerakan lejar penghutang perdagangan')),
    ...netArApMovement('other_receivables',bs.or,1,tr('Other receivables ledger movement','Pergerakan lejar penghutang lain')),
    ...describe(tr('Trade payables ageing','Pengumuran pemiutang perdagangan'),apAge,ageing,bs.tp),
    ...netArApMovement('trade_payables',bs.tp,-1,tr('Trade payables ledger movement','Pergerakan lejar pemiutang perdagangan')),
    ...describe(tr('Cash and bank by posted account','Tunai dan bank mengikut akaun diposkan'),cashDetails,cashNames,bs.cash),
    ...(!sole && tax ? [{title:tr('Tax estimate (not the statutory tax reconciliation)','Anggaran cukai (bukan rekonsiliasi cukai berkanun)'),rows:[
        lc('Add-backs recorded by tax estimator', 'Tambah balik direkodkan oleh penganggar cukai', tax?.totalAddBack, null),
        lc('Adjusted profit in estimator', 'Untung terlaras dalam penganggar', tax?.adjustedProfit, null),
        lc('Capital allowance absorbed in estimator', 'Elaun modal diserap dalam penganggar', neg(tax?.capitalAllowance), null),
        lc('Other deductions in estimator', 'Potongan lain dalam penganggar', neg(tax?.otherDeductions), null),
        lc('Estimated chargeable income', 'Anggaran pendapatan bercukai', tax?.taxableIncome, null),
        lc('Estimated net tax in tax calculation', 'Anggaran cukai bersih dalam pengiraan', tax?.estimateAvailable === false ? null : tax?.netTax, null),
        lc('Difference: posted total tax less available estimate', 'Perbezaan: jumlah cukai diposkan tolak anggaran tersedia', tax?.estimateAvailable === false ? null : total(is.tax, neg(tax?.netTax)), null),
    ]}] : []),
  ];
  const noteNumbers = new Map();
  const availableNotes = notes.flatMap(note=>{
    const paragraphs=note.paragraphs.filter(x=>typeof x==='string');
    const schedules=note.paragraphs.filter(x=>x&&typeof x==='object');
    if (!paragraphs.length && !schedules.length && !note.rows?.some(row=>row.values.some(v=>v!=null))) return [];
    const match=/^(\d+)\. (.*)$/.exec(note.title);
    if (!match) return [{...note,paragraphs,schedules}];
    const number=noteNumbers.size+1;
    noteNumbers.set(Number(match[1]),number);
    return [{...note,title:number+'. '+match[2],paragraphs,schedules}];
  });
  const renumber = rows => rows.map(row=>row.note?{...row,note:noteNumbers.get(row.note)}:row);
  return {
    lang: bm ? 'ms' : 'en', who, companyRegNo,
    startDate:start, endDate:end, reportingDates: { current:{start:period.start,end:period.end}, prior:confirmedPriorPeriod }, statutoryCompany:framework.statutoryCompany,
    title: tr('Draft financial statements', 'Draf penyata kewangan'),
    basisLabel,
    draft: tr('DRAFT — NOT APPROVED FOR ISSUE', 'DRAF — BELUM DILULUSKAN UNTUK DITERBITKAN'),
    periodText: tr('Reporting period: ', 'Tempoh pelaporan: ') + start + ' – ' + end,
    years: { current: year, prior },
    notesTitle: tr('Draft notes and review points', 'Nota draf dan perkara semakan'),
    labelCol: tr('Description', 'Keterangan'),
    columns: periodCols,
    sections: [
      { key: 'position', title: tr('Statement of financial position', 'Penyata kedudukan kewangan'),
        sheet: tr('Balance Sheet', 'Kedudukan Kewangan'), rows: renumber(position), columns: periodCols,
        footnotes: priorBalance ? [tr('Prior-year totals use the supplied balances. An individual comparative not supplied is not shown as nil. Review the complete prior signed accounts before issue.','Jumlah tahun terdahulu menggunakan baki yang dibekalkan. Perbandingan baris yang tidak dibekalkan tidak ditunjukkan sebagai sifar. Semak akaun terdahulu yang ditandatangani sebelum terbitan.')] : [] },
      { key: 'profit', title: sole ? tr('Statement of profit or loss','Penyata untung rugi') : tr('Statement of profit or loss and other comprehensive income','Penyata untung rugi dan pendapatan komprehensif lain'),
        sheet: tr('Income Statement', 'Penyata Pendapatan'), rows: renumber(profit), columns: periodCols, footnotes:comparisonFootnotes },
      { key: 'equity', title: tr(sole ? 'Owner equity movement' : 'Statement of changes in equity', sole ? 'Pergerakan ekuiti pemilik' : 'Penyata perubahan ekuiti'),
        sheet: tr('Changes in Equity', 'Perubahan Ekuiti'), rows: renumber(equity), columns: [capitalLabel, retainedLabel, ...(showReserves ? [tr('Other reserves','Rizab lain')] : []), tr('Total equity', 'Jumlah ekuiti')], footnotes: equityNotes },
      { key: 'cash', title: tr('Statement of cash flows (indirect)', 'Penyata aliran tunai (tidak langsung)'),
        sheet: tr('Cash Flow', 'Aliran Tunai'), rows: renumber(cash), columns: periodCols,
        footnotes: [...comparisonFootnotes, ...(priorCash.status === 'verified'
          ? [tr('Prior cash-flow summary matched to prior balance sheet cash. Source entered by preparer: ', 'Ringkasan aliran tunai terdahulu dipadankan dengan tunai kunci kira-kira. Sumber dimasukkan oleh penyedia: ') + priorCash.sourceRef + '.',
            tr('Only opening/closing and net flow totals were supplied. Prior activity detail is not supplied; a dash is not zero.', 'Hanya baki awal/akhir dan jumlah aliran bersih diberikan. Butiran aktiviti terdahulu tidak diberikan; tanda sengkang bukan sifar.')]
          : [tr('Prior-period cash flow activity and opening cash are not provided. The prior closing balance is shown only if supplied from prior financial position data. Dashes mean no comparative supplied, not zero.', 'Aktiviti aliran tunai dan baki awal tempoh terdahulu tidak diberikan. Baki penutup terdahulu dipaparkan hanya jika dibekalkan daripada kedudukan kewangan terdahulu. Tanda sengkang bermaksud data perbandingan tidak diberikan, bukan sifar.') ])] },
    ], notes:availableNotes, notesSheet: tr('Notes', 'Nota'), workingPapers, workingPapersSheet: tr('Working Papers','Kertas Kerja'),
  };
}

export function renderStatutoryDraftHtml(model, kind = 'html') {
  return renderFormalStatutoryPack(model,kind);
}

export function statutoryDraftWorkbookRows(model) {
  const header = title => [[model.who], [model.draft], [title], [model.periodText], [model.basisLabel], []];
  const format = rows => rows.map(r => [r.label, ...r.values]);
  const sheets = model.sections.map(s => ({
    name: s.sheet,
    rows: [...header(s.title), [model.labelCol, ...s.columns, model.lang === 'ms' ? 'Nota' : 'Note'],
      ...s.rows.map(r => r.note ? [r.label, ...r.values, r.note] : [r.label, ...r.values]), [], ...(s.footnotes ?? []).map(n => [n])],
  }));
  sheets.push({
    name: model.notesSheet,
    rows: [...header(model.notesTitle), ...model.notes.flatMap(n => [
      [n.title], ...(n.rows ? [[model.labelCol, ...(n.columns || model.columns)], ...format(n.rows)] : []),
      ...(n.schedules??[]).flatMap(block=>[[block.title],[model.labelCol,...(block.columns||model.columns)],...format(block.rows)]),
      ...n.paragraphs.map(p => [p]), [],
    ])],
  });
  if (model.workingPapers?.length) sheets.push({name:model.workingPapersSheet,rows:[
    ...header(model.lang==='ms'?'Jadual sokongan, bukan nota berkanun':'Supporting schedules, not statutory notes'),
    ...model.workingPapers.flatMap(block=>typeof block==='string'?[[block]]:[[block.title],[model.labelCol,...model.columns],...format(block.rows),[]]),
  ]});
  return sheets;
}
