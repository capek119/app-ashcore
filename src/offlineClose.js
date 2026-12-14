import { moneyCents } from './customerCollections.js';
import { strictCalendarDate } from './reportingPeriod.js';

export function closeMonthRange(period,key) {
  const m=/^(\d{4})-(0[1-9]|1[0-2])$/.exec(key);
  if(!m||!strictCalendarDate(period?.start)||!strictCalendarDate(period?.end)||period.start>period.end)return null;
  const first=key+'-01', last=key+'-'+new Date(Date.UTC(Number(m[1]),Number(m[2]),0)).getUTCDate();
  const start=first>period.start?first:period.start, end=last<period.end?last:period.end;
  return start<=end?{start,end}:null;
}
export function monthlyCollectionsSummary({key,period,rows,txs,state,result,account,sign}) {
  const span=closeMonthRange(period,key);
  if(!span)return null;
  const issues=[];
  let opening=0, documents=0, settled=0;
  for(const item of rows) {
    const amt=moneyCents(item.amount)??0;
    if(!amt)continue;
    const date=strictCalendarDate(item.invoiceDate);
    if(!date) {issues.push('A document has no valid date and cannot be placed in a month.');continue;}
    if(date>span.end)continue;
    if(Number(item.paid||0))issues.push('Manual Paid values have no allocation dates. Review them before relying on this month’s tie-out.');
    if(date<period.start&&item.postingAccount)issues.push('An opening item also has a posting account.');
    if(date>=period.start&&!item.postingAccount)issues.push('A current-period schedule-only item has no verified posting in this workflow.');
    if(date<span.start)opening+=amt;else documents+=amt;
  }
  for(const [i,link] of state.byIndex) {
    const date=strictCalendarDate(txs[i]?.date);
    if(!date) {issues.push('An approved settlement has no valid date.');continue;}
    const amount=link.parts.reduce((sum,r)=>sum+r.cents,0);
    if(date<span.start)opening-=amount;else if(date<=span.end)settled+=amount;
  }
  const total=opening+documents-settled;
  let gl=null, glOpening=null, glMovement=null;
  if(result?.tb&&result?.jes) {
    glOpening=sign*result.tb.filter(row=>row.acc===account).reduce((sum,row)=>sum+(moneyCents(row.op)??0),0);
    glMovement=0;
    for(const journal of result.jes) {
      const matched=(journal.entries||[]).filter(e=>e.acc===account);
      if(!matched.length)continue;
      const date=strictCalendarDate(journal.date);
      if(!date) {issues.push('A GL movement has no valid date.');continue;}
      const value=sign*matched.reduce((sum,e)=>sum+(moneyCents(e.dr)??0)-(moneyCents(e.cr)??0),0);
      if(date<span.start)glOpening+=value;else if(date<=span.end)glMovement+=value;
    }
    gl=glOpening+glMovement;
    if(glOpening!==opening)issues.push('Opening detail does not match the GL at the start of this month.');
    if(gl!==total)issues.push('Closing detail does not match the GL at month end.');
  }else issues.push('Generate current statements before comparing with the GL.');
  return {opening,documents,settled,total,glOpening,glMovement,gl,difference:gl===null?null:total-gl,issues:[...new Set(issues)]};
}
export function normalizeCloseArchives(value) {
  if(value==null)return [];
  const checks=['opening','documents','settled','total','glOpening','glMovement','gl','difference'];
  if(!Array.isArray(value)||value.length>500||value.some(x=>!x || typeof x!=='object' ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(x.month)||!strictCalendarDate(x.start)||!strictCalendarDate(x.end)||x.end<x.start||
      typeof x.reviewedBy!=='string'||!x.reviewedBy.trim()||x.reviewedBy.length>100||
      typeof x.id!=='string'||!x.id.trim()||x.id.length>100||typeof x.reviewedAt!=='string'||!Number.isFinite(Date.parse(x.reviewedAt))||
      ['customers','suppliers'].some(side=>!x[side]||checks.some(k=>!Number.isSafeInteger(x[side][k]))||x[side].difference!==0||x[side].opening+x[side].documents-x[side].settled!==x[side].total||x[side].gl!==x[side].total||x[side].glOpening!==x[side].opening||x[side].glOpening+x[side].glMovement!==x[side].gl)))
    throw Error('Invalid offline monthly close archive.');
  return value;
}
