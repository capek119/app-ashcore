const aliasCodes = Object.freeze({
  fixed_asset:'1000',ppe:'1000',accumulated_depreciation:'1100',ppe_acc_dep:'1100',
  intangibles:'1200',intangible_assets:'1200',investments:'1300',
  inventory:'1500',trade_receivables:'1600',other_receivables:'1700',tax_prepaid:'1800',
  bank:'1900',cash_on_hand:'1910',long_term_loan:'2000',lt_loan:'2000',deferred_tax:'2100',
  loan:'2500',short_term_loan:'2500',trade_payables:'2600',other_payables:'2700',tax_payable:'2800',
  gst_sst:'2820',capital:'3000',share_capital:'3000',retained_profits:'3100',retained_earnings:'3100',
  reserves:'3200',drawings:'3900',tax_expense:'9000',deferred_tax_expense:'9100',
  transfer_suspense:'9989',suspense:'9998'
});

export function ledgerCode(key, ruleCodes={}) {
  if (Object.hasOwn(aliasCodes,key)) return aliasCodes[key];
  if (Object.hasOwn(ruleCodes,key)) return ruleCodes[key];
  if (/^bank_.+/.test(key)) return '1920';
  return null;
}

export function chartLabelMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([k,v]) => /^\d{4}$/.test(k) && typeof v === 'string' && v.trim() && v.length <= 80).map(([k,v]) => [k,v.trim()]));
}

const money = v => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

export function closingTrialBalance(tb, codeOf, display) {
  const debit = x => Math.max(0,x), credit = x => Math.max(0,-x);
  const rows = tb.map(r => {
    const code = codeOf(r.acc);
    return [code || 'UNMAPPED', display(r.acc,code), r.acc, debit(r.op), credit(r.op), r.dr, r.cr, debit(r.cl), credit(r.cl)];
  });
  const totals = Array.from({length:6},(_,i)=>money(rows.reduce((sum,r)=>sum+r[i+3],0)));
  return [...rows,['','TOTAL','',...totals]];
}

export const namedBankKey = name => `bank_${name.trim().toLowerCase().replace(/\s+/g,'_')}`;

export function priorOpeningBalances(prior, existing, banks) {
  const fresh = {};
  const mappings = {
    ppe_cost:['fixed_asset',1],ppe_acc_dep:['accumulated_depreciation',-1],
    intangibles:['intangibles',1],investments:['investments',1],inventory:['inventory',1],
    trade_receivables:['trade_receivables',1],other_receivables:['other_receivables',1],tax_prepaid:['tax_prepaid',1],
    long_term_loan:['long_term_loan',-1],deferred_tax:['deferred_tax',-1],loan:['short_term_loan',-1],
    trade_payables:['trade_payables',-1],other_payables:['other_payables',-1],tax_payable:['tax_payable',-1],
    gst_sst:['gst_sst',-1],share_capital:['share_capital',-1],retained_profits:['retained_profits',-1],reserves:['reserves',-1]
  };
  for (const [key,[account,sign]] of Object.entries(mappings)) {
    const val = money(prior[key]);
    if (!Number.isFinite(val)) return { issue:`Invalid prior-year value: ${key}.` };
    if (val !== 0) fresh[account] = sign * (key === 'ppe_acc_dep' ? Math.abs(val) : val);
  }
  if (!fresh.fixed_asset && money(prior.ppe)) {
    return { issue:'Enter the prior-year PPE cost and accumulated depreciation separately; do not carry forward net book value as cost.' };
  }
  const bankKeys = banks.map(b=>namedBankKey(b.name));
  if (new Set(bankKeys).size !== bankKeys.length) return {issue:'Give each bank account a distinct name before applying prior balances.'};
  const allowed = new Set([...bankKeys, 'cash_on_hand', ...(!bankKeys.length ? ['bank'] : [])]);
  const knownCash = money(prior.bank);
  if (!Number.isFinite(knownCash)) return {issue:'Enter a valid prior-year cash total.'};
  const existingCash = Object.entries(existing).filter(([key])=>key==='bank'||key==='cash_on_hand'||key.startsWith('bank_'));
  const named = existingCash.filter(([key])=>allowed.has(key));
  if (existingCash.some(([k,v])=>!allowed.has(k) && money(v)!==0)) return {issue:'Resolve the unnamed or removed bank opening balance before applying the prior-year cash split.'};
  const hasSplit = named.length > 0;
  if (hasSplit) {
    if (money(named.reduce((sum,[,n])=>sum+Number(n),0)) !== knownCash) return {issue:'Named-bank and petty-cash opening balances do not match prior-year cash. Correct the split in Opening, then apply again.'};
    for (const [key,val] of named) fresh[key] = money(val);
  } else if (knownCash && bankKeys.length > 1) {
    return {issue:'Enter the opening amount for each named bank and petty cash in Opening, then apply again. Prior cash cannot be allocated automatically across banks.'};
  } else if (knownCash) fresh[bankKeys[0] || 'bank'] = knownCash;
  if (money(Object.values(fresh).reduce((a,b)=>a+b,0)) !== 0) return {issue:'Prior balances do not form a balanced mapped opening trial balance. Check signs or unsupported lines before applying.'};
  return { balances:fresh };
}

// Missing and zero are equivalent; compare each account at the ledger precision.
export function sameOpeningBalances(expected, actual) {
  if (!expected || !actual) return false;
  return [...new Set([...Object.keys(expected), ...Object.keys(actual)])]
    .every(key => Number.isFinite(money(expected[key])) && money(expected[key]) === money(actual[key]));
}

export function clearSettlementHint(description, amount) {
  const text = String(description||'').toLowerCase();
  if (!(amount>0 || amount<0)) return null;
  if (amount>0 && (/\breceipt\b.*\breceivable\b/.test(text) || /\bcustomer\b.*\bsettlement\b.*\binvoice\b/.test(text))) return 'RECEIPT_DEBTOR';
  if (amount<0 && (/\bpay supplier\b.*\binvoice\b/.test(text) || /\bsupplier\b.*\bsettlement\b.*\binvoice\b/.test(text))) return 'PAY_SUPPLIER';
  if (amount<0 && /\bshort[ -]term loan\b.*\bprincipal\b.*\brepay/.test(text)) return 'LOAN_REPAY_ST';
  return null;
}
