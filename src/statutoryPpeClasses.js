import { strictCalendarDate } from './reportingPeriod.js';

const cents = x => typeof x === 'number' && Number.isFinite(x) ? Math.round(x * 100) : null;
const n = x => x / 100;

// This draft can reconcile classes only when the register has just additions
// and depreciation. Disposals, impairment, revaluations, and reclassifications
// are not inferred from aggregate journal debits or credits.
export function reconcilePpeClasses(assets, period, totals) {
  if (!Array.isArray(assets) || !assets.length || !strictCalendarDate(period?.start) || !strictCalendarDate(period?.end)) return null;
  const classes = new Map();
  for (const asset of assets) {
    if (!asset.category || asset.disposed || !strictCalendarDate(asset.acquisitionDate) || asset.acquisitionDate > period.end) return null;
    const values=[asset.cost,asset.openDep,asset.currentDep,asset.closeDep].map(cents);
    if(values.some(v=>v===null || v<0))return null;
    const [cost,openingDep,dep,closeDep]=values, added=asset.acquisitionDate>=period.start;
    if(openingDep+dep!==closeDep || closeDep>cost || (added && openingDep!==0))return null;
    const v=classes.get(asset.category)||{label:asset.label||asset.category,opening:0,additions:0,openingDep:0,depreciation:0,cost:0,closeDep:0};
    v.opening+=added?0:cost;v.additions+=added?cost:0;v.openingDep+=openingDep;v.depreciation+=dep;v.cost+=cost;v.closeDep+=closeDep;
    classes.set(asset.category,v);
  }
  const rows=[...classes.values()];
  const acc=key=>rows.reduce((total,row)=>total+row[key],0);
  if (['opening','additions','openingDep','depreciation','cost','closeDep'].some(key=>acc(key)!==cents(totals[key])) || cents(totals.costCredits)!==0 || cents(totals.accDepDebits)!==0) return null;
  return rows.map(r=>({...r,opening:n(r.opening),additions:n(r.additions),openingDep:n(r.openingDep),
    depreciation:n(r.depreciation),cost:n(r.cost),closeDep:n(r.closeDep),carrying:n(r.cost-r.closeDep)}));
}
