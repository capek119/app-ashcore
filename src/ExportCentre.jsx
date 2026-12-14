import React, { useEffect, useRef, useState } from 'react';
import './ExportCentre.css';

export default function ExportCentre({ framework, onClose, onManage, onStatutory, onKpi, onTax, onDisclosures, onDashboardPdf, onPack }) {
  const [lang,setLang]=useState('EN');
  const ref=useRef(null);
  useEffect(()=>{
    const before=document.activeElement;
    ref.current?.focus();
    return ()=>before?.focus();
  },[]);
  const groups=[
    {key:'management',title:'Management accounts',description:'Internal financial statements, ageing and management commentary.',formats:[['print','Print / PDF'],['pptx','PowerPoint']],send:onManage},
    {key:'statutory',title:framework.statutoryCompany?'Statutory accounts':'Business accounts',description:framework.key==='MFRS'?'MFRS (IFRS-equivalent basis selected). Draft for review; compliance not verified.':framework.key==='MPERS'?'MPERS draft. This is the Malaysian private-entity framework, not full IFRS.':'Framework not confirmed or statutory company reporting does not apply. Working draft only.',formats:[['print','Print / PDF'],['xlsx','Excel'],['word','Word (.docx)'],['html','HTML']],send:onStatutory},
    {key:'kpi',title:'KPI',description:'Dashboard metrics, profit comparisons and cash-flow charts.',formats:[['print','Print / PDF'],['xlsx','Excel']],send:onKpi},
    ...(onDashboardPdf ? [{key:'dashboard',title:'Dashboard',description:'A printable snapshot of the financial dashboard, with charts and key ratios.',formats:[['print','Print / PDF']],send:(_,language)=>onDashboardPdf(language)}] : []),
    {key:'tax',title:'Tax computation',description:'Malaysian tax working paper and capital allowances. Review before using it to support filing; the app does not submit e-C or MITRS.',formats:[['print','Print / PDF'],['xlsx','Excel']],send:onTax},
    ...(onPack ? [{key:'internal',title:'Internal review pack',description:'Ten files including the editable workspace and working papers. For internal use only. This is not a reconciliation sign-off.',formats:[['zip','Download ZIP']],send:(_,language)=>onPack(language)}] : []),
  ];
  const keys=(e)=>{
    if(e.key==='Escape'){e.stopPropagation();onClose();return;}
    if(e.key==='Tab'){
      const controls=[...ref.current.closest('[role=dialog]').querySelectorAll('button:not(:disabled)')];
      if(e.shiftKey && document.activeElement===controls[0]){e.preventDefault();controls.at(-1)?.focus();}
      else if(!e.shiftKey && document.activeElement===controls.at(-1)){e.preventDefault();controls[0]?.focus();}
    }
  };
  return <div className="ec-overlay" onKeyDown={keys} onClick={e=>{if(e.currentTarget===e.target)onClose();}}>
    <section className="ec-dialog" role="dialog" aria-modal="true" aria-labelledby="ec-heading">
      <header className="ec-header">
        <div><span className="ec-eyebrow">Ashcore reports</span><h2 id="ec-heading">Export centre</h2></div>
        <button type="button" ref={ref} aria-label="Close export centre" className="ec-close" onClick={onClose}>×</button>
      </header>
      <div className="ec-language" role="group" aria-label="Report language">
        <span>Report language</span>
        { [['EN','English'],['BM','Bahasa Malaysia']].map(([id,label])=><button key={id} type="button" aria-pressed={lang===id} onClick={()=>setLang(id)}>{label}</button>)}
      </div>
      <div className="ec-grid">
        {groups.map(g=><section className={`ec-card ec-card--${g.key}`} key={g.key} aria-label={g.title}>
          <h3>{g.title}</h3><p>{g.description}</p>
          <div className="ec-actions">{g.formats.map(([id,label])=><button key={id} type="button" onClick={()=>g.send(id,lang)}>{label}</button>)}{g.key==='statutory' && onDisclosures && <button type="button" onClick={onDisclosures}>Review disclosure notes</button>}</div>
        </section>)}
      </div>
    </section>
  </div>;
}
