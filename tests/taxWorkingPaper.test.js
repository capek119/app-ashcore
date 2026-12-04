import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { buildTaxWorkingPaper, renderTaxWorkingPaperHtml, taxWorkingPaperWorkbookRows } from '../src/taxWorkingPaper.js';
import { summariseCapitalAllowance } from '../src/capitalAllowance.js';

const period = {start:'2025-01-01',end:'2025-12-31'};
const ca = summariseCapitalAllowance([{
  id:'asset1', description:'Equipment <tag>', category:'OFFICE_EQUIPMENT', cost:40000,
  acquisitionDate:'2025-01-02', firstUseDate:'2025-02-01', confirmedBasisEnd:period.end,
}], period, {OFFICE_EQUIPMENT:{ia:20,aa:10}}, '');
const input = {
  companyName:'Meranti <script>ABC</script>', companyRegNo:'ABC123', companyType:'SDN_BHD', year:2025, reportingPeriod:period, basis:period,
  result:{is:{rev:120000,cos:30000,gp:90000,adm:31000,op:59000,oi:0,oe:0,fin:3000,pbt:56000,dep:4000},
    taxComputation:{pbt:56000,totalAddBack:5000,adjustedProfit:61000,availableCA:12000,capitalAllowance:12000,unabsorbedCA:0,otherDeductions:0,estimateAvailable:true,
      taxableIncome:49000,grossTax:7350,netTax:7350,brackets:[{range:'First RM150,000',amount:49000,rate:15,tax:7350}]}},
  ca, taxSettings:{addBackExpenses:{depreciation:'',finesAndPenalties:'1000'},corporateDeductions:{}}, smeQualified:true,
};
test('draft working paper ties generated accounts to reviewed inputs, asset IA / AA, rate, and estimated tax',()=>{
  const m=buildTaxWorkingPaper(input);
  const rows=Object.fromEntries(m.sections.map(s=>[s.key,s.rows]));
  assert.deepEqual(rows['Tax computation'].map(x=>x[1]),[56000,5000,61000,0,12000,12000,0,0,49000,7350,7350]);
  assert.deepEqual(rows['Add-backs'].map(x=>x[1]),[4000,1000,5000]);
  assert.deepEqual(rows['Capital allowance by asset'][0].slice(3,11),[0,40000,20,8000,10,4000,12000,28000]);
  assert.deepEqual(rows['CA reconciliation'].slice(-2).map(x=>x[1]),[null,null]);
  assert.match(m.status,/NOT A RETURN OR MITRS SUBMISSION/);
  const html=renderTaxWorkingPaperHtml(m);
  assert.match(html,/7,350.00/); assert.match(html,/&lt;script&gt;/); assert.doesNotMatch(html,/<script>/);
  assert.match(html,/actual instalments.*not verified or netted/);
  const wb=XLSX.utils.book_new();
  for(const s of taxWorkingPaperWorkbookRows(m)) XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(s.rows),s.name);
  const reload=XLSX.read(XLSX.write(wb,{type:'array',bookType:'xlsx'}),{type:'array'});
  const roundtrip=XLSX.utils.sheet_to_json(reload.Sheets['Tax computation'],{header:1});
  assert.equal(roundtrip.at(-1)[1],7350);
  assert.equal(reload.Sheets['Tax computation'].B15.t,'n');
});
test('unsupported owner estimates show unavailable, not a zero payable, with BM labels',()=>{
  const unsupported=structuredClone(input);
  unsupported.companyType='ENTERPRISE';unsupported.enterpriseTaxProfile='partnership';
  unsupported.result.taxComputation.estimateAvailable=false;unsupported.result.taxComputation.netTax=0;
  unsupported.lang='BM';
  const m=buildTaxWorkingPaper(unsupported);
  assert.equal(m.sections[0].rows.at(-1)[1],null);
  assert.match(m.title,/Pengiraan Cukai/);
  assert.match(renderTaxWorkingPaperHtml(m),/Jumlah kosong bukan sifar/);
  const wb=XLSX.utils.book_new();
  for(const s of taxWorkingPaperWorkbookRows(m)) XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(s.rows),s.name);
  assert.ok(wb.Sheets['Elaun modal mengikut aset']);
});
