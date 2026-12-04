import React, { useState } from 'react';
import { annualActualCheck, cashOutlook, monthlyComparison } from './managementPlanning.js';

const inputStyle = { width: 104, minHeight: 28, border: '1px solid #64748b', borderRadius: 4, background: '#111827', color: '#e5e7eb', padding: '2px 5px' };
const cell = { padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' };
const format = v => v === null ? '—' : v.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export default function ManagementPlanning({ months, plan, setPlan, annualRevenue, annualPbt }) {
  const [metric, setMetric] = useState('revenue');
  const rows = monthlyComparison(months, plan, metric);
  const cash = cashOutlook(plan);
  const difference = annualActualCheck(rows, metric === 'revenue' ? annualRevenue : annualPbt);
  const updateMonthly = (key, field, value) => setPlan(prev => ({
    ...prev, months: { ...prev.months, [key]: { ...prev.months?.[key], [field]: value } },
  }));
  const updateOutlook = (field, value) => setPlan(prev => ({ ...prev, outlook: { ...prev.outlook, [field]: value } }));
  const updateCash = (key, field, value) => setPlan(prev => ({
    ...prev, outlook: { ...prev.outlook, months: { ...prev.outlook?.months,
      [key]: { ...prev.outlook?.months?.[key], [field]: value } } },
  }));
  return <section style={{ border: '1px solid #475569', borderRadius: 12, padding: 16, marginBottom: 16 }}>
    <h3>Management planning (optional)</h3>
    <p>Enter accrual actuals from closed monthly accounts, plus an approved budget and latest forecast. These figures are not imported from the bank or posted to the ledger. Blank means missing; enter 0 for a confirmed nil amount. All figures in RM.</p>
    <details>
      <summary>Monthly actual vs budget and forecast</summary>
      <p><label>Metric <select aria-label="Management metric" value={metric} onChange={e => setMetric(e.target.value)}>
        <option value="revenue">Revenue</option><option value="pbt">Profit before tax</option>
      </select></label></p>
      <p>{difference === null ? 'Annual actual tie-out unavailable until every month is entered.' :
        Math.abs(difference) < 0.01 ? 'Entered monthly actuals agree to the generated full-year figure.' :
        'Review: entered monthly actuals less generated full-year figure = RM ' + format(difference)}</p>
      <div style={{ overflowX: 'auto' }}><table>
        <thead><tr>{['Month', 'Actual', 'Budget', 'Forecast', 'Actual − Budget', 'Actual − Forecast'].map(h => <th key={h} style={cell}>{h}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.key}><th scope="row" style={cell}>{row.label}</th>
          {['Actual', 'Budget', 'Forecast'].map(kind => <td key={kind} style={cell}><input type="number" step="0.01" aria-label={row.label + ' ' + kind} style={inputStyle}
            value={plan?.months?.[row.key]?.[metric + kind] ?? ''} onChange={e => updateMonthly(row.key, metric + kind, e.target.value)} /></td>)}
          <td style={cell}>{format(row.vsBudget)}</td><td style={cell}>{format(row.vsForecast)}</td>
        </tr>)}</tbody>
      </table></div>
    </details>
    <details style={{ marginTop: 10 }}>
      <summary>Three-month cash outlook</summary>
      <p>Enter the verified cash balance at the start of the first month and expected cash receipts and payments, including tax, capital expenditure and financing. This is a management scenario, not a statement of actual cash flow.</p>
      <p><label>First outlook month <input type="month" style={inputStyle} value={plan?.outlook?.start ?? ''} onChange={e => updateOutlook('start', e.target.value)} /></label>{' '}
        <label>Opening cash (RM) <input type="number" step="0.01" style={inputStyle} value={plan?.outlook?.opening ?? ''} onChange={e => updateOutlook('opening', e.target.value)} /></label></p>
      {cash.length > 0 && <div style={{ overflowX: 'auto' }}><table>
        <thead><tr>{['Month', 'Opening cash', 'Receipts', 'Payments', 'Projected closing cash'].map(h => <th key={h} style={cell}>{h}</th>)}</tr></thead>
        <tbody>{cash.map(row => <tr key={row.key}><th scope="row" style={cell}>{row.key}</th><td style={cell}>{format(row.opening)}</td>
          {['receipts', 'payments'].map(kind => <td key={kind} style={cell}><input type="number" min="0" step="0.01" aria-label={row.key + ' ' + kind} style={inputStyle}
            value={plan?.outlook?.months?.[row.key]?.[kind] ?? ''} onChange={e => updateCash(row.key, kind, e.target.value)} /></td>)}
          <td style={{ ...cell, color: row.closing < 0 ? '#fca5a5' : undefined }}>{format(row.closing)}{row.closing < 0 ? ' (shortfall)' : ''}</td>
        </tr>)}</tbody>
      </table></div>}
    </details>
  </section>;
}
