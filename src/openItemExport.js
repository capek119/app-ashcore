import {moneyCents,partyName,partyCode} from './customerCollections.js';
import {strictCalendarDate} from './reportingPeriod.js';
const money=c=>c===null?'':c/100;
export function exportOpenItems(rows,periodEnd,mode='customer'){
 const supplier=mode==='supplier';
 const headers=['GL Code','Invoice No',supplier?'Supplier Code':'Customer Code',supplier?'Supplier':'Customer','Invoice Date','Due Date','Amount (RM)','Paid (RM)','Outstanding (RM)','Status','Days Past Due','Reporting Date'];
 const asOf=strictCalendarDate(periodEnd);
 const data=rows.map(row=>{
   const a=moneyCents(row.amount),p=moneyCents(row.paid??0),o=a===null||p===null?null:a-p;
   const due=strictCalendarDate(row.dueDate);
   const age=asOf&&due&&o>0?Math.max(0,Math.floor((Date.parse(asOf)-Date.parse(due))/86400000)):'';
   const status=o===null?'Check amounts':o<0?'Credit':o===0?'Settled':p>0?'Part paid':'Open';
   return [supplier?'2600':'1600',row.invoiceNo||'',partyCode(row,mode)||'',partyName(row,mode)||'',row.invoiceDate||'',due||'',money(a),money(p),money(o),status,age,asOf||''];
 });
 const total=col=>data.some(row=>row[col]==='')?'':data.reduce((n,row)=>n+(moneyCents(row[col])||0),0)/100;
 data.push(['','','','TOTAL','','',total(6),total(7),total(8),'','',asOf||'']);
 return {headers,data};
}

// CSV has no cell types. Preserve untrusted text as text when opened in a spreadsheet.
export function csvCell(cell) {
  const str=String(cell??'');
  const safe=typeof cell==='string'&&/^(?:[\t\r\n]|\s*[=+@\-])/.test(str)?"'"+str:str;
  return /[",\r\n]/.test(safe)?'"'+safe.replace(/"/g,'""')+'"':safe;
}
