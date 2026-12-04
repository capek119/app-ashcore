import React from 'react';
import { disclosureTopics,emptyDisclosureEntry } from './disclosureNotes.js';
import './StatutoryDisclosureEditor.css';

export default function StatutoryDisclosureEditor({scope,workspace,verified,update,open}) {
  if (!scope) return null;
  const values=workspace?.scope===scope ? workspace.entries : {};
  return <details id="statutory-disclosure-notes" className="sd-editor" open={open || undefined}>
    <summary><strong>Statutory disclosure notes</strong><span>{Object.keys(verified).length} / {disclosureTopics.length} topics with evidence</span></summary>
    <p>Amounts from the ledger flow into the draft. Add factual wording and a short reference to your supporting records for this company, period and framework. Pending or unsupported notes stay here and are not printed. Review which disclosures apply before issue; omission from the draft does not mean nil or not applicable.</p>
    {workspace?.scope && workspace.scope!==scope && <p className="sd-warning">Notes from a different entity, period or framework are not used. Enter new evidence for this draft.</p>}
    {['General','Balances','Other'].map(group=><section key={group} aria-label={group}>
      <h4>{group==='General'?'Basis and judgements':group==='Balances'?'Balances and policies':'Other disclosures and authorisation'}</h4>
      {disclosureTopics.filter(x=>x[3]===group).map(([key,title,guide,,allowsNone])=>{
        const row=values[key] || emptyDisclosureEntry();
        const active=row.status!=='pending';
        return <details className="sd-topic" key={key}>
          <summary><span>{title}</span><small>{verified[key]?'Evidence entered':active?'Needs evidence':'Pending'}</small></summary>
          <div className="sd-body">
            <p>{guide}</p>
            <label>Review status <select aria-label={title+' status'} value={row.status} onChange={e=>update(key,{status:e.target.value})}>
              <option value="pending">Not reviewed / pending</option><option value="provided">Reviewed wording</option>
              {allowsNone&&<option value="none">Explicitly assessed: none identified</option>}
              <option value="not-applicable">Not applicable, with explanation</option>
            </select></label>
            {active&&<label>Supporting reference <input maxLength={160} aria-label={title+' reference'} placeholder="e.g. Note checklist WP-06 or minute reference" value={row.reference} onChange={e=>update(key,{reference:e.target.value})}/></label>}
            {(row.status==='provided'||row.status==='not-applicable')&&<div className="sd-wording">
              <label>{row.status==='provided'?'Reviewed English wording':'Reason this does not apply'}<textarea rows={3} maxLength={6000} aria-label={title+' wording'} value={row.text} onChange={e=>update(key,{text:e.target.value})}/></label>
              <label>Bahasa Malaysia wording (optional)<textarea rows={3} maxLength={6000} aria-label={title+' BM wording'} value={row.textBm} onChange={e=>update(key,{textBm:e.target.value})}/></label>
            </div>}
          </div>
        </details>;
      })}
    </section>)}
    <p>Narrative entered here is preparer-supplied, not independently verified. Do not enter credentials or private access links in supporting references.</p>
  </details>;
}
