export const disclosureTopics = [
  ['principalActivities','Company and principal activities','Enter activities carried on during the reporting period and changes, if any.','General'],
  ['basisOfMeasurement','Basis of measurement','State the measurement basis, presentation currency and units used. Identify any exceptions.','General'],
  ['accountingPolicies','Other material accounting policies','Include only policies material to understanding this entity’s accounts. Distinguish policies applied from standards not yet applied.','General'],
  ['significantJudgements','Significant judgements and estimation uncertainty','Describe material judgements and the nature and carrying amount of items at risk of significant adjustment.','General'],
  ['otherComprehensiveIncome','Current-period other comprehensive income','Confirm an absence only after reviewing relevant account movements and transactions. If OCI exists, enter review wording and complete the OCI statement externally.','General',true],
  ['priorOtherComprehensiveIncome','Prior-period other comprehensive income','Check the prior signed statement. Only confirm none when the prior evidence supports it.','General',true],
  ['goingConcern','Going concern and material uncertainties','Record the assessment period, funding evidence and any material uncertainty or alternative basis.','General'],
  ['revenuePolicy','Revenue recognition policy','Describe material performance obligations, timing of recognition and relevant contract terms.','Balances'],
  ['revenueBreakdown','Revenue disaggregation and contract balances','Confirm meaningful revenue categories and provide any required contract balances, performance obligation and timing information; cite the supporting schedule.','Balances'],
  ['materialExpenses','Material expenses and expense-by-nature disclosures','Describe material items and relevant expense classes, including employee benefits and depreciation or amortisation when expenses are shown by function. Cite the working paper.','Balances'],
  ['ppePolicy','Property, plant and equipment policy','State measurement, depreciation method and useful lives/rates by class. Review disposals, impairments, revaluations, other carrying-value changes and restrictions or pledges where relevant.','Balances'],
  ['receivablesComment','Receivables: terms, impairment and comparative detail','Record material credit terms, related-party balances, gross amounts, the expected credit loss method and loss allowance reconciliation where applicable, plus the prior-year class analysis; cite the aged listing or allowance working paper.','Balances'],
  ['payablesComment','Payables: terms and comparative detail','Explain material credit terms, accruals, advances, related parties and comparative breakdowns. Reference the supplier or accrual schedule.','Balances'],
  ['inventoryComment','Inventories: write-downs and prior class analysis','State write-downs, reversals, pledged inventory and the comparative class analysis where relevant; cite the stock valuation.','Balances'],
  ['cashComment','Cash: restrictions and comparative detail','Explain pledged or restricted balances and comparative composition where relevant; cite the bank reconciliation or facility terms.','Balances'],
  ['inventoryPolicy','Inventories policy','State costing method, lower of cost and net realisable value, and relevant write-down/reversal disclosures.','Balances'],
  ['loanSecurity','Loan terms, maturity, security and covenants','Identify material facilities, conditions, pledged assets, maturities and any defaults or breaches.','Balances'],
  ['financialRisks','Financial instruments and risk management','Describe material credit, liquidity and market risks, exposures, maturity and sensitivity information when relevant.','Balances'],
  ['taxReconciliation','Income tax reconciliation','For MFRS/IAS 12, provide the numerical tax expense or rate reconciliation, the basis for the applicable rate, and the material reconciling items; the tax estimate is not a substitute.','Balances'],
  ['deferredTax','Deferred tax and unused losses','Document material temporary differences, assessed tax losses and recognition or non-recognition.','Balances'],
  ['relatedParties','Related parties and key management','Record relationships, material transactions, balances, terms and key management compensation.','Other',true],
  ['commitments','Commitments','Record material contractual commitments at period end and their nature and amount.','Other',true],
  ['contingencies','Provisions and contingencies','Provide the nature, amount and uncertainty for relevant provisions and contingent matters, or evidence supporting none.','Other',true],
  ['subsequentEvents','Events after the reporting period','Identify the review cut-off and material adjusting or non-adjusting events, with amounts or uncertainty.','Other',true],
  ['approval','Authorisation and supporting records','Record factual supporting information. This does not sign, approve or authorise the statements.','Other'],
];

const record = value => value !== null && typeof value==='object' && !Array.isArray(value) && Object.getPrototypeOf(value)===Object.prototype;
export const emptyDisclosureEntry = () => ({status:'pending',text:'',textBm:'',reference:''});

export function normalizeDisclosureWorkspace(value) {
  if (value == null) return {scope:'',entries:{}};
  if (!record(value) || typeof value.scope!=='string' || value.scope.length>540 || !record(value.entries)) throw Error('Invalid session field: statutory disclosures.');
  const entries={};
  for (const [key] of disclosureTopics) {
    const input=value.entries[key];
    if (input == null) continue;
    if (!record(input) || !['pending','provided','none','not-applicable'].includes(input.status) ||
      !['text','textBm','reference'].every(k=>input[k]==null || typeof input[k]==='string' && input[k].length<=(k==='reference'?160:6000))) {
      throw Error('Invalid session field: statutory disclosure '+key+'.');
    }
    entries[key]={...emptyDisclosureEntry(),status:input.status,text:input.text??'',textBm:input.textBm??'',reference:input.reference??''};
  }
  return {scope:value.scope,entries};
}
export function disclosureScope(registration,name,period,framework) {
  if (!period?.start || !period?.end || !framework) return '';
  const entity=(String(registration??'').trim() || String(name??'').trim()).toLowerCase();
  return entity ? JSON.stringify([entity.slice(0,250),period.start,period.end,framework]) : '';
}
export function verifiedDisclosureEntries(saved,scope) {
  const out={};
  if (!scope || saved?.scope!==scope) return out;
  for (const [key,,,,allowsNone] of disclosureTopics) {
    const row=saved.entries[key];
    if (!row || !String(row.reference||'').trim()) continue;
    if (row.status==='provided' && (row.text.trim() || row.textBm.trim())) out[key]=row;
    if (row.status==='none' && allowsNone) out[key]=row;
    if (row.status==='not-applicable' && row.text.trim()) out[key]=row;
  }
  return out;
}
