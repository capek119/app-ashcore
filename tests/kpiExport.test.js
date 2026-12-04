import {test} from 'node:test';
import assert from 'node:assert/strict';
import {kpiReportData,kpiWorkbookRows,renderKpiReport} from '../src/kpiExport.js';
const result={is:{rev:124000,gp:62000,np:26100,pbt:30000,py_rev:100000,py_gp:47000},bs:{cash:78000,totCA:120000,totCL:36900,totL:36900,totE:137100},cf:{openingCash:80000,netOperating:28000,netInvesting:-20000,netFinancing:-10000,closingCash:78000}};
test('KPI PDF source and workbook use posted amounts, no fabricated prior and safe text',()=>{
 const d=kpiReportData({result,companyName:'Meranti <script>',period:'2025',currentYear:2025,priorYear:2024,hasPrior:false});
 const rows=kpiWorkbookRows(d);
 assert.deepEqual(rows.find(x=>x[0]==='Gross margin'),['Gross margin',50,'%']);
 assert.deepEqual(rows.find(x=>x[0]==='Investing'),['Investing',-20000]);
 assert.equal(rows.find(x=>x[0]==='Income statement performance').length,2);
 const html=renderKpiReport(d);
 assert.match(html,/RM 124,000/);assert.match(html,/Prior-year income statement not supplied/);
 assert.match(html,/Meranti &lt;script&gt;/);assert.doesNotMatch(html,/<script>/);
});
test('Malay workbook retains numeric signed cash values',()=>{
 const d=kpiReportData({result,currentYear:2025,priorYear:2024,hasPrior:true,lang:'BM'});
 assert.equal(d.title,'Laporan KPI');
 assert.deepEqual(kpiWorkbookRows(d).find(x=>x[0]==='Pelaburan'),['Pelaburan',-20000]);
 assert.deepEqual(d.performance[0],{label:'Hasil',current:124000,prior:100000});
});
