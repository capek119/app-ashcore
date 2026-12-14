const imported = rows => rows?.some(row => ['current', 'opening'].includes(row.importKind));
export const hasSettlementHistory = data =>
  !!(data.customerReceiptLinks?.length || data.supplierPaymentLinks?.length ||
    data.offlineCloseArchives?.length || imported(data.tradeReceivables) || imported(data.tradePayables));

export function settlementSession(data, compatibility = null) {
  const { customerReceiptLinks, supplierPaymentLinks, offlineCloseArchives, ...core } = data;
  if (compatibility) {
    // Financial continuity only. Keep the canonical file with the dated audit trail.
    return {...core, txs:compatibility.txs,
      tradeReceivables:compatibility.tradeReceivables,
      tradePayables:compatibility.tradePayables,
      rollbackNotice:'Financial backup for the earlier Ashcore version. Keep the original session for settlement approvals, reversals, ageing history and review evidence.'};
  }
  if (!hasSettlementHistory(data)) return core; // same flat format as the current live app
  return { companyType:'ASHCORE_SETTLEMENTS', format:'ashcore-reviewed-settlements-v1', workspace:data };
}
export function sessionPayload(file) {
  if ((file?.format === 'ashcore-reviewed-settlements-v1' && file.companyType === 'ASHCORE_SETTLEMENTS') ||
      (file?.format === 'ashcore-offline-collections-v1' && file.companyType === 'OFFLINE_CUSTOMER_COLLECTIONS')) {
    if (!file.workspace || Array.isArray(file.workspace) || typeof file.workspace !== 'object') throw Error('Invalid settlement workspace.');
    return file.workspace;
  }
  return file;
}
