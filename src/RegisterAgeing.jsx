import React, { useState } from 'react';
import { reportingPeriodMonths } from './reportingPeriod.js';
import { ageingFields, registerAgeing } from './registerAgeing.js';
import { csvCell } from './openItemExport.js';
const money = new Intl.NumberFormat('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
const headings = ['Opening','Issued','Settled','Closing','Not yet due','1–30 days','31–60 days','61–90 days','90+ days','Credits','Unaged'];

export default function RegisterAgeing({context,state,mode='customer'}) {
  const {period,invoices:rows,transactions:txs}=context;
  const options = reportingPeriodMonths(period);
  const [selection,setSelection] = useState('');
  const key = options.some(option=>option.key===selection)?selection:options.at(-1)?.key;
  const result = registerAgeing({key,period,rows,txs,state,mode});
  if (!result || !rows.length) return null;
  const label = mode==='supplier'?'Supplier':'Customer';
  const line = (v) => ageingFields.map(field => <td key={field} style={{padding:'5px',textAlign:'right'}}>{money.format(v[field]/100)}</td>);
  const cells = row => ageingFields.map(field=>row[field]/100);
  const csv = [
    [label,'Code','As at',...headings],
    ...result.parties.map(p=>[p.name,p.code,result.span.end,...cells(p)]),
    ['Total','',result.span.end,...cells(result.totals)],
    ...result.issues.map(issue=>['REVIEW',issue]),
  ].map(row=>row.map(csvCell).join(',')).join('\r\n');
  return <details className="collections-box">
    <summary>{label} movements and ageing</summary>
    <label>Reporting month <select aria-label={label+' ageing reporting month'} value={key} onChange={e=>setSelection(e.target.value)}>
      {options.map(month=><option value={month.key} key={month.key}>{month.label}</option>)}
    </select></label>
    <p>As at {result.span.end} · RM · Based on dated allocations. See Monthly close review for the general ledger tie-out. <a download={`ashcore-${mode}-ageing-${key}.csv`} href={'data:text/csv;charset=utf-8,'+encodeURIComponent('\uFEFF'+csv)}>Download ageing CSV</a></p>
    {!!result.issues.length&&<ul aria-label={label+' ageing exceptions'}>{result.issues.map(i=><li key={i}>{i}</li>)}</ul>}
    <div role="region" tabIndex={0} aria-label={label+' ageing table'} style={{overflowX:'auto'}}>
      <table style={{whiteSpace:'nowrap',width:'100%'}}><thead><tr>
        <th scope="col">{label}</th>{headings.map(h=><th scope="col" key={h} style={{padding:'5px'}}>{h}</th>)}
      </tr></thead><tbody>
        {result.parties.map(p=><tr key={p.key}><th scope="row">{p.name}{p.code?' · '+p.code:''}</th>{line(p)}</tr>)}
      </tbody><tfoot><tr><th scope="row">Total</th>{line(result.totals)}</tr></tfoot></table>
    </div>
  </details>;
}
