import React from 'react';
import { cashBridge, chartScale, displayDelta, finite, operatingComparison, positiveBaseRatio } from './dashboardMetrics.js';
import './FinancialDashboard.css';

const amountFormat = new Intl.NumberFormat('en-MY', { maximumFractionDigits: 2 });
const compactFormat = new Intl.NumberFormat('en-MY', { notation: 'compact', maximumFractionDigits: 2 });
const money = value => finite(value) === null ? 'Not available' : `${value < 0 ? '−' : ''}RM ${amountFormat.format(Math.abs(value))}`;
const compact = value => finite(value) === null ? '—' : `${value < 0 ? '−' : ''}${compactFormat.format(Math.abs(value))}`;
const percent = x => finite(x) === null ? '—' : `${(x * 100).toFixed(1)}%`;
const ratio = x => finite(x) === null ? '—' : `${x.toFixed(2)}×`;
const change = value => value === 0 ? 'No change' : `${value > 0 ? '+' : '−'}RM ${amountFormat.format(Math.abs(value))}`;
const trend = (current, prior, comparable, year) => {
  const delta = displayDelta(current, prior, comparable);
  if (!delta) return null;
  const label = delta.percent === null ? change(delta.amount)
    : `${delta.percent > 0 ? '+' : ''}${percent(delta.percent)}`;
  return { label: `${label} vs FY${year}`, tone: delta.amount > 0 ? 'positive' : delta.amount < 0 ? 'negative' : 'neutral' };
};

function Glyph({ name }) {
  const paths = {
    revenue: <><path d="M4 19V5m0 14h16m-13-4 4-4 3 2 5-6"/><path d="M15 7h4v4"/></>,
    profit: <><path d="M5 18V8m5 10V5m5 13v-7m5 7V3"/></>,
    margin: <><circle cx="7" cy="7" r="2.1"/><circle cx="17" cy="17" r="2.1"/><path d="M6 18 18 6"/></>,
    cash: <><rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M7 12h.01m10 0h.01"/></>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function PanelHeading({ tag, title, text, action, open }) {
  return <div className="fd-panel-title">
    <div><span className="fd-eyebrow">{tag}</span><h3>{title}</h3><p>{text}</p></div>
    {action && <button type="button" className="fd-link" onClick={open}>{action}</button>}
  </div>;
}
function Track({ scale, from = 0, to, kind }) {
  const left = Math.min(scale.percentage(from), scale.percentage(to));
  const size = Math.abs(scale.percentage(to) - scale.percentage(from));
  return <div className="fd-track" aria-hidden="true">
    <i className="fd-zero" style={{ left: `${scale.percentage(0)}%` }} />
    <i className={`fd-bar fd-bar--${kind}${size === 0 ? ' fd-bar--dot' : ''}`} style={{ left: `${left}%`, width: `${size}%` }} />
  </div>;
}

function Performance({ income, prior, year, priorYear, navigate }) {
  const rows = operatingComparison(income, prior);
  const scale = chartScale(rows.flatMap(r => [r.current, r.prior]));
  return <section className="fd-panel" aria-label="Profit performance chart">
    <PanelHeading tag="Profit & loss" title="How the business performed" text="Revenue and profit at each stage of the income statement." action="Open P&L" open={() => navigate('income')} />
    <div className="fd-legend"><span><i />FY{year}</span>{prior && <span><i className="fd-legend-prior" />FY{priorYear}</span>}<span className="fd-legend-unit">RM</span></div>
    <ul className="fd-series">
      {rows.map(row => <li className="fd-performance-row" key={row.label}>
        <span className="fd-plot-label">{row.label}</span>
        <div className="fd-performance-track">
          {row.current != null && <div className="fd-plot-pair" title={`FY${year}: ${money(row.current)}`}><Track scale={scale} to={row.current} kind="current" /><span className="fd-plot-amount"><span className="fd-sr">FY{year} </span>{compact(row.current)}</span></div>}
          {row.prior != null && <div className="fd-plot-pair" title={`FY${priorYear}: ${money(row.prior)}`}><Track scale={scale} to={row.prior} kind="prior" /><span className="fd-plot-amount fd-prior-value"><span className="fd-sr">FY{priorYear} </span>{compact(row.prior)}</span></div>}
        </div>
      </li>)}
    </ul>
    {!prior && <p className="fd-footnote">No prior-year income statement was entered.</p>}
  </section>;
}

function CashFlow({ cf, navigate }) {
  const rows = cashBridge(cf);
  const scale = chartScale(rows.flatMap(r => [r.from, r.to]));
  const reconciled = finite(cf?.difference) !== null && Math.abs(cf.difference) < 0.01;
  return <section className="fd-panel" aria-label="Cash flow bridge chart">
    <PanelHeading tag="Cash flow" title="What moved cash" text="From the opening balance to closing cash, by activity." action="Open cash flow" open={() => navigate('cashflow')} />
    <div className="fd-legend"><span><i className="fd-cash-in" />Inflow</span><span><i className="fd-cash-out" />Outflow</span><span className="fd-legend-unit">RM</span></div>
    {rows.length ? <ul className="fd-series fd-series--cash">
      {rows.map(row => <li className="fd-cash-row" key={row.label} title={`${row.label}: ${money(row.value)}`}>
        <span className="fd-plot-label">{row.label}</span>
        <Track scale={scale} from={row.from} to={row.to} kind={row.kind} />
        <span className={`fd-plot-amount fd-cash-value--${row.kind}`}>{row.kind !== 'total' && row.value > 0 ? '+' : ''}{compact(row.value)}</span>
      </li>)}
    </ul> : <p className="fd-footnote">Generate the cash-flow statement to see the bridge.</p>}
    {rows.length > 0 && finite(cf?.difference) !== null && <p className={`fd-cash-check ${reconciled ? 'fd-check-ok' : 'fd-check-review'}`}>
      {reconciled ? 'Closing cash matches the balance sheet' : 'Cash flow does not match the balance sheet'}
    </p>}
  </section>;
}

export default function FinancialDashboard({ result, company, period, year, priorYear, priorIncome, priorBalance, comparable, reportsCurrent, navigate, children }) {
  if (!result?.is || !result?.bs) return null;
  const { is, bs, cf } = result;
  const gm = positiveBaseRatio(is.gp, is.rev);
  const priorGm = priorIncome ? positiveBaseRatio(is.py_gp, is.py_rev) : null;
  const pp = priorGm != null && gm != null && comparable ? (gm - priorGm) * 100 : null;
  const y = year ?? '';
  const cards = [
    { name: 'Revenue', value: money(is.rev), type: 'revenue', info: trend(is.rev, priorIncome ? is.py_rev : null, comparable, priorYear), note: 'Income statement' },
    { name: 'Profit after tax', value: money(is.np), type: 'profit', info: trend(is.np, priorIncome ? is.py_np : null, comparable, priorYear), note: 'Income statement' },
    { name: 'Gross margin', value: percent(gm), type: 'margin', info: pp === null ? null : {label: `${pp > 0 ? '+' : ''}${pp.toFixed(1)} percentage points vs FY${priorYear}`, tone: pp > 0 ? 'positive' : pp < 0 ? 'negative' : 'neutral'}, note: 'Gross profit ÷ revenue' },
    { name: 'Closing cash', value: money(bs.cash), type: 'cash', info: finite(cf?.netChangeInCash) == null ? null : {label: `${change(cf.netChangeInCash)} this period`, tone: cf.netChangeInCash > 0 ? 'positive' : cf.netChangeInCash < 0 ? 'negative' : 'neutral'}, note: priorBalance ? `Prior closing: ${money(bs.py_cash)}` : 'Balance sheet' },
  ];
  const position = [
    ['Net margin', percent(positiveBaseRatio(is.np, is.rev)), 'Profit after tax ÷ revenue'],
    ['Current ratio', ratio(positiveBaseRatio(bs.totCA, bs.totCL)), 'Current assets ÷ current liabilities'],
    ['Working capital', finite(bs.totCA) != null && finite(bs.totCL) != null ? money(bs.totCA - bs.totCL) : '—', 'Current assets less current liabilities'],
    ['Liabilities to equity', ratio(positiveBaseRatio(bs.totL, bs.totE)), 'Total liabilities ÷ closing equity'],
  ];
  const review = Boolean(result.postingIssues?.length || result.controlIssues?.length || result.susp?.length
    || (finite(cf?.difference) != null && Math.abs(cf.difference) >= 0.01));
  return <div className="fd-root">
    <header className="fd-masthead">
      <div><span className="fd-overline"><i /> Ashcore / Financial overview</span><h2>Financial Dashboard</h2><p>{company || 'Current workspace'}</p></div>
      <div className="fd-period"><strong>{period || `FY${y}`}</strong><span>MYR · Unaudited</span></div>
    </header>
    {!reportsCurrent ? <div className="fd-alert" role="status"><span>Inputs have changed. These figures are from the last generated statements.</span><button type="button" className="fd-link" onClick={() => navigate('balances')}>Open balances to regenerate</button></div>
      : review && <div className="fd-alert" role="status"><span>Review outstanding posting or reconciliation items before relying on these figures.</span><button type="button" className="fd-link" onClick={() => navigate('journal')}>Review journal</button></div>}
    <section className="fd-kpis" aria-label="Key financial indicators">
      {cards.map(card => <article className={`fd-kpi fd-kpi--${card.type}`} key={card.name}>
        <div className="fd-kpi-label"><h3>{card.name}</h3><span className="fd-glyph"><Glyph name={card.type} /></span></div>
        <strong className="fd-kpi-value">{card.value}</strong>
        <span className={`fd-kpi-caption fd-caption--${card.info?.tone || 'neutral'}`}>{card.info?.label ?? card.note}</span>
      </article>)}
    </section>
    <div className="fd-panels">
      <Performance income={is} prior={priorIncome} year={y} priorYear={priorYear} navigate={navigate} />
      <CashFlow cf={cf} navigate={navigate} />
    </div>
    <section className="fd-panel fd-position" aria-label="Margins and financial position">
      <PanelHeading tag="Key ratios" title="Margins, liquidity and leverage" action="Open balance sheet" open={() => navigate('balance')} />
      <div className="fd-position-grid">{position.map(([label, value, definition]) => <div key={label}>
        <span>{label}</span><strong>{value}</strong><small>{definition}</small>
      </div>)}</div>
    </section>
    {!comparable && priorIncome && <p className="fd-footnote">The reporting period is not a full financial year. The prior-year figures are shown as entered; percentage changes are withheld.</p>}
    <details className="fd-planning"><summary><span>Management planning</span><small>Monthly budget, forecast and cash outlook</small></summary>
      <div className="fd-planning-inner">{children}</div>
    </details>
  </div>;
}
