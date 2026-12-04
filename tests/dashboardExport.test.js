import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dashboardOverviewData, renderDashboardExportHtml } from '../src/dashboardExport.js';

const result = {
  is:{rev:124000,gp:62000,pbt:30000,np:26100,py_rev:100000,py_gp:50000,py_pbt:20000,py_np:17000},
  bs:{cash:78000,py_cash:80000,totCA:120000,totCL:30000,totL:36000,totE:140000},
  cf:{openingCash:80000,closingCash:78000,netOperating:28000,netInvesting:-20000,netFinancing:-10000,netChangeInCash:-2000,difference:0},
};
const input = { result, company:'Meranti <trial>', period:'1 Jan 2025 – 31 Dec 2025', year:2025,priorYear:2024,
  priorIncome:true,priorBalance:true,comparable:true,reportsCurrent:true };

test('dashboard screen cards and ratios use the same report data and safe signed chart rendering', () => {
  const d = dashboardOverviewData(input);
  assert.deepEqual(d.cards.map(c=>c.value),['RM 124,000','RM 26,100','50.0%','RM 78,000']);
  assert.equal(d.cards[0].info.label,'+24.0% vs FY2024');
  assert.equal(d.cards[3].info.label,'−RM 2,000 this period');
  assert.equal(d.position[1][1],'4.00×');
  const html = renderDashboardExportHtml(input);
  assert.match(html,/<h1>Financial Dashboard/);
  assert.match(html,/Meranti &lt;trial&gt;/);
  assert.match(html,/1 Jan 2025 – 31 Dec 2025/);
  assert.match(html,/RM 26,100/);
  assert.match(html,/\+RM 28,000/);
  assert.match(html,/−RM 20,000/);
  assert.match(html,/−RM 10,000/);
  assert.match(html,/Closing cash matches the balance sheet/);
  assert.match(html,/Management planning and forecasts are not included/);
  assert.equal(html.match(/class="bar (?:current|prior)"/g).length,8);
  assert.equal(html.match(/class="bar (?:total|in|out)"/g).length,5);
});

test('Bahasa Malaysia and missing/stale data do not invent figures or year-on-year comparisons', () => {
  const bm = renderDashboardExportHtml({...input,lang:'BM',comparable:false,priorIncome:false,priorBalance:false,
    result:{...result,bs:{...result.bs,totCL:0},cf:{...result.cf,difference:1000}}});
  assert.match(bm,/<html lang="ms"/);
  assert.match(bm,/Papan Pemuka Kewangan/);
  assert.match(bm,/Tiada penyata pendapatan tahun terdahulu dimasukkan/);
  assert.match(bm,/Aliran tunai tidak sepadan/);
  assert.match(bm,/Semak pengeposan/);
  assert.match(bm,/Nisbah semasa<\/h3><strong>—/);
  assert.doesNotMatch(bm,/TK2024|berbanding TK/);
  assert.equal(renderDashboardExportHtml({...input,reportsCurrent:false}),null);
  assert.equal(renderDashboardExportHtml({...input,result:null}),null);
});
