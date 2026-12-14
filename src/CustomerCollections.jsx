import React,{useEffect,useMemo,useState,useRef} from 'react';
import * as XLSX from 'xlsx';
import {moneyCents,parseInvoiceRows,proposeReceiptLink,customerReceiptKey,paymentNeedsOverride,partyName,partyCode} from './customerCollections.js';
import {suggestReceiptMatches} from './receiptMatching.js';
const rm=new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR'});
const signedClass=(code,accounts)=>code==='PAY_SUPPLIER'?'RECEIPT_DEBTOR':accounts.has(String(code||'').toLowerCase())?'SALES':code;
const money=c=>rm.format((c||0)/100);
const empty=()=>({id:'',amount:''});
const selectStyle={width:'100%',minWidth:0};
export default function CustomerCollections({context,state,effectiveInvoices,revenueAccounts,classify,commitInvoices,commitLinks,issues,periodKey,mode='customer'}) {
  const {invoices,transactions,links,period}=context;
  const supplier=mode==='supplier', label=supplier?'Supplier':'Customer', doc=supplier?'bill':'invoice', payment=supplier?'payment':'receipt';
  const columns=[mode+'_code',mode+'_name','invoice_number','invoice_date','due_date','amount_myr',supplier?'expense_account':'revenue_account','currency'];
  const displayTx=t=>supplier?{...t,amount:-Number(t.amount),matchCode:signedClass(classify(t),revenueAccounts)}:t;

  const [kind,setKind]=useState('current'),[draft,setDraft]=useState(null),[invoiceError,setInvoiceError]=useState('');
  const [scan,setScan]=useState(false),[chosen,setChosen]=useState(''),[parts,setParts]=useState([empty()]),[reviewedBy,setReviewedBy]=useState(''),[override,setOverride]=useState(false),[err,setErr]=useState(''),[notice,setNotice]=useState('');
  const [showMore,setShowMore]=useState(false),[search,setSearch]=useState(''),[invoiceSearch,setInvoiceSearch]=useState('');
  const fileVersion=useRef(0);
  const offers=useMemo(()=>scan?suggestReceiptMatches({invoices:supplier?effectiveInvoices.map(r=>({...r,customerName:partyName(r,mode)})):effectiveInvoices,transactions:supplier?transactions.map(displayTx):transactions,period,classify:supplier?tx=>tx.matchCode:classify}).filter(r=>!state.byIndex.has(r.bankIndex)):[],[scan,effectiveInvoices,transactions,period,classify,state,supplier,revenueAccounts,mode]);
  const bankRows=useMemo(()=>transactions.map((t,i)=>({t,i})).filter(({t,i})=>Number(t.amount)*(supplier?-1:1)>0&&!state.byIndex.has(i)),[transactions,state,supplier]);
  const receipts=bankRows.filter(({t})=>[t.description,t.reference,t.bankAccount,t.date].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const available=effectiveInvoices.filter(r=>Number(r.amount)>Number(r.paid||0));
  const docResults=available.filter(r=>[r.invoiceNo,partyName(r,mode),partyCode(r,mode)].join(' ').toLowerCase().includes(invoiceSearch.trim().toLowerCase()));
  const selectInvoiceRows=(id)=>[...docResults.slice(0,100),...available.filter(r=>String(r.id)===id&&!docResults.slice(0,100).some(i=>String(i.id)===id))];
  const chosenTx=chosen===''?null:transactions[Number(chosen)];
  const total=parts.reduce((a,v)=>a+(moneyCents(v.amount)||0),0);
  const [evidenceReference,setEvidenceReference]=useState('');
  const [verifiedScope,setVerifiedScope]=useState(null);
  const approvalScope=JSON.stringify([chosenTx,parts,parts.map(part=>available.find(row=>String(row.id)===part.id)),reviewedBy,evidenceReference,override,periodKey,chosenTx&&classify(chosenTx)]);
  useEffect(()=>setVerifiedScope(null),[approvalScope]);
  const evidenceVerified=verifiedScope===approvalScope;
  async function readInvoice(e){
    const f=e.target.files?.[0];e.target.value='';if(!f)return;
    const version=++fileVersion.current;setDraft(null);setInvoiceError('');
    try{
      if(f.size>5_000_000||!/\.(csv|xlsx)$/i.test(f.name))throw Error('Choose a .csv or .xlsx file no larger than 5 MB.');
      const wb=XLSX.read(/\.csv$/i.test(f.name)?await f.text():await f.arrayBuffer(),{type:/\.csv$/i.test(f.name)?'string':'array',raw:true,cellDates:true});
      const sheet=wb.Sheets[wb.SheetNames[0]];
      if(!sheet||Object.values(sheet).some(value=>value&&typeof value==='object'&&value.f))throw Error('Use the first worksheet with values only, not formulas.');
      const matrix=XLSX.utils.sheet_to_json(sheet,{header:1,defval:'',raw:true,blankrows:false}).map(row=>row.map(v=>v instanceof Date?v.toISOString().slice(0,10):v));
      if(fileVersion.current!==version)return;
      const parsed=parseInvoiceRows(matrix,{period,existing:invoices,kind,revenueAccounts,mode,makeId:()=>globalThis.crypto?.randomUUID?.()??'ar-'+Date.now()+'-'+Math.random().toString(36).slice(2)});
      setDraft({matrix,name:f.name,kind,periodKey, ...parsed});
    }catch(e){if(fileVersion.current===version)setInvoiceError(String(e.message));}
  }
  function saveInvoices(){
    if(!draft||draft.periodKey!==periodKey)return;
    const ids=draft.rows.map(x=>x.id);let i=0;
    const fresh=parseInvoiceRows(draft.matrix,{period,existing:invoices,kind:draft.kind,revenueAccounts,mode,makeId:()=>ids[i++]});
    if(fresh.errors.length){setDraft({...draft,...fresh});return;}
    commitInvoices(fresh.rows);setDraft(null);setNotice('Imported '+fresh.rows.length+' '+doc+'(s). Review before generating reports.');
  }
  function start(index){
    setChosen(index===''?'':String(index));setParts([empty()]);setOverride(false);setEvidenceReference('');setVerifiedScope(null);setErr('');setNotice('');
  }
  function chooseOffer(r){
    start(r.bankIndex);
    const rows=r.allocations.map(a=>{
      const hits=available.filter(x=>x.invoiceNo===a.invoiceNo);
      return {id:hits.length===1?String(hits[0].id):'',amount:(a.cents/100).toFixed(2)};
    });
    if(rows.length)setParts(rows);
  }
  function approve(){
    setErr('');setNotice('');
    try{
      const next=proposeReceiptLink({ ...context,index:chosen===''?-1:Number(chosen),parts,reviewedBy,evidenceReference,evidenceVerified,replaceSales:override,asClass:chosenTx&&classify(chosenTx)});
      commitLinks(next);start('');setNotice(label+' '+payment+' allocated. Regenerate statements to post the settlement once.');
    }catch(e){setErr(String(e.message));}
  }
  return <div className="collections-box">
    <div className="collections-heading"><div><h4>{label} {doc}s and bank {payment}s</h4><small>Import → Review → Tie out</small></div>        <label>Reviewed by<input aria-label="Reviewed by" maxLength={100} value={reviewedBy} onChange={e=>setReviewedBy(e.target.value)}/></label></div>
    <details>
      <summary>1. Import {mode} {doc}s</summary>
      <p>Import current {supplier?'credit bills':'credit sales'} or last year’s unpaid {doc}s. Use the amount still outstanding for opening items. Those entries don’t post to the P&amp;L again.</p>
      <div className="collections-grid">
        <label>Invoice data<select value={kind} onChange={e=>{fileVersion.current++;setKind(e.target.value);setDraft(null);setInvoiceError('');}}><option value="current">Current credit {doc}s</option><option value="opening">Opening unpaid {doc}s</option></select></label>
        <label>Invoice CSV or Excel<input aria-label={supplier?"Bill CSV or Excel":"Invoice CSV or Excel"} type="file" accept=".csv,.xlsx" onChange={readInvoice}/></label>
      </div>
      <p><a download={'Ashcore-'+mode+'-template.csv'} href={'data:text/csv;charset=utf-8,'+encodeURIComponent(columns.join(',')+'\n')}>Download {doc} template</a> · Posting codes: {[...revenueAccounts].join(', ')} · First Excel sheet only.</p>
      {invoiceError&&<p role="alert">{invoiceError}</p>}
      {draft&&<div role="region" aria-label={supplier?"Bill import review":"Invoice import review"}><p><b>{draft.name}</b> · {draft.rows.length} valid rows · {draft.errors.length} issues · {money(draft.rows.reduce((n,r)=>n+moneyCents(r.amount),0))}</p>
        {draft.errors.slice(0,12).map((x,i)=><p key={i} role="alert">{x}</p>)}
        {!draft.errors.length&&draft.rows.slice(0,6).map(r=><div key={r.id}>{partyName(r,mode)} · {r.invoiceNo} · {money(moneyCents(r.amount))}</div>)}
        <button className="ac-link" type="button" onClick={()=>{try{saveInvoices();}catch(e){setInvoiceError(e.message);}}} disabled={!!draft.errors.length||!draft.rows.length||draft.periodKey!==periodKey}>Confirm {doc} import</button>
      </div>}
    </details>
    <details>
      <summary>2. Review and allocate bank {payment}s</summary>
      <p>Link one bank {payment} to one or more {doc}s. The whole bank amount must be allocated. Leave advances and unknown payments for separate review.</p>
      <button className="ac-link" type="button" onClick={()=>setScan(true)}>Find {payment} matches</button>
      {scan&&<p>{offers.filter(r=>r.state==='suggested').length} suggested · {offers.filter(r=>r.state==='review').length} need review · {offers.filter(r=>r.state==='unmatched').length} unmatched</p>}
      {offers.slice(0,showMore?100:8).map((o,i)=><div className="collections-line" key={o.bankIndex}>
        <strong>{o.state==='suggested'?'Suggested':o.state==='review'?'Review':'Unmatched'} · {o.date} · {o.bank} · {money(o.amount)}</strong>
        <div>{o.narration}</div><small>{o.invoices.map(i=>[i.customer,i.invoiceNo,money(i.open)].join(' · ')).join(' / ')}</small><small>{o.reason}</small>
        <div><button type="button" className="ac-link" onClick={()=>chooseOffer(o)}>Review {payment} {i+1}</button></div>
      </div>)}
      {offers.length>8&&<button type="button" className="ac-link" onClick={()=>setShowMore(v=>!v)}>{showMore?'Show fewer':'Show up to 100'}</button>}
      <div className="collections-grid">
        <label>Search bank rows<input aria-label="Search bank rows" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <label>Bank {payment}<select aria-label={'Bank '+payment} style={selectStyle} value={chosen} onChange={e=>start(e.target.value)}><option value="">Choose a {payment}</option>
          {[...receipts.slice(0,150),...bankRows.filter(r=>String(r.i)===chosen&&!receipts.slice(0,150).some(s=>s.i===r.i))].map(({t,i})=><option key={i} value={i}>{t.date} · {t.bankAccount} · {money(Math.abs(moneyCents(t.amount)))} · {t.description}</option>)}
        </select></label>
      </div>
      {chosenTx&&<>
        <p className={total===Math.abs(moneyCents(chosenTx.amount))?"collections-totals matched":"collections-totals"}><b>Bank amount:</b> {money(Math.abs(moneyCents(chosenTx.amount)))} · <b>Allocated:</b> {money(total)} · <b>Unallocated:</b> {money(Math.abs(moneyCents(chosenTx.amount))-total)}</p>
        {paymentNeedsOverride(mode,classify(chosenTx),revenueAccounts)&&<label className="collections-check"><input type="checkbox" checked={override} onChange={e=>setOverride(e.target.checked)}/> Replace {supplier?'expense':'sales'} classification with {supplier?'payables':'receivables'} settlement</label>}
        <label>Search unpaid {doc}s<input aria-label={'Search unpaid '+doc+'s'} value={invoiceSearch} onChange={e=>setInvoiceSearch(e.target.value)} /></label>
        {parts.map((p,i)=><div className="collections-grid" key={i}>
          <label>{supplier?'Bill':'Invoice'} {i+1}<select aria-label={(supplier?'Bill ':'Invoice ')+(i+1)} value={p.id} onChange={e=>setParts(a=>a.map((x,n)=>n===i?{...x,id:e.target.value}:x))}><option value="">Choose a {doc}</option>{selectInvoiceRows(p.id).map(r=><option key={r.id} value={r.id}>{r.invoiceNo||'No reference'} · {partyName(r,mode)} · {money(moneyCents(r.amount)-moneyCents(r.paid||0))}</option>)}</select></label>
          <label>Amount {i+1} (RM)<input type="number" step="0.01" min="0.01" value={p.amount} onChange={e=>setParts(a=>a.map((x,n)=>n===i?{...x,amount:e.target.value}:x))}/></label>
          {parts.length>1&&<button type="button" className="ac-link" onClick={()=>setParts(a=>a.filter((_,n)=>n!==i))}>Remove allocation {i+1}</button>}
        </div>)}
        <button type="button" className="ac-link" disabled={parts.length>=100} onClick={()=>setParts(a=>[...a,empty()])}>Split across another {doc}</button>
        <label>Evidence reference<input aria-label="Evidence reference" maxLength={200} value={evidenceReference} onChange={e=>setEvidenceReference(e.target.value)} placeholder="Bank advice or remittance reference"/></label>
        <label className="collections-check"><input type="checkbox" checked={evidenceVerified} onChange={e=>setVerifiedScope(e.target.checked?approvalScope:null)}/> I verified the {supplier?'payee':'payer'} and amounts against supporting evidence</label>
        <button type="button" className="ac-link collections-primary" disabled={!evidenceVerified||!evidenceReference.trim()||!reviewedBy.trim()} onClick={approve}>Approve {payment} allocation</button>
      </>}
      {err&&<p role="alert">{err}</p>}
    </details>
    <details>
      <summary>3. Check {payment}s before close</summary>
      <p>{links.filter(x=>!x.voidedAt).length} approved · {links.filter(x=>x.voidedAt).length} reversed · {issues.length} issues blocking generation</p>
      {links.slice(-50).reverse().map((link)=>{
        const bank=transactions.find(tx=>customerReceiptKey(tx)===link.key);
        return <div className="collections-line" key={link.approvedAt+link.key}>
          <div>{link.voidedAt?'Reversed':'Approved'} · {bank?.date||'Missing bank row'} · {bank?.reference||'Statement receipt'} · {money(link.parts.reduce((sum,p)=>sum+p.cents,0))}</div>
          <small>Reviewed by {link.reviewedBy}{link.evidenceReference?' · Evidence: '+link.evidenceReference:''}{link.voidedBy?' · Reversed by '+link.voidedBy:''}</small>
          {!link.voidedAt&&<div><button type="button" className="ac-link" onClick={()=>{if(!reviewedBy.trim()){setNotice('Enter a name under Reviewed by before reversing.');return;}if(!confirm('Reverse this allocation? The invoice balance returns and statements must be regenerated.'))return;commitLinks(links.map(x=>x===link?{...x,voidedBy:reviewedBy.trim(),voidedAt:new Date().toISOString()}:x));setNotice('Allocation reversed. Review the bank receipt and regenerate.');}}>Reverse allocation</button></div>}
        </div>;
      })}
    </details>
    {issues.length>0&&<ul aria-label={label+' close issues'}>{issues.slice(0,15).map((x,i)=><li key={i}>{x}</li>)}</ul>}
    {notice&&<p role="status">{notice}</p>}
  </div>;
}
