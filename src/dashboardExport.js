import { cashBridge, chartScale, displayDelta, finite, operatingComparison, positiveBaseRatio } from './dashboardMetrics.js';

const number = new Intl.NumberFormat('en-MY', { maximumFractionDigits: 2 });
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct = value => finite(value) === null ? '—' : `${(value * 100).toFixed(1)}%`;
const times = value => finite(value) === null ? '—' : `${value.toFixed(2)}×`;
const currency = (value, unavailable) => finite(value) === null ? unavailable : `${value < 0 ? '−' : ''}RM ${number.format(Math.abs(value))}`;
const sign = n => n > 0 ? '+' : n < 0 ? '−' : '';
const tone = n => n > 0 ? 'positive' : n < 0 ? 'negative' : 'neutral';

export function dashboardOverviewData({ result, priorIncome, priorBalance, comparable, priorYear, lang = 'EN' }) {
  if (!result?.is || !result?.bs) return null;
  const bm = lang === 'BM';
  const t = (en, ms) => bm ? ms : en;
  const { is, bs, cf } = result;
  const money = x => currency(x, t('Not available', 'Tidak tersedia'));
  const change = x => x === 0 ? t('No change', 'Tiada perubahan') : sign(x) + money(Math.abs(x));
  const trend = (current, prior) => {
    const d = displayDelta(current, priorIncome ? prior : null, comparable);
    if (!d) return null;
    const label = d.percent === null ? change(d.amount) : (d.percent > 0 ? '+' : '') + pct(d.percent);
    return { label: label + t(' vs FY', ' berbanding TK') + priorYear, tone: tone(d.amount) };
  };
  const gm = positiveBaseRatio(is.gp, is.rev);
  const pyGm = priorIncome ? positiveBaseRatio(is.py_gp, is.py_rev) : null;
  const pp = gm != null && pyGm != null && comparable ? (gm - pyGm) * 100 : null;
  const cards = [
    {name:t('Revenue','Hasil'),value:money(is.rev), type:'revenue',info:trend(is.rev,is.py_rev),note:t('Income statement','Penyata pendapatan')},
    {name:t('Profit after tax','Untung selepas cukai'),value:money(is.np),type:'profit',info:trend(is.np,is.py_np),note:t('Income statement','Penyata pendapatan')},
    {name:t('Gross margin','Margin kasar'),value:pct(gm),type:'margin',info:pp === null ? null : {
      label:`${pp > 0 ? '+' : ''}${pp.toFixed(1)}` + t(' percentage points vs FY',' mata peratusan berbanding TK') + priorYear,tone:tone(pp),
    },note:t('Gross profit ÷ revenue','Untung kasar ÷ hasil')},
    {name:t('Closing cash','Tunai penutup'),value:money(bs.cash),type:'cash',info:finite(cf?.netChangeInCash) === null ? null : {
      label:change(cf.netChangeInCash) + t(' this period',' dalam tempoh ini'),tone:tone(cf.netChangeInCash),
    },note:priorBalance ? t('Prior closing: ','Penutupan terdahulu: ') + money(bs.py_cash) : t('Balance sheet','Penyata kedudukan kewangan')},
  ];
  const position = [
    [t('Net margin','Margin bersih'),pct(positiveBaseRatio(is.np,is.rev)),t('Profit after tax ÷ revenue','Untung selepas cukai ÷ hasil')],
    [t('Current ratio','Nisbah semasa'),times(positiveBaseRatio(bs.totCA,bs.totCL)),t('Current assets ÷ current liabilities','Aset semasa ÷ liabiliti semasa')],
    [t('Working capital','Modal kerja'),finite(bs.totCA) != null && finite(bs.totCL) != null ? money(bs.totCA-bs.totCL) : '—',t('Current assets less current liabilities','Aset semasa ditolak liabiliti semasa')],
    [t('Liabilities to equity','Liabiliti kepada ekuiti'),times(positiveBaseRatio(bs.totL,bs.totE)),t('Total liabilities ÷ closing equity','Jumlah liabiliti ÷ ekuiti penutup')],
  ];
  const review = Boolean(result.postingIssues?.length || result.controlIssues?.length || result.susp?.length
    || (finite(cf?.difference) != null && Math.abs(cf.difference) >= .01));
  const check = finite(cf?.difference) === null ? null : Math.abs(cf.difference) < .01;
  return { cards, position, review, check, is, cf };
}

const style = `
@page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{margin:0;color:#192840;background:#fff;font:10pt Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
header{display:flex;justify-content:space-between;align-items:end;border-bottom:2px solid #93abc9;padding:0 0 12px;margin:0 0 12px}
header h1{font-size:26pt;margin:4px 0} header p{margin:0} .eyebrow{color:#375375;letter-spacing:.1em;text-transform:uppercase;font-size:8pt;font-weight:700}
.scope{text-align:right;max-width:38%}.scope strong{display:block}.scope p{margin-top:5px;color:#3c536c}.cards,.positions{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.card,.panel,.position{border:1px solid #b7c6db;border-radius:7px;padding:10px;break-inside:avoid}.card h2,.position h3{margin:0 0 6px;font-size:9pt}.card strong{font-size:20pt}.card span,.position small{display:block;color:#3e5471;font-size:8pt;margin-top:6px}.card .positive{color:#136a4a}.card .negative{color:#972635}
.charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:10px 0}.panel h2{font-size:14pt;margin:4px 0}.panel p{margin:5px 0 8px}
.legend{display:flex;gap:12px;font-size:8pt;margin-bottom:7px}.key{font-size:10pt;font-weight:bold}.current{color:#255ca0}.prior{color:#697a95}.in{color:#167551}.out{color:#9b2b3a}.total{color:#255ca0}
.chartrow{display:grid;grid-template-columns:83px 1fr;gap:8px;border-top:1px solid #dce6f0;padding:4px 0;font-size:8pt}.plot{display:grid;grid-template-columns:1fr 77px;gap:6px;align-items:center;min-height:16px}.plot span{text-align:right;white-space:nowrap}.chartrow b{align-self:center}.track{display:block;position:relative;height:6px;background:#edf2f7;border-radius:5px}.zero,.bar{display:block;position:absolute;height:100%}.zero{border-left:1px solid #657c98}.bar{border-radius:4px;background:currentColor;min-width:2px}
.positions{margin-bottom:6px}.position strong{font-size:14pt}.review{border-left:3px solid #972635;padding:4px 8px;margin:8px 0}.fine{font-size:8pt;color:#415671;margin:5px 0 0}footer{border-top:1px solid #b7c6db;margin-top:8px;padding-top:6px;font-size:8pt}
@media screen and (max-width:780px){body{padding:10px}.charts{grid-template-columns:1fr}.cards,.positions{grid-template-columns:repeat(2,minmax(0,1fr))}}`;

export function renderDashboardExportHtml({ result, company, period, year, priorYear, priorIncome = false, priorBalance = false, comparable = false, reportsCurrent, lang = 'EN' }) {
  if (!reportsCurrent) return null;
  const model = dashboardOverviewData({ result, priorIncome, priorBalance, comparable, priorYear, lang });
  if (!model) return null;
  const bm = lang === 'BM', t = (en, ms) => bm ? ms : en;
  const fy = v => t('FY','TK') + (v ?? '—');
  const reportTitle = t('Financial Dashboard','Papan Pemuka Kewangan');
  const money = v => currency(v,'—');
  const rowNames = ['Hasil','Untung kasar','Untung sebelum cukai','Untung selepas cukai'];
  const cashNames = ['Tunai awal','Operasi','Pelaburan','Pembiayaan','Tunai penutup'];
  const comparison = operatingComparison(model.is, priorIncome);
  const movement = cashBridge(model.cf ?? undefined);
  const ps = chartScale(comparison.flatMap(r => [r.current,r.prior]));
  const cs = chartScale(movement.flatMap(r => [r.from,r.to]));
  const bar = (scale, from, to, kind, amount) => {
    const l = Math.min(scale.percentage(from),scale.percentage(to));
    const w = Math.abs(scale.percentage(from)-scale.percentage(to));
    const zero = scale.percentage(0);
    return `<div class="plot"><i class="track" aria-hidden="true"><i class="zero" style="left:${zero}%"></i><i class="bar ${kind}" style="left:${l}%;width:${w}%"></i></i><span>${escape(amount)}</span></div>`;
  };
  const legend = (name, kind) => `<span><i class="key ${kind}" aria-hidden="true">■</i> ${escape(name)}</span>`;
  const chart = (title, legends, rows, note = '') => `<section class="panel"><h2>${title}</h2><div class="legend">${legends}</div>${rows}${note ? '<p class="fine">'+note+'</p>' : ''}</section>`;
  const compareRows = comparison.map((r,i) => `<div class="chartrow"><b>${escape(bm ? rowNames[i] : r.label)}</b><div>${r.current === null ? '<div>—</div>' : bar(ps,0,r.current,'current',money(r.current))}${priorIncome ? r.prior === null ? '<div>—</div>' : bar(ps,0,r.prior,'prior',money(r.prior)) : ''}</div></div>`).join('');
  const flowRows = movement.map((r,i) => `<div class="chartrow"><b>${escape(bm ? cashNames[i] : r.label)}</b>${bar(cs,r.from,r.to,r.kind,(r.kind !== 'total' && r.value > 0 ? '+' : '') + money(r.value))}</div>`).join('');
  const cashNote = movement.length
    ? model.check === null ? '' : model.check
      ? t('Closing cash matches the balance sheet.','Tunai penutup sepadan dengan penyata kedudukan kewangan.')
      : t('Cash flow does not match the balance sheet.','Aliran tunai tidak sepadan dengan penyata kedudukan kewangan.')
    : t('Cash-flow bridge not available.','Ringkasan pergerakan tunai tidak tersedia.');
  return `<!doctype html><html lang="${bm ? 'ms' : 'en'}"><head><meta charset="utf-8"><title>${reportTitle}</title><style>${style}</style></head><body>
<header><div><span class="eyebrow">Ashcore / ${t('Financial overview','Gambaran kewangan')}</span><h1>${reportTitle}</h1><p>${escape(company || t('Current workspace','Ruang kerja semasa'))}</p></div><div class="scope"><strong>${escape(period || fy(year))}</strong><p>MYR · ${t('Unaudited','Tidak diaudit')}</p></div></header>
${model.review ? `<p class="review">${t('Review outstanding posting or reconciliation items before relying on these figures.','Semak pengeposan atau rekonsiliasi yang belum selesai sebelum menggunakan angka ini.')}</p>` : ''}
<section class="cards" aria-label="${t('Key financial indicators','Petunjuk kewangan utama')}">${model.cards.map(c=>`<div class="card"><h2>${c.name}</h2><strong>${escape(c.value)}</strong><span class="${c.info?.tone || ''}">${escape(c.info?.label ?? c.note)}</span></div>`).join('')}</section>
<div class="charts">${chart(t('Profit performance','Prestasi keuntungan'),legend(fy(year),'current')+(priorIncome ? legend(fy(priorYear),'prior') : ''),compareRows,priorIncome ? '' : t('No prior-year income statement was entered.','Tiada penyata pendapatan tahun terdahulu dimasukkan.'))}
${chart(t('Cash-flow bridge','Pergerakan aliran tunai'),legend(t('Inflow','Aliran masuk'),'in')+legend(t('Outflow','Aliran keluar'),'out'),flowRows,cashNote)}</div>
<section aria-label="${t('Margins, liquidity and leverage','Margin, kecairan dan leveraj')}"><p class="eyebrow">${t('Margins, liquidity and leverage','Margin, kecairan dan leveraj')}</p><div class="positions">${model.position.map(([label,value,definition])=>`<div class="position"><h3>${label}</h3><strong>${escape(value)}</strong><small>${definition}</small></div>`).join('')}</div></section>
${!comparable && priorIncome ? '<p class="fine">'+t('The reporting period is not a full financial year. Prior figures are shown as entered; percentage changes are withheld.','Tempoh pelaporan bukan tahun kewangan penuh. Angka terdahulu dipaparkan seperti dimasukkan; perubahan peratusan tidak dipaparkan.')+'</p>' : ''}
<footer>${t('Dashboard snapshot of the generated statements. Management planning and forecasts are not included.','Ringkasan papan pemuka daripada penyata yang dijana. Perancangan pengurusan dan ramalan tidak disertakan.')}</footer>
</body></html>`;
}
