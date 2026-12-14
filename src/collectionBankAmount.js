// A named Amount column is signed when there are no explicit Debit/Credit
// headings. Never let default positional columns shadow that named column.
export function signedStatementAmount({cells,amountCol,explicitDebit,explicitCredit}) {
  if(amountCol<0||explicitDebit||explicitCredit||cells.length<=amountCol)return null;
  const value=String(cells[amountCol] ?? '').trim().replace(/[",\s]/g,'').replace(/^\(([^)]+)\)$/,'-$1');
  if(!/^[+-]?\d+(?:\.\d+)?$/.test(value)||!Number.isFinite(Number(value)))return null;
  const amount=Number(value);
  return { debit:Math.max(0,-amount),credit:Math.max(0,amount) };
}
