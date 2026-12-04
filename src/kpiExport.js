import { cashBridge, chartScale, finite, operatingComparison, positiveBaseRatio } from './dashboardMetrics.js';

const labels = {
  'Revenue':'Hasil','Gross profit':'Untung kasar','Profit before tax':'Untung sebelum cukai','Profit after tax':'Untung selepas cukai',
  'Gross margin':'Margin kasar','Net margin':'Margin bersih','Closing cash':'Tunai penutup','Opening cash':'Tunai permulaan',
  'Operating':'Operasi','Investing':'Pelaburan','Financing':'Pembiayaan','Current ratio':'Nisbah semasa',
  'Working capital':'Modal kerja','Liabilities to equity':'Liabiliti kepada ekuiti',
};
const escape = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function kpiReportData({ result, hasPrior, companyName, period, currentYear, priorYear, lang='EN' }) {
  const {is,bs,cf} = result;
  const bm = lang === 'BM';
  const t=(en,ms)=>bm?ms:en;
  const label=x=>bm?labels[x]??x:x;
  const cards = [
    ['Revenue',is.rev,'money'], ['Profit after tax',is.np,'money'],
    ['Gross margin',positiveBaseRatio(is.gp,is.rev),'pct'], ['Closing cash',bs.cash,'money'],
    ['Net margin',positiveBaseRatio(is.np,is.rev),'pct'], ['Current ratio',positiveBaseRatio(bs.totCA,bs.totCL),'ratio'],
    ['Working capital',finite(bs.totCA)!=null && finite(bs.totCL)!=null ?bs.totCA-bs.totCL:null,'money'],
    ['Liabilities to equity',positiveBaseRatio(bs.totL,bs.totE),'ratio'],
  ].map(([name,val,kind])=>({label:label(name),value:finite(val),kind}));
  const performance = operatingComparison(is,hasPrior).map(r=>({...r,label:label(r.label)}));
  const cash = cashBridge(cf).map(r=>({...r,label:label(r.label)}));
  return {cards,performance,cash,bm,companyName,period,currentYear,priorYear,hasPrior,
    title:t('KPI report','Laporan KPI'), overview:t('Management view · MYR · Unaudited','Pandangan pengurusan · MYR · Tidak diaudit'),
    performanceTitle:t('Income statement performance','Prestasi penyata pendapatan'),
    cashTitle:t('Cash flow bridge','Pergerakan aliran tunai'),
    noPrior:t('Prior-year income statement not supplied.','Penyata pendapatan tahun terdahulu tidak diberikan.'),
    last:t('Source: generated income statement, balance sheet and cash flow.','Sumber: penyata pendapatan, kunci kira-kira dan aliran tunai yang dijana.'),
  };
}

export function kpiWorkbookRows(d) {
  return [
    [d.title],[d.companyName],[d.period],[d.overview],[],
    [d.bm?'Metrik':'Metric',d.bm?'Nilai':'Value',d.bm?'Unit':'Unit'],
    ...d.cards.map(x=>[x.label,x.kind==='pct'&&x.value!=null?x.value*100:x.value,{money:'RM',pct:'%',ratio:'×'}[x.kind]]),
    [],[d.performanceTitle,'FY'+d.currentYear,...(d.hasPrior?['FY'+d.priorYear]:[])],
    ...d.performance.map(x=>[x.label,x.current,...(d.hasPrior?[x.prior]:[])]),
    [],[d.cashTitle,d.bm?'Pergerakan / baki (RM)':'Movement / balance (RM)'],
    ...d.cash.map(x=>[x.label,x.value]),[],[d.last],
  ];
}

export function renderKpiReport(d) {
  const fmt=(input,kind='money')=> {
    if(finite(input)===null)return '—';
    if(kind==='pct')return (input*100).toFixed(1)+'%';
    if(kind==='ratio')return input.toFixed(2)+'×';
    return (input<0?'−':'')+'RM '+Math.abs(input).toLocaleString('en-MY',{maximumFractionDigits:2});
  };
  const perf=chartScale(d.performance.flatMap(x=>[x.current,x.prior]));
  const cash=chartScale(d.cash.flatMap(x=>[x.from,x.to]));
  const draw=(scale,a,b,colour)=> {
    const start=Math.min(scale.percentage(a),scale.percentage(b));
    const width=Math.abs(scale.percentage(a)-scale.percentage(b));
    return `<div class="rail"><i style="left:${start}%;width:${width}%;background:${colour}"></i></div>`;
  };
  return `<!doctype html><html lang="${d.bm?'ms':'en'}"><head><meta charset="utf-8"><title>${escape(d.title)}</title><style>
  @page{size:A4;margin:14mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#18263a;margin:22px;font-size:12px;-webkit-print-color-adjust:exact;print-color-adjust:exact}header{padding:16px;border-radius:10px;background:#e7f2ef}h1{margin:0 0 6px;font-size:25px}h2{font-size:16px;margin:0 0 9px}p{margin:6px 0;color:#425168}.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;margin:12px 0}.card{border:1px solid #ccd7dc;border-radius:7px;padding:8px}.card b{display:block;margin-top:5px;font-size:16px}.panel{padding:10px;border:1px solid #ccd7dc;border-radius:8px;margin-bottom:10px;break-inside:avoid}.row{display:grid;grid-template-columns:126px 1fr 87px;align-items:center;gap:9px;padding-block:4px}.row span:last-child{text-align:right;font-variant-numeric:tabular-nums}.rail{position:relative;border-radius:10px;background:#edf1f5;height:7px}.rail i{display:block;position:absolute;inset-block:0;border-radius:10px}.previous{color:#475f80}.foot{font-size:10px}.legend{color:#425168;margin:0 0 5px}.legend b{display:inline-block;background:#128570;width:7px;height:7px;margin-right:4px}.legend b.previous-mark{background:#7890b0}</style></head><body>
  <header><h1>${escape(d.title)}</h1><strong>${escape(d.companyName||'Ashcore')}</strong><p>${escape(d.period||'')} · ${escape(d.overview)}</p></header>
  <div class="cards">${d.cards.map(c=>`<div class="card">${escape(c.label)}<b>${fmt(c.value,c.kind)}</b></div>`).join('')}</div>
  <section class="panel"><h2>${escape(d.performanceTitle)}</h2><div class="legend"><b></b> FY${escape(d.currentYear)} ${d.hasPrior?`<b class="previous-mark"></b> FY${escape(d.priorYear)}`:''}</div>
  ${d.performance.map(r=>`<div class="row"><strong>${escape(r.label)}</strong>${r.current==null?'<div></div>':draw(perf,0,r.current,'#128570')}<span>${fmt(r.current)}</span></div>${r.prior==null?'':`<div class="row previous"><span>FY${escape(d.priorYear)}</span>${draw(perf,0,r.prior,'#7890b0')}<span>${fmt(r.prior)}</span></div>`}`).join('')}
  ${!d.hasPrior?`<p>${escape(d.noPrior)}</p>`:''}</section>
  <section class="panel"><h2>${escape(d.cashTitle)}</h2>${d.cash.map(r=>`<div class="row"><strong>${escape(r.label)}</strong>${draw(cash,r.from,r.to,r.kind==='out'?'#c36b5a':r.kind==='in'?'#128570':'#7890b0')}<span>${fmt(r.value)}</span></div>`).join('')}</section>
  <p class="foot">${escape(d.last)}</p></body></html>`;
}
