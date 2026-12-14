import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWorkspace, SESSION_VERSION } from '../src/sessionWorkspace.js';

const tax = {
  sdnBhd:{tier1Limit:150000,tier2Limit:450000,tier1Rate:15,tier2Rate:17,tier3Rate:24},
  berhad:{rate:24}, nonSmeRate:24, corporateDeductions:{capitalAllowanceManual:''},
  personalDeductions:{selfRelief:'9000'}, addBackExpenses:{entertainmentClients:''}, taxRebates:{zakat:''},
  enterprise:{brackets:[{limit:5000,rate:0},{limit:null,rate:30}]},
};
function normal(data, createId = ()=>'replacement-id-00001') {
  return normalizeWorkspace(data,{
    year:2026, types:['SDN_BHD','ENTERPRISE'], defaultTax:tax, defaultSme:{},
    defaultPriorIS:[{id:'SALES',value:''}], defaultPriorBS:[{id:'PPE',value:''}], createId,
  });
}
const res={jes:[],tb:[],susp:[],is:{},bs:{},cf:{}};
const snap=(meta, id = 'historical')=>({ id, snapshotMeta:meta, snapshotRes:res });
const alpha = {
  version:'2.1',companyName:'Alpha',companyRegNo:'A-100',companyType:'SDN_BHD',
  currentYear:2025,financialYearEnd:'9',isNewCompany:true,reportingPeriodStart:'2025-04-01',
  reportingPeriodEnd:'2025-09-30', paidUpCapital:100000,
  txs:[{date:'2025-04-12',description:'A transaction',amount:150}],ppeRegister:[{id:'A-only'}],
  taxSettings:{addBackExpenses:{entertainmentClients:321},taxRebates:{zakat:42}},
  fsSnapshots:[snap({companyName:'Alpha',companyRegNo:'A-100',currentYear:2025,financialYearEnd:'9'})],
  chartLabels:{'4000':'Alpha product revenue'},
  managementPlan:{months:{'2025-04':{revenueBudget:120}}},res,
};
const beta = {
  version:'2.0',companyName:'Beta',companyType:'SDN_BHD',currentYear:2026,financialYearEnd:'12',
  reportingPeriodStart:'',reportingPeriodEnd:'',txs:[{date:'2026-04-12',description:'B txn',amount:120}],
  taxSettings:{addBackExpenses:{},taxRebates:{zakat:0}},
};
test('A to sparse B to A replaces all state and assigns unrelated migration IDs', () => {
  const a = normal(alpha, ()=> 'alpha-workspace-00001');
  const b = normal(beta, ()=> 'beta-workspace-00001');
  const again = normal(JSON.parse(JSON.stringify(a)));
  assert.notEqual(a.workspaceId,b.workspaceId);
  assert.deepEqual(again,{ ...a, hadSavedResult:false });
  assert.equal(a.fsSnapshots.length,1);
  assert.equal(b.companyRegNo,'');
  assert.equal(a.taxSettings.addBackExpenses.entertainmentClients,321);
  assert.equal(b.taxSettings.addBackExpenses.entertainmentClients,'');
  assert.equal(b.taxSettings.taxRebates.zakat,0);
  assert.deepEqual(b.ppeRegister,[]);
  assert.deepEqual(b.chartLabels,{});
  assert.deepEqual(b.managementPlan,{});
  assert.deepEqual(b.fsSnapshots,[]);
  assert.deepEqual(b.priorISItems,[{id:'SALES',value:''}]);
  assert.equal(b.reportingPeriodStart,'');
  assert.equal(b.reportingPeriodEnd,'');
  assert.equal(b.paidUpCapital,'');
  assert.equal(b.priorFSYear,2025);
  assert.equal(b.version,SESSION_VERSION);
});
test('clears hidden custom dates from existing-company legacy repair, preserves custom draft inputs',()=>{
  const legacy=normal({...alpha,isNewCompany:false});
  assert.equal(legacy.reportingPeriodStart,'');
  assert.equal(legacy.reportingPeriodEnd,'');
  assert.equal(normal(alpha).reportingPeriodEnd,'2025-09-30');
});
test('explicit zero and approved portable labels survive normalisation',()=>{
  const b=normal({...beta, chartLabels:{'4000':'  Beta sales '}, taxSettings:{corporateDeductions:{capitalAllowanceManual:0},nonSmeRate:0}});
  assert.equal(b.taxSettings.corporateDeductions.capitalAllowanceManual,0);
  assert.equal(b.taxSettings.nonSmeRate,0);
  assert.equal(b.chartLabels['4000'],'Beta sales');
  assert.equal(normal({...alpha,version:'2.1',taxSettings:{enterprise:{brackets:[{limit:'5000',rate:0},{limit:null,rate:30}]}}}).taxSettings.enterprise.brackets[1].limit,null);
});
test('fails malformed fields before returning a replacement and does not mutate input',()=>{
  assert.throws(()=>normal({...beta, currentYear:true}),/currentYear/);
  assert.throws(()=>normal({...beta, reportingPeriodEnd:'2026-02-31'}),/reportingPeriodEnd/);
  assert.throws(()=>normal({...beta, taxSettings:{addBackExpenses:{entertainmentClients:{}}}}),/addBackExpenses/);
  assert.throws(()=>normal({...beta, chartLabels:{4000:{label:'bad'}}}),/chartLabels/);
  assert.throws(()=>normal({...beta, chartLabels:JSON.parse('{"__proto__":"blocked"}')}),/session/);
  assert.throws(()=>normal({...beta,managementPlan:{months:{'2025-13':{revenueBudget:'100'}}}}),/managementPlan.months/);
  const copy=JSON.stringify(alpha);normal(alpha);assert.equal(JSON.stringify(alpha), copy);
});
test('quarantines mismatched or unverifiable history and never restores derived reports as current',()=>{
  const b = normal({...beta,companyRegNo:'B-200',fsSnapshots:[
    alpha.fsSnapshots[0],snap({companyName:'Beta',companyRegNo:'B-200',currentYear:2026},'B-owned'),{id:'legacy unscoped'},
  ],res});
  assert.equal(b.excludedSnapshots,2);
  assert.deepEqual(b.fsSnapshots.map(x=>x.id),['B-owned']);
  assert.equal(b.hadSavedResult,true);
  assert.equal(Object.hasOwn(b, 'res'),false);
});

test('preserves an explicit transfer link only within its own workspace', () => {
  const voucher = { date:'2025-05-02',amount:200,transferDirection:'bank_to_cash',
    transferBankId:'maybank',transferStatementKey:'["maybank","2025-05-02",-20000,"STMT-1","Withdrawal"]' };
  const a = normal({...alpha,cashTxs:[voucher]});
  assert.deepEqual(a.cashTxs, [voucher]);
  assert.deepEqual(normal(beta).cashTxs, []);
});

test('prior opening status survives reload only as an explicit carry-forward marker', () => {
  assert.equal(normal(beta).priorOpeningApplied,false);
  assert.equal(normal({...beta,priorOpeningApplied:true}).priorOpeningApplied,true);
  assert.equal(normal({...alpha,priorOpeningApplied:true}).priorOpeningApplied,false);
  assert.throws(()=>normal({...beta,priorOpeningApplied:'true'}),/priorOpeningApplied/);
});
