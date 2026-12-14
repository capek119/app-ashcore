import React,{useState} from 'react';
import {closeMonthRange,monthlyCollectionsSummary} from './offlineClose.js';

const money=new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR'});
const fmt=c=>c===null?'Not generated':money.format(c/100);
export default function OfflineMonthlyClose({months,period,ar,ap,arState,apState,txs,result,issues,ready,banks,bankStatements,archives,onArchive}) {
  const [selected,setSelected]=useState(''), [reviewer,setReviewer]=useState(''), [attested,setAttested]=useState(''), [note,setNote]=useState('');
  const month=months.some(m=>m.key===selected)?selected:months[0]?.key;
  const span=closeMonthRange(period,month);
  const r=monthlyCollectionsSummary({key:month,period,rows:ar,txs,state:arState,result,account:'trade_receivables',sign:1});
  const p=monthlyCollectionsSummary({key:month,period,rows:ap,txs,state:apState,result,account:'trade_payables',sign:-1});
  if(!span||!r||!p)return null;
  const suffix=months.find(m=>m.key===month)?.name;
  const missing=banks.filter(b=>!bankStatements[b.id]?.[suffix]?.uploaded).map(b=>b.name);
  const attestationKey = JSON.stringify([span.start, span.end, reviewer.trim(), r, p, missing, result?.tb, arState.byIndex.size, apState.byIndex.size]);
  const checked=attested===attestationKey;
  const canArchive=checked&&!!reviewer.trim()&&ready&&!missing.length&&!issues.length&&!r.issues.length&&!p.issues.length&&archives.length<500;
  function archive(){
    if(!canArchive)return;
    const {issues:_r,...customers}=r,{issues:_p,...suppliers}=p;
    const id=globalThis.crypto?.randomUUID?.()||String(Date.now())+'-'+Math.random();
    onArchive({id,month,...span,reviewedBy:reviewer.trim(),reviewedAt:new Date().toISOString(),customers,suppliers});
    setAttested('');setNote('Month-end customer and supplier balances archived. Save the workspace to keep this review.');
  }
  return <details className="collections-box" aria-label="Monthly close review">
    <summary>Monthly close review · Customers and Suppliers</summary>
    <p>Compare dated invoice and payment movements with the GL. This archives the reviewed balances, not a period lock or a bank reconciliation.</p>
    <label>Close month<select aria-label="Close month" value={month} onChange={e=>{setSelected(e.target.value);setAttested('');setNote('');}}>{months.map(m=><option key={m.key} value={m.key}>{m.label}</option>)}</select></label>
    <div className="collections-grid">
      {[[r,'Customers'],[p,'Suppliers']].map(([x,label])=><section key={label} aria-label={label+' monthly close'}>
        <h4>{label}</h4>
        {[['Opening detail',x.opening],['New documents',x.documents],['Settlements',x.settled],['Closing detail',x.total],['GL closing',x.gl],['Difference',x.difference]].map(([name,value])=><div key={name} className="collections-line"><b>{name}:</b> {fmt(value)}</div>)}
        {x.issues.map(issue=><p key={issue} role="alert">{issue}</p>)}
      </section>)}
    </div>
    {missing.length>0&&<p role="status">No statement upload recorded for {missing.join(', ')} in this month. Upload the missing bank statements before archiving.</p>}
    {!ready&&<p>Reports are stale or have exceptions. Review them before archiving.</p>}
    <label>Close reviewer<input aria-label="Close reviewer" value={reviewer} maxLength={100} onChange={e=>setReviewer(e.target.value)}/></label>
    <label className="collections-check"><input type="checkbox" checked={checked} onChange={e=>setAttested(e.target.checked?attestationKey:'')}/> I reviewed bank coverage, invoice allocations and both GL tie-outs for this month.</label>
    <button type="button" className="ac-link" disabled={!canArchive} onClick={archive}>Archive reviewed month</button>
    {note&&<p role="status">{note}</p>}
    {archives.length>0&&<section aria-label="Archived month reviews"><h4>Archived reviews · historical only</h4><p>These are dated snapshots and do not sign off the current balances.</p>{archives.slice(-12).reverse().map(a=><p key={a.id}>{a.month} · {a.reviewedBy} · Customers {fmt(a.customers.total)} · Suppliers {fmt(a.suppliers.total)} · {a.reviewedAt.slice(0,10)}</p>)}</section>}
  </details>;
}
