// All import formats converge on the same parsed row identity. Source filenames,
// generated references and accounting classifications are not statement identity.
export const statementRowKey = (tx) => JSON.stringify([
  String(tx.date ?? '').trim(),
  String(tx.description ?? '').trim().replace(/\s+/g, ' ').toLowerCase(),
  Number(tx.amount),
]);

export const belongsToStatement = (tx, { bankId, bankName, month }) => (
  String(tx.month ?? '').toLowerCase() === String(month ?? '').toLowerCase() &&
  (tx.statementBankId != null ? tx.statementBankId === bankId : tx.bankAccount === bankName)
);

function counts(keys) {
  const result = new Map();
  for (const key of keys) result.set(key, (result.get(key) ?? 0) + 1);
  return result;
}

/**
 * A bank/month can contain multiple disjoint batches. Reject any overlap as a
 * whole so we never guess which transactions are genuine. Multiplicity within
 * an accepted statement is retained; nothing is deduplicated at transaction level.
 */
export function planStatementImport({ transactions, statement, scope, rows, file }) {
  if (!rows.length) return { status: 'empty' };
  const keys = rows.map(statementRowKey);
  const existing = transactions.filter(tx => belongsToStatement(tx, scope));
  const current = counts(existing.map(statementRowKey));
  // Hold original identities through user edits and the Save / Load round trip.
  const original = counts(Array.isArray(statement?.importedRowKeys) ? statement.importedRowKeys : []);
  const incoming = counts(keys);
  let anyOverlap = false;
  let allCovered = true;
  for (const [key, count] of incoming) {
    const matches = Math.max(current.get(key) ?? 0, original.get(key) ?? 0);
    anyOverlap ||= matches > 0;
    allCovered &&= matches >= count;
  }
  if (anyOverlap) return { status: allCovered ? 'duplicate' : 'overlap' };
  return {
    status: 'imported',
    rows: rows.map(tx => ({ ...tx, statementBankId: scope.bankId })),
    statement: {
      uploaded: true,
      txCount: existing.length + rows.length,
      file,
      importedRowKeys: [...(Array.isArray(statement?.importedRowKeys) ? statement.importedRowKeys : []), ...keys],
    },
  };
}
