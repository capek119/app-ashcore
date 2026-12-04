const esc = value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = value => value == null ? '—' : (value<0?'(':'')+Math.abs(value).toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2})+(value<0?')':'');
const rg = /^([0-9]+)\.\s+(.+)$/;
const noteNum = title => Number(title.match(rg)?.[1] || 0);
const officialStyle = `
@page{size:A4;margin:17mm 20mm 16mm}
*{box-sizing:border-box}
html{background:#fff;color:#141414}
body{max-width:170mm; margin:0 auto; font:11pt/1.42 "Times New Roman",Liberation Serif,serif;padding:0}
a{color:inherit}
.cover{min-height:246mm;display:flex;flex-direction:column;justify-content:center;text-align:center}
.cover-name{font-size:20pt;line-height:1.16;font-weight:bold;text-transform:uppercase;margin:0 0 5pt}
.cover-reg{font-size:10pt;margin:0}
.cover h1{font-size:17pt;text-transform:uppercase;margin:34pt 0 3pt;letter-spacing:.025em}
.cover p{margin:3pt 0}
.cover-draft,.draft{font: bold 9pt Arial,sans-serif;letter-spacing:.075em;text-transform:uppercase}
.cover-draft{margin:23pt 0 12pt!important}
.rule{border:0;border-top:.6pt solid #6c6c6c;width:38mm;margin:14pt auto}
.cover-limit{font-size:10pt;max-width:95mm;margin:6pt auto!important}
.page{break-before:page;page-break-before:always}
.doc-head{text-align:center;margin:0 0 15pt;break-inside:avoid}
.doc-head strong{font-size:12pt;text-transform:uppercase;letter-spacing:.02em}
.doc-head p{font-size:10pt;margin:2pt 0}
.doc-head h1{font-size:13pt;line-height:1.2;text-transform:uppercase;margin:12pt 0 4pt}
.doc-head .draft{font-size:8pt;font-family:Arial,sans-serif;color:#323232;margin-top:4pt}
.toc ul{list-style:none;padding:0;margin:20pt auto;max-width:145mm}
.toc li{margin:0;padding:8pt 0;border-bottom:.5pt solid #c0c0c0;break-inside:avoid}
.toc a{text-decoration:none}
.toc .roman{display:inline-block;min-width:26pt;color:#363636;margin-right:8pt}
.toc-note{max-width:145mm;margin:16pt auto;font-size:10pt}
.statement{font:10pt/1.24 "Times New Roman",Liberation Serif,serif}
.line{display:flex;align-items:flex-start;gap:0;margin:0;padding:2.05pt 0;break-inside:avoid}
.label{flex:1;min-width:0;padding-right:7pt;overflow-wrap:anywhere}
.ref{width:26pt;flex:0 0 26pt;text-align:center;font-size:9pt;color:#292929}
.fig{flex:0 0 76pt;width:76pt;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;margin-left:4pt}
.statement.has-4 .fig{flex-basis:64pt;width:64pt}
.statement.has-3 .fig{flex-basis:70pt;width:70pt}
.column-headers{font-weight:bold;padding-bottom:4pt;border-bottom:.55pt solid #535353;margin-bottom:3pt;break-after:avoid}
.column-headers .fig{white-space:normal}
.fin-heading .label{font-weight:bold;text-transform:uppercase}
.fin-heading{margin-top:7pt;break-after:avoid}
.fin-subtotal,.fin-total{font-weight:bold}
.fin-subtotal .fig,.fin-total .fig{border-top:.55pt solid #292929;padding-top:2pt}
.fin-total .fig{border-bottom:2px double #292929;padding-bottom:3pt}
.fin-total{margin-bottom:4pt}
.formal-small{font-size:9.5pt;line-height:1.42;white-space:pre-line;overflow-wrap:anywhere;margin:6pt 0}
.statement-foot{margin-top:13pt;padding-top:4pt;border-top:.5pt solid #9d9d9d}
.statement-foot p{margin:3pt 0}
.notes h2{font-size:11.5pt;line-height:1.25;margin:12pt 0 5pt;break-after:avoid;page-break-after:avoid}
.notes h3{font-size:10.5pt;margin:8pt 0 3pt;break-after:avoid}
.notes p{font-size:10.5pt;margin:4pt 0 7pt;color:#111;orphans:2;widows:2}
.notes .para-name{font-weight:bold}
.note-cluster{break-inside:auto}
.assurance{margin-top:20pt}
.assurance h2{font-size:11pt;margin:10pt 0 4pt}
@media screen{body{padding:22px max(12px,min(3vw,23px));max-width:1000px}.page{border-top:1px solid #dfdfdf;margin-top:25pt;padding-top:23pt}.cover{min-height:64vh}.statement{max-width:100%;overflow:auto}.doc-head{margin-top:4pt}.statement.has-4{min-width:390px}}
@media print{
a{text-decoration:none}
body{max-width:none}
.cover{min-height:239mm}
#statement-position .doc-head,#statement-cash .doc-head{margin-bottom:10pt}
#statement-position .line,#statement-cash .line{padding-block:1.3pt}
#statement-position .fin-heading,#statement-cash .fin-heading{margin-top:5pt}
.statement-foot{break-inside:avoid}
.statement-foot .formal-small{font-size:9pt;line-height:1.3}
}
`;
const msStyle = `/* Inline layout fallback for HTML-compatible Word. */
.line{display:block;white-space:nowrap}
.line .label{display:inline-block;width:54%;vertical-align:top;white-space:normal}
.line .ref{display:inline-block;width:6%;vertical-align:top}
.line .fig{display:inline-block;width:18%;margin-left:1%;vertical-align:top}
.statement.has-3 .line .label{width:43%}.statement.has-3 .line .fig{width:15.2%}
.statement.has-4 .line .label{width:36%}.statement.has-4 .line .fig{width:13%}
.cover{padding-top:85mm;min-height:238mm}
`;
const inlineWord = isWord => isWord ? {
  row:' style="white-space:nowrap"', label:' style="display:inline-block;vertical-align:top;white-space:normal"', ref:' style="display:inline-block;text-align:center"', figure:' style="display:inline-block;text-align:right;vertical-align:top"',
} : {row:'',label:'',ref:'',figure:''};

export function renderFormalStatutoryPack(model, kind='html') {
  const bm=model.lang==='ms', tr=(en,ms)=>bm?ms:en, word=kind==='word', wordCss=inlineWord(word);
  const reg=model.companyRegNo ? tr('Registration No. ', 'No. Pendaftaran ') + model.companyRegNo : tr('Registration number not supplied','Nombor pendaftaran tidak dibekalkan');
  const notes=new Map(model.notes.map(n=>[noteNum(n.title),n]).filter(([n])=>n));
  const noteColumn=tr('Note','Nota');
  const ar=tr('RM ','RM ');
  const msgNil=tr('A dash indicates information not supplied; nil amounts are shown as 0.00.','Tanda sengkang bermaksud maklumat tidak dibekalkan; jumlah sifar dipaparkan sebagai 0.00.');
  const relation=tr('The accompanying notes form part of these draft financial statements.','Nota yang disertakan merupakan sebahagian daripada penyata kewangan draf ini.');
  const pageHeading = (title,dateText='')=>`<header class="doc-head"><strong>${esc(model.who)}</strong><p>${esc(reg)}</p><h1>${esc(title)}</h1>${dateText?`<p>${esc(dateText)}</p>`:''}<p class="draft">${esc(model.draft)}</p></header>`;
  const paragraph=(text,cl='formal-small')=>`<p class="${cl}">${esc(text)}</p>`;
  const noteRef=n=>notes.has(n)?`<a href="#note-${n}" aria-label="${noteColumn} ${n}">${n}</a>`:'';
  const visibleRow=r=>r.kind || r.values.some(v=>v!=null);
  const relatedStatements = number => {
    if (!number) return '';
    const links = model.sections.filter(section=>section.rows.some(row=>row.note===number && visibleRow(row)));
    if (!links.length) return '';
    return `<p class="formal-small">${tr('Related statement:','Penyata berkaitan:')} ${links.map(section=>`<a href="#statement-${section.key}">${esc(section.title)}</a>`).join('; ')}.</p>`;
  };
  const primaryRow=r=>`<p class="line fin-${r.kind||'detail'}"${wordCss.row}><span class="label"${wordCss.label}>${esc(r.label)}</span><span class="ref"${wordCss.ref}>${noteRef(r.note)}</span>${r.values.map(v=>`<span class="fig"${wordCss.figure}>${r.kind==='heading'?'':esc(money(v))}</span>`).join('')}</p>`;
  const statementSections=model.sections.map(s=>{
    const dateText=s.key==='position' ? tr('As at ', 'Pada ') + (model.endDate||model.years.current)
      : tr('For the financial period ended ', 'Bagi tempoh kewangan berakhir ') + (model.endDate||model.years.current);
    const labels=s.key==='equity'?s.columns.map(c=>c+' (RM)'):[model.years.current+' · RM',model.years.prior?model.years.prior+' · RM':tr('Prior period · RM','Tempoh terdahulu · RM')];
    const columns=`<p class="line column-headers"${wordCss.row}><span class="label"${wordCss.label}></span><span class="ref"${wordCss.ref}>${noteColumn}</span>${labels.map(c=>`<span class="fig"${wordCss.figure}>${esc(c)}</span>`).join('')}</p>`;
    return `<section id="statement-${s.key}" class="page">${pageHeading(s.title,dateText)}<div class="statement has-${labels.length}" aria-label="${esc(s.title)}">${columns}${s.rows.filter(visibleRow).map(primaryRow).join('')}</div><div class="statement-foot">${[relation,...(s.footnotes||[]),msgNil].map(x=>paragraph(x)).join('')}</div></section>`;
  }).join('');
  const tocRows=[...(model.statutoryCompany?[['approval-status',tr('Company reporting and authorisation','Pelaporan dan kelulusan syarikat')]]:[]),...model.sections.map(s=>['statement-'+s.key,s.title]),['financial-notes',tr('Notes to the financial statements','Nota kepada penyata kewangan')]];
  // Narrative figures do not depend on English/translated labels. They use the same numeric rows as the statements and spreadsheet.
  const normalNarrative=row=> {
    if (!row.values.some(v=>v!=null)) return '';
    const [current,prior]=row.values;
    const name=esc(row.label);
    const c=current==null?tr('The current-period amount was not supplied.','Amaun tempoh semasa tidak dibekalkan.')
      : tr('The recorded amount for the current period was ', 'Amaun direkodkan bagi tempoh semasa ialah ') + ar + money(current) + '.';
    const p=prior==null?'':tr(' The corresponding amount was ', ' Amaun perbandingan ialah ') + ar + money(prior) + (model.years.prior?' ('+model.years.prior+')':'') + '.';
    return `<p><strong class="para-name">${name}.</strong> ${esc(c+p)}</p>`;
  };
  const ppeNarrative = n => {
    if (!n.rows?.length) return '';
    const first=n.rows[0]?.values, close=n.rows[3]?.values;
    const opening = first?.every(v=>typeof v==='number') ? tr('At the beginning of the period, gross cost was ', 'Pada awal tempoh, kos kasar ialah ') +
      ar+money(first[0])+tr(', accumulated depreciation was ', ', susut nilai terkumpul ialah ')+ar+money(Math.abs(first[1]))+
      tr(' and the carrying amount was ', ' dan amaun bawaan ialah ')+ar+money(first[2])+'.' : '';
    const ending = close?.every(v=>typeof v==='number') ? tr(' At the end of the period, the corresponding balances were ', ' Pada akhir tempoh, baki sepadan ialah ')+
      ar+money(close[0])+', '+ar+money(Math.abs(close[1]))+tr(' and ', ' dan ')+ar+money(close[2])+'.' : '';
    const [cost,acc]=[1,2].map(index=>n.rows[index]?.values);
    const movements=[cost,acc].every(set=>set?.slice(0,2).every(v=>typeof v==='number'))
      ? tr('Cost ledger movements comprised debits of ', 'Pergerakan lejar kos terdiri daripada debit sebanyak ') + ar+money(cost[0])+
        tr(' and credits of ', ' dan kredit sebanyak ')+ar+money(Math.abs(acc[0]))+
        tr('. In the accumulated depreciation ledger, debits were ', '. Dalam lejar susut nilai terkumpul, debit ialah ')+ar+money(cost[1])+
        tr(' and credits were ', ' dan kredit ialah ')+ar+money(Math.abs(acc[1]))+'.'
      : '';
    // Do not suppress a ledger tie-out exception.
    const exception=n.rows[4]?.values.some(v=>typeof v==='number'&&v!==0) ? paragraph(tr('The movement does not fully reconcile to the closing ledger; review the underlying asset register.', 'Pergerakan tidak direkonsiliasi sepenuhnya kepada lejar penutup; semak daftar aset.')) : '';
    if (!opening && !ending && !movements) return n.rows.map(row=>normalNarrative(row)).join('');
    return paragraph(opening+ending)+paragraph(movements)+exception;
  };
  const notesPage=`<section id="financial-notes" class="page notes">${pageHeading(tr('Notes to the financial statements','Nota kepada penyata kewangan'),tr('For the financial period ended ','Bagi tempoh kewangan berakhir ')+(model.endDate||model.years.current))}
    ${model.notes.map(n=>{
      const number=noteNum(n.title);
      return `<article class="note-cluster"${number?` id="note-${number}"`:''}><h2>${esc(n.title)}</h2>${number===4?ppeNarrative(n):(n.rows||[]).map(row=>normalNarrative(row)).join('')}${n.paragraphs.map(x=>paragraph(x)).join('')}${relatedStatements(number)}</article>`;
    }).join('')}</section>`;
  return `<!doctype html><html lang="${esc(model.lang)}"${word?' xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"':''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(model.who+' · '+model.title)}</title><style>${officialStyle}${word?msStyle:''}</style></head><body>
  <section class="cover"><p class="cover-name">${esc(model.who)}</p><p class="cover-reg">${esc(reg)}</p><h1>${esc(model.title)}</h1><p>${esc(tr('For the financial period ended ','Bagi tempoh kewangan berakhir ')+(model.endDate||model.years.current))}</p><hr class="rule"><p>${esc(model.basisLabel)}</p><p class="cover-draft">${esc(model.draft)}</p><p class="cover-limit">${esc(tr('Prepared for review from the accounting records and supporting information supplied.','Disediakan untuk semakan daripada rekod perakaunan dan maklumat sokongan yang dibekalkan.'))}</p></section>
  <section class="page toc" id="contents">${pageHeading(tr('Contents','Kandungan'))}<ul>${tocRows.map(([href,label],i)=>`<li><a href="#${href}"><span class="roman">${['I','II','III','IV','V','VI'][i]||''}</span>${esc(label)}</a></li>`).join('')}</ul><p class="toc-note">${esc(tr('The note numbers alongside statement amounts link to the relevant supporting paragraphs.','Nombor nota di sebelah amaun penyata dipautkan kepada perenggan sokongan yang berkaitan.'))}</p></section>
  ${model.statutoryCompany?`<section class="page assurance" id="approval-status">${pageHeading(tr('Company reporting and authorisation','Pelaporan dan kelulusan syarikat'))}
    <h2>${esc(tr('Directors’ report and statement by directors','Laporan pengarah dan penyata pengarah'))}</h2>
    ${paragraph(tr('Attach the company-specific directors’ report and the statement approved and signed as required by the Companies Act 2016. No Board resolution, signatures or approval date are represented by this draft.','Lampirkan laporan khusus syarikat dan penyata pengarah yang diluluskan dan ditandatangani seperti yang diperlukan oleh Akta Syarikat 2016. Draf ini tidak mewakili resolusi, tandatangan atau tarikh kelulusan lembaga.'))}
    <h2>${esc(tr('Statutory declaration and audit status','Akuan berkanun dan status audit'))}</h2>
    ${paragraph(tr('Obtain the statutory declaration and attach the auditor’s report or the applicable audit-exemption documentation after review. No declaration, auditor’s opinion or audit exemption is asserted here.','Dapatkan akuan berkanun dan lampirkan laporan juruaudit atau dokumen pengecualian audit yang terpakai selepas semakan. Tiada perakuan, pendapat juruaudit atau pengecualian audit dinyatakan di sini.'))}
    <p><a href="#note-1">${esc(tr('See Note 1: Basis and approval status','Lihat Nota 1: Asas dan status kelulusan'))}</a></p></section>`:''}
  ${statementSections}${notesPage}</body></html>`;
}
