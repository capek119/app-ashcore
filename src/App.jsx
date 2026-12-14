import { compileReviewPack } from './internalReviewPack.js';
import RegisterAgeing from './RegisterAgeing.jsx';
import { hasSettlementHistory, settlementSession, sessionPayload } from './settlementSession.js';
import {exportOpenItems,csvCell} from './openItemExport.js';
import OfflineMonthlyClose from './OfflineMonthlyClose.jsx';
import {normalizeCloseArchives} from './offlineClose.js';
import CustomerCollections from './CustomerCollections.jsx';
import { retireAutomaticReceiptLinks, validateReceiptLinks, moneyCents } from './customerCollections.js';
import { suggestReceiptMatches } from './receiptMatching.js';
import { signedStatementAmount } from './collectionBankAmount.js';
import './customerCollections.css';
import { cashBookSchedule } from './cashBookSchedule.js';
import { blankPriorPeriod, checkPriorPeriod, priorPeriodScope } from './statutoryLayout.js';
import React, { useState, useRef } from 'react';
import * as XLSX from 'xlsx';
import { buildTaxWorkingPaper, renderTaxWorkingPaperHtml, taxWorkingPaperWorkbookRows } from './taxWorkingPaper.js';
import ManagementPlanning from './ManagementPlanning.jsx';
import FinancialDashboard from './FinancialDashboard.jsx';
import { renderDashboardExportHtml } from './dashboardExport.js';
import ExportCentre from './ExportCentre.jsx';
import StatutoryDisclosureEditor from './StatutoryDisclosureEditor.jsx';
import { disclosureScope, emptyDisclosureEntry, verifiedDisclosureEntries } from './disclosureNotes.js';
import { kpiReportData, kpiWorkbookRows, renderKpiReport } from './kpiExport.js';
import { annualActualCheck, cashOutlook, growthFromPositiveBase, moneyValue, monthlyComparison } from './managementPlanning.js';
import { RESIDENT_RATE_TABLE, verifiedResidentYear, residentTax, smeEligibility, nonNegative, depreciationAddBack, splitAllowance, personalRebates } from './taxControls.js';

const fmtR = v => v == null || !Number.isFinite(Number(v)) ? 'N/A' : Number(v).toFixed(2);
const EMPTY_SME_REVIEW = { confirmed: false, incorporatedResident: false, groupCleared: false, foreignOwnership: '', assessmentYear: '' };

import { getCaBasisPeriod, nonnegativeNumber, summariseCapitalAllowance } from './capitalAllowance.js';
import { belongsToStatement, planStatementImport } from './bankImport.js';
import { ledgerCode, chartLabelMap, closingTrialBalance, priorOpeningBalances, sameOpeningBalances, clearSettlementHint, namedBankKey } from './ledgerAccounts.js';
import { cashTransferCandidates, isPettyCashVoucher, matchCashTransfers, matchedCashTransferJournal } from './cashTransfers.js';
import { calculateOpenItemAgeing } from './reportControls.js';
import './priorFinancialStatements.css';
import { buildStatutoryDraft, newPriorCashDraft, priorFinancialEvidence, renderStatutoryDraftHtml, statutoryDraftFramework, statutoryDraftWorkbookRows, verifyPriorCashFlow } from './statutoryDraft.js';

import { documentPostings, inventoryPosting, controlDifferences, pair, moneyRound } from './accrualPostings.js';
import { excelBankSheetToCsv, findOutOfPeriodTransactions, getReportingPeriod, parseBankPostedDate, reportingPeriodMonths } from './reportingPeriod.js';
import { newWorkspaceId, normalizeWorkspace, SESSION_VERSION, snapshotMatchesWorkspace } from './sessionWorkspace.js';

// ============================================
// Management Account Automation — MAA V1.0
// Formerly: FS Automation V10.3
//
// Built on top of FS Automation V10.3 with the following QA fixes applied:
// MAA FIX-1: gstSst excluded from bs.totCL causing BS imbalance when SST payable.
//             Fix: added (bs.gstSst || 0) to totCL formula.
// MAA FIX-2: DIRECT_COSTS and SERVICE_REVENUE were not in FSEngine.rules,
//             causing manual classifications to route to suspense and details[]
//             to always be 0. Fix: added both as first-class FS_STRUCTURE entries.
// MAA FIX-3: cf.taxPaid was hardcoded to 0, overstating CF Operating Activities
//             by the amount of tax actually paid during the year.
//             Fix: derived from tax_payable DR movements in TB.
// MAA FIX-4: 'director loan' keyword mapped to CAPITAL (equity) instead of
//             Directors Account (current liability). Fix: moved keyword to
//             OTHER_PAYABLES classification.
// MAA FIX-5: COMPANY_TYPES.ENTERPRISE.calcTax top bracket was 28% up to Infinity.
//             YA2023 adds a 30% tier for income >RM2,000,000.
//             Fix: split into 28% (400k-2M) and 30% (>2M) tiers.
// MAA FIX-6: cf.ppeDisposals hardcoded to 0. Fix: derived from ppeRegister disposed
//             assets with disposal proceeds in the current financial year.
// MAA FIX-7: cf.drawingsWithdrawals hardcoded to 0. Fix: derived from drawings
//             account DR movements in TB. Financing Activities now correctly shows
//             owner drawings as a cash outflow.
// ============================================
const APP_VERSION = 'ashcore V1.2 RC';

// Company Types Configuration
// V10: Updated Malaysian corporate tax rates (YA2023 onwards)
// SME Qualifying Criteria: Paid-up capital ≤ RM2.5M AND Gross income ≤ RM50M
const COMPANY_TYPES = {
  SDN_BHD: { 
    name: 'Sdn Bhd (Private Limited)', 
    standard: 'MPERS', 
    fullStandard: 'Malaysian Private Entities Reporting Standard',
    // V10: Corrected SME tax rates (YA2023 onwards)
    taxInfo: '15% (≤RM150k) / 17% (next RM450k) / 24% (>RM600k)',
    taxInfoNonSME: '24% Flat Rate',
    // V10: SME qualifying tax calculation (3-tier)
    calcTax: (profit, isSME = true) => {
      if (profit <= 0) return 0;
      
      // Non-SME: Flat 24%
      if (!isSME) {
        return Math.round(profit * 0.24);
      }
      
      // SME Tax Tiers (YA2023 onwards):
      // Tier 1: First RM150,000 @ 15%
      // Tier 2: Next RM450,000 (RM150,001 to RM600,000) @ 17%
      // Tier 3: Remainder (>RM600,000) @ 24%
      let tax = 0;
      
      if (profit <= 150000) {
        tax = profit * 0.15;
      } else if (profit <= 600000) {
        tax = (150000 * 0.15) + ((profit - 150000) * 0.17);
      } else {
        tax = (150000 * 0.15) + (450000 * 0.17) + ((profit - 600000) * 0.24);
      }
      
      return Math.round(tax);
    },
    // V10: Tax breakdown for display
    getTaxBreakdown: (profit, isSME = true) => {
      if (profit <= 0) return { tier1: 0, tier2: 0, tier3: 0, total: 0 };
      
      if (!isSME) {
        return { tier1: 0, tier2: 0, tier3: Math.round(profit * 0.24), total: Math.round(profit * 0.24), flat: true };
      }
      
      let tier1 = 0, tier2 = 0, tier3 = 0;
      
      if (profit <= 150000) {
        tier1 = Math.round(profit * 0.15);
      } else if (profit <= 600000) {
        tier1 = Math.round(150000 * 0.15);
        tier2 = Math.round((profit - 150000) * 0.17);
      } else {
        tier1 = Math.round(150000 * 0.15);
        tier2 = Math.round(450000 * 0.17);
        tier3 = Math.round((profit - 600000) * 0.24);
      }
      
      return { tier1, tier2, tier3, total: tier1 + tier2 + tier3, flat: false };
    }
  },
  ENTERPRISE: { 
    name: 'Enterprise (Sole Prop/Partnership)', 
    standard: '',
    fullStandard: 'Business accounts (not company statutory accounts)',
    // MAA FIX-5: Added 30% tier for income >RM2,000,000 (YA2023)
    taxInfo: 'Personal Tax Rates (0-30%)',
    calcTax: profit => residentTax(profit).grossTax
  },
  BERHAD: { 
    name: 'Berhad (Public Listed)', 
    standard: 'MFRS', 
    fullStandard: 'Malaysian Financial Reporting Standards (IFRS)',
    taxInfo: '24% Flat Rate',
    calcTax: (profit) => profit <= 0 ? 0 : Math.round(profit * 0.24)
  }
};

// Financial Statements Engine
// ============================================
// CHART OF ACCOUNTS (COA) WITH GL CODES
// Standard Malaysian SME Chart of Accounts
// ============================================
const CHART_OF_ACCOUNTS = {
  // NON-CURRENT ASSETS (1000-1499)
  '1000': { name: 'Property, Plant & Equipment', type: 'nca', fsId: 'PPE' },
  '1010': { name: 'Land & Buildings', type: 'nca', fsId: 'PPE', subAccount: true },
  '1020': { name: 'Plant & Machinery', type: 'nca', fsId: 'PPE', subAccount: true },
  '1030': { name: 'Motor Vehicles', type: 'nca', fsId: 'PPE', subAccount: true },
  '1040': { name: 'Office Equipment', type: 'nca', fsId: 'PPE', subAccount: true },
  '1050': { name: 'Computer Equipment', type: 'nca', fsId: 'PPE', subAccount: true },
  '1060': { name: 'Furniture & Fittings', type: 'nca', fsId: 'PPE', subAccount: true },
  '1070': { name: 'Renovation', type: 'nca', fsId: 'PPE', subAccount: true },
  '1100': { name: 'Accumulated Depreciation', type: 'nca_contra', fsId: 'ACC_DEP' },
  '1110': { name: 'Acc Dep - Land & Buildings', type: 'nca_contra', fsId: 'ACC_DEP', subAccount: true },
  '1120': { name: 'Acc Dep - Plant & Machinery', type: 'nca_contra', fsId: 'ACC_DEP', subAccount: true },
  '1130': { name: 'Acc Dep - Motor Vehicles', type: 'nca_contra', fsId: 'ACC_DEP', subAccount: true },
  '1140': { name: 'Acc Dep - Office Equipment', type: 'nca_contra', fsId: 'ACC_DEP', subAccount: true },
  '1150': { name: 'Acc Dep - Computer Equipment', type: 'nca_contra', fsId: 'ACC_DEP', subAccount: true },
  '1160': { name: 'Acc Dep - Furniture & Fittings', type: 'nca_contra', fsId: 'ACC_DEP', subAccount: true },
  '1170': { name: 'Acc Dep - Renovation', type: 'nca_contra', fsId: 'ACC_DEP', subAccount: true },
  '1200': { name: 'Intangible Assets', type: 'nca', fsId: 'INTANGIBLES' },
  '1300': { name: 'Investments', type: 'nca', fsId: 'INVESTMENTS' },
  
  // CURRENT ASSETS (1500-1999)
  '1500': { name: 'Inventory', type: 'ca', fsId: 'INVENTORY' },
  '1510': { name: 'Raw Materials', type: 'ca', fsId: 'INVENTORY', subAccount: true },
  '1520': { name: 'Work in Progress', type: 'ca', fsId: 'INVENTORY', subAccount: true },
  '1530': { name: 'Finished Goods', type: 'ca', fsId: 'INVENTORY', subAccount: true },
  '1600': { name: 'Trade Receivables', type: 'ca', fsId: 'TRADE_RECEIVABLES' },
  '1610': { name: 'Trade Debtors Control', type: 'ca', fsId: 'TRADE_RECEIVABLES', subAccount: true },
  '1620': { name: 'Allowance for Doubtful Debts', type: 'ca_contra', fsId: 'TRADE_RECEIVABLES', subAccount: true },
  '1700': { name: 'Other Receivables', type: 'ca', fsId: 'OTHER_RECEIVABLES' },
  '1710': { name: 'Deposits', type: 'ca', fsId: 'OTHER_RECEIVABLES', subAccount: true },
  '1720': { name: 'Prepayments', type: 'ca', fsId: 'OTHER_RECEIVABLES', subAccount: true },
  '1730': { name: 'GST Input Tax', type: 'ca', fsId: 'OTHER_RECEIVABLES', subAccount: true },
  '1740': { name: 'Staff Advances', type: 'ca', fsId: 'OTHER_RECEIVABLES', subAccount: true },
  '1800': { name: 'Tax Prepaid', type: 'ca', fsId: 'TAX_PREPAID' },
  '1900': { name: 'Cash & Bank', type: 'ca', fsId: 'CASH_BANK' },
  '1910': { name: 'Cash in Hand', type: 'ca', fsId: 'CASH_BANK', subAccount: true },
  '1920': { name: 'Bank - Current Account', type: 'ca', fsId: 'CASH_BANK', subAccount: true },
  '1930': { name: 'Bank - Savings Account', type: 'ca', fsId: 'CASH_BANK', subAccount: true },
  '1940': { name: 'Fixed Deposits', type: 'ca', fsId: 'CASH_BANK', subAccount: true },
  
  // NON-CURRENT LIABILITIES (2000-2499)
  '2000': { name: 'Long Term Borrowings', type: 'ncl', fsId: 'LONG_TERM_LOAN' },
  '2010': { name: 'Term Loan', type: 'ncl', fsId: 'LONG_TERM_LOAN', subAccount: true },
  '2020': { name: 'Hire Purchase', type: 'ncl', fsId: 'LONG_TERM_LOAN', subAccount: true },
  '2100': { name: 'Deferred Tax Liability', type: 'ncl', fsId: 'DEFERRED_TAX' },
  
  // CURRENT LIABILITIES (2500-2999)
  '2500': { name: 'Short Term Borrowings', type: 'cl', fsId: 'SHORT_TERM_LOAN' },
  '2510': { name: 'Bank Overdraft', type: 'cl', fsId: 'SHORT_TERM_LOAN', subAccount: true },
  '2520': { name: 'Short Term Loan', type: 'cl', fsId: 'SHORT_TERM_LOAN', subAccount: true },
  '2600': { name: 'Trade Payables', type: 'cl', fsId: 'TRADE_PAYABLES' },
  '2610': { name: 'Trade Creditors Control', type: 'cl', fsId: 'TRADE_PAYABLES', subAccount: true },
  '2700': { name: 'Other Payables', type: 'cl', fsId: 'OTHER_PAYABLES' },
  '2710': { name: 'Accrued Expenses', type: 'cl', fsId: 'OTHER_PAYABLES', subAccount: true },
  '2720': { name: 'GST Output Tax', type: 'cl', fsId: 'OTHER_PAYABLES', subAccount: true },
  '2730': { name: 'Deposits Received', type: 'cl', fsId: 'OTHER_PAYABLES', subAccount: true },
  '2800': { name: 'Tax Payable', type: 'cl', fsId: 'TAX_PAYABLE' },
  '2810': { name: 'Income Tax Payable', type: 'cl', fsId: 'TAX_PAYABLE', subAccount: true },
  '2820': { name: 'GST/SST Payable', type: 'cl', fsId: 'GST_SST_PAYABLE', subAccount: true },
  '2900': { name: 'Directors Account', type: 'cl', fsId: 'OTHER_PAYABLES' },
  
  // EQUITY (3000-3999)
  '3000': { name: 'Share Capital', type: 'equity', fsId: 'SHARE_CAPITAL' },
  '3010': { name: 'Ordinary Shares', type: 'equity', fsId: 'SHARE_CAPITAL', subAccount: true },
  '3020': { name: 'Preference Shares', type: 'equity', fsId: 'SHARE_CAPITAL', subAccount: true },
  '3100': { name: 'Retained Profits', type: 'equity', fsId: 'RETAINED_PROFITS' },
  '3200': { name: 'Reserves', type: 'equity', fsId: 'RESERVES' },
  '3900': { name: 'Drawings', type: 'equity_contra', fsId: 'DRAWINGS' },
  
  // REVENUE (4000-4999)
  '4000': { name: 'Sales Revenue', type: 'revenue', fsId: 'SALES' },
  '4010': { name: 'Sales - Products', type: 'revenue', fsId: 'SALES', subAccount: true },
  '4020': { name: 'Sales - Services', type: 'revenue', fsId: 'SERVICE_REVENUE', subAccount: true },
  '4100': { name: 'Other Income', type: 'other_income', fsId: 'OTHER_INCOME' },
  '4110': { name: 'Interest Income', type: 'other_income', fsId: 'INTEREST_INC', subAccount: true },
  '4120': { name: 'Dividend Income', type: 'other_income', fsId: 'DIVIDEND_INC', subAccount: true },
  '4130': { name: 'Rental Income', type: 'other_income', fsId: 'RENTAL_INC', subAccount: true },
  '4140': { name: 'Gain on Disposal', type: 'other_income', fsId: 'OTHER_INCOME', subAccount: true },
  '4150': { name: 'Forex Gain', type: 'other_income', fsId: 'OTHER_INCOME', subAccount: true },
  
  // COST OF SALES (5000-5999)
  '5000': { name: 'Cost of Sales', type: 'cogs', fsId: 'PURCHASE' },
  '5010': { name: 'Purchases', type: 'cogs', fsId: 'PURCHASE', subAccount: true },
  '5020': { name: 'Direct Labour', type: 'cogs', fsId: 'DIRECT_COSTS', subAccount: true },
  '5030': { name: 'Freight In', type: 'cogs', fsId: 'FREIGHT_IN', subAccount: true },
  '5040': { name: 'Import Duties', type: 'cogs', fsId: 'DIRECT_COSTS', subAccount: true },
  '5050': { name: 'Subcontractor Costs', type: 'cogs', fsId: 'DIRECT_COSTS', subAccount: true },
  
  // OPERATING EXPENSES (6000-6999)
  '6000': { name: 'Staff Costs', type: 'expense', fsId: 'SALARY', group: 'Staff' },
  '6010': { name: 'Salaries & Wages', type: 'expense', fsId: 'SALARY', subAccount: true, group: 'Staff' },
  '6020': { name: 'EPF - Employer', type: 'expense', fsId: 'EPF', subAccount: true, group: 'Staff' },
  '6030': { name: 'SOCSO - Employer', type: 'expense', fsId: 'SOCSO', subAccount: true, group: 'Staff' },
  '6040': { name: 'EIS - Employer', type: 'expense', fsId: 'SOCSO', subAccount: true, group: 'Staff' },
  '6050': { name: 'HRDF Levy', type: 'expense', fsId: 'HRDF', subAccount: true, group: 'Staff' },
  '6060': { name: 'Staff Benefits', type: 'expense', fsId: 'SALARY', subAccount: true, group: 'Staff' },
  '6100': { name: 'Rental Expenses', type: 'expense', fsId: 'RENT', group: 'Premises' },
  '6110': { name: 'Office Rental', type: 'expense', fsId: 'RENT', subAccount: true, group: 'Premises' },
  '6120': { name: 'Warehouse Rental', type: 'expense', fsId: 'RENT', subAccount: true, group: 'Premises' },
  '6200': { name: 'Utilities', type: 'expense', fsId: 'UTILITIES', group: 'Premises' },
  '6210': { name: 'Electricity', type: 'expense', fsId: 'UTILITIES', subAccount: true, group: 'Premises' },
  '6220': { name: 'Water', type: 'expense', fsId: 'UTILITIES', subAccount: true, group: 'Premises' },
  '6230': { name: 'Gas', type: 'expense', fsId: 'UTILITIES', subAccount: true, group: 'Premises' },
  '6300': { name: 'Telephone & Internet', type: 'expense', fsId: 'TELEPHONE', group: 'Premises' },
  '6400': { name: 'Marketing & Advertising', type: 'expense', fsId: 'ADVERTISING', group: 'Marketing' },
  '6410': { name: 'Advertising', type: 'expense', fsId: 'ADVERTISING', subAccount: true, group: 'Marketing' },
  '6420': { name: 'Digital Marketing', type: 'expense', fsId: 'ADVERTISING', subAccount: true, group: 'Marketing' },
  '6500': { name: 'Entertainment', type: 'expense', fsId: 'ENTERTAINMENT', group: 'Marketing' },
  '6600': { name: 'Travelling', type: 'expense', fsId: 'TRAVEL', group: 'Marketing' },
  '6610': { name: 'Local Travel', type: 'expense', fsId: 'TRAVEL', subAccount: true, group: 'Marketing' },
  '6620': { name: 'Overseas Travel', type: 'expense', fsId: 'TRAVEL', subAccount: true, group: 'Marketing' },
  '6700': { name: 'Professional Fees', type: 'expense', fsId: 'PROFESSIONAL_FEE', group: 'Professional' },
  // V10: Separate AUDIT_FEE for proper disclosure
  '6710': { name: 'Audit Fee', type: 'expense', fsId: 'AUDIT_FEE', group: 'Professional' },
  '6720': { name: 'Accounting Fee', type: 'expense', fsId: 'PROFESSIONAL_FEE', subAccount: true, group: 'Professional' },
  '6730': { name: 'Legal Fee', type: 'expense', fsId: 'PROFESSIONAL_FEE', subAccount: true, group: 'Professional' },
  '6740': { name: 'Secretarial Fee', type: 'expense', fsId: 'PROFESSIONAL_FEE', subAccount: true, group: 'Professional' },
  '6750': { name: 'Tax Agent Fee', type: 'expense', fsId: 'PROFESSIONAL_FEE', subAccount: true, group: 'Professional' },
  // V10: DIRECTOR_FEE for Sdn Bhd director remuneration
  '6760': { name: 'Director Fee', type: 'expense', fsId: 'DIRECTOR_FEE', group: 'Staff' },
  '6800': { name: 'License & Subscriptions', type: 'expense', fsId: 'LICENSE_FEE', group: 'Professional' },
  '6900': { name: 'Insurance', type: 'expense', fsId: 'INSURANCE', group: 'Professional' },
  '7000': { name: 'Office Supplies', type: 'expense', fsId: 'OFFICE_SUPPLIES', group: 'Office' },
  '7100': { name: 'Repairs & Maintenance', type: 'expense', fsId: 'REPAIR_MAINTENANCE', group: 'Office' },
  '7200': { name: 'Cleaning & Upkeep', type: 'expense', fsId: 'CLEANING', group: 'Office' },
  '7300': { name: 'Depreciation', type: 'expense', fsId: 'DEPRECIATION', group: 'Other' },
  '7310': { name: 'Depreciation - Buildings', type: 'expense', fsId: 'DEPRECIATION', subAccount: true, group: 'Other' },
  '7320': { name: 'Depreciation - Plant & Machinery', type: 'expense', fsId: 'DEPRECIATION', subAccount: true, group: 'Other' },
  '7330': { name: 'Depreciation - Motor Vehicles', type: 'expense', fsId: 'DEPRECIATION', subAccount: true, group: 'Other' },
  '7340': { name: 'Depreciation - Office Equipment', type: 'expense', fsId: 'DEPRECIATION', subAccount: true, group: 'Other' },
  '7350': { name: 'Depreciation - Computer Equipment', type: 'expense', fsId: 'DEPRECIATION', subAccount: true, group: 'Other' },
  '7400': { name: 'Bad Debts', type: 'expense', fsId: 'BAD_DEBT', group: 'Other' },
  '7500': { name: 'Other Expenses', type: 'other_expense', fsId: 'OTHER_EXPENSE' },
  '7510': { name: 'Forex Loss', type: 'other_expense', fsId: 'FOREX_LOSS', subAccount: true },
  '7520': { name: 'Loss on Disposal', type: 'other_expense', fsId: 'OTHER_EXPENSE', subAccount: true },
  
  // FINANCE COSTS (8000-8999)
  '8000': { name: 'Bank Charges', type: 'finance', fsId: 'BANK_CHARGES' },
  '8100': { name: 'Interest Expense', type: 'finance', fsId: 'INTEREST_EXP' },
  '8110': { name: 'Interest on Term Loan', type: 'finance', fsId: 'INTEREST_EXP', subAccount: true },
  '8120': { name: 'Interest on Hire Purchase', type: 'finance', fsId: 'INTEREST_EXP', subAccount: true },
  '8130': { name: 'Interest on Overdraft', type: 'finance', fsId: 'INTEREST_EXP', subAccount: true },
  
  // TAX (9000-9999)
  '9000': { name: 'Income Tax Expense', type: 'tax', fsId: 'TAX_EXPENSE' },
  '9100': { name: 'Deferred Tax Expense', type: 'tax', fsId: 'TAX_EXPENSE', subAccount: true },
  '9989': { name: 'Transfer Clearing (review)', type: 'review', fsId: 'TRANSFER_SUSPENSE' },
  '9998': { name: 'Unclassified Suspense (review)', type: 'review', fsId: 'SUSPENSE' },
};


// Helper function to get account name from GL code
const getAccountName = (glCode) => {
  return CHART_OF_ACCOUNTS[glCode]?.name || 'Unknown Account';
};

// Helper function to get all sub-accounts for a parent GL code
const getSubAccounts = (parentGLCode) => {
  const parentFsId = CHART_OF_ACCOUNTS[parentGLCode]?.fsId;
  if (!parentFsId) return [];
  return Object.entries(CHART_OF_ACCOUNTS)
    .filter(([code, acc]) => acc.fsId === parentFsId && acc.subAccount && code.startsWith(parentGLCode.substring(0, 2)))
    .map(([code, acc]) => ({ code, ...acc }));
};

// ============================================
// UNIFIED FS STRUCTURE & CLASSIFICATIONS
// This defines both the classification codes AND the FS line items
// ============================================
const FS_STRUCTURE = {
  // INCOME STATEMENT
  income: {
    revenue: [
      // UAT FIX: Removed 'proceed' — matches 'proceeds' in loan/disposal descriptions, overstates revenue
      { id: 'SALES', label: 'Sales Revenue', glCode: '4000', kw: ['sales', 'revenue', 'collection', 'payment received', 'customer payment', 'inward', 'receipt'] },
      // MAA FIX-2: SERVICE_REVENUE now a first-class rule so manual classification routes correctly
      // UAT FIX: 'service fee' safe to use again now that BANK_CHARGES rule is built with higher
      //          priority (finance_costs processed FIRST in FSEngine.rules).
      //          'bank charges service fee annual' → BANK_CHARGES wins via 'bank charge' before 'service fee'.
      { id: 'SERVICE_REVENUE', label: 'Service Revenue', glCode: '4020', kw: ['service fee', 'professional service', 'consulting fee', 'rendering of service', 'service income', 'retainer fee', 'management fee', 'professional fee invoice', 'service rendered'] },
    ],
    cost_of_sales: [
      { id: 'PURCHASE', label: 'Purchases', glCode: '5010', kw: ['purchase', 'inventory', 'stock', 'goods', 'supplier', 'vendor', 'buy', 'cost of sales', 'raw material'] },
      { id: 'FREIGHT_IN', label: 'Freight & Delivery', glCode: '5030', kw: ['freight in', 'shipping cost', 'delivery charge', 'carriage inward'] },
      // MAA FIX-2: DIRECT_COSTS now a first-class rule so manual classification routes correctly
      { id: 'DIRECT_COSTS', label: 'Direct Costs', glCode: '5020', kw: ['direct labour', 'direct cost', 'subcontractor', 'sub-contractor', 'production cost', 'import duty', 'customs duty', 'assembly cost'] },
    ],
    other_income: [
      { id: 'INTEREST_INC', label: 'Interest Income', glCode: '4110', kw: ['interest income', 'interest received', 'interest credit', 'interest earn', 'hibah'] },
      { id: 'DIVIDEND_INC', label: 'Dividend Income', glCode: '4120', kw: ['dividend', 'dividend income', 'dividend received'] },
      { id: 'RENTAL_INC', label: 'Rental Income', glCode: '4130', kw: ['rental income', 'rent received', 'tenant', 'sewa diterima'] },
      { id: 'OTHER_INCOME', label: 'Other Income', glCode: '4100', kw: ['other income', 'miscellaneous income', 'gain on disposal', 'forex gain', 'commission income', 'rebate', 'refund received'] },
    ],
    operating_expenses: [
      { id: 'SALARY', label: 'Staff Costs', glCode: '6000', kw: ['salary', 'wages', 'payroll', 'bonus', 'staff', 'employee', 'gaji', 'allowance', 'commission paid'], group: 'Staff' },
      { id: 'EPF', label: 'EPF Contribution', glCode: '6020', kw: ['epf', 'kwsp', 'employees provident'], group: 'Staff' },
      { id: 'SOCSO', label: 'SOCSO/EIS', glCode: '6030', kw: ['socso', 'perkeso', 'eis', 'employment insurance'], group: 'Staff' },
      { id: 'HRDF', label: 'HRDF Levy', glCode: '6050', kw: ['hrdf', 'training levy'], group: 'Staff' },
      { id: 'RENT', label: 'Rental', glCode: '6100', kw: ['rent', 'lease', 'tenancy', 'rental', 'premises', 'sewa', 'office space'], group: 'Premises' },
      { id: 'UTILITIES', label: 'Utilities', glCode: '6200', kw: ['electric', 'water', 'gas', 'utility', 'utilities', 'tnb', 'syabas', 'indah water', 'tenaga', 'sewerage'], group: 'Premises' },
      // UAT FIX: Removed 'digi' (4 letters, matches 'digi'tal in marketing descriptions)
      //          CelcomDigi is now 'celcomdigi' or 'celcom'; legacy 'digi' adds false matches.
      { id: 'TELEPHONE', label: 'Telephone & Internet', glCode: '6300', kw: ['telephone', 'phone', 'mobile', 'internet', 'telco', 'unifi', 'maxis', 'celcom', 'celcomdigi', 'time dotcom', 'broadband', 'wifi'], group: 'Premises' },
      { id: 'ADVERTISING', label: 'Advertising & Marketing', glCode: '6400', kw: ['advertising', 'advertisement', 'ads', 'marketing', 'promotion', 'branding', 'social media', 'google ads', 'facebook', 'instagram', 'digital marketing'], group: 'Marketing' },
      { id: 'ENTERTAINMENT', label: 'Entertainment', glCode: '6500', kw: ['entertainment', 'client meal', 'business meal', 'corporate gift', 'hamper', 'gift', 'makan', 'lunch meeting', 'dinner'], group: 'Marketing' },
      { id: 'TRAVEL', label: 'Travelling', glCode: '6600', kw: ['travel', 'travelling', 'accommodation', 'hotel', 'flight', 'airfare', 'petrol', 'toll', 'parking', 'grab', 'uber', 'transport', 'mileage'], group: 'Marketing' },
      { id: 'PROFESSIONAL_FEE', label: 'Professional Fees', glCode: '6700', kw: ['professional fee', 'accounting fee', 'legal fee', 'consultation', 'consultant', 'secretary fee', 'tax agent', 'company secretary'], group: 'Professional' },
      // V10: Separate AUDIT_FEE for proper disclosure in notes
      { id: 'AUDIT_FEE', label: 'Audit Fee', glCode: '6710', kw: ['audit fee', 'statutory audit', 'external audit', 'auditor fee'], group: 'Professional' },
      // V10: DIRECTOR_FEE for Sdn Bhd director remuneration disclosure
      { id: 'DIRECTOR_FEE', label: 'Director Fee', glCode: '6760', kw: ['director fee', 'director remuneration', 'director salary', 'director emolument', 'board fee'], group: 'Staff' },
      { id: 'LICENSE_FEE', label: 'License & Subscriptions', glCode: '6800', kw: ['license', 'licence', 'permit', 'renewal', 'ssm', 'registration', 'subscription', 'software license'], group: 'Professional' },
      { id: 'INSURANCE', label: 'Insurance', glCode: '6900', kw: ['insurance', 'takaful', 'premium', 'coverage', 'policy'], group: 'Professional' },
      // UAT FIX: Removed 'pen' (ex'pen'se substring), 'office equipment' (matches repair descriptions
      //          like 'repair office equipment'), and 'office item' (too generic).
      { id: 'OFFICE_SUPPLIES', label: 'Office Supplies', glCode: '7000', kw: ['office supplies', 'stationery', 'printing', 'toner', 'cartridge', 'paper', 'pantry'], group: 'Office' },
      // UAT FIX: Removed 'service' (3 letters, matched 'bank charges SERVICE fee annual' before BANK_CHARGES rule)
      //          and 'fix' (3 letters, could match 'prefix', 'traffic' etc.)
      { id: 'REPAIR_MAINTENANCE', label: 'Repairs & Maintenance', glCode: '7100', kw: ['repair', 'maintenance', 'servicing', 'upkeep', 'baiki', 'overhaul', 'refurbishment'], group: 'Office' },
      { id: 'CLEANING', label: 'Cleaning', glCode: '7200', kw: ['cleaning', 'cleaner', 'housekeeping', 'pest control', 'waste disposal'], group: 'Office' },
      { id: 'DEPRECIATION', label: 'Depreciation', glCode: '7300', kw: ['depreciation', 'amortisation', 'amortization'], group: 'Other' },
      { id: 'BAD_DEBT', label: 'Bad Debts', glCode: '7400', kw: ['bad debt', 'doubtful debt', 'write off', 'impairment', 'provision'], group: 'Other' },
    ],
    other_expenses: [
      { id: 'FOREX_LOSS', label: 'Forex Loss', glCode: '7510', kw: ['forex loss', 'exchange loss', 'currency loss'] },
      { id: 'OTHER_EXPENSE', label: 'Other Expenses', glCode: '7500', kw: ['other expense', 'miscellaneous expense', 'sundry expense', 'general expense'] },
    ],
    finance_costs: [
      { id: 'BANK_CHARGES', label: 'Bank Charges', glCode: '8000', kw: ['bank charge', 'bank fee', 'service charge', 'annual fee', 'monthly fee', 'atm fee', 'card fee', 'transaction fee'] },
      { id: 'INTEREST_EXP', label: 'Interest Expense', glCode: '8100', kw: ['interest expense', 'interest paid', 'loan interest', 'finance charge', 'overdraft interest'] },
    ],
    tax: [
      { id: 'TAX_EXPENSE', label: 'Tax Expense', glCode: '9000', kw: [] }, // Computed, not classified
    ],
  },
  // BALANCE SHEET
  balance: {
    non_current_assets: [
      { id: 'PPE_COST', label: 'PPE - At Cost', glCode: '1000', kw: ['equipment', 'machinery', 'vehicle', 'furniture', 'computer', 'laptop', 'printer', 'asset purchase', 'renovation', 'air cond', 'aircon'], classCode: 'FIXED_ASSET', isGross: true },
      { id: 'PPE_ACC_DEP', label: 'PPE - Accumulated Depreciation', glCode: '1100', kw: [], isContra: true },
      { id: 'PPE', label: 'PPE - Net Book Value', glCode: '1000', kw: [], isComputed: true, formula: 'PPE_COST - PPE_ACC_DEP' },
      { id: 'INTANGIBLES', label: 'Intangible Assets', glCode: '1200', kw: ['intangible', 'software', 'trademark', 'patent'] },
      { id: 'INVESTMENTS', label: 'Investments', glCode: '1300', kw: ['investment', 'shares', 'unit trust'] },
    ],
    current_assets: [
      { id: 'INVENTORY', label: 'Inventory', glCode: '1500', kw: [] }, // Subledger managed
      { id: 'TRADE_RECEIVABLES', label: 'Trade Receivables', glCode: '1600', kw: [] }, // Subledger managed
      { id: 'OTHER_RECEIVABLES', label: 'Other Receivables', glCode: '1700', kw: ['deposit', 'prepaid', 'prepayment', 'advance'] },
      { id: 'TAX_PREPAID', label: 'Tax Prepaid', glCode: '1800', kw: [] }, // Computed from tax payments exceeding liability
      { id: 'CASH_BANK', label: 'Cash & Bank', glCode: '1900', kw: [] }, // From bank transactions
    ],
    non_current_liabilities: [
      { id: 'LONG_TERM_LOAN', label: 'Long Term Borrowings', glCode: '2000', kw: ['term loan', 'long term loan', 'hp', 'hire purchase'] },
      { id: 'DEFERRED_TAX', label: 'Deferred Tax', glCode: '2100', kw: [] },
    ],
    current_liabilities: [
      // UAT FIX: Removed 'instalment','installment','loan repayment' — too broad, caught CP204 tax payments
      //          and loan repayments that should go to LOAN_REPAY_ST (direction matters).
      //          SHORT_TERM_LOAN is for NEW loan drawdowns (increases liability) only.
      { id: 'SHORT_TERM_LOAN', label: 'Short Term Borrowings', glCode: '2500', kw: ['loan disbursement', 'loan drawdown', 'borrowing received', 'financing received', 'od utilization', 'revolving credit'], classCode: 'LOAN' },
      { id: 'TRADE_PAYABLES', label: 'Trade Payables', glCode: '2600', kw: [] }, // Subledger managed
      // MAA FIX-4: Added 'director loan' here — correct treatment is current liability (GL 2900)
      // BUG FIX: classCode added so FSEngine.rules rule-builder picks this up (condition: item.classCode required)
      { id: 'OTHER_PAYABLES', label: 'Other Payables', glCode: '2700', kw: ['accrual', 'accrued', 'director loan', 'director account', 'directors account'], classCode: 'OTHER_PAYABLES' },
      { id: 'TAX_PAYABLE', label: 'Tax Payable', glCode: '2800', kw: [], classCode: 'TAX_PAYMENT' }, // Display only, no auto-classify
      { id: 'GST_SST_PAYABLE', label: 'GST/SST Payable', glCode: '2820', kw: ['gst payment', 'sst payment', 'gst', 'sst', 'service tax', 'sales tax'], classCode: 'GST_SST' },
    ],
    equity: [
      // MAA FIX-4: Removed 'director loan' — a director lending to company is a LIABILITY (GL 2900),
      //            not equity. It only becomes equity via a proper share issuance.
      { id: 'SHARE_CAPITAL', label: 'Share Capital', glCode: '3000', kw: ['capital injection', 'share capital', 'shareholder fund', 'capital contribution', 'paid up capital'], classCode: 'CAPITAL' },
      { id: 'RETAINED_PROFITS', label: 'Retained Profits', glCode: '3100', kw: [] },
      { id: 'RESERVES', label: 'Reserves', glCode: '3200', kw: [] },
      { id: 'CURRENT_YEAR_PROFIT', label: 'Current Year Profit/(Loss)', glCode: '3100', kw: [] }, // Computed, same GL as retained
    ],
  },
  // Non-FS items (transfers, drawings, tax payments, PAYMENT CLASSIFICATIONS)
  other: [
    { id: 'DRAWINGS', label: 'Drawings', glCode: '3900', kw: ['drawings', 'personal withdrawal', 'director withdrawal', 'owner withdrawal'], type: 'drawings' },
    { id: 'TRANSFER', label: 'Transfer (Internal)', glCode: null, kw: ['ibg transfer', 'interbank giro', 'internal transfer', 'own account transfer', 'transfer to own', 'transfer from own', 'self transfer'], type: 'transfer' },
    { id: 'CASH_TRANSFER', label: 'Cash Transfer (Bank↔Cash)', glCode: null, kw: ['petty cash', 'cash withdrawal', 'cash deposit', 'atm withdrawal', 'atm deposit', 'cash top up', 'cash topup'], type: 'cash_transfer' },
    { id: 'TAX_PAYMENT', label: 'Tax Payment', glCode: '2800', kw: ['tax payment', 'lhdn', 'income tax', 'cp204', 'cp500', 'pcb', 'mtd'], type: 'tax_payment' },
    // PAYMENT CLASSIFICATIONS - These reduce liabilities
    { id: 'PAY_SUPPLIER', label: 'Payment to Supplier', glCode: '2600', kw: ['payment to supplier', 'supplier payment', 'vendor payment', 'creditor payment'], type: 'pay_supplier' },
    { id: 'PAY_CREDITOR', label: 'Payment to Creditor', glCode: '2700', kw: ['payment to creditor', 'creditor', 'accrual payment'], type: 'pay_creditor' },
    { id: 'LOAN_REPAY_ST', label: 'Loan Repayment (ST)', glCode: '2500', kw: ['loan repayment', 'loan payment', 'instalment', 'installment', 'monthly repayment', 'loan instalment'], type: 'loan_repay_st' },
    { id: 'LOAN_REPAY_LT', label: 'Loan Repayment (LT)', glCode: '2000', kw: ['term loan repayment', 'hp repayment', 'hire purchase repayment', 'mortgage payment'], type: 'loan_repay_lt' },
    { id: 'LOAN_DRAWDOWN', label: 'Loan Drawdown', glCode: '2500', kw: ['loan disbursement', 'loan drawdown', 'loan proceeds', 'facility drawdown', 'od utilization', 'overdraft'], type: 'loan_drawdown' },
    // RECEIPT CLASSIFICATIONS - These reduce receivables or increase liabilities
    { id: 'RECEIPT_DEBTOR', label: 'Receipt from Debtor', glCode: '1600', kw: ['receipt from debtor', 'debtor receipt', 'customer receipt', 'collection', 'received from customer'], type: 'receipt_debtor' },
    { id: 'DEPOSIT_RECEIVED', label: 'Deposit Received', glCode: '2700', kw: ['deposit received', 'advance received', 'customer deposit'], type: 'deposit_received' },
    // DUITNOW - Context-dependent
    { id: 'DUITNOW_OUT', label: 'DuitNow (Payment)', glCode: '2600', kw: ['duitnow'], type: 'duitnow_payment' },
    { id: 'SUSPENSE', label: 'Suspense', glCode: '9999', kw: [], type: 'suspense' },
  ]
};

// ============================================
// CLASSIFICATION ALIAS MAP (normalize codes)
// ============================================
const CLASS_ALIAS = {
  'PURCHASES': 'PURCHASE',
  'COST_OF_SALES': 'PURCHASE',
  'COGS': 'PURCHASE',
  'MISC_EXPENSE': 'MISCELLANEOUS',
  'OFFICE': 'OFFICE_SUPPLIES',
  // FIX: LOAN code not in FSEngine.rules → was falling to SUSPENSE (reversed direction).
  // Treat LOAN as a standard short-term loan repayment (Dr Short_term_loan, Cr Bank).
  'LOAN': 'LOAN_REPAY_ST',
};

// Build FSEngine.rules from FS_STRUCTURE
// UAT FIX: Rule priority order matters — first rule that keyword-matches wins.
// Priority (most specific first, broadest last):
//   1. Finance costs   — bank charges, interest (very specific bank terms)
//   2. Other/BS items  — tax payment, loan drawdown, DuitNow, transfers (very specific)
//   3. Revenue         — sales, service revenue
//   4. Cost of sales   — purchases, freight, direct costs
//   5. Other income    — interest income, dividends, rental
//   6. Operating exp   — salary, rent, utilities … (broad, checked last)
//   7. Other expenses  — forex loss, other
const FSEngine = {
  rules: (() => {
    const rules = {};
    // PRIORITY 1: Finance costs first (bank charges, interest) — prevents 'service charge',
    //             'annual fee' etc. being swallowed by broader revenue/expense keywords
    FS_STRUCTURE.income.finance_costs.forEach(item => { rules[item.id] = { kw: item.kw, type: 'finance', label: item.label }; });
    // PRIORITY 2: Other/BS items (tax payment, loan movements, DuitNow, transfers)
    FS_STRUCTURE.other.forEach(item => { rules[item.id] = { kw: item.kw, type: item.type, label: item.label }; });
    // PRIORITY 3-7: Income Statement items (revenue → cost → other income → opex → other exp)
    FS_STRUCTURE.income.revenue.forEach(item => { rules[item.id] = { kw: item.kw, type: 'revenue', label: item.label }; });
    FS_STRUCTURE.income.cost_of_sales.forEach(item => { rules[item.id] = { kw: item.kw, type: 'cogs', label: item.label }; });
    FS_STRUCTURE.income.other_income.forEach(item => { rules[item.id] = { kw: item.kw, type: 'other_income', label: item.label }; });
    FS_STRUCTURE.income.operating_expenses.forEach(item => { rules[item.id] = { kw: item.kw, type: 'expense', label: item.label, group: item.group }; });
    FS_STRUCTURE.income.other_expenses.forEach(item => { rules[item.id] = { kw: item.kw, type: 'other_expense', label: item.label }; });
    // Balance Sheet items
    FS_STRUCTURE.balance.non_current_assets.forEach(item => { 
      if (item.kw.length > 0) rules[item.classCode || item.id] = { kw: item.kw, type: 'asset', label: item.label }; 
    });
    FS_STRUCTURE.balance.current_liabilities.forEach(item => { 
      if (item.kw.length > 0 && item.classCode) rules[item.classCode] = { kw: item.kw, type: 'liability', label: item.label }; 
    });
    FS_STRUCTURE.balance.equity.forEach(item => { 
      if (item.kw.length > 0 && item.classCode) rules[item.classCode] = { kw: item.kw, type: 'equity', label: item.label }; 
    });
    // Note: FS_STRUCTURE.other already processed at Priority 2 above
    return rules;
  })(),
  classify(desc, amount) {
    const explicit = clearSettlementHint(desc, amount);
    if (explicit && Object.hasOwn(this.rules, explicit)) return { code: explicit, type: this.rules[explicit].type };
    if (!desc) return { code: 'SUSPENSE', type: 'suspense' };
    const d = desc.toLowerCase();
    for (const [code, rule] of Object.entries(this.rules)) {
      if (rule.kw.some(k => d.includes(k))) return { code, type: rule.type };
    }
    return { code: 'SUSPENSE', type: 'suspense' };
  },
  resolveClassification(tx) {
    const raw = tx.classification;
    const code = raw ? (CLASS_ALIAS[raw] || raw) : null;
    return code ? { code, type: this.rules[code]?.type || 'suspense' } : this.classify(tx.description, tx.amount);
  },
  createJE(tx, cls) {
    const entries = [], amt = Math.abs(tx.amount || 0), isIn = (tx.amount || 0) > 0;
    
    // ============================================
    // CASH VOUCHER SUPPORT: Determine money account
    // ============================================
    const CASH_ACC = 'cash_on_hand'; // Petty cash GL account
    const isCashVoucher = isPettyCashVoucher(tx);
    const bankAcc = tx.bankAccount ? `bank_${tx.bankAccount.toLowerCase().replace(/\s+/g, '_')}` : 'bank';
    const moneyAcc = isCashVoucher ? CASH_ACC : bankAcc; // Use cash_on_hand for cash vouchers
    
    // ============================================
    // CASH TRANSFER HANDLING (Bank <-> Cash)
    // ============================================
    if (cls.type === 'cash_transfer') {
      // In an incomplete draft keep the actual bank movement visible, but do
      // not invent a petty-cash counterpart. The specific row blocks exports.
      entries.push({ acc: bankAcc, dr: isIn ? amt : 0, cr: isIn ? 0 : amt },
        { acc: 'transfer_suspense', dr: isIn ? 0 : amt, cr: isIn ? amt : 0 });
      return { date: tx.date || '', desc: tx.description || '', ref: tx.reference || '', entries,
        cls: cls.code, source: tx.source || 'Manual', bank: tx.bankAccount || 'Default', documentType: 'BT' };
    }

    // ============================================
    // STANDARD JE CREATION (now uses moneyAcc)
    // ============================================
    if (cls.type === 'revenue' || cls.type === 'other_income') { 
      // Revenue: normally Dr Money, Cr Revenue
      // V10.1 FIX: For refunds (negative amount, isIn = false), reverse the entry:
      //           Dr Revenue (reduce sales), Cr Money (reduce bank).
      //           The previous logic always booked Dr Money / Cr Revenue, which inflated
      //           both bank balance and revenue by the refund amount.
      if (isIn) {
        entries.push({ acc: moneyAcc, dr: amt, cr: 0 }, { acc: cls.code.toLowerCase(), dr: 0, cr: amt });
      } else {
        entries.push({ acc: cls.code.toLowerCase(), dr: amt, cr: 0 }, { acc: moneyAcc, dr: 0, cr: amt });
      }
    }
    else if (cls.type === 'cogs' || cls.type === 'expense' || cls.type === 'finance' || cls.type === 'other_expense') { 
      // Expense: normally Dr Expense, Cr Money
      // V10.1 FIX: For expense refunds/reversals (positive amount, isIn = true), reverse the entry:
      //           Dr Money (refund received), Cr Expense (reduce expense).
      if (isIn) {
        entries.push({ acc: moneyAcc, dr: amt, cr: 0 }, { acc: cls.code.toLowerCase(), dr: 0, cr: amt });
      } else {
        entries.push({ acc: cls.code.toLowerCase(), dr: amt, cr: 0 }, { acc: moneyAcc, dr: 0, cr: amt });
      }
    }
    else if (cls.type === 'asset') { 
      entries.push({ acc: isIn ? moneyAcc : cls.code.toLowerCase(), dr: amt, cr: 0 }, { acc: isIn ? cls.code.toLowerCase() : moneyAcc, dr: 0, cr: amt }); 
    }
    else if (cls.type === 'liability') { 
      entries.push({ acc: moneyAcc, dr: isIn ? amt : 0, cr: isIn ? 0 : amt }, { acc: cls.code.toLowerCase(), dr: isIn ? 0 : amt, cr: isIn ? amt : 0 }); 
    }
    else if (cls.type === 'transfer') { 
      entries.push({ acc: moneyAcc, dr: isIn ? amt : 0, cr: isIn ? 0 : amt }, { acc: 'transfer_suspense', dr: isIn ? 0 : amt, cr: isIn ? amt : 0 }); 
    }
    else if (cls.type === 'equity') { 
      entries.push({ acc: moneyAcc, dr: isIn ? amt : 0, cr: isIn ? 0 : amt }, { acc: cls.code.toLowerCase(), dr: isIn ? 0 : amt, cr: isIn ? amt : 0 }); 
    }
    else if (cls.type === 'drawings') { 
      // Drawings: Dr Drawings, Cr Money (Bank/Cash)
      entries.push({ acc: cls.code.toLowerCase(), dr: amt, cr: 0 }, { acc: moneyAcc, dr: 0, cr: amt }); 
    }
    else if (cls.type === 'tax_payment') { 
      // Tax payment: Dr Tax Payable, Cr Money (Bank/Cash)
      entries.push({ acc: 'tax_payable', dr: amt, cr: 0 }, { acc: moneyAcc, dr: 0, cr: amt }); 
    }
    else if (cls.type === 'pay_supplier') { 
      // Payment to supplier: Dr Trade Payables, Cr Money (Bank/Cash)
      entries.push({ acc: 'trade_payables', dr: amt, cr: 0 }, { acc: moneyAcc, dr: 0, cr: amt }); 
    }
    else if (cls.type === 'pay_creditor') { 
      // Payment to creditor: Dr Other Payables, Cr Money (Bank/Cash)
      entries.push({ acc: 'other_payables', dr: amt, cr: 0 }, { acc: moneyAcc, dr: 0, cr: amt }); 
    }
    else if (cls.type === 'loan_repay_st') { 
      // ST loan repayment: Dr Short Term Borrowings, Cr Money (Bank/Cash)
      entries.push({ acc: 'short_term_loan', dr: amt, cr: 0 }, { acc: moneyAcc, dr: 0, cr: amt }); 
    }
    else if (cls.type === 'loan_repay_lt') { 
      // LT loan repayment: Dr Long Term Borrowings, Cr Money (Bank/Cash)
      entries.push({ acc: 'long_term_loan', dr: amt, cr: 0 }, { acc: moneyAcc, dr: 0, cr: amt }); 
    }
    else if (cls.type === 'loan_drawdown') { 
      // Loan drawdown: Dr Money (Bank/Cash), Cr Short Term Borrowings
      entries.push({ acc: moneyAcc, dr: amt, cr: 0 }, { acc: 'short_term_loan', dr: 0, cr: amt }); 
    }
    else if (cls.type === 'receipt_debtor') { 
      // Receipt from debtor: Dr Money (Bank/Cash), Cr Trade Receivables
      entries.push({ acc: moneyAcc, dr: amt, cr: 0 }, { acc: 'trade_receivables', dr: 0, cr: amt }); 
    }
    else if (cls.type === 'deposit_received') { 
      // Deposit received: Dr Money (Bank/Cash), Cr Other Payables
      entries.push({ acc: moneyAcc, dr: amt, cr: 0 }, { acc: 'other_payables', dr: 0, cr: amt }); 
    }
    else if (cls.type === 'duitnow_payment') { 
      if (isIn) {
        entries.push({ acc: moneyAcc, dr: amt, cr: 0 }, { acc: 'trade_receivables', dr: 0, cr: amt }); 
      } else {
        entries.push({ acc: 'trade_payables', dr: amt, cr: 0 }, { acc: moneyAcc, dr: 0, cr: amt }); 
      }
    }
    else {
      // SUSPENSE - use correct money account (cash_on_hand for cash vouchers)
      // FIX: Correct JE direction — Dr Bank/Cr Suspense for inflows, Dr Suspense/Cr Bank for outflows.
      // Previous code had the accounts swapped, causing every unclassified outflow to INCREASE bank
      // (Dr Bank) instead of decrease it, and every unclassified inflow to DECREASE bank.
      entries.push({ acc: moneyAcc, dr: isIn ? amt : 0, cr: isIn ? 0 : amt }, { acc: 'suspense', dr: isIn ? 0 : amt, cr: isIn ? amt : 0 });
    }
    return { date: tx.date || '', desc: tx.description || '', ref: tx.reference || '', entries, cls: cls.code, source: tx.source || 'Manual', bank: tx.bankAccount || 'Default', documentType: isCashVoucher ? 'CV' : 'BT' };
  },
  buildTB(jes, ob = {}) {
    const accs = {};
    // BUG FIX: Object.entries(null) throws — guard with || {}
    for (const [a, b] of Object.entries(ob || {})) accs[a] = { op: Number(b), dr: 0, cr: 0 };
    for (const je of jes) for (const e of je.entries) {
      if (!accs[e.acc]) accs[e.acc] = { op: 0, dr: 0, cr: 0 };
      accs[e.acc].dr += e.dr; accs[e.acc].cr += e.cr;
    }
    return Object.entries(accs).map(([acc, d]) => ({ acc, op: d.op, dr: d.dr, cr: d.cr, cl: moneyRound(d.op + d.dr - d.cr) }));
  },
  genFS(tb, priorIS = null, priorBS = null, ob = {}, jes = []) {
    // Initialize IS with line items from FS_STRUCTURE
    const is = { 
      // Aggregated totals
      rev: 0, cos: 0, gp: 0, adm: 0, dep: 0, op: 0, oi: 0, oe: 0, fin: 0, pbt: 0, tax: 0, np: 0,
      // Detailed breakdown by classification code
      details: {}
    };
    const bs = { 
      ppe_cost: 0, ppe_accDep: 0, ppe: 0,
      intangibles: 0, investments: 0,
      inv: 0, tr: 0, or: 0, cash: 0, 
      totNCA: 0, totCA: 0, totA: 0, 
      ltBorr: 0, defTax: 0, borr: 0, tp: 0, op: 0, taxPay: 0, gstSst: 0,
      totNCL: 0, totCL: 0, totL: 0, 
      cap: 0, ret: 0, cyp: 0, totE: 0,
      details: {}
    };
    
    // Initialize details for each classification code
    Object.keys(FSEngine.rules).forEach(code => {
      is.details[code] = 0;
    });
    
    for (const r of tb) {
      const accUpper = r.acc.toUpperCase();
      const rule = FSEngine.rules[accUpper];
      
      if (rule) {
        // For P&L accounts, use movements (DR - CR for expenses, CR - DR for income)
        // This is more accurate than using closing balance which can be affected by OB
        let amt = 0;
        if (rule.type === 'revenue' || rule.type === 'other_income') {
          // Income accounts: Credit increases, so use CR - DR (typically CR only)
          amt = r.cr - r.dr;
        } else if (rule.type === 'cogs' || rule.type === 'expense' || rule.type === 'finance' || rule.type === 'other_expense') {
          // Expense accounts: Debit increases, so use DR - CR (typically DR only)
          amt = r.dr - r.cr;
        } else {
          // For non-P&L items that might slip through, use absolute closing
          amt = Math.abs(r.cl);
        }
        
        is.details[accUpper] = amt;
        
        // Aggregate by type
        if (rule.type === 'revenue') is.rev += amt;
        else if (rule.type === 'cogs') is.cos += amt;
        else if (rule.type === 'expense') {
          is.adm += amt;
          if (accUpper === 'DEPRECIATION') is.dep += amt;
        }
        else if (rule.type === 'other_income') is.oi += amt;
        else if (rule.type === 'other_expense') is.oe += amt;
        else if (rule.type === 'finance') is.fin += amt;
      }
      
      // Balance Sheet accounts - use closing balance (op + dr - cr)
      // These run independently of IS rules check
      const acc = r.acc.toLowerCase();
      
      // Bank accounts (including multiple banks) and Cash on Hand
      // V10 FIX: Exclude P&L accounts that happen to start with "bank_" (e.g. bank_charges)
      // An account is a real bank ONLY if it has no IS rule classification (rule is undefined for BS-only accounts)
      // OR the rule type is explicitly 'asset'. Any P&L type (expense/finance/revenue/cogs/other_income/other_expense)
      // must be excluded even if its lowercase name starts with "bank_".
      const isPLAccount = rule && (
        rule.type === 'expense' ||
        rule.type === 'finance' ||
        rule.type === 'revenue' ||
        rule.type === 'cogs' ||
        rule.type === 'other_income' ||
        rule.type === 'other_expense'
      );
      if (!isPLAccount && (acc === 'bank' || acc.startsWith('bank_') || acc === 'cash_on_hand')) {
        bs.cash += r.cl;
        // Track cash in hand separately for notes disclosure
        if (acc === 'cash_on_hand') {
          bs.cashInHand = (bs.cashInHand || 0) + r.cl;
        }
      }
      // Non-Current Assets
      else if (acc === 'fixed_asset' || acc === 'ppe') {
        bs.ppe_cost += r.cl;
      }
      else if (acc === 'accumulated_depreciation') {
        bs.ppe_accDep -= r.cl;
      }
      else if (acc === 'intangibles' || acc === 'intangible_assets') {
        bs.intangibles = (bs.intangibles || 0) + r.cl;
      }
      else if (acc === 'investments') {
        bs.investments = (bs.investments || 0) + r.cl;
      }
      // Current Assets
      else if (acc === 'inventory') {
        bs.inv += r.cl;
      }
      else if (acc === 'trade_receivables') {
        bs.tr += r.cl;
      }
      else if (acc === 'other_receivables') {
        bs.or += r.cl;
      }
      // Non-Current Liabilities
      else if (acc === 'long_term_loan' || acc === 'lt_loan') {
        bs.ltBorr -= r.cl; // Preserve the liability sign across alias accounts
      }
      else if (acc === 'deferred_tax') {
        bs.defTax -= r.cl;
      }
      else if (acc === 'tax_prepaid') {
        bs.taxPrepaid = (bs.taxPrepaid || 0) + r.cl;
      }
      // Current Liabilities
      else if (acc === 'loan' || acc === 'short_term_loan') {
        bs.borr -= r.cl; // Offset repayments against other aliases for the same loan class
      }
      else if (acc === 'trade_payables') {
        bs.tp -= r.cl;
      }
      else if (acc === 'other_payables') {
        bs.op -= r.cl;
      }
      else if (acc === 'tax_expense' || acc === 'deferred_tax_expense') {
        is.tax += r.dr - r.cr;
        is.details['TAX_EXPENSE'] = is.tax;
      }
      else if (acc === 'tax_payable') {
        // Tax payable: credit balance = liability, debit balance = prepaid/asset
        // Track both separately for proper presentation
        if (r.cl < 0) {
          bs.taxPay += Math.abs(r.cl); // Credit balance = liability
        } else if (r.cl > 0) {
          bs.taxPrepaid = (bs.taxPrepaid || 0) + r.cl; // Debit balance = prepaid tax (asset)
        }
      }
      else if (acc === 'gst_sst') {
        // GST/SST follows same logic
        if (r.cl < 0) {
          bs.gstSst = (bs.gstSst || 0) + Math.abs(r.cl);
        } else {
          bs.gstSst = (bs.gstSst || 0) - r.cl;
        }
      }
      // Equity
      else if (acc === 'capital' || acc === 'share_capital') {
        bs.cap -= r.cl;
      }
      else if (acc === 'retained_profits' || acc === 'retained_earnings') {
        bs.ret -= r.cl;
      }
      else if (acc === 'reserves') {
        bs.reserves = (bs.reserves || 0) - r.cl;
      }
      // BUG FIX: Drawings have a debit balance (r.cl > 0) and must reduce equity.
      // Previously ignored, causing BS Assets > L+E by the drawings amount every period.
      else if (acc === 'drawings') {
        bs.drawings = (bs.drawings || 0) + r.cl;
      }
    }
    
    // Calculate PPE NBV
    bs.ppe = bs.ppe_cost - bs.ppe_accDep;
    
    // Income Statement calculations
    is.gp = is.rev - is.cos; 
    is.op = is.gp - is.adm; 
    is.pbt = is.op + is.oi - is.oe - is.fin; 
    is.np = is.pbt - is.tax;

    // Balance Sheet calculations
    // Include tax prepaid as current asset if exists
    bs.totNCA = bs.ppe + bs.intangibles + bs.investments; 
    bs.totCA = bs.cash + bs.tr + bs.or + bs.inv + (bs.taxPrepaid || 0); 
    bs.totA = bs.totNCA + bs.totCA;
    
    // Use stBorr (short-term borrowings) - either from subledger or from borr (legacy)
    const shortTermBorr = bs.stBorr || bs.borr || 0;
    bs.stBorr = shortTermBorr; // Ensure stBorr is set
    
    bs.totNCL = bs.ltBorr + bs.defTax; 
    // MAA FIX-1: Include gstSst in CL so BS balances when SST payable exists
    bs.totCL = shortTermBorr + bs.tp + bs.op + bs.taxPay + (bs.gstSst || 0);
    bs.totL = bs.totNCL + bs.totCL;
    
    // Total borrowings for display
    bs.borr = shortTermBorr; // Keep borr in sync with stBorr for backward compatibility
    
    // Current year profit
    bs.cyp = is.np;

    // Total Equity = Share Capital + Opening Retained + Current Year Profit − Drawings
    // BUG FIX: Drawings (debit balance) must be deducted from equity so BS balances.
    bs.totE = bs.cap + bs.ret + (bs.reserves || 0) + bs.cyp - (bs.drawings || 0);
    
    // Prior Year Income Statement
    if (priorIS) {
      is.py_rev = parseFloat(priorIS.revenue) || 0; 
      is.py_cos = parseFloat(priorIS.cost_of_sales) || 0;
      is.py_gp = is.py_rev - is.py_cos; 
      is.py_dep = parseFloat(priorIS.depreciation) || 0; // Prior year depreciation
      is.py_adm = parseFloat(priorIS.admin_expenses) || 0; // Admin expenses excluding depreciation
      is.py_totalAdm = is.py_dep + is.py_adm; // Total admin including depreciation
      is.py_op = is.py_gp - is.py_totalAdm; 
      is.py_oi = parseFloat(priorIS.other_income) || 0;
      is.py_oe = parseFloat(priorIS.other_expenses) || 0;
      is.py_fin = parseFloat(priorIS.finance_costs) || 0; 
      is.py_pbt = is.py_op + is.py_oi - is.py_oe - is.py_fin;
      is.py_tax = parseFloat(priorIS.tax) || 0; 
      is.py_np = is.py_pbt - is.py_tax;
    }
    
    // Prior Year Balance Sheet
    if (priorBS) {
      // V10: Prior year PPE with cost and acc dep breakdown
      bs.py_ppeCost = parseFloat(priorBS.ppe_cost) || 0;
      bs.py_ppeAccDep = parseFloat(priorBS.ppe_acc_dep) || 0;
      // Calculate NBV: use breakdown if available, otherwise use legacy ppe field
      bs.py_ppe = bs.py_ppeCost > 0 ? (bs.py_ppeCost - bs.py_ppeAccDep) : (parseFloat(priorBS.ppe) || 0);
      bs.py_intangibles = parseFloat(priorBS.intangibles) || 0;
      bs.py_investments = parseFloat(priorBS.investments) || 0;
      bs.py_inv = parseFloat(priorBS.inventory) || 0;
      bs.py_tr = parseFloat(priorBS.trade_receivables) || 0;
      bs.py_or = parseFloat(priorBS.other_receivables) || 0;
      bs.py_cash = parseFloat(priorBS.bank) || 0;
      bs.py_taxPrepaid = parseFloat(priorBS.tax_prepaid) || 0;
      
      // Calculate totals
      bs.py_totNCA = bs.py_ppe + bs.py_intangibles + bs.py_investments;
      bs.py_totCA = bs.py_cash + bs.py_tr + bs.py_or + bs.py_inv + bs.py_taxPrepaid;
      bs.py_totA = bs.py_totNCA + bs.py_totCA;
      
      // Liabilities
      bs.py_ltLoan = parseFloat(priorBS.long_term_loan) || 0;
      bs.py_defTax = parseFloat(priorBS.deferred_tax) || 0;
      bs.py_loan = parseFloat(priorBS.loan) || 0;
      bs.py_tp = parseFloat(priorBS.trade_payables) || 0;
      bs.py_op = parseFloat(priorBS.other_payables) || 0;
      bs.py_taxPay = parseFloat(priorBS.tax_payable) || 0;
      bs.py_gstSst = parseFloat(priorBS.gst_sst) || 0;
      bs.py_borr = bs.py_ltLoan + bs.py_loan; // Combined borrowings for display
      
      bs.py_totNCL = bs.py_ltLoan + bs.py_defTax;
      bs.py_totCL = bs.py_loan + bs.py_tp + bs.py_op + bs.py_taxPay + bs.py_gstSst;
      bs.py_totL = bs.py_totNCL + bs.py_totCL;
      
      // Equity
      bs.py_cap = parseFloat(priorBS.share_capital) || 0;
      bs.py_ret = parseFloat(priorBS.retained_profits) || 0;
      bs.py_reserves = parseFloat(priorBS.reserves) || 0;
      bs.py_totE = bs.py_cap + bs.py_ret + bs.py_reserves;
      
      // Check balance
      bs.py_diff = bs.py_totA - (bs.py_totL + bs.py_totE);
    }
    
    // Cash movements must tie to the same ledger as the ending balance. A borrowing
    // schedule can reconcile the liability, but must not replace posted bank movements.
    const isMoneyAccount = (account) => {
      const acc = account.toLowerCase();
      const type = FSEngine.rules[acc.toUpperCase()]?.type;
      return !['expense', 'finance', 'revenue', 'cogs', 'other_income', 'other_expense'].includes(type)
        && (acc === 'bank' || acc.startsWith('bank_') || acc === 'cash_on_hand');
    };
    const loanAccounts = new Set(['loan', 'short_term_loan', 'long_term_loan', 'lt_loan']);
    const cashLinked = accounts => jes.reduce((totals, je) => {
      const cashMovement = je.entries.filter(line => isMoneyAccount(line.acc)).reduce((m, line) => m + line.dr - line.cr, 0);
      if (!cashMovement) return totals;
      for (const line of je.entries) {
        if (!accounts.has(line.acc.toLowerCase())) continue;
        totals.credit += line.cr;
        totals.debit += line.dr;
      }
      return totals;
    }, { credit: 0, debit: 0 });
    const cashLoans = cashLinked(loanAccounts);
    const cashPPE = cashLinked(new Set(['ppe','fixed_asset']));
    const cashInvestments = cashLinked(new Set(['investments']));
    const cashCapital = cashLinked(new Set(['capital','share_capital']));
    const cashTax = cashLinked(new Set(['tax_payable']));
    const cashDrawings = cashLinked(new Set(['drawings']));
    const cashInterestReceived = cashLinked(new Set(['interest_inc']));
    const cashFinCosts = cashLinked(new Set(['interest_exp']));
    const opening = (account, comparative, sign = 1) => (
      Object.prototype.hasOwnProperty.call(ob, account)
        ? sign * (Number(ob[account]) || 0)
        : (comparative || 0)
    );
    const postedOpeningCash = Object.entries(ob).filter(([account]) => isMoneyAccount(account));

    // ========================================
    // CASH FLOW STATEMENT (IAS 7 / IFRS 18)
    // Using Indirect Method
    // ========================================
    const cf = {
      // Operating Activities
      pbt: is.pbt,
      adjustments: {
        depreciation: is.dep || 0,
        interestExpense: cashFinCosts.debit - cashFinCosts.credit,
        interestIncome: -(cashInterestReceived.credit - cashInterestReceived.debit), // Deduct from operating (will show in investing)
        // Non-cash items - can be expanded
      },
      workingCapitalChanges: {
        // Increase in asset = cash outflow (negative)
        // Decrease in asset = cash inflow (positive)
        // Increase in liability = cash inflow (positive)
        // Decrease in liability = cash outflow (negative)
        inventory: opening('inventory', bs.py_inv) - bs.inv,
        tradeReceivables: opening('trade_receivables', bs.py_tr) - bs.tr,
        otherReceivables: opening('other_receivables', bs.py_or) - bs.or,
        tradePayables: bs.tp - opening('trade_payables', bs.py_tp, -1),
        otherPayables: bs.op - opening('other_payables', bs.py_op, -1),
      },
      taxPaid: cashTax.debit - cashTax.credit,
      interestPaid: cashFinCosts.debit - cashFinCosts.credit,
      ppePurchases: -cashPPE.debit,
      ppeDisposals: cashPPE.credit,
      investmentPurchases: -cashInvestments.debit,
      investmentDisposals: cashInvestments.credit,
      interestReceived: cashInterestReceived.credit - cashInterestReceived.debit,
      loanProceeds: cashLoans.credit,
      loanRepayments: -cashLoans.debit,
      capitalInjection: cashCapital.credit - cashCapital.debit,
      dividendsPaid: 0,
      drawingsWithdrawals: cashDrawings.credit - cashDrawings.debit,

    };
    
    // Calculate totals
    cf.totalAdjustments = cf.adjustments.depreciation + cf.adjustments.interestExpense + cf.adjustments.interestIncome;
    
    cf.totalWCChanges = cf.workingCapitalChanges.inventory + 
                        cf.workingCapitalChanges.tradeReceivables + 
                        cf.workingCapitalChanges.otherReceivables +
                        cf.workingCapitalChanges.tradePayables + 
                        cf.workingCapitalChanges.otherPayables;
    
    cf.cashFromOperations = cf.pbt + cf.totalAdjustments + cf.totalWCChanges;
    cf.netOperating = cf.cashFromOperations - cf.taxPaid - cf.interestPaid;
    
    // Investing includes interest received (IFRS 18/IAS 7 compliant - Option B)
    cf.netInvesting = cf.ppePurchases + cf.ppeDisposals + cf.investmentPurchases + cf.investmentDisposals + cf.interestReceived;
    
    cf.netFinancing = cf.loanProceeds + cf.loanRepayments + cf.capitalInjection + cf.dividendsPaid + cf.drawingsWithdrawals;
    
    cf.netChangeInCash = cf.netOperating + cf.netInvesting + cf.netFinancing;
    
    // Use the posted opening balance (including explicit zero and overdrafts).
    // Use prior published cash only if no opening money account was entered.
    cf.openingCash = postedOpeningCash.length
      ? postedOpeningCash.reduce((sum, [, amount]) => sum + (Number(amount) || 0), 0)
      : (bs.py_cash || 0);
    cf.closingCash = cf.openingCash + cf.netChangeInCash;
    
    // Reconciliation check
    cf.cashPerBS = bs.cash;
    cf.difference = cf.closingCash - cf.cashPerBS;
    
    return { is, bs, cf };
  },
  process(txs, ob, priorIS, priorBS, taxCalculator, options) {
    const jes = [], susp = [];
    const transfers = matchCashTransfers(txs, options.banks || [], tx => this.resolveClassification(tx).type === 'cash_transfer');
    const transferBankByIndex = new Map(transfers.statements.map(row => [row.index, row.bank]));
    for (const [i, tx] of txs.entries()) {
      if (transfers.consumedVouchers.has(i) || transfers.blockedBankIndices.has(i)) continue;
      if (transfers.byStatement.has(i)) {
        jes.push(matchedCashTransferJournal(tx, transfers.byStatement.get(i)));
        continue;
      }
      let c = this.resolveClassification(tx);
      if (options.sole && c.code === 'TAX_PAYMENT') c = { code: 'DRAWINGS', type: 'drawings' };
      const bank = transferBankByIndex.get(i);
      jes.push(this.createJE({ ...tx, classification: c.code, ...(bank ? { bankAccount: bank.name } : {}) }, c));
      if (c.type === 'suspense') susp.push(tx);
    }

    const { entries, issues } = documentPostings(options);
    issues.push(...transfers.issues);
    jes.push(...entries);
    let tb = this.buildTB(jes, ob);
    const inventory = inventoryPosting(tb, options.inventoryCount, options.period);
    if (inventory.issue) issues.push(inventory.issue);
    if (inventory.entry) jes.push(inventory.entry);
    if (options.depreciation > 0) {
      if (tb.some(row => row.acc === 'depreciation' && (row.dr || row.cr))) {
        issues.push('Depreciation is entered in both a posted journal and the asset register. Resolve the duplicate.');
      } else {
        jes.push(pair({ date: options.period.end, ref: 'SL-DEP:close', desc: 'Period depreciation from PPE register',
          debit: 'depreciation', credit: 'accumulated_depreciation', amount: moneyRound(options.depreciation), source: 'Subledger' }));
      }
    }
    tb = this.buildTB(jes, ob);
    const pretax = this.genFS(tb, priorIS, priorBS, ob, jes);
    const provision = options.sole ? 0 : moneyRound(taxCalculator(pretax.is.pbt, pretax.is.dep, pretax.is.oi));
    if (!Number.isFinite(provision) || provision < 0) issues.push('Current tax provision is invalid.');
    else if (provision > 0) {
      jes.push(pair({ date: options.period.end, ref: 'SL-TAX:close', desc: 'Estimated corporate current tax provision',
        debit: 'tax_expense', credit: 'tax_payable', amount: provision, source: 'Tax computation' }));
    }
    tb = this.buildTB(jes, ob);
    const fs = this.genFS(tb, priorIS, priorBS, ob, jes);
    const controlIssues = controlDifferences(tb, options.controls);
    for (const row of tb) {
      if ((['trade_payables', 'other_payables'].includes(row.acc) && row.cl > 0) ||
          (['trade_receivables', 'other_receivables'].includes(row.acc) && row.cl < 0)) {
        issues.push(`Abnormal balance in ${row.acc}: review unallocated settlements or reclassifications.`);
      }
      if (row.acc === 'transfer_suspense' && row.cl) issues.push('Unmatched transfers must be cleared.');
    }
    return { jes, tb, is: fs.is, bs: fs.bs, cf: fs.cf, susp, postingIssues: issues, controlIssues };

  }
};

const ruleGLCodes = Object.fromEntries(
  [...Object.values(FS_STRUCTURE.income).flat(), ...Object.values(FS_STRUCTURE.balance).flat(), ...FS_STRUCTURE.other]
    .filter(item => item.glCode && !item.isComputed)
    .map(item => [item.id.toLowerCase(), item.glCode])
);
const chartCodeFor = key => ledgerCode(key, ruleGLCodes);
const postingAccounts = Object.fromEntries(Object.entries(FSEngine.rules)
  .filter(([, rule]) => ['revenue','cogs','expense','other_income','other_expense','finance'].includes(rule.type))
  .map(([code, rule]) => [code.toLowerCase(), rule.label || code.replaceAll('_',' ')]));
const journalAccounts = {
  ...postingAccounts,
  trade_receivables: 'Trade receivables', trade_payables: 'Trade payables',
  other_receivables: 'Other receivables / prepayments', other_payables: 'Other payables / accruals / deferrals',
  fixed_asset: 'PPE cost', accumulated_depreciation: 'Accumulated depreciation',
  short_term_loan: 'Short-term borrowings', long_term_loan: 'Long-term borrowings'
};
const invoiceAccounts = {
  AR: new Set(Object.keys(postingAccounts).filter(code => FSEngine.rules[code.toUpperCase()].type === 'revenue')),
  AP: new Set(Object.keys(postingAccounts).filter(code => ['cogs','expense','finance','other_expense'].includes(FSEngine.rules[code.toUpperCase()].type) && code !== 'depreciation'))
};

// CSV/Text Parser - fyYear is the financial year for date parsing
// parseCSVText returns { transactions: [], openingBalance: number|null }
// openingBalance is extracted from Balance B/F or Opening Balance lines when found.
// The calling upload handler uses openingBalance to auto-populate OB for the first FY month.
const parseCSVText = (text, fileName, bankAccount, month, period) => {
  // V10.1 - Fixed double-counting issue
  const lines = text.split('\n');
  const transactions = [];
  const invalidDateRows = [];

  // Detected opening balance from B/F / Opening Balance line in the statement
  let detectedOpeningBalance = null;

  // ── B/F detection patterns ───────────────────────────────────────────────────
  // Matches lines that represent the opening balance carried forward, regardless
  // of whether the bank puts the date first or the description first.
  // Covers: "Balance B/F", "Opening Balance", "Baki B/B", "Bawa Ke Hadapan", etc.
  const bfPatterns = [
    /balance\s*(b\/f|brought\s+forward|b\/b|bawa)/i,
    /^opening\s*balance/i,
    /^baki\s*(awal|pembukaan|b\/b|dibawa)/i,
    /baki\s+dipindah\s+ke\s+hadapan/i,
    /balance\s+brought\s+forward/i,
    /b\/f\s+balance/i,
  ];

  // Helper: extract the largest positive number from a split cell array.
  // The running balance on a B/F line is typically the largest numeric value on that row.
  // Guards:
  //   • Skip date-like cells (e.g. "01/01/2024") — parseFloat("01/01/2024") = 1 (reads "01")
  //   • Skip single/double-digit values that are likely day numbers or page numbers
  //   • Skip zero (B/F=0 means new company; no suggestion needed)
  const extractBFAmount = (cells) => {
    let best = null;
    cells.forEach(cell => {
      const raw = cell.trim();
      if (!raw) return;
      // Skip date patterns: DD/MM, DD-MM-YYYY, DD.MM, YYYY-MM-DD etc.
      if (/^\d{1,4}[\/\-\.]\d{1,2}/.test(raw)) return;
      const cleaned = raw.replace(/[",\sRM$]/gi, '').replace(/\(([^)]+)\)/, '-$1');
      const val = parseFloat(cleaned);
      // Must be a valid positive number AND be at least 1 (avoids 0 B/F for new companies)
      // AND have at least 3 significant digits (avoids day numbers like 1, 12, 31)
      if (!isNaN(val) && val >= 100 && (best === null || val > best)) best = val;
    });
    return best;
  };

  // Skip patterns - transactions that should be ignored
  // V10.1 FIX: Made patterns more specific to avoid skipping valid transactions
  // that happen to contain "closing balance" as part of a longer description
  const skipPatterns = [
    /^balance\s*(c\/f|b\/f|from|brought|carried)/i,  // Balance B/F, Balance C/F at START
    /balance\s*(c\/f|b\/f)\s*$/i,  // Balance B/F, Balance C/F at END
    /^date[\s,]+transaction/i,
    /^tarikh/i,
    /^closing\s*balance/i,  // Only skip if "closing balance" is at START
    /^opening\s*balance/i,  // Only skip if "opening balance" is at START
    /^baki\s*(harian|penutup)/i,
    /^date,.*description/i,  // Header row
    /^tarikh,.*penerangan/i, // Malay header
  ];
  
  // Simple CSV parser that handles quoted fields
  const parseCSVLine = (line) => {
    const cells = [];
    let current = '';
    let inQuotes = false;
    
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    cells.push(current.trim());
    return cells;
  };
  
  // V10: Detect column structure from header row
  let dateCol = 0, descCol = 1, debitCol = 2, creditCol = 3, amountCol = -1;
  let headerDetected = false;
  let explicitDebit=false,explicitCredit=false;
  let dateColumnPriority = -1;
  
  // First pass: try to detect header row and column positions
  for (let i = 0; i < Math.min(5, lines.length); i++) {
    const line = lines[i].toLowerCase();
    if (line.includes('date') || line.includes('tarikh')) {
      const cells = line.includes(',') ? parseCSVLine(line) : line.split(/\t/).map(c => c.trim());
      cells.forEach((cell, idx) => {
        const c = cell.toLowerCase();
        if (c.includes('date') || c.includes('tarikh')) {
          const priority = /post(?:ed|ing)?|tarikh pos/.test(c) ? 3 :
            /transaction|urus niaga/.test(c) ? 2 : /value|nilai/.test(c) ? 0 : 1;
          if (priority > dateColumnPriority) { dateCol = idx; dateColumnPriority = priority; }
        } else if (c.includes('description') || c.includes('penerangan') || c.includes('transaction') || c.includes('particulars')) {
          descCol = idx;
        }
        if (c.includes('debit') || c.includes('withdrawal') || c.includes('pengeluaran')) {debitCol = idx;explicitDebit=true;}
        if (c.includes('credit') || c.includes('deposit') || c.includes('masuk')) {creditCol = idx;explicitCredit=true;}
        if (c.includes('amount') || c.includes('jumlah') || c.includes('amaun')) amountCol = idx;
      });
      headerDetected = true;
      break;
    }
  }
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.length < 5) continue;

    // ── B/F / Opening Balance detection ─────────────────────────────────────
    // Check BEFORE skipPatterns so we can capture the amount before discarding the line.
    // Two formats handled:
    //   Format A — Description-first (no date): "Balance B/F,,,50000.00"
    //              → matches bfPattern directly on the full line.
    //   Format B — Date-first: "01/01,Balance B/F,,,50000.00"
    //              → doesn't match skipPattern (starts with date), but description cell
    //                matches bfPattern; we detect it via the cells.
    if (detectedOpeningBalance === null) {
      const cellsForBF = line.includes(',')
        ? line.split(',').map(c => c.trim())
        : line.split(/\t/).map(c => c.trim());
      // Test the full line AND each individual cell (catches date-first formats where
      // the description cell is "Baki B/B" — anchored patterns like ^baki fail on the
      // full joined string because the date comes first)
      const isBFLine = bfPatterns.some(p => p.test(line)) ||
                       cellsForBF.some(cell => cell.length > 2 && bfPatterns.some(p => p.test(cell)));
      if (isBFLine) {
        const amt = extractBFAmount(cellsForBF);
        if (amt !== null) {
          detectedOpeningBalance = amt;
          console.log(`[ashcore] B/F detected in "${fileName}" (${month}): RM ${amt}`);
        }
      }
    }

    // Skip header and balance lines (B/F lines are now captured above, then discarded here)
    if (skipPatterns.some(p => p.test(line))) continue;

    // Skip Format-B date-first B/F lines (description cell matches bfPattern).
    // We check both: "was this the line that just triggered detection" AND "any cell matches".
    // This prevents the B/F row from being added as a transaction.
    {
      const cells2 = line.includes(',') ? line.split(',').map(c=>c.trim()) : line.split(/\t/).map(c=>c.trim());
      if (cells2.some(cell => cell.length > 2 && bfPatterns.some(p => p.test(cell)))) continue;
    }
    
    // Parse CSV line properly (handle quoted fields with commas)
    let cells;
    if (line.includes(',')) {
      cells = parseCSVLine(line);
    } else {
      // Tab-separated
      cells = line.split(/\t/).map(c => c.trim());
    }
    
    // V10: Skip if this looks like a header row
    const firstCellLower = (cells[0] || '').toLowerCase();
    if (firstCellLower.includes('date') || firstCellLower.includes('tarikh') || 
        firstCellLower.includes('transaction') || firstCellLower === 'no') continue;
    
    const date = parseBankPostedDate(cells[dateCol], period);

    // Get description from description column
    let desc = '';
    if (cells.length > descCol) {
      desc = (cells[descCol] || '').trim();
    }
    // V10: If description column is empty, try other columns
    if (!desc || desc.length < 2) {
      for (let ci = 1; ci < cells.length; ci++) {
        const cell = (cells[ci] || '').trim();
        if (cell.length > 3 && !/^[\d,.\-\s]+$/.test(cell)) {
          desc = cell;
          break;
        }
      }
    }
    
    // V10.1 FIX: Skip rows without description (like totals row)
    if (!desc || desc.length < 2) {
      continue;
    }
    
    // Skip balance entries in description - only if it STARTS with balance pattern
    // V10.1 FIX: Don't skip valid transactions that mention "balance" mid-description
    if (/^balance\s*(c\/f|b\/f|from|brought|carried)/i.test(desc)) continue;
    
    // Find debit and credit amounts
    let debit = 0;
    let credit = 0;
    
    // V10: Helper function to parse amount - handles various formats
    const parseAmount = (str) => {
      if (!str) return 0;
      // Remove quotes, commas, spaces
      const cleaned = str.replace(/[",\s]/g, '').replace(/\(([^)]+)\)/, '-$1');
      // Must be a valid number
      if (!/^-?\d+\.?\d*$/.test(cleaned)) return 0;
      const val = parseFloat(cleaned);
      return isNaN(val) ? 0 : Math.abs(val);
    };
    
    const signedAmount=signedStatementAmount({cells,amountCol,explicitDebit,explicitCredit});
    if(signedAmount){
      debit=signedAmount.debit;
      credit=signedAmount.credit;
    } else if (amountCol<0 || explicitDebit || explicitCredit) {
      if((explicitDebit || (!headerDetected && cells.length>Math.max(debitCol,creditCol))) && cells.length>debitCol)debit=parseAmount(cells[debitCol]);
      if((explicitCredit || (!headerDetected && cells.length>Math.max(debitCol,creditCol))) && cells.length>creditCol)credit=parseAmount(cells[creditCol]);
    }

    // V10 FIX: Only use fallback scanning if header detection failed AND no amounts found
    // This is a last resort for non-standard CSV formats
    if (debit === 0 && credit === 0 && !headerDetected) {
      // Scan columns 2+ (skip date and description) for amounts
      for (let ci = 2; ci < Math.min(cells.length, 5); ci++) { // Limit to cols 2-4
        const amt = parseAmount(cells[ci]);
        if (amt > 0) {
          // First non-zero in col 2 = debit, col 3 = credit (standard format)
          if (ci === 2 && debit === 0) debit = amt;
          else if (ci === 3 && credit === 0) credit = amt;
        }
      }
    }
    
    // Skip if no amount found
    if (debit === 0 && credit === 0) continue;
    
    // Skip if no description
    if (!desc || desc.length < 2) {
      desc = debit > 0 ? 'Bank Withdrawal' : 'Bank Deposit';
    }
    
    if (!date) {
      // Totals without a posted date are not transactions.
      if (!/^(?:(?:grand\s+)?total|jumlah|subtotal|closing\s+balance|baki\s+penutup)(?:\s|$)/i.test(desc)) {
        invalidDateRows.push(i + 1);
      }
      continue;
    }

    // Calculate net amount (credit positive, debit negative)
    const amount = credit > 0 ? credit : -debit;
    
    // Clean up description - remove amounts
    desc = desc.replace(/([\d,]+\.\d{2})/g, '').trim();
    desc = desc.replace(/\s+/g, ' ').trim();
    if (desc.length < 2) desc = amount > 0 ? 'Bank Deposit' : 'Bank Withdrawal';
    
    transactions.push({ 
      date, 
      description: desc.substring(0, 100), 
      reference: `${(bankAccount || 'BNK').substring(0,3).toUpperCase()}-${month}-${transactions.length + 1}`, 
      amount, 
      source: fileName, 
      bankAccount: bankAccount || 'Unknown', 
      month 
    });
  }
  // Debug totals
  const totalCredits = transactions.reduce((s, t) => s + (t.amount > 0 ? t.amount : 0), 0);
  const totalDebits  = transactions.reduce((s, t) => s + (t.amount < 0 ? Math.abs(t.amount) : 0), 0);
  console.log(`[ashcore Parser] ${fileName} (${month}): ${transactions.length} txns, Credits: ${totalCredits.toFixed(2)}, Debits: ${totalDebits.toFixed(2)}${detectedOpeningBalance !== null ? ', B/F: ' + detectedOpeningBalance : ''}`);

  // Return transactions AND the detected opening balance (null if not found in statement).
  // The upload handler uses openingBalance to auto-set OB for the first FY month.
  return { transactions, openingBalance: detectedOpeningBalance, invalidDateRows };
};

const fmt = (n) => new Intl.NumberFormat('en-MY', { style: 'currency', currency: 'MYR' }).format(n || 0);

// V10: Standard months array - for new companies, use getReportingPeriodMonths() instead
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const sampleBanks = [
  { id: 'maybank', name: 'Maybank', accNo: '5123456789' },
  { id: 'cimb',    name: 'CIMB',   accNo: '8001234567' }
];

// ============================================================
// SAMPLE TRANSACTIONS — ashcore Technology Solutions Sdn Bhd
// 30 transactions covering every classification type in the engine.
// Opening balances (below in loadSample) are fully balanced with priorBS.
// Expected results after Generate:
//   Revenue: RM357,000 | Service: RM95,000 | GP: ~RM238,500
//   Finance: RM4,100   | PBT: ~RM163,900  | CF: reconciles
// ============================================================
const sampleTxs = [
  // ── JANUARY ─────────────────────────────────────────────
  // Capital injection (CAPITAL → equity)
  { date:'2024-01-05', description:'Capital injection new shareholder paid up capital', reference:'MAY-0101', amount:50000,   source:'Sample', bankAccount:'Maybank', month:'Jan' },
  // Sales revenue
  { date:'2024-01-28', description:'Sales revenue customer hardware delivery Q1',       reference:'MAY-0102', amount:120000,  source:'Sample', bankAccount:'Maybank', month:'Jan' },
  // Staff costs
  { date:'2024-01-31', description:'Salary payroll January staff wages gaji',          reference:'MAY-0103', amount:-35000,  source:'Sample', bankAccount:'Maybank', month:'Jan' },
  // Finance cost (bank charge – checked FIRST in rule engine)
  { date:'2024-01-15', description:'Bank charges annual fee Maybank service',          reference:'MAY-0104', amount:-500,    source:'Sample', bankAccount:'Maybank', month:'Jan' },
  // Premises
  { date:'2024-01-15', description:'Office rental monthly payment tenancy sewa',       reference:'MAY-0105', amount:-5500,   source:'Sample', bankAccount:'Maybank', month:'Jan' },
  // Insurance
  { date:'2024-01-20', description:'Takaful insurance premium business coverage',      reference:'MAY-0106', amount:-2400,   source:'Sample', bankAccount:'Maybank', month:'Jan' },
  // Licence & subscriptions
  { date:'2024-01-25', description:'SSM registration renewal license annual payment',  reference:'MAY-0107', amount:-1200,   source:'Sample', bankAccount:'Maybank', month:'Jan' },

  // ── FEBRUARY ────────────────────────────────────────────
  // Cost of sales
  { date:'2024-02-05', description:'Purchase of goods hardware inventory from supplier', reference:'MAY-0201', amount:-90000, source:'Sample', bankAccount:'Maybank', month:'Feb' },
  { date:'2024-02-08', description:'Freight in shipping cost delivery charge import',  reference:'MAY-0202', amount:-8500,   source:'Sample', bankAccount:'Maybank', month:'Feb' },
  // Service revenue (SERVICE_REVENUE rule)
  { date:'2024-02-10', description:'Service fee IT implementation project consulting',  reference:'MAY-0203', amount:80000,   source:'Sample', bankAccount:'Maybank', month:'Feb' },
  // Staff
  { date:'2024-02-28', description:'Salary payroll February staff wages',              reference:'MAY-0204', amount:-35000,  source:'Sample', bankAccount:'Maybank', month:'Feb' },
  { date:'2024-02-28', description:'EPF KWSP employer contribution February',          reference:'MAY-0205', amount:-3850,   source:'Sample', bankAccount:'Maybank', month:'Feb' },
  { date:'2024-02-28', description:'SOCSO PERKESO EIS employer contribution',          reference:'MAY-0206', amount:-600,    source:'Sample', bankAccount:'Maybank', month:'Feb' },
  // Utilities
  { date:'2024-02-25', description:'TNB tenaga nasional electricity bill utility',     reference:'MAY-0207', amount:-1200,   source:'Sample', bankAccount:'Maybank', month:'Feb' },

  // ── MARCH ───────────────────────────────────────────────
  // Loan drawdown (LOAN_DRAWDOWN rule – finance_costs processed first)
  { date:'2024-03-01', description:'Loan drawdown term loan proceeds Maybank facility',reference:'MAY-0301', amount:100000,  source:'Sample', bankAccount:'Maybank', month:'Mar' },
  // Direct costs (DIRECT_COSTS rule)
  { date:'2024-03-05', description:'Subcontractor direct labour IT installation cost', reference:'MAY-0302', amount:-20000,  source:'Sample', bankAccount:'Maybank', month:'Mar' },
  // Service retainer
  { date:'2024-03-10', description:'Service fee IT support retainer monthly',          reference:'MAY-0303', amount:15000,   source:'Sample', bankAccount:'Maybank', month:'Mar' },
  // Telephone & internet
  { date:'2024-03-15', description:'Unifi broadband internet subscription monthly',   reference:'MAY-0304', amount:-350,    source:'Sample', bankAccount:'Maybank', month:'Mar' },
  // Office supplies
  { date:'2024-03-20', description:'Office supplies stationery printing paper',       reference:'CIM-0301', amount:-800,    source:'Sample', bankAccount:'CIMB',    month:'Mar' },

  // ── APRIL ───────────────────────────────────────────────
  // Revenue refund (V10.2 fix – Dr SALES / Cr Bank)
  { date:'2024-04-05', description:'Sales refund customer returned defective hardware',reference:'MAY-0401', amount:-8000,   source:'Sample', bankAccount:'Maybank', month:'Apr' },
  // Marketing
  { date:'2024-04-15', description:'Google Ads digital marketing campaign Facebook',  reference:'CIM-0401', amount:-3000,   source:'Sample', bankAccount:'CIMB',    month:'Apr' },

  // ── MAY ─────────────────────────────────────────────────
  // Audit fee (AUDIT_FEE rule – separate from PROFESSIONAL_FEE)
  { date:'2024-05-10', description:'Audit fee statutory external auditor payment',    reference:'MAY-0501', amount:-6000,   source:'Sample', bankAccount:'Maybank', month:'May' },

  // ── JUNE ────────────────────────────────────────────────
  // Q2 sales
  { date:'2024-06-05', description:'Sales revenue customer hardware products Q2',     reference:'MAY-0601', amount:150000,  source:'Sample', bankAccount:'Maybank', month:'Jun' },
  // Professional fee
  { date:'2024-06-10', description:'Professional fee accounting service consultant',  reference:'CIM-0601', amount:-2500,   source:'Sample', bankAccount:'CIMB',    month:'Jun' },
  // Tax payment (TAX_PAYMENT – CP204 keyword, now matched before LOAN rule)
  { date:'2024-06-15', description:'LHDN income tax CP204 instalment payment',        reference:'MAY-0602', amount:-20000,  source:'Sample', bankAccount:'Maybank', month:'Jun' },
  // Interest expense (INTEREST_EXP – classified before operating expenses)
  { date:'2024-06-25', description:'Interest expense term loan payment bank',         reference:'CIM-0602', amount:-3600,   source:'Sample', bankAccount:'CIMB',    month:'Jun' },

  // ── JULY ────────────────────────────────────────────────
  // Repairs & maintenance
  { date:'2024-07-10', description:'Repair maintenance server office equipment baiki',reference:'MAY-0701', amount:-1500,   source:'Sample', bankAccount:'Maybank', month:'Jul' },

  // ── SEPTEMBER ───────────────────────────────────────────
  // Drawings (DRAWINGS rule – Dr Drawings / Cr Bank)
  { date:'2024-09-01', description:'Director withdrawal drawings personal',           reference:'MAY-0901', amount:-10000,  source:'Sample', bankAccount:'Maybank', month:'Sep' },
  // Interest income (other income)
  { date:'2024-09-30', description:'Interest income received savings hibah bank',     reference:'CIM-0901', amount:1500,    source:'Sample', bankAccount:'CIMB',    month:'Sep' },

  // ── DECEMBER ────────────────────────────────────────────
  // Loan repayment (LOAN_REPAY_ST – 'instalment' kw, now separate from SHORT_TERM_LOAN)
  { date:'2024-12-15', description:'Term loan repayment monthly instalment Maybank',  reference:'MAY-1201', amount:-15000,  source:'Sample', bankAccount:'Maybank', month:'Dec' },
  // Director fee (DIRECTOR_FEE rule)
  { date:'2024-12-31', description:'Director fee board remuneration December',        reference:'MAY-1202', amount:-8000,   source:'Sample', bankAccount:'Maybank', month:'Dec' },
];

export default function App() {
  const [register,setRegister] = useState('Overview');
  const [tab, setTab] = useState('setup');
  const [workspaceId, setWorkspaceId] = useState(newWorkspaceId);
  const workspaceEpoch = useRef(0);
  const sessionLoadLock = useRef(false);
  const [companyType, setCompanyType] = useState('');
  const [chartLabels, setChartLabels] = useState({});
  const accountLabel = (key, code = chartCodeFor(key)) => {
    if (code === '1920') return key.replace(/^bank_/, '').replaceAll('_', ' ');
    return chartLabelMap(chartLabels)[code] || CHART_OF_ACCOUNTS[code]?.name || key;
  };
  const choiceText = code => {
    const gl = chartCodeFor(code.toLowerCase());
    return [gl, chartLabelMap(chartLabels)[gl] || FSEngine.rules[code]?.label || code].filter(Boolean).join(' · ');
  };
  const [companyName, setCompanyName] = useState('');
  const [companyRegNo, setCompanyRegNo] = useState('');
  const [financialYearEnd, setFinancialYearEnd] = useState('12'); // Month (1-12)
  const [accountingStandard, setAccountingStandard] = useState(''); // MFRS or MPERS for companies
  const [txs, setTxs] = useState([]);
  const [cashTxs, setCashTxs] = useState([]); // Cash voucher transactions (petty cash)
  const [classifyFilter, setClassifyFilter] = useState('ALL'); // Filter for classify page
  const [classifySearch, setClassifySearch] = useState(''); // Search text for classify page
  const [selectedTxIndices, setSelectedTxIndices] = useState(new Set()); // Selected transactions for bulk edit
  const [bulkClassification, setBulkClassification] = useState(''); // Bulk classification target
  const [ob, setOb] = useState({});
  // suggestedObFromBank: keyed by OB account key (e.g. 'bank_maybank'),
  // value = { amount, bankName, month } — detected from B/F line in uploaded statement.
  // Shown as a suggestion in Opening Balances tab; user can apply or ignore.
  const [suggestedObFromBank, setSuggestedObFromBank] = useState({});
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [packing, setPacking] = useState(false);
  const [logs, setLogs] = useState([]);
  const [newOb, setNewOb] = useState({ acc: '', amt: '' });
  const fileRef = useRef(null);
  const bankImportLock = useRef(false);
  const priorFSYearRef = useRef(null); // For priorFSYear
  const [priorFSYear, setPriorFSYear] = useState(new Date().getFullYear() - 1);
  const [savedPriorPeriod, setSavedPriorPeriod] = useState(blankPriorPeriod);
  const [priorCashFlow, setPriorCashFlow] = useState(newPriorCashDraft);
  const [priorOpeningApplied, setPriorOpeningApplied] = useState(false); // Opening sourced from Prior FS
  const [currentYear, setCurrentYear] = useState(new Date().getFullYear());
  const [showExportModal, setShowExportModal] = useState(false);
  const [previewContent, setPreviewContent] = useState(null);
  const [previewType, setPreviewType] = useState(null); // 'html' or 'json'
  
  // ========== V10: New Company Workflow ==========
  const [isNewCompany, setIsNewCompany] = useState(false); // true = newly incorporated, no prior FS
  const [incorporationDate, setIncorporationDate] = useState(''); // YYYY-MM-DD
  const [reportingPeriodStart, setReportingPeriodStart] = useState(''); // YYYY-MM-DD
  const [reportingPeriodEnd, setReportingPeriodEnd] = useState(''); // YYYY-MM-DD
  
  // ========== V10: SME Qualification for Sdn Bhd ==========
  const [paidUpCapital, setPaidUpCapital] = useState('');
  const [grossBusinessIncome, setGrossBusinessIncome] = useState('');
  const [smeReview, setSmeReview] = useState(EMPTY_SME_REVIEW);
  const [enterpriseTaxProfile, setEnterpriseTaxProfile] = useState('unconfirmed');
  const smeQualified = smeEligibility({
    year: currentYear, capital: paidUpCapital, income: grossBusinessIncome, ...smeReview,
    confirmed: smeReview.confirmed && String(smeReview.assessmentYear) === String(currentYear),
  });

  // Use the same date-only reporting period for setup, statements and imports.
  const getReportingPeriodMonths = () => reportingPeriodMonths(getReportingPeriod({
    currentYear, financialYearEnd, isNewCompany, reportingPeriodStart, reportingPeriodEnd,
  }));

  // V10: Get total months in reporting period
  const getTotalPeriodMonths = () => {
    const months = getReportingPeriodMonths();
    return months.length || 12;
  };
  
  // ========== V9: Persistent Asset ID Generation ==========
  const didMigratePpeIdsRef = useRef(false);
  
  const nextAssetId = () => `PPE-${currentYear}-${newWorkspaceId()}`;

  // FS Snapshots - Delivered packs for versioning
  const [fsSnapshots, setFsSnapshots] = useState([]);
  const [showSnapshotModal, setShowSnapshotModal] = useState(false);
  const [snapshotForm, setSnapshotForm] = useState({
    periodType: 'Monthly',
    periodLabel: '',
    note: '',
    createdBy: 'Accountant'
  });
  
  // Adjustment Log - Track changes between snapshots
  const [adjustmentLog, setAdjustmentLog] = useState([]);
  const [manualJournals, setManualJournals] = useState([]);
  const [statutoryDisclosures,setStatutoryDisclosures] = useState({scope:'',entries:{}});
  const [journalForm, setJournalForm] = useState({ date: '', ref: '', desc: '', amount: '', debit: '', credit: '' });
  const [adjustmentForm, setAdjustmentForm] = useState({
    periodLabel: '',
    type: 'Correction',
    amount: '',
    description: ''
  });
  
  // Cash Voucher Form
  const [cvForm, setCvForm] = useState({
    date: new Date().toISOString().split('T')[0],
    description: '',
    reference: 'CV-001',
    amount: '',
    type: 'out',
    classification: ''
  });
  
  // Accounting Standards options
  const ACCOUNTING_STANDARDS = {
    'MFRS': { name: 'MFRS', fullName: 'Malaysian Financial Reporting Standards', desc: 'Malaysia’s full IFRS Accounting Standards equivalent' },
    'MPERS': { name: 'MPERS', fullName: 'Malaysian Private Entities Reporting Standard', desc: 'Separate framework for qualifying private entities; not full IFRS' },
  };
  
  // Get default standard based on company type
  const getDefaultStandard = (type) => {
    if (type === 'BERHAD') return 'MFRS';
    if (type === 'ENTERPRISE') return '';
    return 'MPERS';
  };
  
  // Config based on company type with overridable standard
  const baseConfig = COMPANY_TYPES[companyType];
  const config = baseConfig ? {
    ...baseConfig,
    standard: statutoryDraftFramework(accountingStandard, companyType).label,
    fullStandard: statutoryDraftFramework(accountingStandard, companyType).label,
  } : null;
  
  // Financial year end display helper
  const fyeMonthNames = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const fyeDisplay = financialYearEnd ? `${fyeMonthNames[parseInt(financialYearEnd)]} ${currentYear}` : '';
  
  // Tax Settings State
  const makeDefaultTaxSettings = () => ({
    // V10: Sdn Bhd SME rates (YA2023 onwards) - 3 tiers
    sdnBhd: {
      tier1Limit: 150000,  // First RM150k @ 15%
      tier1Rate: 15,
      tier2Limit: 450000,  // Next RM450k @ 17% (total up to RM600k)
      tier2Rate: 17,
      tier3Rate: 24,       // Balance @ 24%
    },
    // V10: Non-SME flat rate (when not qualifying for SME)
    nonSmeRate: 24,
    enterprise: { brackets: RESIDENT_RATE_TABLE },
    // Berhad flat rate
    berhad: {
      rate: 24,
    },
    // Corporate deductions (Sdn Bhd / Berhad)
    corporateDeductions: {
      capitalAllowance: '',
      capitalAllowanceManual: '',
      reinvestmentAllowance: '',
      pioneerStatus: '',
      investmentTaxAllowance: '',
      exportIncentive: '',
      rdDeduction: '',
      lossCarryForward: '',
    },
    // Personal/Enterprise deductions (sole prop/partnership)
    personalDeductions: {
      selfRelief: '9000',
      spouseRelief: '',
      childRelief: '',
      parentsMedical: '',
      epfContribution: '',
      lifeInsurance: '',
      educationFees: '',
      medicalExpenses: '',
      lifestyleRelief: '',
      socsoContribution: '',
      privateRetirement: '',
      sspnDeposit: '',
      domesticTravel: '',
      evCharging: '',
    },
    // Non-deductible expenses to be added back (Section 39 ITA 1967)
    addBackExpenses: {
      depreciation: '', // Accounting depreciation (replaced by Capital Allowance)
      generalProvisionBadDebt: '', // General provision for doubtful debts
      entertainmentClients: '', // Entertainment for clients/suppliers (50% disallowed)
      entertainmentPotential: '', // Entertainment for potential customers (100% disallowed)
      privateExpenses: '', // Private or domestic expenses
      finesAndPenalties: '', // Fines, penalties, summons
      donationsUnapproved: '', // Donations to non-approved bodies
      capitalExpenditure: '', // Capital expenditure charged to P&L
      leavePasages: '', // Leave passages (except yearly event in Malaysia)
      excessiveCarLease: '', // Car lease > RM50k/RM100k limit
      excessiveEpfContribution: '', // EPF contribution > 19% of remuneration
      withholdingTaxNotPaid: '', // Payments to non-residents without WHT
      foreignExchangeLossUnrealised: '', // Unrealised forex loss
      provisionForExpenses: '', // General provisions for expenses
      lossOnDisposalAssets: '', // Loss on disposal of capital assets
      clubEntranceFees: '', // Club entrance/membership fees
      taxPenalties: '', // Income tax penalties and appeal costs
      preCommencementExpenses: '', // Pre-commencement/pre-operational expenses
      otherNonDeductible: '', // Other non-deductible expenses
      // V10: Owner's salary (Enterprise only - not deductible for sole prop/partnership)
      ownerSalary: '', // Owner/proprietor salary - must be added back for Enterprise
    },
    // Tax rebates (deducted from tax payable)
    taxRebates: {
      zakat: '', // Zakat paid - rebate up to tax payable amount
      taxRebateIndividual: '', // Individual rebate (if chargeable income <= RM35,000)
      spouseRebate: '', // Spouse rebate
      departureLevyRebate: '', // Departure levy rebate
    }
  });
  const [taxSettings, setTaxSettings] = useState(makeDefaultTaxSettings);
  
  // Non-deductible expenses reference guide (LHDN Section 39 ITA 1967)
  const NON_DEDUCTIBLE_EXPENSES_GUIDE = [
    { 
      category: 'Depreciation & Provisions',
      items: [
        { key: 'depreciation', label: 'Accounting Depreciation Override', tooltip: 'Leave blank to add back posted depreciation automatically. If entered, this replaces the posted amount.' },
        { key: 'generalProvisionBadDebt', label: 'General Bad Debt Provision', tooltip: 'Only specific bad debts written off are deductible. General provisions must be added back.' },
        { key: 'provisionForExpenses', label: 'General Provisions', tooltip: 'Provisions for future expenses are not incurred and must be added back.' },
        { key: 'foreignExchangeLossUnrealised', label: 'Unrealised Forex Loss', tooltip: 'Only realised foreign exchange losses are deductible.' },
      ]
    },
    {
      category: 'Entertainment Expenses',
      items: [
        { key: 'entertainmentClients', label: 'Entertainment (Clients) - 50%', tooltip: 'Entertainment for existing clients/suppliers: only 50% is deductible. Add back the other 50%.' },
        { key: 'entertainmentPotential', label: 'Entertainment (Potential Clients)', tooltip: 'Entertainment for potential customers is 100% non-deductible per Section 39(1)(l) ITA.' },
      ]
    },
    {
      category: 'Private & Capital Expenses',
      items: [
        { key: 'privateExpenses', label: 'Private/Domestic Expenses', tooltip: 'Personal expenses like personal travel, home utilities, personal phone bills are not deductible.' },
        { key: 'capitalExpenditure', label: 'Capital Expenditure in P&L', tooltip: 'Capital items wrongly expensed (e.g., renovation, equipment) must be added back. Claim CA instead.' },
        { key: 'lossOnDisposalAssets', label: 'Loss on Disposal of Assets', tooltip: 'Loss on sale of capital assets is not deductible for tax purposes.' },
        { key: 'preCommencementExpenses', label: 'Pre-Commencement Expenses', tooltip: 'Expenses incurred before business commencement are capital in nature (except Schedule 4B items).' },
      ]
    },
    {
      category: 'Staff & Benefits',
      items: [
        { key: 'ownerSalary', label: 'Owner/Proprietor Salary', tooltip: 'V10: For Enterprise (Sole Prop/Partnership) only. Owner salary is not a deductible business expense and must be added back. This amount will appear as Directors\' Remuneration in the notes.', enterpriseOnly: true },
        { key: 'leavePasages', label: 'Leave Passages', tooltip: 'Leave passages are not deductible except for yearly company events in Malaysia for employees.' },
        { key: 'excessiveEpfContribution', label: 'Excess EPF (>19%)', tooltip: 'Employer EPF contributions exceeding 19% of employee remuneration must be added back.' },
        { key: 'excessiveCarLease', label: 'Excess Car Lease Rental', tooltip: 'Car lease exceeding RM50,000 (or RM100,000 for cars ≤RM150,000) per car per year is disallowed.' },
      ]
    },
    {
      category: 'Fines, Donations & Others',
      items: [
        { key: 'finesAndPenalties', label: 'Fines & Penalties', tooltip: 'All fines, penalties, compounds, and summons are not tax deductible.' },
        { key: 'taxPenalties', label: 'Tax Penalties & Appeal Costs', tooltip: 'Income tax penalties and costs of tax appeals are expressly disallowed.' },
        { key: 'donationsUnapproved', label: 'Unapproved Donations', tooltip: 'Only donations to LHDN-approved institutions are deductible. Unapproved donations must be added back.' },
        { key: 'clubEntranceFees', label: 'Club Entrance/Membership', tooltip: 'Club entrance fees and subscriptions are capital in nature and not deductible.' },
      ]
    },
    {
      category: 'Payments to Non-Residents',
      items: [
        { key: 'withholdingTaxNotPaid', label: 'WHT Not Deducted', tooltip: 'Payments to non-residents (royalties, fees, interest, rent) without deducting withholding tax are disallowed until WHT is paid.' },
      ]
    },
    {
      category: 'Other Non-Deductible',
      items: [
        { key: 'otherNonDeductible', label: 'Other Non-Deductible', tooltip: 'Any other expenses not wholly and exclusively incurred for business purposes.' },
      ]
    },
  ];
  
  // Calculate tax based on settings
  // Returns object with breakdown: { grossTax, zakat, netTax, taxableIncome, brackets }
  const calculateTaxDetailed = (profit, depreciation = res?.is?.dep || 0, otherIncome = res?.is?.oi || 0) => {
    const result = { 
      grossTax: 0, 
      zakat: 0, 
      netTax: 0, 
      taxableIncome: 0, 
      adjustedProfit: 0,
      totalDeductions: 0,
      capitalAllowance: 0,
      availableCA: 0,
      unabsorbedCA: 0,
      individualRebate: 0,
      estimateAvailable: companyType !== 'ENTERPRISE' || (enterpriseTaxProfile === 'resident-sole' && verifiedResidentYear(currentYear)),
      recognizedTaxExpense: 0,
      brackets: [] 
    };
    
    result.adjustedProfit = profit + computeTotalAddBack(depreciation);
    result.availableCA = getCapitalAllowanceSummary().appliedCA;
    // Exclude separately reported other income from this provisional single-business CA cap.
    const allowance = splitAllowance(result.availableCA, result.adjustedProfit - nonNegative(otherIncome));
    result.capitalAllowance = allowance.absorbed;
    result.unabsorbedCA = allowance.unabsorbed;
    result.totalDeductions = allowance.absorbed;
    if (!result.estimateAvailable) return result;

    // Step 3: Apply additional deductions based on company type
    if (companyType === 'ENTERPRISE') {
      // Personal deductions for Enterprise (in addition to CA)
      Object.values(taxSettings.personalDeductions).forEach(v => {
        result.totalDeductions += nonNegative(v);
      });
    } else {
      // Other corporate deductions for Sdn Bhd / Berhad
      Object.entries(taxSettings.corporateDeductions).forEach(([key, v]) => {
        if (key !== 'capitalAllowance' && key !== 'capitalAllowanceManual') {
          result.totalDeductions += nonNegative(v);
        }
      });
    }
    
    result.taxableIncome = Math.max(0, result.adjustedProfit - result.totalDeductions);
    if (result.taxableIncome <= 0) return result;
    
    // Step 4: Calculate gross tax based on company type
    if (companyType === 'SDN_BHD') {
      // V10: Check SME qualification
      if (!smeQualified) {
        // Non-SME: Flat 24%
        result.grossTax = Math.round(result.taxableIncome * (taxSettings.nonSmeRate / 100));
        result.brackets = [{ 
          range: 'All chargeable income (Non-SME)', 
          amount: result.taxableIncome, 
          rate: taxSettings.nonSmeRate, 
          tax: result.grossTax 
        }];
      } else {
        // V10: SME 3-tier calculation (YA2023 onwards)
        const { tier1Limit, tier1Rate, tier2Limit, tier2Rate, tier3Rate } = taxSettings.sdnBhd;
        const tier2Threshold = tier1Limit + tier2Limit; // RM600,000
        
        let tier1Tax = 0, tier2Tax = 0, tier3Tax = 0;
        let tier1Amount = 0, tier2Amount = 0, tier3Amount = 0;
        
        if (result.taxableIncome <= tier1Limit) {
          // Only Tier 1 applies
          tier1Amount = result.taxableIncome;
          tier1Tax = Math.round(tier1Amount * (tier1Rate / 100));
          result.brackets = [{ 
            range: `First RM${tier1Limit.toLocaleString()}`, 
            amount: tier1Amount, 
            rate: tier1Rate, 
            tax: tier1Tax 
          }];
        } else if (result.taxableIncome <= tier2Threshold) {
          // Tier 1 + Tier 2
          tier1Amount = tier1Limit;
          tier2Amount = result.taxableIncome - tier1Limit;
          tier1Tax = Math.round(tier1Amount * (tier1Rate / 100));
          tier2Tax = Math.round(tier2Amount * (tier2Rate / 100));
          result.brackets = [
            { range: `First RM${tier1Limit.toLocaleString()}`, amount: tier1Amount, rate: tier1Rate, tax: tier1Tax },
            { range: `Next RM${tier2Amount.toLocaleString()}`, amount: tier2Amount, rate: tier2Rate, tax: tier2Tax }
          ];
        } else {
          // All 3 tiers
          tier1Amount = tier1Limit;
          tier2Amount = tier2Limit;
          tier3Amount = result.taxableIncome - tier2Threshold;
          tier1Tax = Math.round(tier1Amount * (tier1Rate / 100));
          tier2Tax = Math.round(tier2Amount * (tier2Rate / 100));
          tier3Tax = Math.round(tier3Amount * (tier3Rate / 100));
          result.brackets = [
            { range: `First RM${tier1Limit.toLocaleString()}`, amount: tier1Amount, rate: tier1Rate, tax: tier1Tax },
            { range: `Next RM${tier2Limit.toLocaleString()}`, amount: tier2Amount, rate: tier2Rate, tax: tier2Tax },
            { range: `Balance RM${tier3Amount.toLocaleString()}`, amount: tier3Amount, rate: tier3Rate, tax: tier3Tax }
          ];
        }
        
        result.grossTax = tier1Tax + tier2Tax + tier3Tax;
      }
    }
    
    if (companyType === 'ENTERPRISE') {
      const individual = residentTax(result.taxableIncome, taxSettings.enterprise.brackets);
      result.grossTax = individual.grossTax;
      result.brackets = individual.brackets;
    }

    if (companyType === 'BERHAD') {
      result.grossTax = Math.round(result.taxableIncome * (taxSettings.berhad.rate / 100));
      result.brackets = [{ range: 'All chargeable income', amount: result.taxableIncome, rate: taxSettings.berhad.rate, tax: result.grossTax }];
    }
    
    if (companyType === 'ENTERPRISE') {
      const rebates = personalRebates(result.taxableIncome, result.grossTax, taxSettings.taxRebates?.zakat);
      result.zakat = rebates.zakat;
      result.individualRebate = rebates.individual;
      result.netTax = rebates.netTax;
    } else {
      // Corporate zakat is not an individual tax rebate; no automatic claim.
      result.netTax = result.grossTax;
      result.recognizedTaxExpense = result.netTax;
    }
    return result;
  };

  const computeTotalAddBack = (depreciation = res?.is?.dep || 0) => {
    const { depreciation: override, ...manual } = taxSettings.addBackExpenses || {};
    return depreciationAddBack(depreciation, override) + Object.values(manual).reduce((sum, value) => sum + nonNegative(value), 0);
  };

  // ============================================
  // DASHBOARD METRICS COMPUTATION
  // ============================================
  const [managementPlan, setManagementPlan] = useState({});
  const priorManagementAvailable = (items) => !isNewCompany && items.some(item => moneyValue(item.value) !== null);
  const managementPeriodLabel = period => period ? period.start + ' to ' + period.end : 'Reporting dates unavailable';
  const managementPlanningHtml = (isEN, fmtN) => {
    const months = reportingPeriodMonths(bankReportingPeriod);
    const makeTable = (headers, rows) => '<table><tr>' + headers.map(h => '<th>' + h + '</th>').join('') + '</tr>' +
      rows.map(([label, ...values]) => '<tr><td>' + label + '</td>' + values.map(v => '<td class="r">' + fmtN(v) + '</td>').join('') + '</tr>').join('') + '</table>';
    const metrics = [['revenue', isEN ? 'Revenue' : 'Hasil', res.is.rev], ['pbt', isEN ? 'Profit before tax' : 'Untung sebelum cukai', res.is.pbt]];
    const tables = metrics.map(([metric, label, annual]) => {
      const rows = monthlyComparison(months, managementPlan, metric);
      const shown = rows.filter(row => [row.actual, row.budget, row.forecast].some(v => v !== null));
      if (!shown.length) return '';
      const diff = annualActualCheck(rows, annual);
      return '<h3>' + label + '</h3><p>' + (diff === null ? (isEN ? 'Annual actual tie-out unavailable (missing months).' : 'Perbandingan sebenar tahunan tidak tersedia (bulan tidak lengkap).') :
        (isEN ? 'Monthly actuals less generated FY figure: RM ' : 'Angka bulanan sebenar tolak angka tahun kewangan: RM ') + fmtN(diff)) + '</p>' +
        makeTable(isEN ? ['Month', 'Actual', 'Budget', 'Forecast', 'Actual − Budget', 'Actual − Forecast'] : ['Bulan', 'Sebenar', 'Bajet', 'Ramalan', 'Sebenar − Bajet', 'Sebenar − Ramalan'],
          shown.map(row => [row.label, row.actual, row.budget, row.forecast, row.vsBudget, row.vsForecast]));
    }).join('');
    const outlook = cashOutlook(managementPlan);
    if (!tables && !outlook.length) return '';
    return '<p>' + (isEN ? 'Manually entered planning figures; not posted to the ledger. Blank values are unavailable. All amounts in RM.' :
      'Angka perancangan dimasukkan secara manual dan tidak dipos ke lejar. Nilai kosong tidak tersedia. Semua amaun dalam RM.') + '</p>' +
      tables + (outlook.length ? '<h3>' + (isEN ? 'Three-month cash scenario (not actual)' : 'Senario tunai tiga bulan (bukan angka sebenar)') + '</h3>' +
      makeTable(isEN ? ['Month', 'Opening cash', 'Receipts', 'Payments', 'Projected closing'] : ['Bulan', 'Baki pembuka', 'Terimaan', 'Bayaran', 'Unjuran baki penutup'],
        outlook.map(row => [row.key, row.opening, row.receipts, row.payments, row.closing])) : '');
  };

  // Bank Accounts
  const [banks, setBanks] = useState([]);
  const [newBank, setNewBank] = useState({ name: '', accNo: '' });
  const [selectedBank, setSelectedBank] = useState('');
  const [selectedMonth, setSelectedMonth] = useState('Jan');
  const bankReportingPeriod = getReportingPeriod({
    currentYear, financialYearEnd, isNewCompany, reportingPeriodStart, reportingPeriodEnd,
  });
  const comparativeScope = !isNewCompany && priorPeriodScope(workspaceId, companyName, companyRegNo, bankReportingPeriod, priorFSYear);
  const priorStatutoryPeriod = comparativeScope && savedPriorPeriod.scope === comparativeScope ? savedPriorPeriod : blankPriorPeriod();
  const priorPeriodCheck = checkPriorPeriod(priorStatutoryPeriod, bankReportingPeriod, priorFSYear);
  const updatePriorPeriod = (key, value) => setSavedPriorPeriod(prev => ({
    ...(prev.scope === comparativeScope ? prev : blankPriorPeriod()),
    scope:comparativeScope, [key]:value,
  }));
  const selectedDisclosureFramework = statutoryDraftFramework(accountingStandard, companyType);
  const noteScope = selectedDisclosureFramework.statutoryCompany && ['MFRS','MPERS'].includes(selectedDisclosureFramework.key)
    ? disclosureScope(companyRegNo, companyName, bankReportingPeriod, selectedDisclosureFramework.key) : '';
  const currentStatutoryDisclosures = verifiedDisclosureEntries(statutoryDisclosures, noteScope);
  const updateStatutoryDisclosure = (key, field) => {
    if (!noteScope) return;
    setStatutoryDisclosures(previous => {
      const entries = previous.scope === noteScope ? previous.entries : {};
      return {scope:noteScope,entries:{...entries,[key]:{...emptyDisclosureEntry(),...entries[key],...field}}};
    });
  };
  const bankUploadMonths = [...new Set(reportingPeriodMonths(bankReportingPeriod).map(item => item.name))];
  const bankUploadMonthLabel = month => reportingPeriodMonths(bankReportingPeriod)
    .filter(item => item.name === month).map(item => item.label).join(' / ');
  const activeStatementMonth = bankUploadMonths.includes(selectedMonth) ? selectedMonth : bankUploadMonths[0] || '';

  
  // Bank Statements tracking (bank -> month -> { file, txCount, uploaded })
  const [bankStatements, setBankStatements] = useState({});
  
  // PDF text for manual paste (when PDF can't be parsed)
  const [pdfText, setPdfText] = useState('');
  
  // Prior Year FS - Dynamic structure
  const [priorFSMode, setPriorFSMode] = useState('manual'); // 'manual' or 'upload'
  const [priorFSFile, setPriorFSFile] = useState(null);
  const [priorFSRawData, setPriorFSRawData] = useState([]);
  const [priorFSMapping, setPriorFSMapping] = useState({});
  const [priorFSPastedText, setPriorFSPastedText] = useState(''); // For PDF text paste
  
  // Generate initial Prior FS items from FS_STRUCTURE
  const generateInitialPriorIS = () => {
    const items = [];
    // Revenue
    FS_STRUCTURE.income.revenue.forEach(item => {
      items.push({ id: item.id, label: item.label, value: '', type: 'revenue', section: 'revenue' });
    });
    // Cost of Sales
    FS_STRUCTURE.income.cost_of_sales.forEach(item => {
      items.push({ id: item.id, label: item.label, value: '', type: 'cogs', section: 'cost_of_sales' });
    });
    // Operating Expenses
    FS_STRUCTURE.income.operating_expenses.forEach(item => {
      items.push({ id: item.id, label: item.label, value: '', type: 'expense', section: 'operating_expenses', group: item.group });
    });
    // Other Income
    FS_STRUCTURE.income.other_income.forEach(item => {
      items.push({ id: item.id, label: item.label, value: '', type: 'other_income', section: 'other_income' });
    });
    // Other Expenses
    FS_STRUCTURE.income.other_expenses.forEach(item => {
      items.push({ id: item.id, label: item.label, value: '', type: 'other_expense', section: 'other_expenses' });
    });
    // Finance Costs
    FS_STRUCTURE.income.finance_costs.forEach(item => {
      items.push({ id: item.id, label: item.label, value: '', type: 'finance', section: 'finance_costs' });
    });
    // Tax
    items.push({ id: 'TAX_EXPENSE', label: 'Tax Expense', value: '', type: 'tax', section: 'tax' });
    return items;
  };
  
  const generateInitialPriorBS = () => {
    const items = [];
    // Non-Current Assets - V10: Handle PPE Cost/Acc Dep/NBV structure
    FS_STRUCTURE.balance.non_current_assets.forEach(item => {
      // Skip computed fields (PPE NBV) - it will be calculated from Cost - Acc Dep
      if (item.isComputed) return;
      items.push({ 
        id: item.id, 
        label: item.label, 
        value: '', 
        type: 'nca', 
        section: 'non_current_assets',
        isContra: item.isContra || false, // V10: Mark contra accounts (Acc Dep)
        isGross: item.isGross || false    // V10: Mark gross cost accounts
      });
    });
    // Current Assets
    FS_STRUCTURE.balance.current_assets.forEach(item => {
      items.push({ id: item.id, label: item.label, value: '', type: 'ca', section: 'current_assets' });
    });
    // Non-Current Liabilities
    FS_STRUCTURE.balance.non_current_liabilities.forEach(item => {
      items.push({ id: item.id, label: item.label, value: '', type: 'ncl', section: 'non_current_liabilities' });
    });
    // Current Liabilities
    FS_STRUCTURE.balance.current_liabilities.forEach(item => {
      items.push({ id: item.id, label: item.label, value: '', type: 'cl', section: 'current_liabilities' });
    });
    // Equity (exclude current year profit - that's computed)
    FS_STRUCTURE.balance.equity.filter(item => item.id !== 'CURRENT_YEAR_PROFIT').forEach(item => {
      items.push({ id: item.id, label: item.label, value: '', type: 'equity', section: 'equity' });
    });
    return items;
  };
  
  // Dynamic Prior FS line items - initialized from FS_STRUCTURE
  const [priorISItems, setPriorISItems] = useState(generateInitialPriorIS);
  const [priorBSItems, setPriorBSItems] = useState(generateInitialPriorBS);
  
  // Prior IS depreciation (separate from admin expenses)
  const [priorDepreciation, setPriorDepreciation] = useState('');
  
  // Subledger States
  
  // PPE Asset Categories with MFRS useful life guidelines (Malaysia)
  const PPE_CATEGORIES = {
    'LAND': { label: 'Land', years: 0, rate: 0 }, // Land not depreciated
    'BUILDING': { label: 'Buildings', years: 50, rate: 2 },
    'RENOVATION': { label: 'Renovation & Improvements', years: 10, rate: 10 },
    'PLANT_MACHINERY': { label: 'Plant & Machinery', years: 10, rate: 10 },
    'FACTORY_EQUIPMENT': { label: 'Factory Equipment', years: 10, rate: 10 },
    'OFFICE_EQUIPMENT': { label: 'Office Equipment', years: 10, rate: 10 },
    'FURNITURE_FITTINGS': { label: 'Furniture & Fittings', years: 10, rate: 10 },
    'MOTOR_VEHICLES': { label: 'Motor Vehicles', years: 5, rate: 20 },
    'COMPUTER_EQUIPMENT': { label: 'Computer & IT Equipment', years: 3, rate: 33.33 },
    'ELECTRICAL_FITTINGS': { label: 'Electrical Fittings', years: 10, rate: 10 },
    'AIR_CONDITIONING': { label: 'Air Conditioning', years: 10, rate: 10 },
    'SIGNBOARD': { label: 'Signboard', years: 10, rate: 10 },
    'TOOLS_EQUIPMENT': { label: 'Tools & Small Equipment', years: 5, rate: 20 },
  };
  
  const [ppeRegister, setPpeRegister] = useState([
    // V9 Enhanced PPE Model:
    // { id, assetId, description, category, acquisitionDate, cost, residualValue, accDepBF, 
    //   disposed, disposalDate, disposalProceeds,
    //   includeForCA, taxCategory, qualifyingCost }
  ]);
  const [inventoryLedger, setInventoryLedger] = useState([
    // { id, itemCode, description, qty, unitCost, totalCost, category }
  ]);
  const [rawTradeReceivables, setTradeReceivables] = useState([
    // { id, customerName, invoiceNo, invoiceDate, dueDate, amount, paid, balance }
  ]);
  const [customerReceiptLinks, setCustomerReceiptLinks] = useState([]);
  const receiptContext = React.useMemo(()=>({links:customerReceiptLinks,transactions:txs,invoices:rawTradeReceivables,
    period:bankReportingPeriod,banks}),[customerReceiptLinks,txs,rawTradeReceivables,bankReportingPeriod?.start,bankReportingPeriod?.end,banks]);
  const receiptState = React.useMemo(()=>validateReceiptLinks(receiptContext),[receiptContext]);
  const tradeReceivables = React.useMemo(()=>rawTradeReceivables.map(row=>{
    const amount=receiptState.paid.get(String(row.id));
    return amount ? {...row,paid:(moneyCents(row.paid||0)+amount)/100} : row;
  }),[rawTradeReceivables,receiptState]);
  const customerCollectionIssues = React.useMemo(()=>{
    const errors=[...receiptState.issues];
    if(!rawTradeReceivables.some(row=>row.importKind) && !customerReceiptLinks.length)return errors;
    const opening=rawTradeReceivables.filter(row=>row.importKind==='opening');
    if(opening.length){
      const openingDetail=opening.reduce((sum,row)=>sum+(moneyCents(row.amount)||0),0);
      if(openingDetail!==(moneyCents(ob.trade_receivables)||0))errors.push('Imported opening invoice detail must equal opening trade receivables in the GL.');
    }
    const unmatched=new Set(txs.map((tx,index)=>FSEngine.resolveClassification(tx).code==='RECEIPT_DEBTOR' &&
      !receiptState.byIndex.has(index) && Number(tx.amount)>0 ? index : -1).filter(index=>index>=0));
    const matches=suggestReceiptMatches({invoices:rawTradeReceivables,transactions:txs,period:bankReportingPeriod,classify:tx=>FSEngine.resolveClassification(tx).code});
    for(const m of matches)if(m.explicitRefs && !receiptState.byIndex.has(m.bankIndex))unmatched.add(m.bankIndex);
    if(unmatched.size)errors.push(`${unmatched.size} possible customer receipt(s) still need review. Allocate them or correct the bank classification before generating statements.`);
    return errors;
  },[receiptState,rawTradeReceivables,customerReceiptLinks,ob.trade_receivables,txs,bankReportingPeriod?.start,bankReportingPeriod?.end]);
  const [rawTradePayables, setTradePayables] = useState([
    // { id, supplierName, invoiceNo, invoiceDate, dueDate, amount, paid, balance }
  ]);
  const [supplierPaymentLinks, setSupplierPaymentLinks] = useState([]);
  const [offlineCloseArchives,setOfflineCloseArchives]=useState([]);
  const supplierContext=React.useMemo(()=>({links:supplierPaymentLinks,transactions:txs,invoices:rawTradePayables,
    period:bankReportingPeriod,banks,mode:'supplier',expenseAccounts:invoiceAccounts.AP}),
    [supplierPaymentLinks,txs,rawTradePayables,bankReportingPeriod?.start,bankReportingPeriod?.end,banks]);
  const supplierState=React.useMemo(()=>validateReceiptLinks(supplierContext),[supplierContext]);
  const tradePayables=React.useMemo(()=>rawTradePayables.map(row=>{
    const paid=supplierState.paid.get(String(row.id));
    return paid?{...row,paid:(moneyCents(row.paid||0)+paid)/100}:row;
  }),[rawTradePayables,supplierState]);
  const allocatedBank = index => receiptState.byIndex.has(index)||supplierState.byIndex.has(index);
  const bankClassFor = (tx,index) => receiptState.byIndex.has(index)?'RECEIPT_DEBTOR':
    supplierState.byIndex.has(index)?'PAY_SUPPLIER':FSEngine.resolveClassification(tx).code;
  const supplierPaymentIssues=React.useMemo(()=>{
    const errors=[...supplierState.issues];
    if(!rawTradePayables.some(row=>row.importKind) && !supplierPaymentLinks.length)return errors;
    const opening=rawTradePayables.filter(row=>row.importKind==='opening');
    if(opening.length&&opening.reduce((sum,row)=>sum+(moneyCents(row.amount)||0),0)!==-(moneyCents(ob.trade_payables)||0))
      errors.push('Imported opening supplier bills must equal opening trade payables in the GL.');
    const tagged=txs.map(tx=>{const code=FSEngine.resolveClassification(tx).code;return {...tx,amount:-Number(tx.amount),
      candidateCode: code==='PAY_SUPPLIER'?'RECEIPT_DEBTOR':invoiceAccounts.AP.has(code.toLowerCase())?'SALES':code};});
    const unmatched=new Set(tagged.map((t,index)=>t.candidateCode==='RECEIPT_DEBTOR'&&Number(t.amount)>0&&!supplierState.byIndex.has(index)?index:-1).filter(i=>i>=0));
    const matches=suggestReceiptMatches({invoices:rawTradePayables.map(row=>({...row,customerName:row.supplierName})),
      transactions:tagged,period:bankReportingPeriod,classify:t=>t.candidateCode});
    for(const m of matches)if(m.explicitRefs&&!supplierState.byIndex.has(m.bankIndex))unmatched.add(m.bankIndex);
    if(unmatched.size)errors.push(`${unmatched.size} possible supplier payment(s) still need review. Allocate them or correct the bank classification before generating statements.`);
    return errors;
  },[supplierState,rawTradePayables,supplierPaymentLinks,ob.trade_payables,txs,bankReportingPeriod?.start,bankReportingPeriod?.end]);
  const [otherDebtors, setOtherDebtors] = useState([
    // { id, description, type, amount, remarks }
    // Types: 'DEPOSIT', 'PREPAID', 'ADVANCE', 'LOAN_RECEIVABLE', 'OTHER'
  ]);
  const [otherCreditors, setOtherCreditors] = useState([
    // { id, description, type, amount, remarks }
    // Types: 'ACCRUAL', 'DEPOSIT_RECEIVED', 'ADVANCE_RECEIVED', 'OTHER'
  ]);
  const [cashBankLedger, setCashBankLedger] = useState([
    // { id, accountName, bankName, accountNo, openingBalance, closingBalance, reconciled }
  ]);
  
  // Borrowings Subledgers - NEW
  const [shortTermBorrowings, setShortTermBorrowings] = useState([
    // { id, lender, loanType, loanNo, openingBalance, drawdown, repayment, closingBalance, interestRate, remarks }
    // loanType: 'BANK_OVERDRAFT', 'SHORT_TERM_LOAN', 'HP_CURRENT', 'TRADE_FINANCING', 'OTHER'
  ]);
  const [longTermBorrowings, setLongTermBorrowings] = useState([
    // { id, lender, loanType, loanNo, openingBalance, drawdown, repayment, closingBalance, interestRate, tenureMonths, startDate, remarks }
    // loanType: 'TERM_LOAN', 'HIRE_PURCHASE', 'MORTGAGE', 'DIRECTORS_LOAN', 'RELATED_PARTY_LOAN', 'OTHER'
  ]);
  
  // ========== V9: PPE Asset ID Migration Effect ==========
  // Migrate existing assets that lack assetId (one-time on load)
  React.useEffect(() => {
    if (didMigratePpeIdsRef.current) return;
    if (ppeRegister.length === 0) return;
    
    const needsMigration = ppeRegister.some(a => !a.assetId);
    if (needsMigration) {
      console.log('[V9] Migrating PPE assets to add persistent assetIds...');
      setPpeRegister(prev => prev.map(asset => {
        if (!asset.assetId) {
          return {
            ...asset,
            assetId: nextAssetId(),
            // Add V9 fields with defaults if missing
            disposed: asset.disposed ?? false,
            disposalDate: asset.disposalDate ?? '',
            disposalProceeds: asset.disposalProceeds ?? 0,
            includeForCA: asset.includeForCA ?? true,
            taxCategory: asset.taxCategory ?? asset.category,
            qualifyingCost: asset.qualifyingCost ?? asset.cost
          };
        }
        return asset;
      }));
      didMigratePpeIdsRef.current = true;
    }
  }, [ppeRegister]);
  
  // Subledger helper functions
  const addPPE = () => {
    const id = `ppe_${Date.now()}`;
    const assetId = nextAssetId(); // V9: Persistent asset ID
    setPpeRegister(prev => [...prev, { 
      id, 
      assetId, // V9: Persistent asset ID
      description: '', 
      category: 'OFFICE_EQUIPMENT',
      acquisitionDate: '', 
      cost: 0, 
      residualValue: 0, 
      accDepBF: 0, // Accumulated depreciation brought forward (from prior years)
      // V9: Disposal fields
      disposed: false,
      disposalDate: '',
      disposalProceeds: 0,
      // V9: CA linkage fields
      includeForCA: true,
      taxCategory: 'OFFICE_EQUIPMENT',
      qualifyingCost: 0
    }]);
  };
  
  const updatePPE = (id, field, value) => {
    setPpeRegister(prev => prev.map(item => {
      if (item.id !== id) return item;
      const updated = { ...item, [field]: value };
      // V9: Sync qualifyingCost with cost if not manually set
      if (field === 'qualifyingCost') {
        updated._manualQualifyingCost = true;
        updated.qualifyingCostConfirmed = false;
      }
      if (field === 'cost' && !item._manualQualifyingCost && !(String(item.qualifyingCost) === '0' && Number(item.cost) > 0)) {
        updated.qualifyingCost = value;
        updated.qualifyingCostConfirmed = false;
      }
      if (field === 'taxCategory') {
        updated._manualTaxCategory = true;
        updated.qualifyingCostConfirmed = false;
      }
      // Sync the category only until an explicit tax classification is supplied.
      if (field === 'category' && !item._manualTaxCategory) {
        updated.taxCategory = value;
        updated.qualifyingCostConfirmed = false;
      }
      if (['acquisitionDate', 'firstUseDate', 'disposalDate', 'disposed'].includes(field)) {
        updated.confirmedBasisEnd = '';
      }
      return updated;
    }));
  };
  
  // V9: Mark asset as disposed instead of deleting (preserves audit trail)
  const removePPE = (id) => {
    const today = new Date().toISOString().split('T')[0];
    setPpeRegister(prev => prev.map(item => 
      item.id === id 
        ? { ...item, disposed: true, disposalDate: today }
        : item
    ));
  };
  
  // V9: Permanently delete asset (use with caution - for cleanup only)
  const permanentlyDeletePPE = (id) => setPpeRegister(prev => prev.filter(item => item.id !== id));
  
  // V9: Validate PPE asset (returns array of warnings)
  const validatePpeAsset = (asset) => {
    const warnings = [];
    if (!asset.acquisitionDate) {
      warnings.push('Missing acquisition date');
    } else {
      const acqDate = new Date(asset.acquisitionDate);
      if (isNaN(acqDate.getTime())) {
        warnings.push('Invalid acquisition date');
      }
    }
    if ((parseFloat(asset.cost) || 0) <= 0) {
      warnings.push('Cost must be greater than 0');
    }
    if (asset.disposed && asset.disposalDate) {
      const acqDate = new Date(asset.acquisitionDate);
      const dispDate = new Date(asset.disposalDate);
      if (!isNaN(acqDate.getTime()) && !isNaN(dispDate.getTime()) && dispDate < acqDate) {
        warnings.push('Disposal date cannot be before acquisition date');
      }
    }
    return warnings;
  };
  
  // V9: Calculate pro-rated depreciation by months (for exports/schedules)
  const calcProratedDep = (asset, yearEndDate, targetYear) => {
    const cost = parseFloat(asset.cost) || 0;
    const residual = parseFloat(asset.residualValue) || 0;
    const accDepBF = parseFloat(asset.accDepBF) || 0;
    const categoryInfo = PPE_CATEGORIES[asset.category] || PPE_CATEGORIES['OFFICE_EQUIPMENT'];
    const usefulLife = categoryInfo.years;
    
    // No depreciation for land or fully depreciated assets
    if (usefulLife === 0) return { monthsUsed: 0, proratedDep: 0, warning: null };
    
    const depreciableAmount = Math.max(0, cost - residual);
    const annualDep = depreciableAmount / usefulLife;
    
    // Parse acquisition date
    let acqYear = null, acqMonth = null;
    let warning = null;
    if (asset.acquisitionDate) {
      const acqDate = new Date(asset.acquisitionDate);
      if (!isNaN(acqDate.getTime())) {
        acqYear = acqDate.getFullYear();
        acqMonth = acqDate.getMonth() + 1; // 1-12
      } else {
        warning = 'Invalid acquisition date - assuming full year';
      }
    } else {
      warning = 'Missing acquisition date - assuming full year';
    }
    
    // Determine months used
    let monthsUsed = 12;
    
    if (acqYear !== null) {
      if (acqYear > targetYear) {
        // Asset acquired in future year - no depreciation
        return { monthsUsed: 0, proratedDep: 0, warning: 'Asset not yet acquired' };
      } else if (acqYear === targetYear) {
        // Acquired in current year - prorate from acquisition month (inclusive)
        monthsUsed = 12 - acqMonth + 1;
      }
      // If acqYear < targetYear, full 12 months
    }
    
    // V9: Handle disposal - stop depreciation at disposal month
    if (asset.disposed && asset.disposalDate) {
      const dispDate = new Date(asset.disposalDate);
      if (!isNaN(dispDate.getTime())) {
        const dispYear = dispDate.getFullYear();
        const dispMonth = dispDate.getMonth() + 1;
        
        if (dispYear < targetYear) {
          // Disposed in prior year - no depreciation
          return { monthsUsed: 0, proratedDep: 0, warning: 'Asset disposed in prior year' };
        } else if (dispYear === targetYear) {
          // Disposed in current year - depreciate up to disposal month (inclusive)
          const maxMonths = dispMonth;
          monthsUsed = Math.min(monthsUsed, maxMonths);
        }
      }
    }
    
    // Calculate pro-rated depreciation
    const proratedDep = annualDep * (monthsUsed / 12);
    
    // Cap so accumulated depreciation never exceeds depreciable amount
    const maxAllowedDep = Math.max(0, depreciableAmount - accDepBF);
    const cappedDep = Math.min(proratedDep, maxAllowedDep);
    
    return { monthsUsed, proratedDep: cappedDep, warning };
  };
  
  // Calculate PPE depreciation for each asset
  const calculatePPEDepreciation = (asset) => {
    const cost = parseFloat(asset.cost) || 0;
    const residual = parseFloat(asset.residualValue) || 0;
    const accDepBF = parseFloat(asset.accDepBF) || 0;
    const categoryInfo = PPE_CATEGORIES[asset.category] || PPE_CATEGORIES['OFFICE_EQUIPMENT'];
    const usefulLife = categoryInfo.years;
    
    // No depreciation for land
    if (usefulLife === 0) {
      return { 
        depreciableAmount: 0, 
        annualDep: 0, 
        currentDep: 0, 
        accDepCF: 0, 
        nbv: cost 
      };
    }
    
    const depreciableAmount = Math.max(0, cost - residual);
    const annualDep = depreciableAmount / usefulLife;
    // Book policy: straight-line by calendar month, including the month first in use.
    const serviceDate = asset.bookInServiceDate || asset.acquisitionDate || '';
    const monthIndex = date => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
    const serviceMonth = serviceDate ? monthIndex(serviceDate) : null;
    const start = bankReportingPeriod?.start;
    const end = bankReportingPeriod?.end;
    const months = start && end && serviceDate <= end && Number.isFinite(serviceMonth)
      ? Math.max(0, monthIndex(end) - Math.max(monthIndex(start), serviceMonth) + 1)
      : 0;
    const periodDep = annualDep * months / 12;
    
    // Current year depreciation (capped so total acc dep doesn't exceed depreciable amount)
    const maxAccDep = depreciableAmount;
    const remainingDep = Math.max(0, maxAccDep - accDepBF);
    const currentDep = moneyRound(Math.min(periodDep, remainingDep));
    
    const accDepCF = accDepBF + currentDep; // Accumulated depreciation carried forward
    const nbv = cost - accDepCF;
    
    return { depreciableAmount, annualDep, currentDep, accDepCF, nbv };
  };
  
  // Calculate total Capital Allowance from PPE Register
  // In Malaysia, CA rates differ from accounting depreciation
  // Default CA Rates by asset class (LHDN Malaysia)
  // Reference: Schedule 3 of Income Tax Act 1967
  const DEFAULT_CA_RATES = {
    'LAND': { ia: 0, aa: 0, label: 'Land (No CA)' },
    'BUILDING': { ia: 10, aa: 3, label: 'Industrial Building' },
    'RENOVATION': { ia: 0, aa: 0, label: 'Renovation (S.Deduction)' }, // Special deduction, not CA
    'PLANT_MACHINERY': { ia: 20, aa: 14, label: 'Plant & Machinery' },
    'FACTORY_EQUIPMENT': { ia: 20, aa: 14, label: 'Factory Equipment' },
    'OFFICE_EQUIPMENT': { ia: 20, aa: 10, label: 'Office Equipment' },
    'FURNITURE_FITTINGS': { ia: 20, aa: 10, label: 'Furniture & Fittings' },
    'MOTOR_VEHICLES': { ia: 20, aa: 20, label: 'Motor Vehicles' },
    'COMPUTER_EQUIPMENT': { ia: null, aa: null, label: 'Computer/ICT Equipment (verify scheme)' },
    'ELECTRICAL_FITTINGS': { ia: 20, aa: 10, label: 'Electrical Fittings' },
    'AIR_CONDITIONING': { ia: 20, aa: 10, label: 'Air Conditioning' },
    'SIGNBOARD': { ia: 20, aa: 10, label: 'Signboard' },
    'TOOLS_EQUIPMENT': { ia: 20, aa: 20, label: 'Tools & Equipment' },
    'HEAVY_MACHINERY': { ia: 20, aa: 20, label: 'Heavy Machinery' },
    'ENVIRONMENTAL': { ia: 40, aa: 20, label: 'Environmental Equipment' }, // Accelerated
    'SMALL_VALUE': { ia: 0, aa: 100, label: 'Small Value Asset (<RM2000)' }, // Full write-off
  };
  
  // Old per-browser/per-year CA rate tables are intentionally not read.
  // The published table and the reviewed inputs saved on each asset drive CA.
  // Tax qualification fields are kept on the original PPE or manual row.
  const [caScheduleItems, setCaScheduleItems] = useState([]);
  const getCaPeriod = () => getCaBasisPeriod({
    currentYear, financialYearEnd, isNewCompany, reportingPeriodStart, reportingPeriodEnd
  });
  const getFinalCaItems = () => {
    const byAsset = new Map(caScheduleItems.filter(item => item.assetId).map(item => [item.assetId, item]));
    const linked = new Set();
    const derived = ppeRegister.filter(asset => asset.includeForCA !== false).map(asset => {
      const override = byAsset.get(asset.assetId);
      if (override) linked.add(asset.assetId);
      return {
        ...asset,
        id: `derived_${asset.id}`,
        cost: asset.qualifyingCost,
        category: asset.taxCategory || asset.category,
        ...override,
        // A tax override must not hide a disposal from the register.
        disposed: asset.disposed,
        disposalDate: asset.disposalDate,
        sourceType: 'PPE',
        ppeId: asset.id,
        isOverride: Boolean(override)
      };
    });
    const independent = caScheduleItems.filter(item => !item.assetId || !linked.has(item.assetId))
      .map(item => ({ ...item, staleLink: Boolean(item.assetId) }));
    return [...derived, ...independent];
  };
  const addCAScheduleItem = () => {
    setCaScheduleItems(prev => [...prev, {
      id: `ca_${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}_${Math.random()}`}`, assetId: null, description: '', acquisitionDate: '',
      firstUseDate: '', category: 'OFFICE_EQUIPMENT', cost: '', openingTaxResidual: ''
    }]);
  };
  const updateCAScheduleItem = (id, field, value) => {
    setCaScheduleItems(prev => prev.map(item => item.id !== id ? item : {
      ...item,
      [field]: value,
      ...(['cost', 'category'].includes(field) ? { qualifyingCostConfirmed: false } : {}),
      ...(['acquisitionDate', 'firstUseDate', 'disposalDate'].includes(field) ? { confirmedBasisEnd: '' } : {})
    }));
  };
  const removeCAScheduleItem = (id) => {
    setCaScheduleItems(prev => prev.filter(item => item.id !== id));
  };
  const getCapitalAllowanceSummary = () => {
    const period = getCaPeriod();
    return summariseCapitalAllowance(
      getFinalCaItems(), period, DEFAULT_CA_RATES,
      taxSettings.corporateDeductions?.capitalAllowanceManual
    );
  };

  const addInventoryItem = () => {
    const id = `inv_${Date.now()}`;
    setInventoryLedger(prev => [...prev, { 
      id, itemCode: '', description: '', qty: 0, unitCost: 0, category: ''
    }]);
  };
  
  const updateInventoryItem = (id, field, value) => {
    setInventoryLedger(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };
  
  const removeInventoryItem = (id) => setInventoryLedger(prev => prev.filter(item => item.id !== id));
  
  const addReceivable = () => {
    const id = `ar_${Date.now()}`;
    setTradeReceivables(prev => [...prev, { 
      id, customerName: '', invoiceNo: '', invoiceDate: '', dueDate: '', amount: 0, paid: 0 
    }]);
  };
  
  const updateReceivable = (id, field, value) => {
    if (receiptState.linkedIds.has(String(id))) return;
    setTradeReceivables(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };
  
  const removeReceivable = (id) => { if(!receiptState.linkedIds.has(String(id)))setTradeReceivables(prev => prev.filter(item => item.id !== id)); };
  
  const addPayable = () => {
    const id = `ap_${Date.now()}`;
    setTradePayables(prev => [...prev, { 
      id, supplierName: '', invoiceNo: '', invoiceDate: '', dueDate: '', amount: 0, paid: 0 
    }]);
  };
  
  const updatePayable = (id, field, value) => {
    if(supplierState.linkedIds.has(String(id)))return;
    setTradePayables(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };
  
  const removePayable = (id) => {if(!supplierState.linkedIds.has(String(id)))setTradePayables(prev => prev.filter(item => item.id !== id));};
  
  // Other Debtors helper functions
  const addOtherDebtor = () => {
    const id = `od_${Date.now()}`;
    setOtherDebtors(prev => [...prev, { id, description: '', type: 'DEPOSIT', amount: 0, remarks: '' }]);
  };
  const updateOtherDebtor = (id, field, value) => {
    setOtherDebtors(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };
  const removeOtherDebtor = (id) => setOtherDebtors(prev => prev.filter(item => item.id !== id));
  
  // Other Creditors helper functions
  const addOtherCreditor = () => {
    const id = `oc_${Date.now()}`;
    setOtherCreditors(prev => [...prev, { id, description: '', type: 'ACCRUAL', amount: 0, remarks: '' }]);
  };
  const updateOtherCreditor = (id, field, value) => {
    setOtherCreditors(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };
  const removeOtherCreditor = (id) => setOtherCreditors(prev => prev.filter(item => item.id !== id));
  
  // Cash & Bank helper functions
  const addCashBankAccount = () => {
    const id = `cb_${Date.now()}`;
    setCashBankLedger(prev => [...prev, { id, accountName: '', bankName: '', accountNo: '', openingBalance: 0, closingBalance: 0, reconciled: false }]);
  };
  const updateCashBankAccount = (id, field, value) => {
    setCashBankLedger(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };
  const removeCashBankAccount = (id) => setCashBankLedger(prev => prev.filter(item => item.id !== id));
  
  // Short-Term Borrowings helper functions
  const addShortTermBorrowing = () => {
    const id = `stb_${Date.now()}`;
    setShortTermBorrowings(prev => [...prev, { 
      id, 
      lender: '', 
      loanType: 'SHORT_TERM_LOAN', 
      loanNo: '', 
      openingBalance: 0, 
      drawdown: 0, 
      repayment: 0, 
      interestRate: 0,
      remarks: '' 
    }]);
  };
  const updateShortTermBorrowing = (id, field, value) => {
    setShortTermBorrowings(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };
  const removeShortTermBorrowing = (id) => setShortTermBorrowings(prev => prev.filter(item => item.id !== id));
  
  // Long-Term Borrowings helper functions
  const addLongTermBorrowing = () => {
    const id = `ltb_${Date.now()}`;
    setLongTermBorrowings(prev => [...prev, { 
      id, 
      lender: '', 
      loanType: 'TERM_LOAN', 
      loanNo: '', 
      openingBalance: 0, 
      drawdown: 0, 
      repayment: 0, 
      interestRate: 0,
      tenureMonths: 60,
      startDate: '',
      remarks: '' 
    }]);
  };
  const updateLongTermBorrowing = (id, field, value) => {
    setLongTermBorrowings(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };
  const removeLongTermBorrowing = (id) => setLongTermBorrowings(prev => prev.filter(item => item.id !== id));
  
  // Calculate subledger totals
  const subledgerTotals = React.useMemo(() => {
    // PPE - calculate NBV and depreciation using the category-based calculation
    const ppeTotal = ppeRegister.reduce((acc, item) => {
      const cost = parseFloat(item.cost) || 0;
      const accDepBF = parseFloat(item.accDepBF) || 0;
      const dep = calculatePPEDepreciation(item);
      
      return { 
        cost: acc.cost + cost, 
        accDepBF: acc.accDepBF + accDepBF,
        currentDep: acc.currentDep + dep.currentDep,
        accDepCF: acc.accDepCF + dep.accDepCF, 
        nbv: acc.nbv + dep.nbv
      };
    }, { cost: 0, accDepBF: 0, currentDep: 0, accDepCF: 0, nbv: 0 });
    
    // Inventory
    const invTotal = inventoryLedger.reduce((acc, item) => {
      const qty = parseFloat(item.qty) || 0;
      const unitCost = parseFloat(item.unitCost) || 0;
      return acc + (qty * unitCost);
    }, 0);
    
    // Trade Receivables
    const arTotal = tradeReceivables.reduce((acc, item) => {
      const amount = parseFloat(item.amount) || 0;
      const paid = parseFloat(item.paid) || 0;
      return acc + (amount - paid);
    }, 0);
    
    // Trade Payables
    const apTotal = tradePayables.reduce((acc, item) => {
      const amount = parseFloat(item.amount) || 0;
      const paid = parseFloat(item.paid) || 0;
      return acc + (amount - paid);
    }, 0);
    
    // Other Debtors (Receivables)
    const odTotal = otherDebtors.reduce((acc, item) => {
      return acc + (parseFloat(item.amount) || 0);
    }, 0);
    
    // Other Creditors (Payables)
    const ocTotal = otherCreditors.reduce((acc, item) => {
      return acc + (parseFloat(item.amount) || 0);
    }, 0);
    
    // Cash & Bank - V10: Auto-calculate closing balances from transactions
    // For each bank in banks[], calculate: Opening + Net Movement
    const bankBalances = banks.map(bank => {
      const bankName = bank.name;
      const obKey = `bank_${bankName.toLowerCase().replace(/\s+/g, '_')}`;
      
      // V10 FIX: Check cashBankLedger first for opening balance (user-entered takes priority)
      const ledgerEntry = cashBankLedger.find(c => 
        c.accountName?.toLowerCase().includes(bankName.toLowerCase()) ||
        c.bankName?.toLowerCase().includes(bankName.toLowerCase())
      );
      const opening = ledgerEntry 
        ? (parseFloat(ledgerEntry.openingBalance) || 0)
        : (parseFloat(ob[obKey]) || 0);
      
      // Sum all transactions for this bank
      const bankTxs = txs.filter(tx => tx.bankAccount === bankName);
      let deposits = 0;
      let withdrawals = 0;
      
      bankTxs.forEach(tx => {
        const amt = parseFloat(tx.amount) || 0;
        // V10 FIX: Use amount sign to determine direction
        // Positive amount = deposit/credit
        // Negative amount = withdrawal/debit
        if (amt > 0) {
          deposits += amt;
        } else if (amt < 0) {
          withdrawals += Math.abs(amt);
        }
      });
      
      const closing = opening + deposits - withdrawals;
      
      return {
        id: bank.id,
        bankName: bankName,
        accountNo: bank.accNo || '',
        openingBalance: opening,
        deposits: deposits,
        withdrawals: withdrawals,
        closingBalance: closing,
        txCount: bankTxs.length,
        // V10: Store ledger closing for comparison
        ledgerClosing: ledgerEntry ? (parseFloat(ledgerEntry.closingBalance) || 0) : null
      };
    });
    
    // Also include Cash account from cashBankLedger (petty cash)
    const cashAccount = cashBankLedger.find(c => c.accountName?.toLowerCase().includes('cash') || c.bankName?.toLowerCase().includes('cash'));
    let cashClosing = 0;
    if (cashAccount) {
      // For cash account, use manual entry or calculate from cash vouchers
      const cashOpening = parseFloat(cashAccount.openingBalance) || 0;
      const matches = matchCashTransfers(
        [...txs, ...cashTxs], banks, tx => FSEngine.resolveClassification(tx).type === 'cash_transfer');
      const postedTransfers = new Set([...matches.byStatement.values()].map(match => match.voucher));
      const movement = cashTxs.reduce((total, tx) => {
        if ((tx.transferDirection || tx.classification === 'CASH_TRANSFER') && !postedTransfers.has(tx)) return total;
        return total + (Number(tx.amount) || 0);
      }, 0);
      cashClosing = cashOpening + movement;
    }
    
    // V10: Total cash & bank - USE LEDGER CLOSING (bank statement balance) as source of truth
    // The ledger closing is what the user entered from actual bank statements
    // The calculated closing is for reconciliation purposes only
    const cashTotal = bankBalances.reduce((acc, b) => {
      // Use ledger closing if available (bank statement balance), otherwise use calculated
      return acc + (b.ledgerClosing !== null ? b.ledgerClosing : b.closingBalance);
    }, 0) + (cashAccount ? (parseFloat(cashAccount.closingBalance) || cashClosing) : cashClosing);
    
    // Short-Term Borrowings
    const stBorrTotal = shortTermBorrowings.reduce((acc, item) => {
      const opening = parseFloat(item.openingBalance) || 0;
      const drawdown = parseFloat(item.drawdown) || 0;
      const repayment = parseFloat(item.repayment) || 0;
      return acc + (opening + drawdown - repayment);
    }, 0);
    
    // Long-Term Borrowings
    const ltBorrTotal = longTermBorrowings.reduce((acc, item) => {
      const opening = parseFloat(item.openingBalance) || 0;
      const drawdown = parseFloat(item.drawdown) || 0;
      const repayment = parseFloat(item.repayment) || 0;
      return acc + (opening + drawdown - repayment);
    }, 0);
    
    // Calculate total drawdowns and repayments for Cash Flow
    const totalDrawdowns = shortTermBorrowings.reduce((acc, item) => acc + (parseFloat(item.drawdown) || 0), 0) +
                          longTermBorrowings.reduce((acc, item) => acc + (parseFloat(item.drawdown) || 0), 0);
    const totalRepayments = shortTermBorrowings.reduce((acc, item) => acc + (parseFloat(item.repayment) || 0), 0) +
                           longTermBorrowings.reduce((acc, item) => acc + (parseFloat(item.repayment) || 0), 0);
    
    // Opening balances for borrowings
    const stBorrOpening = shortTermBorrowings.reduce((acc, item) => acc + (parseFloat(item.openingBalance) || 0), 0);
    const ltBorrOpening = longTermBorrowings.reduce((acc, item) => acc + (parseFloat(item.openingBalance) || 0), 0);

    // MAA FIX-6: Sum disposal proceeds from PPE assets disposed in the current financial year
    const fyInt = parseInt(currentYear);
    const ppeDisposalProceeds = ppeRegister.reduce((sum, a) => {
      if (!a.disposed || !a.disposalDate) return sum;
      const dispDate = new Date(a.disposalDate);
      if (isNaN(dispDate.getTime())) return sum;
      if (dispDate.getFullYear() !== fyInt) return sum;
      return sum + (parseFloat(a.disposalProceeds) || 0);
    }, 0);

    return {
      ppe: ppeTotal,
      inventory: invTotal,
      receivables: arTotal,
      payables: apTotal,
      otherDebtors: odTotal,
      otherCreditors: ocTotal,
      cashBank: cashTotal,
      // V10: Bank balances breakdown for Cash & Bank subledger
      bankBalances: bankBalances,
      cashClosing: cashClosing,
      shortTermBorrowings: stBorrTotal,
      longTermBorrowings: ltBorrTotal,
      borrowingsDrawdowns: totalDrawdowns,
      borrowingsRepayments: totalRepayments,
      stBorrOpening: stBorrOpening,
      ltBorrOpening: ltBorrOpening,
      // Flags to indicate if user has entered data in borrowings subledgers
      hasSTBorrowings: shortTermBorrowings.length > 0,
      hasLTBorrowings: longTermBorrowings.length > 0,
      // MAA FIX-6: PPE disposal proceeds for CF Investing
      ppeDisposalProceeds: ppeDisposalProceeds,
    };
  }, [bankReportingPeriod?.start, bankReportingPeriod?.end, ppeRegister, inventoryLedger, tradeReceivables, tradePayables, otherDebtors, otherCreditors, cashBankLedger, shortTermBorrowings, longTermBorrowings, banks, txs, cashTxs, ob, currentYear]);
  
  // Add new line item
  // Add new line item with specific type
  const addPriorISItem = (type = 'expense') => {
    const id = `custom_is_${Date.now()}`;
    setPriorISItems(prev => [...prev, { id, label: 'New Item', value: '', type, mapped: '', custom: true }]);
  };
  
  const addPriorBSItem = (type = 'ca') => {
    const id = `custom_bs_${Date.now()}`;
    setPriorBSItems(prev => [...prev, { id, label: 'New Item', value: '', type, mapped: '', custom: true }]);
  };
  
  const removePriorISItem = (id) => setPriorISItems(prev => prev.filter(item => item.id !== id));
  const removePriorBSItem = (id) => setPriorBSItems(prev => prev.filter(item => item.id !== id));
  
  const updatePriorISItem = (id, field, value) => {
    setPriorISItems(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };
  
  const updatePriorBSItem = (id, field, value) => {
    setPriorBSItems(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };
  
  // Parse uploaded Prior FS file (CSV/Excel)
  const handlePriorFSUpload = async (e) => {
    const file = e.target.files[0];
    if (!file || sessionLoadLock.current) return;
    const epoch = workspaceEpoch.current;
    
    setPriorFSFile(file);
    const fileName = file.name.toLowerCase();
    
    try {
      if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls')) {
        // Excel file - read all sheets
        const arrayBuffer = await file.arrayBuffer();
        if (epoch !== workspaceEpoch.current) return;
        const workbook = XLSX.read(arrayBuffer, { type: 'array', cellDates: true });
        const data = [];
        
        // Process each sheet
        workbook.SheetNames.forEach((sheetName, sheetIdx) => {
          const worksheet = workbook.Sheets[sheetName];
          const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
          
          jsonData.forEach((row, rowIdx) => {
            if (!Array.isArray(row) || row.length < 2) return;
            
            // Find label and value in row
            let label = '';
            let value = null;
            
            row.forEach(cell => {
              if (cell === null || cell === undefined || cell === '') return;
              const cellStr = String(cell).trim();
              const numStr = cellStr.replace(/[,\s()RM$]/gi, '');
              const num = parseFloat(numStr);
              
              if (!isNaN(num) && value === null && numStr !== '') {
                // Check if negative (in parentheses)
                value = cellStr.includes('(') ? -Math.abs(num) : num;
              } else if (cellStr && !label && isNaN(parseFloat(cellStr.replace(/[,\s]/g, '')))) {
                label = cellStr;
              }
            });
            
            if (label && value !== null) {
              data.push({ 
                idx: data.length, 
                label, 
                value, 
                cells: row.map(c => String(c || '')),
                sheet: sheetName,
                sheetIdx
              });
            }
          });
        });
        
        setPriorFSRawData(data);
        setLogs(prev => [...prev, { 
          t: 'ok', 
          m: `✓ Excel: ${data.length} items from ${workbook.SheetNames.length} sheets (${workbook.SheetNames.join(', ')})` 
        }]);
        
      } else if (fileName.endsWith('.pdf')) {
        // PDF file - show instruction for manual paste
        setLogs(prev => [...prev, { 
          t: 'warn', 
          m: `📄 PDF detected. Please open the PDF, copy (Ctrl+A, Ctrl+C) and paste the text below.` 
        }]);
        setPriorFSRawData([]);
        // Show the PDF paste area
        setPriorFSMode('upload');
        
      } else {
        // CSV/TXT file
        const text = await file.text();
        if (epoch !== workspaceEpoch.current) return;
        const lines = text.split('\n').filter(l => l.trim());
        const data = [];
        
        lines.forEach((line, idx) => {
          // Try to parse as CSV
          const cells = line.split(/[,\t]/).map(c => c.trim().replace(/^["']|["']$/g, ''));
          if (cells.length >= 2) {
            // Find numeric value in the row
            let label = '';
            let value = null;
            
            cells.forEach(cell => {
              const numStr = cell.replace(/[,\s()RM$]/gi, '');
              const num = parseFloat(numStr);
              if (!isNaN(num) && value === null && numStr !== '') {
                value = cell.includes('(') ? -Math.abs(num) : num;
              } else if (cell && !label && isNaN(parseFloat(cell.replace(/[,\s]/g, '')))) {
                label = cell;
              }
            });
            
            if (label && value !== null) {
              data.push({ idx, label, value, cells });
            }
          }
        });
        
        setPriorFSRawData(data);
        setLogs(prev => [...prev, { t: 'ok', m: `✓ Parsed ${data.length} line items from ${file.name}` }]);
      }
    } catch (err) {
      if (epoch !== workspaceEpoch.current) return;
      setLogs(prev => [...prev, { t: 'err', m: `✗ Error reading file: ${err.message}` }]);
    }
  };
  
  // Parse pasted PDF text for Prior FS
  const parsePriorFSText = (text) => {
    if (!text.trim()) return;
    
    const lines = text.split('\n').filter(l => l.trim());
    const data = [];
    
    lines.forEach((line, idx) => {
      // Skip header-like lines
      if (line.match(/^(note|rm|page|\d{4}|total|as at|for the)/i) && line.length < 50) return;
      
      // Try multiple parsing strategies
      // Strategy 1: Label followed by number(s)
      const match1 = line.match(/^(.+?)\s+([\d,]+(?:\.\d{2})?)\s*(?:[\d,]+(?:\.\d{2})?)?\s*$/);
      // Strategy 2: Number in parentheses (negative)
      const match2 = line.match(/^(.+?)\s+\(([\d,]+(?:\.\d{2})?)\)\s*$/);
      // Strategy 3: Just looking for any label-value pair
      const match3 = line.match(/^([A-Za-z][A-Za-z\s&,\-]+?)\s{2,}([\d,]+(?:\.\d{2})?)/);
      
      let label = '';
      let value = null;
      
      if (match2) {
        label = match2[1].trim();
        value = -parseFloat(match2[2].replace(/,/g, ''));
      } else if (match1) {
        label = match1[1].trim();
        value = parseFloat(match1[2].replace(/,/g, ''));
      } else if (match3) {
        label = match3[1].trim();
        value = parseFloat(match3[2].replace(/,/g, ''));
      }
      
      // Filter out non-meaningful labels
      if (label && value !== null && label.length > 2 && !label.match(/^\d+$/) && Math.abs(value) > 0) {
        data.push({ idx: data.length, label, value, source: 'pdf' });
      }
    });
    
    setPriorFSRawData(data);
    setLogs(prev => [...prev, { t: 'ok', m: `✓ Parsed ${data.length} items from pasted text` }]);
  };
  
  // Auto-map uploaded data to FS items
  const autoMapPriorFS = () => {
    // Keywords map using actual FS_STRUCTURE IDs (uppercase)
    const keywords = {
      // Income Statement - map by ID
      SALES: ['revenue', 'sales', 'turnover', 'income from operations', 'jualan', 'pendapatan'],
      PURCHASE: ['cost of sales', 'cost of goods', 'cogs', 'direct costs', 'kos jualan', 'purchase'],
      DIRECT_LABOUR: ['direct labour', 'direct labor', 'buruh langsung'],
      DEPRECIATION: ['depreciation', 'susutnilai', 'amortisation', 'amortization'],
      SALARY: ['salary', 'wages', 'staff cost', 'employee', 'gaji'],
      RENT: ['rental', 'rent', 'sewa'],
      UTILITIES: ['utility', 'utilities', 'electric', 'water', 'tnb', 'air'],
      INTEREST_INC: ['interest income', 'pendapatan faedah'],
      INTEREST_EXP: ['interest expense', 'finance cost', 'borrowing cost', 'kos kewangan', 'faedah'],
      TAX_EXPENSE: ['tax', 'taxation', 'income tax', 'cukai'],
      
      // Balance Sheet - Assets
      PPE: ['property plant equipment', 'ppe', 'fixed asset', 'net book value', 'nbv', 'aset tetap'],
      INTANGIBLES: ['intangible', 'goodwill', 'trademark'],
      INVESTMENTS: ['investment', 'pelaburan'],
      INVENTORY: ['inventory', 'stock', 'inventories', 'inventori'],
      TRADE_RECEIVABLES: ['trade receivable', 'accounts receivable', 'debtors', 'penghutang dagangan'],
      OTHER_RECEIVABLES: ['other receivable', 'prepaid', 'deposit', 'penghutang lain'],
      CASH_BANK: ['cash', 'bank', 'cash and cash equivalent', 'tunai'],
      
      // Balance Sheet - Liabilities
      LONG_TERM_LOAN: ['long term', 'term loan', 'long-term borrowing', 'pinjaman jangka panjang'],
      DEFERRED_TAX: ['deferred tax', 'cukai tertunda'],
      SHORT_TERM_LOAN: ['short term borrowing', 'bank overdraft', 'pinjaman jangka pendek', 'loan'],
      TRADE_PAYABLES: ['trade payable', 'accounts payable', 'creditors', 'pemiutang dagangan'],
      OTHER_PAYABLES: ['other payable', 'accrual', 'accrued', 'pemiutang lain'],
      TAX_PAYABLE: ['tax payable', 'cukai kena bayar'],
      
      // Balance Sheet - Equity
      SHARE_CAPITAL: ['share capital', 'issued capital', 'paid-up capital', 'modal saham'],
      RETAINED_PROFITS: ['retained', 'accumulated profit', 'retained earning', 'keuntungan terkumpul'],
    };
    
    let mapped = 0;
    
    // Items that should always be positive (assets, revenue, expenses as absolute values)
    // Use actual IDs from FS_STRUCTURE
    const alwaysPositive = ['SALES', 'SERVICE_REVENUE', 'PURCHASE', 'DIRECT_COSTS', 'SALARY', 'RENT', 
      'UTILITIES', 'DEPRECIATION', 'OFFICE_SUPPLIES', 'PROFESSIONAL_FEES', 'MARKETING', 'TRANSPORT',
      'ENTERTAINMENT', 'INSURANCE', 'REPAIR_MAINTENANCE', 'TELEPHONE', 'BANK_CHARGES', 'MISC_EXPENSE',
      'INTEREST_EXP', 'TAX_EXPENSE', 'PPE', 'INTANGIBLES', 'INVESTMENTS',
      'INVENTORY', 'TRADE_RECEIVABLES', 'OTHER_RECEIVABLES', 'CASH_BANK', 'LONG_TERM_LOAN', 'DEFERRED_TAX',
      'SHORT_TERM_LOAN', 'TRADE_PAYABLES', 'OTHER_PAYABLES', 'TAX_PAYABLE', 'SHARE_CAPITAL', 'RETAINED_PROFITS'];
    
    // Map IS items
    setPriorISItems(prev => prev.map(item => {
      const kws = keywords[item.id] || [item.label.toLowerCase()];
      const match = priorFSRawData.find(d => 
        kws.some(kw => d.label.toLowerCase().includes(kw))
      );
      if (match) {
        mapped++;
        // Use abs for items that should be positive, keep sign for others
        const value = alwaysPositive.includes(item.id) ? Math.abs(match.value) : match.value;
        return { ...item, value: String(value), mapped: match.label };
      }
      return item;
    }));
    
    // Map BS items
    setPriorBSItems(prev => prev.map(item => {
      const kws = keywords[item.id] || [item.label.toLowerCase()];
      const match = priorFSRawData.find(d => 
        kws.some(kw => d.label.toLowerCase().includes(kw))
      );
      if (match) {
        mapped++;
        // Use abs for items that should be positive (all BS items in presentation)
        const value = alwaysPositive.includes(item.id) ? Math.abs(match.value) : match.value;
        return { ...item, value: String(value), mapped: match.label };
      }
      return item;
    }));
    
    setLogs(prev => [...prev, { t: 'ok', m: `✓ Auto-mapped ${mapped} items` }]);
  };

  // Calculate prior year totals from dynamic items
  const priorCalc = (() => {
    const calc = { revenue: 0, cos: 0, depreciation: 0, admin: 0, oi: 0, oe: 0, fin: 0, tax: 0 };
    
    priorISItems.forEach(item => {
      const val = parseFloat(item.value) || 0;
      if (item.section === 'revenue' || item.type === 'revenue') calc.revenue += val;
      else if (item.section === 'cost_of_sales' || item.type === 'cogs') calc.cos += val;
      else if (item.section === 'operating_expenses' || item.type === 'expense') {
        if (item.id === 'DEPRECIATION') calc.depreciation += val;
        calc.admin += val;
      }
      else if (item.section === 'other_income' || item.type === 'other_income') calc.oi += val;
      else if (item.section === 'other_expenses' || item.type === 'other_expense') calc.oe += val;
      else if (item.section === 'finance_costs' || item.type === 'finance') calc.fin += val;
      else if (item.section === 'tax' || item.type === 'tax') calc.tax += val;
    });
    
    calc.gp = calc.revenue - calc.cos;
    calc.totalAdminWithDep = calc.admin; // Admin already includes depreciation
    calc.op = calc.gp - calc.admin;
    calc.pbt = calc.op + calc.oi - calc.oe - calc.fin;
    calc.np = calc.pbt - calc.tax;
    
    // BS calculations
    calc.nca = 0; calc.ca = 0; calc.ncl = 0; calc.cl = 0; calc.equity = 0;
    // V10: PPE with Cost and Acc Dep breakdown
    calc.ppeCost = 0;    // PPE at Cost
    calc.ppeAccDep = 0;  // Accumulated Depreciation
    calc.ppe = 0;        // NBV (computed)
    calc.intangibles = 0; calc.investments = 0;
    calc.bank = 0; calc.tr = 0; calc.or = 0; calc.inv = 0; 
    calc.ltLoan = 0; calc.defTax = 0; calc.taxPrepaid = 0;
    calc.loan = 0; calc.tp = 0; calc.op_pay = 0; calc.taxPay = 0; calc.gstSst = 0;
    calc.cap = 0; calc.ret = 0; calc.reserves = 0;
    
    priorBSItems.forEach(item => {
      const val = parseFloat(item.value) || 0;
      // V10: Handle contra accounts (Acc Dep) - subtract from NCA total
      if (item.type === 'nca') {
        if (item.isContra) {
          calc.nca -= Math.abs(val); // Contra account reduces NCA
        } else {
          calc.nca += val;
        }
      }
      else if (item.type === 'ca') calc.ca += val;
      else if (item.type === 'ncl') calc.ncl += val;
      else if (item.type === 'cl') calc.cl += val;
      else if (item.type === 'equity') calc.equity += val;
      
      // Individual mappings using new IDs
      // V10: Handle PPE breakdown
      if (item.id === 'PPE_COST') calc.ppeCost = val;
      if (item.id === 'PPE_ACC_DEP') calc.ppeAccDep = Math.abs(val); // Store as positive
      if (item.id === 'PPE') calc.ppe = val; // Legacy support
      if (item.id === 'INTANGIBLES') calc.intangibles = val;
      if (item.id === 'INVESTMENTS') calc.investments = val;
      if (item.id === 'CASH_BANK') calc.bank = val;
      if (item.id === 'TAX_PREPAID') calc.taxPrepaid = val;
      if (item.id === 'TRADE_RECEIVABLES') calc.tr = val;
      if (item.id === 'OTHER_RECEIVABLES') calc.or = val;
      if (item.id === 'INVENTORY') calc.inv = val;
      if (item.id === 'LONG_TERM_LOAN') calc.ltLoan = val;
      if (item.id === 'DEFERRED_TAX') calc.defTax = val;
      if (item.id === 'SHORT_TERM_LOAN') calc.loan = val;
      if (item.id === 'TRADE_PAYABLES') calc.tp = val;
      if (item.id === 'OTHER_PAYABLES') calc.op_pay = val;
      if (item.id === 'TAX_PAYABLE') calc.taxPay = val;
      if (item.id === 'GST_SST_PAYABLE') calc.gstSst = val;
      if (item.id === 'SHARE_CAPITAL') calc.cap = val;
      if (item.id === 'RETAINED_PROFITS') calc.ret = val;
      if (item.id === 'RESERVES') calc.reserves = val;
    });
    
    // V10: Calculate PPE NBV from Cost - Acc Dep if using new structure
    if (calc.ppeCost > 0) {
      calc.ppe = calc.ppeCost - calc.ppeAccDep;
    }
    
    calc.totA = calc.nca + calc.ca;
    calc.totL = calc.ncl + calc.cl;
    calc.totE = calc.equity;
    calc.totLE = calc.totL + calc.totE;
    calc.diff = calc.totA - calc.totLE; // Difference should be 0
    calc.balanced = Math.abs(calc.diff) < 0.01;
    
    return calc;
  })();
  
  // Legacy priorIS/priorBS for backward compatibility
  const priorIS = {
    revenue: String(priorCalc.revenue),
    cost_of_sales: String(priorCalc.cos),
    depreciation: String(priorCalc.depreciation),
    admin_expenses: String(priorCalc.admin),
    other_income: String(priorCalc.oi),
    other_expenses: String(priorCalc.oe),
    finance_costs: String(priorCalc.fin),
    tax: String(priorCalc.tax),
  };
  
  const priorBS = {
    // V10: PPE with cost and acc dep breakdown
    ppe_cost: String(priorCalc.ppeCost),
    ppe_acc_dep: String(priorCalc.ppeAccDep),
    ppe: String(priorCalc.ppe), // NBV for backward compatibility
    intangibles: String(priorCalc.intangibles),
    investments: String(priorCalc.investments),
    bank: String(priorCalc.bank),
    trade_receivables: String(priorCalc.tr),
    other_receivables: String(priorCalc.or),
    inventory: String(priorCalc.inv),
    long_term_loan: String(priorCalc.ltLoan),
    deferred_tax: String(priorCalc.defTax),
    loan: String(priorCalc.loan),
    trade_payables: String(priorCalc.tp),
    other_payables: String(priorCalc.op_pay),
    tax_payable: String(priorCalc.taxPay),
    tax_prepaid: String(priorCalc.taxPrepaid),
    gst_sst: String(priorCalc.gstSst),
    share_capital: String(priorCalc.cap),
    retained_profits: String(priorCalc.ret),
    reserves: String(priorCalc.reserves),
  };

  // Add bank account
  const addBank = () => {
    const name = newBank.name.trim();
    if (name) {
      const id = name.toLowerCase().replace(/\s+/g, '_');
      if (banks.some(b => b.id === id || b.name.trim().toLowerCase().replace(/\s+/g, '_') === id)) {
        alert('Use a distinct name for each bank account.');
        return;
      }
      setBanks(prev => [...prev, { id, name, accNo: newBank.accNo }]);
      // Initialize statements tracking for this bank
      const stmts = {};
      MONTHS.forEach(m => { stmts[m] = { uploaded: false, txCount: 0, file: null }; });
      setBankStatements(prev => ({ ...prev, [id]: stmts }));
      setNewBank({ name: '', accNo: '' });
      setLogs(prev => [...prev, { t: 'ok', m: `✓ Added bank: ${newBank.name}` }]);
    }
  };

  // Remove bank/month rows and the saved import identities together.
  const removeStatementTxs = (bankId, month) => {
    if (bankImportLock.current) return;
    const bankName = banks.find(b => b.id === bankId)?.name || bankId;
    const scope = { bankId, bankName, month };
    const toRemove = txs.filter(tx => belongsToStatement(tx, scope)).length;
    setTxs(prev => prev.filter(tx => !belongsToStatement(tx, scope)));
    setBankStatements(prev => ({
      ...prev,
      [bankId]: { ...prev[bankId], [month]: { uploaded: false, txCount: 0, file: null } },
    }));
    setSuggestedObFromBank(prev => {
      const key = `bank_${bankName.toLowerCase().replace(/\s+/g, '_')}`;
      if (prev[key]?.month !== month) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setLogs(prev => [...prev, { t: 'ok', m: `✓ Cleared statement for ${bankName} - ${month} (${toRemove} transactions removed)` }]);
  };

  const openStatementScope = () => ({
    bankId: selectedBank,
    bankName: banks.find(b => b.id === selectedBank)?.name || selectedBank,
    month: activeStatementMonth,
  });

  const applyBankImport = ({ parsed, fileName, scope, transactions, statement }) => {
    const invalid = findOutOfPeriodTransactions(parsed.transactions, bankReportingPeriod);
    if (parsed.invalidDateRows.length || invalid.length) {
      const notes = [];
      if (parsed.invalidDateRows.length) notes.push(`invalid or ambiguous posted date on rows ${parsed.invalidDateRows.slice(0, 5).join(', ')}`);
      if (invalid.length) notes.push(`posted date outside reporting period ${bankReportingPeriod.start} to ${bankReportingPeriod.end}: ${[...new Set(invalid.map(tx => tx.date))].slice(0, 5).join(', ')}`);
      setLogs(prev => [...prev, { t: 'err', m: `✗ ${fileName}: no transactions added; ${notes.join('; ')}. Correct the source or the reporting period and retry.` }]);
      return { status: 'invalid-date' };
    }
    const plan = planStatementImport({
      transactions, statement, scope, rows: parsed.transactions, file: fileName,
    });
    if (plan.status === 'duplicate' || plan.status === 'overlap') {
      const reason = plan.status === 'duplicate'
        ? 'Already imported. No transactions added.'
        : 'Overlaps transactions already imported. Nothing was added. Review the source rows, or use Remove & Re-upload for a replacement.';
      setLogs(prev => [...prev, { t: 'warn', m: `⚠ ${fileName} (${scope.bankName} - ${scope.month}): ${reason}` }]);
      return plan;
    }

    if (parsed.openingBalance !== null) {
      const obKey = `bank_${scope.bankName.toLowerCase().replace(/\s+/g, '_')}`;
      setSuggestedObFromBank(prev => ({
        ...prev,
        [obKey]: { amount: parsed.openingBalance, bankName: scope.bankName, month: scope.month },
      }));
      setLogs(prev => [...prev, {
        t: 'warn',
        m: `💡 Opening balance RM ${parsed.openingBalance.toLocaleString('en-MY')} detected in ${scope.bankName} ${scope.month} statement. Confirm in Opening Balances.`,
      }]);
    }

    if (plan.status === 'empty') {
      setLogs(prev => [...prev, { t: 'warn', m: `⚠ ${fileName}: No transactions found` }]);
      return plan;
    }

    setTxs(prev => [...prev, ...plan.rows]);
    setBankStatements(prev => ({
      ...prev,
      [scope.bankId]: { ...prev[scope.bankId], [scope.month]: plan.statement },
    }));
    setLogs(prev => [...prev, { t: 'ok', m: `✓ ${fileName}: added ${plan.rows.length} transactions (${scope.bankName} - ${scope.month}; ${plan.statement.txCount} total)` }]);
    return plan;
  };

  // CSV, Excel and pasted statements use the same bank/month integrity check.
  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || !selectedBank || !activeStatementMonth || bankImportLock.current || sessionLoadLock.current) return;
    bankImportLock.current = true;
    setBusy(true);
    const scope = openStatementScope();
    let transactions = txs;
    let statement = bankStatements[scope.bankId]?.[scope.month];
    try {
      for (const file of files) {
        try {
          const name = file.name.toLowerCase();
          if (file.type === 'application/pdf' || name.endsWith('.pdf')) {
            setLogs(prev => [...prev, { t: 'warn', m: `⚠ ${file.name}: PDF parsing requires manual text extraction. Paste the statement text below.` }]);
            if (!statement?.txCount && !transactions.some(tx => belongsToStatement(tx, scope))) {
              statement = { ...statement, uploaded: true, txCount: 0, file: file.name, needsManual: true };
              const pending = statement;
              setBankStatements(prev => ({
                ...prev,
                [scope.bankId]: { ...prev[scope.bankId], [scope.month]: pending },
              }));
            }
            continue;
          }

          let content;
          if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
            const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
            const worksheet = workbook.Sheets[workbook.SheetNames[0]];
            if (!worksheet) throw new Error('No worksheet found');
            content = excelBankSheetToCsv(XLSX, worksheet);
          } else {
            content = await file.text();
          }

          const parsed = parseCSVText(content, file.name, scope.bankName, scope.month, bankReportingPeriod);
          const plan = applyBankImport({ parsed, fileName: file.name, scope, transactions, statement });
          // React batches state updates; make accepted files visible to the next
          // file in a single upload without relying on a render in between.
          if (plan.status === 'imported') {
            transactions = [...transactions, ...plan.rows];
            statement = plan.statement;
          }
        } catch (err) {
          setLogs(prev => [...prev, { t: 'err', m: `✗ ${file.name}: ${err.message}` }]);
        }
      }
    } finally {
      bankImportLock.current = false;
      setBusy(false);
    }
  };

  const parsePastedText = () => {
    if (!pdfText.trim() || !selectedBank || !activeStatementMonth || bankImportLock.current || sessionLoadLock.current) return;
    const scope = openStatementScope();
    const fileName = 'Pasted PDF text';
    const parsed = parseCSVText(pdfText, fileName, scope.bankName, scope.month, bankReportingPeriod);
    const plan = applyBankImport({
      parsed, fileName, scope, transactions: txs, statement: bankStatements[scope.bankId]?.[scope.month],
    });
    if (plan.status === 'imported') setPdfText('');
  };

  // Prior FS supplies aggregate cash, but each named ledger balance is explicit.
  const priorOpeningReview = (() => {
    if (isNewCompany) return { issue:'First accounting period: there are no prior balances to apply.' };
    const mapped = new Set(Object.values(FS_STRUCTURE.balance).flat().map(item => item.id));
    const unposted = priorBSItems.filter(item => Number(item.value) && (item.custom || !mapped.has(item.id)));
    if (unposted.length) return { issue:`Map these balances to a chart line before applying: ${unposted.map(item=>item.label).join(', ')}.` };
    return priorOpeningBalances(priorBS, ob, banks);
  })();
  const hasPriorOpeningData = Boolean(priorCalc.totA || priorCalc.totLE || priorBSItems.some(item => Number(item.value)));
  const priorOpeningStale = !isNewCompany && priorOpeningApplied &&
    (Boolean(priorOpeningReview.issue) || !sameOpeningBalances(priorOpeningReview.balances, ob));
  const applyPriorFS = () => {
    const { balances, issue } = priorOpeningReview;
    if (issue || !balances) return;
    if (Object.values(ob).some(value => Number(value)) && !sameOpeningBalances(balances, ob) &&
      !confirm('Replace the current opening balances with the reviewed prior-year balance sheet? Download a backup first if you need to keep the existing balances.')) return;
    setOb(balances);
    setPriorOpeningApplied(true);
    setLogs(prev => [...prev, { t: 'ok', m: `✓ Prior year (${priorFSYear}) balances applied to Opening Balances` }]);
  };

  const loadSample = () => {
    setPriorOpeningApplied(false);
    setIsNewCompany(false);
    // ── Company Setup ────────────────────────────────────────
    setCompanyType('SDN_BHD');
    setCompanyName('Ashcore Technology Solutions Sdn Bhd');
    setCompanyRegNo('202401099999');
    setFinancialYearEnd('12');
    setAccountingStandard('MPERS');
    setCurrentYear(2024);
    setPriorFSYear(2023);
    setPriorCashFlow(newPriorCashDraft());
    setPaidUpCapital(100000);
    setGrossBusinessIncome(357000);
    setSmeReview({ confirmed: true, incorporatedResident: true, groupCleared: true, foreignOwnership: 0, assessmentYear: 2024 });
    setEnterpriseTaxProfile('unconfirmed');

    // ── Banks & Statement Markers ────────────────────────────
    setBanks(sampleBanks);
    const stmts = {};
    sampleBanks.forEach(bank => {
      stmts[bank.id] = {};
      MONTHS.forEach(m => { stmts[bank.id][m] = { uploaded: false, txCount: 0, file: null }; });
    });
    // Derive counts from the same rows used by the sample statements.
    for (const tx of sampleTxs) {
      const bank = sampleBanks.find(b => b.name === tx.bankAccount);
      if (!bank || !stmts[bank.id][tx.month]) continue;
      const entry = stmts[bank.id][tx.month];
      stmts[bank.id][tx.month] = { uploaded: true, txCount: entry.txCount + 1, file: 'Sample' };
    }
    setBankStatements(stmts);
    setTxs(sampleTxs);
    setCashTxs([]);
    setRegister('Overview');
    setManualJournals([]);
    setJournalForm({date:'',ref:'',desc:'',amount:'',debit:'',credit:''});
    setRes(null);
    setGeneratedFrom(null);
    setShortTermBorrowings([{id:'sample-st-1',lender:'Sample bank',loanType:'SHORT_TERM_LOAN',loanNo:'ST-001',openingBalance:50000,drawdown:100000,repayment:15000,interestRate:0,remarks:'Sample principal movements only'}]);
    setLongTermBorrowings([]);

    // ── Prior Year Income Statement (FY2023) ─────────────────
    // Consistent with OB retained profits of RM90,000
    // PY: Revenue 480k | CoS 205k | GP 275k | Opex 198.8k | Finance 6.5k | Tax 28.25k | NP 41.45k
    const samplePriorIS = generateInitialPriorIS();
    samplePriorIS.forEach(item => {
      if      (item.id === 'SALES')         item.value = '480000'; // Products + services combined
      else if (item.id === 'PURCHASE')      item.value = '190000';
      else if (item.id === 'FREIGHT_IN')    item.value = '15000';
      else if (item.id === 'SALARY')        item.value = '120000';
      else if (item.id === 'EPF')           item.value = '13200';
      else if (item.id === 'SOCSO')         item.value = '2000';
      else if (item.id === 'RENT')          item.value = '18000';
      else if (item.id === 'UTILITIES')     item.value = '12000';
      else if (item.id === 'TELEPHONE')     item.value = '4200';
      else if (item.id === 'ADVERTISING')   item.value = '8000';
      else if (item.id === 'AUDIT_FEE')     item.value = '5000';
      else if (item.id === 'PROFESSIONAL_FEE') item.value = '6000';
      else if (item.id === 'INSURANCE')     item.value = '2400';
      else if (item.id === 'DEPRECIATION')  item.value = '8000';
      else if (item.id === 'INTEREST_INC')  item.value = '2000';
      else if (item.id === 'BANK_CHARGES')  item.value = '1500';
      else if (item.id === 'INTEREST_EXP')  item.value = '5000';
      else if (item.id === 'TAX_EXPENSE')   item.value = '28250';
    });
    setPriorISItems(samplePriorIS);

    // ── Prior Year Balance Sheet (FY2023) ────────────────────
    // These MUST match the Opening Balances (OB) below exactly.
    // PY BS balances: Total Assets = RM284,000 = Total L+E ✓
    const samplePriorBS = generateInitialPriorBS();
    samplePriorBS.forEach(item => {
      if      (item.id === 'PPE_COST')          item.value = '120000';
      else if (item.id === 'PPE_ACC_DEP')       item.value = '28000';
      else if (item.id === 'INVENTORY')         item.value = '35000';
      else if (item.id === 'TRADE_RECEIVABLES') item.value = '45000';
      else if (item.id === 'OTHER_RECEIVABLES') item.value = '12000';  // Deposits + prepayments
      else if (item.id === 'CASH_BANK')         item.value = '100000'; // Maybank 70k + CIMB 30k
      else if (item.id === 'SHORT_TERM_LOAN')   item.value = '50000';
      else if (item.id === 'TRADE_PAYABLES')    item.value = '25000';
      else if (item.id === 'OTHER_PAYABLES')    item.value = '9000';
      else if (item.id === 'TAX_PAYABLE')       item.value = '10000';
      else if (item.id === 'SHARE_CAPITAL')     item.value = '100000';
      else if (item.id === 'RETAINED_PROFITS')  item.value = '90000';
    });
    setPriorBSItems(samplePriorBS);

    // ── Opening Balances ─────────────────────────────────────
    // Assets (debit = positive), Liabilities/Equity (credit = negative).
    // MUST balance: Assets RM284,000 = L+E RM284,000 ✓
    setOb({
      // Non-Current Assets
      fixed_asset:              120000,  // PPE at cost
      accumulated_depreciation: -28000,  // Accumulated depreciation (credit)
      // Current Assets
      inventory:                 35000,
      trade_receivables:         45000,
      other_receivables:         12000,
      bank_maybank:              70000,
      bank_cimb:                 30000,
      // Current Liabilities (credit = negative)
      loan:                     -50000,  // Short-term loan
      trade_payables:           -25000,
      other_payables:            -9000,
      tax_payable:              -10000,
      // Equity (credit = negative)
      share_capital:           -100000,
      retained_profits:         -90000,
      // OB check: 120000-28000+35000+45000+12000+70000+30000 = 284,000 assets
      //           -50000-25000-9000-10000-100000-90000        = -284,000 L+E  ✓
    });

    // ── PPE Register ─────────────────────────────────────────
    // Total Cost: 5,000 + 15,000 + 100,000 = 120,000 ✓
    // Total AccDep B/F: 2,250 + 4,050 + 21,700 = 28,000 ✓  NBV: 92,000 ✓
    setPpeRegister([
      {
        id: 'ppe_1', assetId: 'AST-2022-001',
        description: 'Dell OptiPlex Desktop Computer',
        category: 'COMPUTER_EQUIPMENT',
        acquisitionDate: '2022-01-15',
        cost: 5000, residualValue: 500, accDepBF: 2250,
        // AccDep: 2 yrs × (5000−500)/4 = 1,125/yr → 2,250 ✓
        disposed: false, disposalDate: '', disposalProceeds: 0, includeForCA: true,
        // Synthetic tax scenario: reviewed 20% IA + 20% AA; 2022–23 claims total RM3,000.
        taxCategory: 'COMPUTER_EQUIPMENT', qualifyingCost: 5000,
        firstUseDate: '2022-01-15', confirmedBasisEnd: '2024-12-31',
        openingTaxResidual: 2000, reviewedIaRate: 20, reviewedAaRate: 20
      },
      {
        id: 'ppe_2', assetId: 'AST-2021-001',
        description: 'Office Furniture & Fittings',
        category: 'FURNITURE_FITTINGS',
        acquisitionDate: '2021-03-01',
        cost: 15000, residualValue: 1500, accDepBF: 4050,
        // AccDep: 3 yrs × (15000−1500)/10 = 1,350/yr → 4,050 ✓
        disposed: false, disposalDate: '', disposalProceeds: 0, includeForCA: true,
        // Synthetic scenario: RM7,500 previously granted (20% IA and three years of 10% AA).
        taxCategory: 'FURNITURE_FITTINGS', qualifyingCost: 15000,
        firstUseDate: '2021-03-01', confirmedBasisEnd: '2024-12-31', openingTaxResidual: 7500
      },
      {
        id: 'ppe_3', assetId: 'AST-2022-002',
        description: 'Company Vehicle — Proton X70',
        category: 'MOTOR_VEHICLES',
        acquisitionDate: '2022-07-01',
        cost: 100000, residualValue: 20000, accDepBF: 21700,
        // AccDep: 1.5 yrs × (100000−20000)/5 = 16,000/yr → 24,000 but capped at remaining
        // Simplified: 21,700 to match OB figure
        disposed: false, disposalDate: '', disposalProceeds: 0, includeForCA: true,
        // Synthetic used passenger car: reviewed QE cap RM50,000, previous CA RM30,000.
        taxCategory: 'MOTOR_VEHICLES', qualifyingCost: 50000, qualifyingCostConfirmed: true,
        firstUseDate: '2022-07-01', confirmedBasisEnd: '2024-12-31', openingTaxResidual: 20000
      },
    ]);

    // ── Inventory Ledger ─────────────────────────────────────
    // Unchanged physical stock: 6,000 + 8,000 + 5,000 + 5,000 + 11,000 = 35,000.
    setInventoryLedger([
      { id:'inv_1', itemCode:'HW-001', description:'Laptop — Lenovo ThinkPad',        qty: 30, unitCost: 200,  category:'Finished Goods' },
      { id:'inv_2', itemCode:'HW-002', description:'Network Switch — 24 Port',        qty: 20, unitCost: 400,  category:'Finished Goods' },
      { id:'inv_3', itemCode:'HW-003', description:'UPS Battery Unit',                qty: 25, unitCost: 200,  category:'Finished Goods' },
      { id:'inv_4', itemCode:'HW-004', description:'CAT6 Network Cable (box)',         qty:100, unitCost:  50,  category:'Raw Materials'   },
      { id:'inv_5', itemCode:'HW-005', description:'HDMI / USB Accessories (packs)',  qty:440, unitCost:  25,  category:'Raw Materials'   },
    ]);

    // ── Trade Receivables ────────────────────────────────────
    // Total outstanding: 20,000 + 15,000 + 10,000 = 45,000 ✓ (matches OB)
    setTradeReceivables([
      { id:'ar_1', customerName:'Nexus IT Solutions Sdn Bhd', invoiceNo:'INV-2023-088', invoiceDate:'2023-11-15', dueDate:'2023-12-14', amount:20000, paid:0 },
      { id:'ar_2', customerName:'Synergy Tech Berhad',        invoiceNo:'INV-2023-092', invoiceDate:'2023-12-01', dueDate:'2024-01-01', amount:15000, paid:0 },
      { id:'ar_3', customerName:'Digital Hub Enterprise',     invoiceNo:'INV-2023-095', invoiceDate:'2023-12-20', dueDate:'2024-01-19', amount:10000, paid:0 },
    ]);

    // ── Trade Payables ───────────────────────────────────────
    // Total outstanding: 12,000 + 8,000 + 5,000 = 25,000 ✓ (matches OB)
    setTradePayables([
      { id:'ap_1', supplierName:'Tech Distributors Sdn Bhd', invoiceNo:'SUP-2023-045', invoiceDate:'2023-11-20', dueDate:'2023-12-19', amount:12000, paid:0 },
      { id:'ap_2', supplierName:'Network Components Sdn Bhd',invoiceNo:'SUP-2023-052', invoiceDate:'2023-12-15', dueDate:'2024-01-14', amount: 8000, paid:0 },
      { id:'ap_3', supplierName:'IT Parts & Accessories Co', invoiceNo:'SUP-2023-058', invoiceDate:'2023-12-28', dueDate:'2024-01-27', amount: 5000, paid:0 },
    ]);

    // ── Other Debtors ────────────────────────────────────────
    // Total: 6,000 + 2,000 + 3,000 + 1,000 = 12,000 ✓ (matches OB)
    setOtherDebtors([
      { id:'od_1', description:'Rental Deposit — Office KL Sentral', type:'DEPOSIT',  amount:6000, remarks:'3 months deposit (RM1,833/mth × 3)' },
      { id:'od_2', description:'TNB Electricity Deposit',            type:'DEPOSIT',  amount:2000, remarks:'Security deposit for electricity supply' },
      { id:'od_3', description:'Prepaid Takaful Insurance',          type:'PREPAID',  amount:3000, remarks:'Business insurance paid 12 months in advance' },
      { id:'od_4', description:'Staff Advance — Amirul Haziq',       type:'ADVANCE',  amount:1000, remarks:'Salary advance – to be deducted over 5 months' },
    ]);

    // ── Other Creditors ──────────────────────────────────────
    // Total: 4,000 + 3,000 + 2,000 = 9,000 ✓ (matches OB)
    setOtherCreditors([
      { id:'oc_1', description:'Accrued Audit Fee FY2023',     type:'ACCRUAL',          amount:4000, remarks:'Audit fee payable to external auditors' },
      { id:'oc_2', description:'Accrued Staff Bonus Q4',       type:'ACCRUAL',          amount:3000, remarks:'Performance bonus — not yet paid' },
      { id:'oc_3', description:'Customer Deposit — Project X', type:'DEPOSIT_RECEIVED', amount:2000, remarks:'Advance deposit from Nexus IT Solutions' },
    ]);

    // ── Cash & Bank Ledger ───────────────────────────────────
    // Closing balances after all 30 sample transactions:
    //   Maybank: 70,000 + 50k capital + 120k sales + ... − expenses = 312,400
    //   CIMB:    30,000 + 1.5k interest − 9.9k expenses              =  21,600
    //   Total closing cash: 334,000
    setCashBankLedger([
      {
        id:'cb_1', accountName:'Maybank Current Account', bankName:'Maybank',
        accountNo:'5123-4567-8901',
        openingBalance: 70000,
        closingBalance: 312400,  // OB 70k + net inflows/(outflows) from all Maybank txs
        reconciled: true
      },
      {
        id:'cb_2', accountName:'CIMB Current Account', bankName:'CIMB',
        accountNo:'8001-2345-6789',
        openingBalance: 30000,
        closingBalance: 21600,   // OB 30k + 1.5k interest − 9.9k expenses
        reconciled: true
      },
    ]);

    setLogs([{
      t: 'ok',
      m: '✓ Sample loaded: Ashcore Technology Solutions Sdn Bhd | ' + sampleTxs.length + ' transactions across 2 banks (Jan–Dec 2024) | Balanced OB RM284k | Prior FS (FY2023) | PPE (3 assets) | AR/AP/Inventory/Cash subledgers. Click Generate FS on the Opening tab.'
    }]);
    setTab('priorfs');
  };

  const addOb = () => {
    if (newOb.acc && newOb.amt) {
      setOb(prev => ({ ...prev, [newOb.acc.toLowerCase().replace(/\s+/g, '_')]: parseFloat(newOb.amt) }));
      setNewOb({ acc: '', amt: '' });
    }
  };

  const rmTx = (i) => setTxs(prev => prev.filter((_, j) => j !== i));
  const updateTx = (i, field, val) => !allocatedBank(i) && setTxs(prev => prev.map((tx, j) => j === i ? { ...tx, [field]: field === 'amount' ? parseFloat(val) || 0 : val } : tx));

  // ============================================
  // SNAPSHOT & ADJUSTMENT HELPERS
  // ============================================
  
  // Generate inputs hash/fingerprint for snapshot
  const generateInputsHash = () => {
    const fingerprint = JSON.stringify({
      ob,
      banks,
      txsLength: txs.length,
      cashTxsLength: cashTxs.length,
      subledgerCounts: {
        ppe: ppeRegister.length,
        inv: inventoryLedger.length,
        ar: tradeReceivables.length,
        ap: tradePayables.length
      },
      currentYear,
      companyName
    });
    return `${fingerprint.length}-${txs.length + cashTxs.length}`;
  };
  
  // Create a new snapshot
  // Detect changes between two snapshots and generate adjustment entries
  const detectSnapshotChanges = (oldSnap, newRes, periodLabel) => {
    const adjustments = [];
    const oldRes = oldSnap.snapshotRes;
    const threshold = 0.01; // Ignore differences less than 1 sen
    
    // Helper to check if values differ significantly
    const differs = (a, b) => Math.abs((a || 0) - (b || 0)) > threshold;
    
    // =============================================
    // 1. INCOME STATEMENT - Summary Totals
    // =============================================
    const isSummaryFields = [
      { key: 'rev', label: 'Total Revenue', type: 'Reclass', category: 'IS' },
      { key: 'cos', label: 'Total Cost of Sales', type: 'Reclass', category: 'IS' },
      { key: 'gp', label: 'Gross Profit', type: 'Reclass', category: 'IS' },
      { key: 'adm', label: 'Total Admin Expenses', type: 'Reclass', category: 'IS' },
      { key: 'oi', label: 'Total Other Income', type: 'Reclass', category: 'IS' },
      { key: 'oe', label: 'Total Other Expenses', type: 'Reclass', category: 'IS' },
      { key: 'fin', label: 'Total Finance Costs', type: 'Reclass', category: 'IS' },
      { key: 'dep', label: 'Depreciation', type: 'Depreciation', category: 'IS' },
      { key: 'pbt', label: 'Profit Before Tax', type: 'Reclass', category: 'IS' },
      { key: 'tax', label: 'Tax Expense', type: 'TaxAdj', category: 'IS' },
      { key: 'np', label: 'Net Profit', type: 'Reclass', category: 'IS' },
    ];
    
    isSummaryFields.forEach(({ key, label, type, category }) => {
      const oldVal = oldRes.is?.[key] || 0;
      const newVal = newRes.is?.[key] || 0;
      if (differs(oldVal, newVal)) {
        const diff = newVal - oldVal;
        adjustments.push({
          id: `ADJ-${Date.now()}-is-${key}`,
          date: new Date().toISOString().split('T')[0],
          periodLabel,
          type,
          category,
          field: label,
          oldValue: oldVal,
          newValue: newVal,
          amount: diff,
          description: `${label}: ${fmt(oldVal)} → ${fmt(newVal)}`,
          isAuto: true,
          createdAt: new Date().toISOString()
        });
      }
    });
    
    // =============================================
    // 2. INCOME STATEMENT - Detailed Line Items
    // =============================================
    const oldDetails = oldRes.is?.details || {};
    const newDetails = newRes.is?.details || {};
    const allDetailKeys = new Set([...Object.keys(oldDetails), ...Object.keys(newDetails)]);
    
    allDetailKeys.forEach(key => {
      const oldVal = oldDetails[key] || 0;
      const newVal = newDetails[key] || 0;
      if (differs(oldVal, newVal)) {
        const diff = newVal - oldVal;
        const rule = FSEngine.rules[key];
        const label = rule?.label || key;
        const type = rule?.type === 'revenue' || rule?.type === 'other_income' ? 'Reclass' :
                     rule?.type === 'cogs' ? 'Reclass' :
                     rule?.type === 'expense' ? 'Reclass' : 'Correction';
        adjustments.push({
          id: `ADJ-${Date.now()}-det-${key}`,
          date: new Date().toISOString().split('T')[0],
          periodLabel,
          type,
          category: 'IS-Detail',
          field: label,
          glCode: key,
          oldValue: oldVal,
          newValue: newVal,
          amount: diff,
          description: `${label} (${key}): ${fmt(oldVal)} → ${fmt(newVal)}`,
          isAuto: true,
          createdAt: new Date().toISOString()
        });
      }
    });
    
    // =============================================
    // 3. BALANCE SHEET - Summary Items
    // =============================================
    const bsFields = [
      { key: 'ppe', label: 'PPE (Net)', type: 'Correction', category: 'BS-NCA' },
      { key: 'ppe_cost', label: 'PPE Cost', type: 'Correction', category: 'BS-NCA' },
      { key: 'ppe_accDep', label: 'Accumulated Depreciation', type: 'Depreciation', category: 'BS-NCA' },
      { key: 'inv', label: 'Inventory', type: 'Correction', category: 'BS-CA' },
      { key: 'tr', label: 'Trade Receivables', type: 'Correction', category: 'BS-CA' },
      { key: 'or', label: 'Other Receivables', type: 'Correction', category: 'BS-CA' },
      { key: 'cash', label: 'Cash & Bank', type: 'Correction', category: 'BS-CA' },
      { key: 'cashInHand', label: 'Cash in Hand', type: 'Correction', category: 'BS-CA' },
      { key: 'totCA', label: 'Total Current Assets', type: 'Correction', category: 'BS-CA' },
      { key: 'totNCA', label: 'Total Non-Current Assets', type: 'Correction', category: 'BS-NCA' },
      { key: 'totA', label: 'Total Assets', type: 'Correction', category: 'BS' },
      { key: 'tp', label: 'Trade Payables', type: 'Correction', category: 'BS-CL' },
      { key: 'op', label: 'Other Payables', type: 'Correction', category: 'BS-CL' },
      { key: 'borr', label: 'ST Borrowings', type: 'Correction', category: 'BS-CL' },
      { key: 'ltBorr', label: 'LT Borrowings', type: 'Correction', category: 'BS-NCL' },
      { key: 'taxPay', label: 'Tax Payable', type: 'TaxAdj', category: 'BS-CL' },
      { key: 'totCL', label: 'Total Current Liabilities', type: 'Correction', category: 'BS-CL' },
      { key: 'totNCL', label: 'Total Non-Current Liabilities', type: 'Correction', category: 'BS-NCL' },
      { key: 'totL', label: 'Total Liabilities', type: 'Correction', category: 'BS' },
      { key: 'cap', label: 'Share Capital', type: 'Correction', category: 'BS-EQ' },
      { key: 'ret', label: 'Retained Earnings', type: 'Correction', category: 'BS-EQ' },
      { key: 'cyp', label: 'Current Year Profit', type: 'Correction', category: 'BS-EQ' },
      { key: 'totE', label: 'Total Equity', type: 'Correction', category: 'BS-EQ' },
    ];
    
    bsFields.forEach(({ key, label, type, category }) => {
      const oldVal = oldRes.bs?.[key] || 0;
      const newVal = newRes.bs?.[key] || 0;
      if (differs(oldVal, newVal)) {
        const diff = newVal - oldVal;
        adjustments.push({
          id: `ADJ-${Date.now()}-bs-${key}`,
          date: new Date().toISOString().split('T')[0],
          periodLabel,
          type,
          category,
          field: label,
          oldValue: oldVal,
          newValue: newVal,
          amount: diff,
          description: `${label}: ${fmt(oldVal)} → ${fmt(newVal)}`,
          isAuto: true,
          createdAt: new Date().toISOString()
        });
      }
    });
    
    // =============================================
    // 4. TRANSACTION & JE COUNTS
    // =============================================
    const oldBankTxs = oldSnap.snapshotMeta?.counts?.bankTxs || 0;
    const oldCashTxs = oldSnap.snapshotMeta?.counts?.cashTxs || 0;
    const newBankTxs = txs.length;
    const newCashTxs = cashTxs.length;
    
    if (oldBankTxs !== newBankTxs) {
      adjustments.push({
        id: `ADJ-${Date.now()}-banktx`,
        date: new Date().toISOString().split('T')[0],
        periodLabel,
        type: 'Other',
        category: 'Count',
        field: 'Bank Transactions',
        oldValue: oldBankTxs,
        newValue: newBankTxs,
        amount: newBankTxs - oldBankTxs,
        description: `Bank Transactions: ${oldBankTxs} → ${newBankTxs}`,
        isAuto: true,
        createdAt: new Date().toISOString()
      });
    }
    
    if (oldCashTxs !== newCashTxs) {
      adjustments.push({
        id: `ADJ-${Date.now()}-cashtx`,
        date: new Date().toISOString().split('T')[0],
        periodLabel,
        type: 'Other',
        category: 'Count',
        field: 'Cash Vouchers',
        oldValue: oldCashTxs,
        newValue: newCashTxs,
        amount: newCashTxs - oldCashTxs,
        description: `Cash Vouchers: ${oldCashTxs} → ${newCashTxs}`,
        isAuto: true,
        createdAt: new Date().toISOString()
      });
    }
    
    const oldJECount = oldSnap.snapshotMeta?.counts?.jes || 0;
    const newJECount = newRes.jes?.length || 0;
    if (oldJECount !== newJECount) {
      adjustments.push({
        id: `ADJ-${Date.now()}-jecount`,
        date: new Date().toISOString().split('T')[0],
        periodLabel,
        type: 'Other',
        category: 'Count',
        field: 'Journal Entries',
        oldValue: oldJECount,
        newValue: newJECount,
        amount: newJECount - oldJECount,
        description: `Journal Entries: ${oldJECount} → ${newJECount}`,
        isAuto: true,
        createdAt: new Date().toISOString()
      });
    }
    
    return adjustments;
  };

  const createSnapshot = () => {
    if (!reportReady) { alert(closeMessage); return; }
    if (!res) {
      alert('Please generate FS first before saving a snapshot.');
      return;
    }
    
    const { periodType, periodLabel, note, createdBy } = snapshotForm;
    
    if (!periodLabel.trim()) {
      alert('Please enter a period label (e.g., "2025-01" for monthly or "FY2025" for yearly)');
      return;
    }
    
    // Find existing snapshots for the same period to detect changes
    const existingForPeriod = fsSnapshots
      .filter(s => s.periodLabel === periodLabel && s.periodType === periodType &&
        snapshotMatchesWorkspace(s, { workspaceId, companyName, companyRegNo, currentYear: Number(currentYear), financialYearEnd }))
      .sort((a, b) => b.version - a.version); // Sort by version descending
    
    const existingVersions = existingForPeriod.map(s => s.version);
    const version = existingVersions.length > 0 ? Math.max(...existingVersions) + 1 : 1;
    
    // Auto-detect changes if this is not the first version
    let autoAdjustments = [];
    if (existingForPeriod.length > 0) {
      const previousSnap = existingForPeriod[0]; // Most recent version
      autoAdjustments = detectSnapshotChanges(previousSnap, res, periodLabel.trim());
    }
    
    const snapshot = {
      id: `SNAP-${Date.now()}`,
      periodType,
      periodLabel: periodLabel.trim(),
      version,
      createdAt: new Date().toISOString(),
      createdBy: createdBy || 'Accountant',
      note: note.trim(),
      inputsHash: generateInputsHash(),
      snapshotRes: JSON.parse(JSON.stringify(res)),
      snapshotMeta: {
        workspaceId,
        companyName,
        companyRegNo,
        companyType,
        accountingStandard,
        currentYear,
        financialYearEnd,
        counts: {
          bankTxs: txs.length,
          cashTxs: cashTxs.length,
          jes: res.jes ? res.jes.length : 0
        }
      },
      // Link to previous version if exists
      previousVersionId: existingForPeriod.length > 0 ? existingForPeriod[0].id : null
    };
    
    // Add auto-detected adjustments to the log
    if (autoAdjustments.length > 0) {
      setAdjustmentLog(prev => [...autoAdjustments, ...prev]);
    }
    
    setFsSnapshots(prev => [snapshot, ...prev]);
    setShowSnapshotModal(false);
    setSnapshotForm({ periodType: 'Monthly', periodLabel: '', note: '', createdBy: 'Accountant' });
    
    if (autoAdjustments.length > 0) {
      alert(`Snapshot saved: ${periodLabel} v${version}\n\n${autoAdjustments.length} change(s) auto-detected and logged.`);
    } else {
      alert(`Snapshot saved: ${periodLabel} v${version}`);
    }
  };
  
  // Load snapshot into preview
  const loadSnapshot = (snapshot) => {
    if (!snapshotMatchesWorkspace(snapshot, { workspaceId, companyName, companyRegNo, currentYear: Number(currentYear), financialYearEnd })) {
      alert('This snapshot belongs to another workspace or fiscal period. Open its original session to review it.');
      return;
    }
    if (confirm(`Load snapshot "${snapshot.periodLabel} v${snapshot.version}"?\n\nThis will show the snapshot's FS in the preview.`)) {
      setRes(snapshot.snapshotRes);
      setGeneratedFrom(null);
      setTab('journal');
    }
  };
  
  // Delete a snapshot
  const deleteSnapshot = (snapshotId) => {
    if (confirm('Delete this snapshot?')) {
      setFsSnapshots(prev => prev.filter(s => s.id !== snapshotId));
    }
  };
  
  // Add adjustment log entry
  const addAdjustment = () => {
    const { periodLabel, type, amount, description } = adjustmentForm;
    
    if (!periodLabel.trim() || !description.trim()) {
      alert('Please enter period label and description');
      return;
    }
    
    const adjustment = {
      id: `ADJ-${Date.now()}`,
      date: new Date().toISOString().split('T')[0],
      periodLabel: periodLabel.trim(),
      type,
      amount: parseFloat(amount) || 0,
      description: description.trim(),
      isAuto: false, // Manual entry
      createdAt: new Date().toISOString()
    };
    
    setAdjustmentLog(prev => [adjustment, ...prev]);
    setAdjustmentForm({ periodLabel: '', type: 'Correction', amount: '', description: '' });
  };
  
  // Delete adjustment
  const deleteAdjustment = (adjId) => {
    if (confirm('Delete this adjustment entry?')) {
      setAdjustmentLog(prev => prev.filter(a => a.id !== adjId));
    }
  };

  const cashVoucherIsTransfer = tx => tx.transferDirection || tx.classification === 'CASH_TRANSFER';
  const updateCashVoucher = (index, changes) =>
    setCashTxs(prev => prev.map((tx, i) => i === index ? { ...tx, ...changes } : tx));
  const voucherMatchFields = (tx, index) => {
    const isUsedElsewhere = key => cashTxs.some((other, i) => i !== index && other.transferStatementKey === key);
    const candidates = cashTransferCandidates(tx, txs, banks,
      row => FSEngine.resolveClassification(row).type === 'cash_transfer');
    const eligible = candidates.filter(row => !row.ambiguous);
    const current = eligible.find(row => row.key === tx.transferStatementKey && !isUsedElsewhere(row.key));
    return <div style={{ marginTop: 6, fontSize: 10, color: '#cbd5e1' }}>
      {!tx.transferDirection && <label>Transfer direction <select aria-label={`Transfer direction ${tx.reference}`} style={inputStyle}
        value="" onChange={e => updateCashVoucher(index, { transferDirection: e.target.value, transferStatementKey: '' })}>
        <option value="">Confirm legacy direction</option>
        <option value="bank_to_cash">Bank to petty cash</option>
        <option value="cash_to_bank">Petty cash to bank</option>
      </select></label>}
      <label style={{ display: 'block', marginBottom: 4 }}>Transfer bank <select aria-label={`Transfer bank ${tx.reference}`} style={inputStyle}
        value={tx.transferBankId || ''} onChange={e => updateCashVoucher(index, { transferBankId: e.target.value, transferStatementKey: '' })}>
        <option value="">Choose exact bank account</option>
        {banks.map(bank => <option key={bank.id} value={bank.id}>{bank.name}{bank.accNo ? ` (…${String(bank.accNo).slice(-4)})` : ''}</option>)}
      </select></label>
      <label style={{ display: 'block', marginBottom: 4 }}>Confirm bank statement row <select aria-label={`Confirm bank statement row ${tx.reference}`} style={{ ...inputStyle, maxWidth: '100%' }}
        value={tx.transferStatementKey || ''} onChange={e => updateCashVoucher(index, { transferStatementKey: e.target.value })}>
        <option value="">Not matched</option>
        {tx.transferStatementKey && !eligible.some(row => row.key === tx.transferStatementKey) &&
          <option value={tx.transferStatementKey} disabled>Previous match no longer valid</option>}
        {eligible.map(row => <option key={row.key} value={row.key} disabled={isUsedElsewhere(row.key)}>
          {row.tx.date} · {fmt(row.tx.amount)} · {row.tx.reference || 'no reference'} · {row.tx.description}
        </option>)}
      </select></label>
      <div style={{ color: current ? '#34d399' : '#fbbf24' }}>
        {current ? 'Matched; one journal will post.' :
          candidates.length > eligible.length ? 'Identical bank rows cannot be uniquely matched; review the source statement.' :
          !eligible.length && tx.transferBankId ? 'No exact bank/date/amount/direction match. Import the bank row and classify it as Cash Transfer if appropriate.' :
          'Not posted until one exact bank statement row is confirmed.'}
      </div>
    </div>;
  };

  // Preview suggested JE for cash voucher (before adding)
  const suggestJEForCashVoucher = () => {
    if (!cvForm.amount) return null;
    const amt = Math.abs(parseFloat(cvForm.amount) || 0);
    if (amt === 0) return null;
    
    const isIn = cvForm.type === 'in';
    const isTransfer = cvForm.type.includes('bank');
    const classification = cvForm.classification || (isTransfer ? 'CASH_TRANSFER' : 'SUSPENSE');
    const canonicalCode = CLASS_ALIAS[classification] || classification;
    const rule = FSEngine.rules[canonicalCode];
    
    // Determine accounts
    const CASH_ACC = 'Cash on Hand';
    const BANK_ACC = banks.find(bank => String(bank.id) === String(cvForm.transferBankId))?.name || 'Selected bank (pending match)';
    let drAcc = '', crAcc = '';
    
    if (cvForm.type === 'bank_to_cash') {
      drAcc = CASH_ACC; crAcc = BANK_ACC;
    } else if (cvForm.type === 'cash_to_bank') {
      drAcc = BANK_ACC; crAcc = CASH_ACC;
    } else if (rule) {
      const ruleType = rule.type;
      if (ruleType === 'revenue' || ruleType === 'other_income') {
        drAcc = CASH_ACC; crAcc = rule.label || canonicalCode;
      } else if (ruleType === 'cogs' || ruleType === 'expense' || ruleType === 'finance' || ruleType === 'other_expense') {
        drAcc = rule.label || canonicalCode; crAcc = CASH_ACC;
      } else if (ruleType === 'drawings') {
        drAcc = rule.label || canonicalCode; crAcc = CASH_ACC;
      } else {
        drAcc = isIn ? CASH_ACC : 'Suspense'; crAcc = isIn ? 'Suspense' : CASH_ACC;
      }
    } else {
      drAcc = isIn ? CASH_ACC : 'Suspense'; crAcc = isIn ? 'Suspense' : CASH_ACC;
    }
    
    return { drAcc, crAcc, amt };
  };

  // Add cash voucher
  const addCashVoucher = () => {
    if (!cvForm.description || !cvForm.amount) {
      alert('Please enter description and amount');
      return;
    }
    const amt = parseFloat(cvForm.amount);
    if (isNaN(amt) || amt === 0) {
      alert('Please enter a valid amount');
      return;
    }
    
    // Determine final amount sign based on type
    let finalAmt = Math.abs(amt);
    if (cvForm.type === 'out' || cvForm.type === 'cash_to_bank') {
      finalAmt = -finalAmt;
    }
    
    const newTx = {
      date: cvForm.date,
      description: cvForm.description,
      reference: cvForm.reference,
      amount: finalAmt,
      month: new Date(cvForm.date).toLocaleString('en', { month: 'short' }).toUpperCase(),
      classification: cvForm.classification || (cvForm.type.includes('bank') ? 'CASH_TRANSFER' : ''),
      source: 'Cash',
      cashLedger: 'PETTY_CASH',
      transferDirection: cvForm.type.includes('bank') ? cvForm.type : null,
      transferBankId: cvForm.type.includes('bank') ? (cvForm.transferBankId || '') : '',
      transferStatementKey: '',
    };
    
    setCashTxs(prev => [...prev, newTx]);
    setCvForm({
      date: new Date().toISOString().split('T')[0],
      description: '',
      reference: `CV-${String(cashTxs.length + 2).padStart(3, '0')}`,
      amount: '',
      type: 'out',
      classification: '',
      transferBankId: ''
    });
  };

  const reportInputKey = React.useMemo(() => JSON.stringify([
    txs, cashTxs, banks, manualJournals, ob, priorISItems, priorBSItems, ppeRegister, inventoryLedger,
    tradeReceivables, tradePayables, otherDebtors, otherCreditors, cashBankLedger, customerReceiptLinks, supplierPaymentLinks,
    shortTermBorrowings, longTermBorrowings, caScheduleItems,
    currentYear, financialYearEnd, reportingPeriodStart, reportingPeriodEnd, isNewCompany,
    companyType, companyName, companyRegNo, accountingStandard, priorFSYear, priorCashFlow, taxSettings, smeQualified, enterpriseTaxProfile
  ]), [txs, cashTxs, banks, manualJournals, ob, priorISItems, priorBSItems, ppeRegister, inventoryLedger,
    tradeReceivables, tradePayables, otherDebtors, otherCreditors, cashBankLedger, customerReceiptLinks, supplierPaymentLinks,
    shortTermBorrowings, longTermBorrowings, caScheduleItems,
    currentYear, financialYearEnd, reportingPeriodStart, reportingPeriodEnd, isNewCompany,
    companyType, companyName, companyRegNo, accountingStandard, priorFSYear, priorCashFlow, taxSettings, smeQualified, enterpriseTaxProfile]);
  const [generatedFrom, setGeneratedFrom] = useState(null);
  const reportsCurrent = !!res && !priorOpeningStale && !customerCollectionIssues.length && !supplierPaymentIssues.length && generatedFrom === reportInputKey;
  const stockErrors = inventoryLedger.flatMap((row,i) =>
    [row.qty,row.unitCost].some(v=>v == null || String(v).trim()==='' || !Number.isFinite(Number(v)) || Number(v)<0)
      ? [(row.itemCode || 'Row '+(i+1))+' — enter a quantity and unit cost of zero or more.'] : []);
  const openBalances = rows => rows.reduce((sum,row)=>{
    const amount=Number(row.amount)||0, paid=Number(row.paid)||0;
    const net=moneyRound(amount-paid);
    sum.open=moneyRound(sum.open+Math.max(0,net));
    sum.credits=moneyRound(sum.credits+Math.max(0,-net));
    return sum;
  },{open:0,credits:0});
  const paymentErrors = [['Customers',tradeReceivables],['Suppliers',tradePayables]].flatMap(([label,rows])=>
    rows.flatMap((row,i)=>{
      const paid=Number(row.paid||0), amount=Number(row.amount||0);
      return !Number.isFinite(paid) || !Number.isFinite(amount) || paid<0 || paid>Math.max(0,amount)
        ? [label+' · '+(row.invoiceNo||'Row '+(i+1))+' — allocate only the amount due. Record excess separately as an advance.'] : [];
    }));
  const reportReady = reportsCurrent && !res.postingIssues?.length && !res.controlIssues?.length;
  const packVersion = useRef(null);
  packVersion.current = reportReady ? reportInputKey : null;
  const closeMessage = !reportsCurrent ? 'Regenerate statements from Opening to see current balances.' :
    'Resolve posting and reconciliation issues in Journal Entries before exporting.';
  const registerNames=['Overview','Customers','Suppliers','Other debtors','Other creditors','Inventory','Fixed assets','Cash & bank','Loans','Adjustments'];
  const registerFor = label => ({
    'Trade receivables':'Customers','Trade payables':'Suppliers','Other receivables':'Other debtors','Other payables':'Other creditors',
    'PPE at cost':'Fixed assets','Accumulated depreciation':'Fixed assets','Inventory at cost':'Inventory','Short-term debt':'Loans','Long-term debt':'Loans'
  }[label] || 'Cash & bank');
  const tbGroups = new Map();
  for(const row of res?.tb || []){
    const key=({loan:'short_term_loan',lt_loan:'long_term_loan',share_capital:'capital'})[row.acc] || row.acc;
    if(!tbGroups.has(key)) tbGroups.set(key,{...row,keys:[row.acc]});
    else {
      const total=tbGroups.get(key);
      total.keys.push(row.acc);
      for(const col of ['op','dr','cr','cl']) total[col]=moneyRound((total[col]||0)+(row[col]||0));
    }
  }
  const hasLedgerInput = !!(txs.length || cashTxs.length || manualJournals.length ||
    tradeReceivables.some(row => row.postingAccount) || tradePayables.some(row => row.postingAccount) ||
    ppeRegister.length || inventoryLedger.length);
  React.useEffect(() => {
    if (!reportsCurrent) setShowExportModal(false);
  }, [reportsCurrent]);

  const run = () => {
    if (busy || sessionLoadLock.current) return;
    if (priorOpeningStale) { setTab('priorfs'); return; }
    if (customerCollectionIssues.length) {setRegister('Customers');setTab('subledger');return;}
    if (supplierPaymentIssues.length) {setRegister('Suppliers');setTab('subledger');return;}
    const epoch = workspaceEpoch.current;
    const period = bankReportingPeriod;
    const allTxs = [...receiptState.transactions.map((tx,i)=>supplierState.byIndex.has(i)?supplierState.transactions[i]:tx), ...cashTxs];
    if (!period) {
      alert('Set a valid reporting period before generating financial statements.');
      return;
    }
    if(stockErrors.length){
      setRegister('Inventory');
      setTab('subledger');
      alert(stockErrors.join('\n'));
      return;
    }
    const outside = findOutOfPeriodTransactions(allTxs, period);
    if (outside.length) {
      alert(`Generation blocked: ${outside.length} bank or cash transactions have invalid or out-of-period dates (${period.start} to ${period.end}). Review: ${outside.slice(0, 6).map(tx => tx.date || 'missing date').join(', ')}.`);
      return;
    }
    if (allTxs.some(tx => !Number.isFinite(Number(tx.amount)))) {
      alert('Generation blocked: check invalid transaction amounts.');
      return;
    }
    setBusy(true);
    setTimeout(() => {
      if (epoch !== workspaceEpoch.current) return;
      const priorISData = {
        revenue: parseFloat(priorIS.revenue) || 0, cost_of_sales: parseFloat(priorIS.cost_of_sales) || 0,
        admin_expenses: (Number(priorIS.admin_expenses) || 0) - (Number(priorIS.depreciation) || 0),
        depreciation: Number(priorIS.depreciation) || 0, other_income: Number(priorIS.other_income) || 0,
        other_expenses: priorCalc.oe || 0,
        finance_costs: parseFloat(priorIS.finance_costs) || 0, tax: parseFloat(priorIS.tax) || 0,
      };
      const priorBSData = {
        // Non-Current Assets
        ppe: parseFloat(priorBS.ppe) || 0,
        ppe_cost: parseFloat(priorBS.ppe_cost) || 0,
        ppe_acc_dep: parseFloat(priorBS.ppe_acc_dep) || 0,
        intangibles: parseFloat(priorBS.intangibles) || 0,
        investments: parseFloat(priorBS.investments) || 0,
        // Current Assets
        inventory: parseFloat(priorBS.inventory) || 0,
        trade_receivables: parseFloat(priorBS.trade_receivables) || 0,
        other_receivables: parseFloat(priorBS.other_receivables) || 0,
        bank: parseFloat(priorBS.bank) || 0,
        // Non-Current Liabilities
        long_term_loan: parseFloat(priorBS.long_term_loan) || 0,
        deferred_tax: parseFloat(priorBS.deferred_tax) || 0,
        // Current Liabilities
        loan: parseFloat(priorBS.loan) || 0,
        trade_payables: parseFloat(priorBS.trade_payables) || 0,
        other_payables: parseFloat(priorBS.other_payables) || 0,
        tax_payable: parseFloat(priorBS.tax_payable) || 0,
        tax_prepaid: Number(priorBS.tax_prepaid) || 0,
        gst_sst: Number(priorBS.gst_sst) || 0,
        // Equity
        share_capital: parseFloat(priorBS.share_capital) || 0,
        retained_profits: parseFloat(priorBS.retained_profits) || 0,
        reserves: parseFloat(priorBS.reserves) || 0,
      };
      const control = (label, accounts, expected, sign = 1) => ({ label, accounts, expected, sign });
      const controls = [
        control('Trade receivables', ['trade_receivables'], subledgerTotals.receivables),
        control('Trade payables', ['trade_payables'], subledgerTotals.payables, -1),
        control('Other receivables', ['other_receivables'], subledgerTotals.otherDebtors),
        control('Other payables', ['other_payables'], subledgerTotals.otherCreditors, -1),
        control('PPE at cost', ['fixed_asset','ppe'], subledgerTotals.ppe.cost),
        control('Accumulated depreciation', ['accumulated_depreciation'], subledgerTotals.ppe.accDepCF, -1),
      ];
      if (inventoryLedger.length) controls.push(control('Inventory at cost', ['inventory'], subledgerTotals.inventory));
      controls.push(control('Short-term debt', ['loan','short_term_loan'], subledgerTotals.shortTermBorrowings, -1));
      controls.push(control('Long-term debt', ['long_term_loan','lt_loan'], subledgerTotals.longTermBorrowings, -1));
      for (const bank of subledgerTotals.bankBalances) {
        if (bank.ledgerClosing !== null) controls.push(control(`Bank: ${bank.bankName}`,
          [`bank_${bank.bankName.toLowerCase().replace(/\s+/g, '_')}`], bank.ledgerClosing));
      }
      const fsResult = FSEngine.process(allTxs, ob, isNewCompany ? {} : priorISData, isNewCompany ? {} : priorBSData,
        (profit, dep, oi) => calculateTaxDetailed(profit, dep, oi).recognizedTaxExpense, {
          period, sole: companyType === 'ENTERPRISE', controls, banks,
          depreciation: subledgerTotals.ppe.currentDep,
          inventoryCount: inventoryLedger.length ? subledgerTotals.inventory : null,
          receivables: tradeReceivables, payables: tradePayables, journals: manualJournals,
          invoiceAccounts, journalAccounts: new Set(Object.keys(journalAccounts))
        });
      fsResult.postingIssues.push(...paymentErrors);
      for(const [label,keys,schedule] of [
        ['Short-term',['loan','short_term_loan'],shortTermBorrowings],
        ['Long-term',['long_term_loan','lt_loan'],longTermBorrowings]
      ]){
        const rows=fsResult.tb.filter(r=>keys.includes(r.acc));
        if(!schedule.length && rows.some(r=>r.op || r.dr || r.cr || r.cl))
          fsResult.postingIssues.push(label+' debt has ledger activity but no supporting loan schedule.');
        if(schedule.length){
          if(schedule.some(r=>!String(r.lender||'').trim() || ['openingBalance','drawdown','repayment'].some(field=>!Number.isFinite(Number(r[field]))||Number(r[field])<0)))
            fsResult.postingIssues.push(label+' debt needs a lender and non-negative principal amounts.');
          for(const [field,col,sign] of [['openingBalance','op',-1],['drawdown','cr',1],['repayment','dr',1]]){
            const expected=moneyRound(schedule.reduce((s,r)=>s+(Number(r[field])||0),0));
            const actual=moneyRound(sign*rows.reduce((s,r)=>s+(r[col]||0),0));
            if(expected!==actual) fsResult.postingIssues.push(label+' debt '+field+' differs. Ledger '+fmt(actual)+' · schedule '+fmt(expected));
          }
        }
      }
      fsResult.controlChecks = controls;
      const unmapped = fsResult.tb.filter(row => (row.op || row.dr || row.cr) && !chartCodeFor(row.acc));
      if (unmapped.length) fsResult.postingIssues.push(`Review unsupported ledger accounts: ${unmapped.map(row=>row.acc).join(', ')}.`);
      if (ppeRegister.some(row => Number(row.cost) > 0 && validatePpeAsset(row).length)) {
        fsResult.postingIssues.push('Review missing or invalid dates on the PPE register.');
      }
      if (ppeRegister.some(row => row.disposed && (!row.disposalDate || row.disposalDate <= period.end))) {
        fsResult.postingIssues.push('PPE disposals need a reviewed disposal journal and cash-flow treatment; this register does not post disposals automatically.');
      }



      if (!inventoryLedger.length && (Number(ob.inventory) || fsResult.tb.some(row => row.acc === 'purchase' && (row.dr || row.cr)))) {
        fsResult.postingIssues.push('Stock purchases or opening stock exist but no closing count has been entered. Enter a zero-quantity stock line if fully depleted.');
      }

      // Add tax computation details to result
      const taxDetail = calculateTaxDetailed(fsResult.is.pbt, fsResult.is.dep || 0, fsResult.is.oi || 0);
      fsResult.taxComputation = {
        pbt: fsResult.is.pbt,
        totalAddBack: computeTotalAddBack(fsResult.is.dep || 0),
        adjustedProfit: taxDetail.adjustedProfit,
        capitalAllowance: taxDetail.capitalAllowance,
        availableCA: taxDetail.availableCA,
        unabsorbedCA: taxDetail.unabsorbedCA,
        estimateAvailable: taxDetail.estimateAvailable,
        individualRebate: taxDetail.individualRebate,
        otherDeductions: taxDetail.totalDeductions - taxDetail.capitalAllowance,
        taxableIncome: taxDetail.taxableIncome,
        grossTax: taxDetail.grossTax,
        zakat: taxDetail.zakat,
        netTax: taxDetail.netTax,
        brackets: taxDetail.brackets
      };
      
      setRes(fsResult);
      setGeneratedFrom(reportInputKey);
      setBusy(false);
      setTab('journal');
    }, 400);
  };
  
  // Shared statutory working-draft model. This is not a statement of framework
  // compliance or a filing artefact: these wrappers differ only in serialization.
  const getStatutoryDraft = (lang) => {
    if (!reportReady) {
      alert('Regenerate financial statements before exporting a draft.');
      return null;
    }
    const eligiblePriorCash = isNewCompany ? newPriorCashDraft() : priorCashFlow;
    const priorCashVerified = !isNewCompany && priorFinancialEvidence(priorBSItems.filter(row => row.id === 'CASH_BANK'));
    const cashCheck = verifyPriorCashFlow(eligiblePriorCash, priorFSYear, priorCashVerified ? res.bs.py_cash : null);
    if (cashCheck.status === 'invalid') {
      alert(cashCheck.reason);
      return null;
    }
    return buildStatutoryDraft({
      result: res, period: bankReportingPeriod, priorYear: priorFSYear, priorPeriod:priorPeriodCheck.dates,
      priorIncome: priorFinancialEvidence(priorISItems),
      priorBalance: priorFinancialEvidence(priorBSItems),
      priorFields: priorBSItems.filter(item => priorFinancialEvidence([item])).map(item => item.id),
      priorCashVerified, priorCashFlow: eligiblePriorCash,
      companyName, companyRegNo, companyType, standard: accountingStandard, lang,
      disclosures: currentStatutoryDisclosures,
      schedules: {tradeReceivables, tradePayables, otherDebtors, otherCreditors, inventoryLedger,
        shortTermBorrowings, longTermBorrowings},
      bankLabels: Object.fromEntries(banks.map(bank => [namedBankKey(bank.name), bank.name])),
      profitRules: FSEngine.rules,
      priorRevenue: Object.fromEntries(priorISItems.filter(row=>priorFinancialEvidence([row])).map(row=>[row.id,Number(row.value)])),
      ppeRegister: ppeRegister.map(asset => {
        const depreciation = calculatePPEDepreciation(asset);
        return {category:asset.category,label:PPE_CATEGORIES[asset.category]?.label,acquisitionDate:asset.acquisitionDate,
          disposed:asset.disposed,cost:Number(asset.cost),openDep:Number(asset.accDepBF||0),
          currentDep:depreciation.currentDep,closeDep:depreciation.accDepCF};
      }),
    });
  };
  const generateFullFS = (lang = 'EN') => {
    const model = getStatutoryDraft(lang);
    return model ? renderStatutoryDraftHtml(model) : null;
  };
  // Generic blob download helper - with delayed revoke for Word
  const downloadBlob = (blob, filename) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  // Print HTML to PDF using hidden iframe (more reliable than window.open)
  const printHtmlToPdf = (html, title = 'Report') => {
    try {
      // Create hidden iframe
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.style.visibility = 'hidden';
      document.body.appendChild(iframe);

      const doc = iframe.contentWindow.document;
      doc.open();
      doc.write(html);
      doc.title = title;
      doc.close();

      // Wait for content to load then print
      iframe.onload = () => {
        try {
          iframe.contentWindow.focus();
          iframe.contentWindow.print();
        } catch (e) {
          console.error('Print failed:', e);
        }
        // Remove iframe after printing (give time for print dialog)
        setTimeout(() => {
          try { document.body.removeChild(iframe); } catch(e) {}
        }, 2000);
      };

      // Fallback: trigger print after delay if onload doesn't fire
      setTimeout(() => {
        try {
          iframe.contentWindow.focus();
          iframe.contentWindow.print();
        } catch (e) {
          // If iframe print fails, try window.open as last resort
          const w = window.open('', '_blank');
          if (w) {
            w.document.open();
            w.document.write(html);
            w.document.title = title;
            w.document.close();
            setTimeout(() => { w.focus(); w.print(); }, 500);
          } else {
            alert('Could not open print dialog. Please use "Download HTML" and print from your browser.');
          }
        }
      }, 1000);

      return true;
    } catch (err) {
      console.error('printHtmlToPdf error:', err);
      return false;
    }
  };

  // Excel export helper (most reliable in-browser method)
  const downloadXlsx = (wb, filename, writer = downloadBlob) => {
    try {
      // Use array type instead of writeFile for better compatibility
      const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([wbout], { 
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' 
      });
      writer(blob, filename);
      return true;
    } catch (err) {
      console.error('Excel export error:', err);
      return false;
    }
  };

  // ===================== V8: MANAGEMENT PACK (ENHANCED) =====================
  
  const buildManagementPackModel = ({ lang = 'EN' }) => {
    if (!res) return null;
    const isEN = lang !== 'BM';
    const fmtNum = (n) => n == null ? '-' : Number(n).toLocaleString('en-MY', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
    const fmtPct = (n) => n == null || isNaN(n) ? '-' : n.toFixed(1) + '%';
    const fmtK = (n) => n == null ? '-' : n >= 1000000 ? (n/1000000).toFixed(1) + 'M' : n >= 1000 ? (n/1000).toFixed(0) + 'K' : fmtNum(n);
    
    const expMap = { SALARY: isEN ? 'Salaries' : 'Gaji', RENT: isEN ? 'Rent' : 'Sewa', UTILITIES: isEN ? 'Utilities' : 'Utiliti', DEPRECIATION: isEN ? 'Depreciation' : 'Susut Nilai', PROFESSIONAL_FEES: isEN ? 'Prof. Fees' : 'Yuran Prof.', MARKETING: isEN ? 'Marketing' : 'Pemasaran', TRANSPORT: isEN ? 'Transport' : 'Pengangkutan', INSURANCE: isEN ? 'Insurance' : 'Insurans', BANK_CHARGES: isEN ? 'Bank Charges' : 'Caj Bank', MISCELLANEOUS: isEN ? 'Others' : 'Lain-lain' };
    const expenses = Object.entries(expMap).filter(([k]) => res.is.details?.[k] > 0).map(([k, label]) => ({ label, amount: res.is.details[k], pct: res.is.adm > 0 ? res.is.details[k] / res.is.adm * 100 : 0 })).sort((a, b) => b.amount - a.amount).slice(0, 8);
    
    const asOf = bankReportingPeriod?.end ?? null;
    const ar = calculateOpenItemAgeing(tradeReceivables, asOf, 'customerName');
    const ap = calculateOpenItemAgeing(tradePayables, asOf, 'supplierName');
    
    const ratios = { gpMargin: res.is.rev > 0 ? res.is.gp / res.is.rev * 100 : null, npMargin: res.is.rev > 0 ? res.is.np / res.is.rev * 100 : null, currentRatio: res.bs.totCL > 0 ? res.bs.totCA / res.bs.totCL : null, quickRatio: res.bs.totCL > 0 ? (res.bs.totCA - (res.bs.inv || 0)) / res.bs.totCL : null, debtToEquity: res.bs.totE > 0 ? res.bs.totL / res.bs.totE : null, roe: res.bs.totE > 0 ? res.is.np / res.bs.totE * 100 : null, roa: res.bs.totA > 0 ? res.is.np / res.bs.totA * 100 : null, workingCapital: res.bs.totCA - res.bs.totCL };
    
    const ppeItems = ppeRegister.map(p => { const cost = parseFloat(p.cost) || 0; const accDep = parseFloat(p.accDepBF) || 0; const cat = PPE_CATEGORIES[p.category] || PPE_CATEGORIES['OFFICE_EQUIPMENT']; const currDep = Math.min(cost * (cat.rate / 100), cost - accDep); return { desc: p.description, cost, nbv: cost - accDep - currDep }; });
    const topDebtors = ar.top;
    const topCreditors = ap.top;
    
    return { meta: { companyName: companyName || 'Company', companyRegNo: companyRegNo || '', year: currentYear, lang, asOf, periodLabel: managementPeriodLabel(bankReportingPeriod), generated: new Date().toLocaleString() }, is: res.is, bs: res.bs, ratios, expenses, arAgeing: ar.ageing, apAgeing: ap.ageing, ppeItems, topDebtors, topCreditors, planningHtml: managementPlanningHtml(isEN, amount => amount == null ? '—' : amount.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })), helpers: { fmtNum, fmtPct, fmtK } };
  };

  const renderManagementPackHtml = (model) => {
    if (!model) return '';
    const { meta, is, bs, ratios, expenses, arAgeing, apAgeing, ppeItems, topDebtors, topCreditors, helpers: { fmtNum, fmtPct, fmtK } } = model;
    const isEN = meta.lang !== 'BM';
    
    const bar = (pct, color) => `<div style="height:14px;background:#e5e7eb;border-radius:3px;overflow:hidden"><div style="height:100%;width:${Math.min(pct,100)}%;background:${color};border-radius:3px"></div></div>`;
    // Safe ratio formatter: null means no current liabilities → show N/A
    const ratioColor = () => '#334155';
    
    const css = `@page{size:A4;margin:8mm}@media print{.page{page-break-after:always}.page:last-child{page-break-after:avoid}}*{box-sizing:border-box;margin:0;padding:0}body{font-family:'Segoe UI',Arial,sans-serif;font-size:9pt;color:#1f2937;max-width:210mm;margin:0 auto;background:#fff}.page{padding:12px;min-height:285mm;position:relative}.hdr{background:linear-gradient(135deg,#1e3a8a,#3b82f6);color:#fff;padding:12px 16px;border-radius:6px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center}.hdr h1{font-size:14pt;margin:0}.hdr .sub{font-size:8pt;opacity:.9}.hdr .meta{text-align:right;font-size:7pt;opacity:.8}.sec{margin-bottom:8px}.sec-title{font-size:10pt;font-weight:700;color:#1e3a8a;border-bottom:2px solid #3b82f6;padding-bottom:3px;margin-bottom:6px}.g2{display:grid;grid-template-columns:1fr 1fr;gap:8px}.g3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px}.g4{display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:6px}.card{background:#f8fafc;border:1px solid #e2e8f0;border-radius:5px;padding:8px}.card.blue{background:linear-gradient(135deg,#eff6ff,#dbeafe);border-color:#93c5fd}.card.green{background:linear-gradient(135deg,#f0fdf4,#dcfce7);border-color:#86efac}.card.red{background:linear-gradient(135deg,#fef2f2,#fee2e2);border-color:#fca5a5}.card.purple{background:linear-gradient(135deg,#faf5ff,#f3e8ff);border-color:#c4b5fd}.card.amber{background:linear-gradient(135deg,#fffbeb,#fef3c7);border-color:#fcd34d}.kpi{text-align:center}.kv{font-size:15pt;font-weight:700;color:#1e3a8a}.kv.grn{color:#059669}.kv.rd{color:#dc2626}.kl{font-size:7pt;color:#64748b;text-transform:uppercase;margin-top:1px}.ks{font-size:7pt;color:#6b7280}table{width:100%;border-collapse:collapse;font-size:8pt}th,td{padding:3px 5px;text-align:left;border-bottom:1px solid #e5e7eb}th{background:#f1f5f9;font-weight:600;color:#475569;font-size:7pt}.r{text-align:right}.b{font-weight:700}.tr{background:#f1f5f9;font-weight:700;border-top:2px solid #3b82f6}.ftr{position:absolute;bottom:6px;left:12px;right:12px;text-align:center;font-size:7pt;color:#9ca3af;border-top:1px solid #e5e7eb;padding-top:3px}.ct{font-weight:600;color:#1e3a8a;margin-bottom:5px;font-size:8pt}`;
    
    const hdr = `<div class="hdr"><div><h1>${meta.companyName}</h1><div class="sub">${isEN ? 'Management Report' : 'Laporan Pengurusan'} • ${meta.periodLabel} • ${isEN ? 'Unaudited' : 'Tidak diaudit'}</div></div><div class="meta">${meta.companyRegNo ? meta.companyRegNo + '<br>' : ''}${isEN ? 'Generated' : 'Dijana'}: ${meta.generated}<br>ashcore Management Account Automation ${APP_VERSION}</div></div>`;
    
    let html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${meta.companyName} - Management Report</title><style>${css}</style></head><body>`;
    
    // PAGE 1: Dashboard
    html += `<div class="page">${hdr}
      <div class="sec"><div class="sec-title">📊 ${isEN ? 'Key Performance Indicators' : 'Petunjuk Prestasi Utama'}</div>
        <div class="g4">
          <div class="card blue kpi"><div class="kv">RM ${fmtK(is.rev)}</div><div class="kl">${isEN ? 'Revenue' : 'Hasil'}</div></div>
          <div class="card ${is.gp >= 0 ? 'green' : 'red'} kpi"><div class="kv ${is.gp >= 0 ? 'grn' : 'rd'}">RM ${fmtK(is.gp)}</div><div class="kl">${isEN ? 'Gross Profit' : 'Untung Kasar'}</div><div class="ks">${fmtPct(ratios.gpMargin)}</div></div>
          <div class="card ${is.np >= 0 ? 'green' : 'red'} kpi"><div class="kv ${is.np >= 0 ? 'grn' : 'rd'}">RM ${fmtK(is.np)}</div><div class="kl">${isEN ? 'Net Profit' : 'Untung Bersih'}</div><div class="ks">${fmtPct(ratios.npMargin)}</div></div>
          <div class="card blue kpi"><div class="kv">RM ${fmtK(bs.cash)}</div><div class="kl">${isEN ? 'Cash' : 'Tunai'}</div></div>
        </div>
      </div>
      <div class="sec"><div class="g2">
        <div class="card"><div class="ct">💰 ${isEN ? 'Profit & Loss Summary' : 'Ringkasan Untung Rugi'}</div>
          <table><tr><td>${isEN ? 'Revenue' : 'Hasil'}</td><td class="r b">${fmtNum(is.rev)}</td><td class="r">100%</td></tr>
          <tr><td>${isEN ? 'Cost of Sales' : 'Kos Jualan'}</td><td class="r">(${fmtNum(is.cos)})</td><td class="r" style="color:#dc2626">${fmtPct(is.rev > 0 ? is.cos/is.rev*100 : 0)}</td></tr>
          <tr class="tr"><td>${isEN ? 'Gross Profit' : 'Untung Kasar'}</td><td class="r">${fmtNum(is.gp)}</td><td class="r" style="color:#059669">${fmtPct(ratios.gpMargin)}</td></tr>
          ${is.oi > 0 ? `<tr><td>${isEN ? 'Other Income' : 'Pendapatan Lain'}</td><td class="r">${fmtNum(is.oi)}</td><td class="r">${fmtPct(is.rev > 0 ? is.oi/is.rev*100 : 0)}</td></tr>` : ''}
          <tr><td>${isEN ? 'Operating Expenses' : 'Perbelanjaan'}</td><td class="r">(${fmtNum(is.adm)})</td><td class="r">${fmtPct(is.rev > 0 ? is.adm/is.rev*100 : 0)}</td></tr>
          ${is.fin > 0 ? `<tr><td>${isEN ? 'Finance Costs' : 'Kos Kewangan'}</td><td class="r">(${fmtNum(is.fin)})</td><td class="r">${fmtPct(is.rev > 0 ? is.fin/is.rev*100 : 0)}</td></tr>` : ''}
          <tr class="tr"><td>${isEN ? 'Profit Before Tax' : 'Untung Sebelum Cukai'}</td><td class="r">${fmtNum(is.pbt)}</td><td></td></tr>
          <tr><td>${isEN ? 'Taxation' : 'Cukai'}</td><td class="r">${is.tax > 0 ? '('+fmtNum(is.tax)+')' : '-'}</td><td></td></tr>
          <tr class="tr" style="background:#dcfce7"><td class="b">${isEN ? 'Net Profit' : 'Untung Bersih'}</td><td class="r b" style="color:${is.np>=0?'#059669':'#dc2626'}">${fmtNum(is.np)}</td><td class="r b">${fmtPct(ratios.npMargin)}</td></tr></table>
        </div>
        <div class="card"><div class="ct">📈 ${isEN ? 'Financial Ratios' : 'Nisbah Kewangan'}</div>
          <table><tr><td>${isEN ? 'Current Ratio' : 'Nisbah Semasa'}</td><td class="r b" style="color:${ratioColor(ratios.currentRatio,1,false)}">${fmtR(ratios.currentRatio)}</td><td style="width:80px">${ratios.currentRatio != null ? bar(ratios.currentRatio/2*100, '#3b82f6') : '<span style="font-size:7pt;color:#64748b">N/A</span>'}</td></tr>
          <tr><td>${isEN ? 'Quick Ratio' : 'Nisbah Cepat'}</td><td class="r b" style="color:${ratioColor(ratios.quickRatio,1,false)}">${fmtR(ratios.quickRatio)}</td><td>${ratios.quickRatio != null ? bar(ratios.quickRatio/2*100, '#3b82f6') : '<span style="font-size:7pt;color:#64748b">N/A</span>'}</td></tr>
          <tr><td>${isEN ? 'Total Liabilities / Closing Equity' : 'Jumlah Liabiliti / Ekuiti Penutup'}</td><td class="r b" style="color:${'#334155'}">${fmtR(ratios.debtToEquity)}</td><td>${bar(ratios.debtToEquity/2*100, '#3b82f6')}</td></tr>
          <tr><td>${isEN ? 'Return on Equity' : 'Pulangan Ekuiti'}</td><td class="r b">${fmtPct(ratios.roe)}</td><td>${bar(Math.abs(ratios.roe)/30*100, ratios.roe >= 0 ? '#3b82f6' : '#ef4444')}</td></tr>
          <tr><td>${isEN ? 'Return on Assets' : 'Pulangan Aset'}</td><td class="r b">${fmtPct(ratios.roa)}</td><td>${bar(Math.abs(ratios.roa)/20*100, ratios.roa >= 0 ? '#3b82f6' : '#ef4444')}</td></tr>
          <tr class="tr"><td>${isEN ? 'Working Capital' : 'Modal Kerja'}</td><td class="r b" style="color:${ratios.workingCapital >= 0 ? '#059669' : '#dc2626'}">RM ${fmtNum(ratios.workingCapital)}</td><td></td></tr></table>
        </div>
      </div></div>
      <div class="sec"><div class="g2">
        <div class="card"><div class="ct">🏦 ${isEN ? 'Balance Sheet' : 'Kedudukan Kewangan'}</div>
          <table><tr><th colspan="2">${isEN ? 'ASSETS' : 'ASET'}</th></tr>
          ${bs.ppe > 0 ? `<tr><td style="padding-left:8px">PPE</td><td class="r">${fmtNum(bs.ppe)}</td></tr>` : ''}
          ${bs.inv > 0 ? `<tr><td style="padding-left:8px">${isEN ? 'Inventory' : 'Inventori'}</td><td class="r">${fmtNum(bs.inv)}</td></tr>` : ''}
          <tr><td style="padding-left:8px">${isEN ? 'Receivables' : 'Penghutang'}</td><td class="r">${fmtNum((bs.tr||0)+(bs.or||0))}</td></tr>
          <tr><td style="padding-left:8px">${isEN ? 'Cash' : 'Tunai'}</td><td class="r">${fmtNum(bs.cash)}</td></tr>
          <tr class="tr"><td>${isEN ? 'Total Assets' : 'Jumlah Aset'}</td><td class="r">${fmtNum(bs.totA)}</td></tr>
          <tr><th colspan="2">${isEN ? 'LIABILITIES' : 'LIABILITI'}</th></tr>
          <tr class="tr"><td>${isEN ? 'Total Liabilities' : 'Jumlah Liabiliti'}</td><td class="r">${fmtNum(bs.totL)}</td></tr>
          <tr><th colspan="2">${isEN ? 'EQUITY' : 'EKUITI'}</th></tr>
          <tr class="tr"><td>${isEN ? 'Total Equity' : 'Jumlah Ekuiti'}</td><td class="r">${fmtNum(bs.totE)}</td></tr></table>
        </div>
        <div class="card"><div class="ct">💸 ${isEN ? 'Expense Breakdown' : 'Pecahan Perbelanjaan'}</div>
          ${expenses.length > 0 ? `<table>${expenses.map(e => `<tr><td>${e.label}</td><td class="r">${fmtNum(e.amount)}</td><td style="width:80px">${bar(e.pct, '#f59e0b')}</td><td class="r" style="width:35px">${fmtPct(e.pct)}</td></tr>`).join('')}<tr class="tr"><td>${isEN ? 'Total' : 'Jumlah'}</td><td class="r">${fmtNum(is.adm)}</td><td colspan="2"></td></tr></table>` : `<div style="color:#9ca3af;text-align:center;padding:15px">${isEN ? 'No expense details' : 'Tiada butiran'}</div>`}
        </div>
      </div></div>
      <div class="ftr">${isEN ? 'Page' : 'Muka Surat'} 1 • ${meta.companyName}</div>
    </div>`;
    
    // PAGE 2: AR/AP & Details
    html += `<div class="page">${hdr}
      <div class="sec"><div class="sec-title">💳 ${isEN ? 'Receivables & Payables Analysis' : 'Analisis Penghutang & Pemiutang'}</div>
        <p>${isEN ? 'Ageing date' : 'Tarikh pengumuran'}: ${meta.asOf || '—'}. ${isEN ? 'Open items use payments recorded in the schedule; verify those amounts were paid by this date.' : 'Baki terbuka menggunakan bayaran yang direkodkan; sahkan bayaran dibuat sebelum atau pada tarikh ini.'}</p>
        <div class="g2">
          <div class="card ${arAgeing.over90 > arAgeing.total * 0.2 ? 'red' : ''}"><div class="ct">📥 ${isEN ? 'Accounts Receivable Ageing' : 'Pengumuran Penghutang'}</div>
            <table><tr><th>${isEN ? 'Ageing' : 'Umur'}</th><th class="r">${isEN ? 'Amount' : 'Jumlah'}</th><th class="r">%</th><th style="width:70px"></th></tr>
            <tr><td>${isEN ? 'Current' : 'Semasa'}</td><td class="r">${fmtNum(arAgeing.current)}</td><td class="r">${arAgeing.total > 0 ? fmtPct(arAgeing.current/arAgeing.total*100) : '-'}</td><td>${bar(arAgeing.total > 0 ? arAgeing.current/arAgeing.total*100 : 0, '#10b981')}</td></tr>
            <tr><td>1-30 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtNum(arAgeing.d30)}</td><td class="r">${arAgeing.total > 0 ? fmtPct(arAgeing.d30/arAgeing.total*100) : '-'}</td><td>${bar(arAgeing.total > 0 ? arAgeing.d30/arAgeing.total*100 : 0, '#3b82f6')}</td></tr>
            <tr><td>31-60 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtNum(arAgeing.d60)}</td><td class="r">${arAgeing.total > 0 ? fmtPct(arAgeing.d60/arAgeing.total*100) : '-'}</td><td>${bar(arAgeing.total > 0 ? arAgeing.d60/arAgeing.total*100 : 0, '#f59e0b')}</td></tr>
            <tr><td>61-90 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtNum(arAgeing.d90)}</td><td class="r">${arAgeing.total > 0 ? fmtPct(arAgeing.d90/arAgeing.total*100) : '-'}</td><td>${bar(arAgeing.total > 0 ? arAgeing.d90/arAgeing.total*100 : 0, '#f97316')}</td></tr>
            <tr style="background:#fef2f2"><td class="b">> 90 ${isEN ? 'days' : 'hari'}</td><td class="r b" style="color:#dc2626">${fmtNum(arAgeing.over90)}</td><td class="r b">${arAgeing.total > 0 ? fmtPct(arAgeing.over90/arAgeing.total*100) : '-'}</td><td>${bar(arAgeing.total > 0 ? arAgeing.over90/arAgeing.total*100 : 0, '#ef4444')}</td></tr>
            ${arAgeing.undated > 0 ? `<tr><td>${isEN ? 'Undated / review' : 'Tiada tarikh / semak'}</td><td class="r">${fmtNum(arAgeing.undated)}</td><td></td><td></td></tr>` : ''}
            <tr class="tr"><td>${isEN ? 'Total' : 'Jumlah'}</td><td class="r">${fmtNum(arAgeing.total)}</td><td class="r">${arAgeing.total > 0 ? '100%' : '—'}</td><td></td></tr></table>
          </div>
          <div class="card"><div class="ct">📤 ${isEN ? 'Accounts Payable Ageing' : 'Pengumuran Pemiutang'}</div>
            <table><tr><th>${isEN ? 'Ageing' : 'Umur'}</th><th class="r">${isEN ? 'Amount' : 'Jumlah'}</th><th class="r">%</th><th style="width:70px"></th></tr>
            <tr><td>${isEN ? 'Current' : 'Semasa'}</td><td class="r">${fmtNum(apAgeing.current)}</td><td class="r">${apAgeing.total > 0 ? fmtPct(apAgeing.current/apAgeing.total*100) : '-'}</td><td>${bar(apAgeing.total > 0 ? apAgeing.current/apAgeing.total*100 : 0, '#10b981')}</td></tr>
            <tr><td>1-30 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtNum(apAgeing.d30)}</td><td class="r">${apAgeing.total > 0 ? fmtPct(apAgeing.d30/apAgeing.total*100) : '-'}</td><td>${bar(apAgeing.total > 0 ? apAgeing.d30/apAgeing.total*100 : 0, '#3b82f6')}</td></tr>
            <tr><td>31-60 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtNum(apAgeing.d60)}</td><td class="r">${apAgeing.total > 0 ? fmtPct(apAgeing.d60/apAgeing.total*100) : '-'}</td><td>${bar(apAgeing.total > 0 ? apAgeing.d60/apAgeing.total*100 : 0, '#f59e0b')}</td></tr>
            <tr><td>61-90 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtNum(apAgeing.d90)}</td><td class="r">${apAgeing.total > 0 ? fmtPct(apAgeing.d90/apAgeing.total*100) : '-'}</td><td>${bar(apAgeing.total > 0 ? apAgeing.d90/apAgeing.total*100 : 0, '#f97316')}</td></tr>
            <tr><td>> 90 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtNum(apAgeing.over90)}</td><td class="r">${apAgeing.total > 0 ? fmtPct(apAgeing.over90/apAgeing.total*100) : '-'}</td><td>${bar(apAgeing.total > 0 ? apAgeing.over90/apAgeing.total*100 : 0, '#ef4444')}</td></tr>
            ${apAgeing.undated > 0 ? `<tr><td>${isEN ? 'Undated / review' : 'Tiada tarikh / semak'}</td><td class="r">${fmtNum(apAgeing.undated)}</td><td></td><td></td></tr>` : ''}
            <tr class="tr"><td>${isEN ? 'Total' : 'Jumlah'}</td><td class="r">${fmtNum(apAgeing.total)}</td><td class="r">${apAgeing.total > 0 ? '100%' : '—'}</td><td></td></tr></table>
          </div>
        </div>
      </div>
      ${topDebtors.length > 0 || topCreditors.length > 0 ? `<div class="sec"><div class="g2">
        ${topDebtors.length > 0 ? `<div class="card"><div class="ct">👥 ${isEN ? 'Top 5 Debtors' : 'Top 5 Penghutang'}</div>
          <table><tr><th>${isEN ? 'Customer' : 'Pelanggan'}</th><th class="r">${isEN ? 'Amount' : 'Jumlah'}</th></tr>
          ${topDebtors.map(c => `<tr><td>${String(c.name).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</td><td class="r">${fmtNum(c.balance)}</td></tr>`).join('')}</table></div>` : '<div></div>'}
        ${topCreditors.length > 0 ? `<div class="card"><div class="ct">🏭 ${isEN ? 'Top 5 Creditors' : 'Top 5 Pemiutang'}</div>
          <table><tr><th>${isEN ? 'Supplier' : 'Pembekal'}</th><th class="r">${isEN ? 'Amount' : 'Jumlah'}</th></tr>
          ${topCreditors.map(s => `<tr><td>${String(s.name).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</td><td class="r">${fmtNum(s.balance)}</td></tr>`).join('')}</table></div>` : '<div></div>'}
      </div></div>` : ''}
      ${ppeItems.length > 0 ? `<div class="sec"><div class="sec-title">🏢 ${isEN ? 'Property, Plant & Equipment' : 'Hartanah, Loji & Peralatan'}</div>
        <table><tr><th>${isEN ? 'Description' : 'Keterangan'}</th><th class="r">${isEN ? 'Cost' : 'Kos'}</th><th class="r">${isEN ? 'NBV' : 'NBV'}</th></tr>
        ${ppeItems.map(p => `<tr><td>${p.desc}</td><td class="r">${fmtNum(p.cost)}</td><td class="r b">${fmtNum(p.nbv)}</td></tr>`).join('')}
        <tr class="tr"><td>${isEN ? 'Total' : 'Jumlah'}</td><td></td><td class="r">${fmtNum(bs.ppe)}</td></tr></table>
      </div>` : ''}
      <div class="ftr">${isEN ? 'Page' : 'Muka Surat'} 2 • ${meta.companyName} • ${isEN ? 'Generated by' : 'Dijana oleh'} ashcore Management Account Automation ${APP_VERSION}</div>
    </div>`;
    
    if (model.planningHtml) html += '<div class="page">' + hdr + '<h2>' + (isEN ? 'Management planning' : 'Perancangan pengurusan') + '</h2>' + model.planningHtml + '</div>';
    return html + '</body></html>';
  };

  const downloadManagementPack = (format = 'html', lang = 'EN') => {
    if (!res) { alert('Please generate financial statements first.'); return; }
    try {
      const model = buildManagementPackModel({ lang });
      if (!model) { alert('Error building Management Pack.'); return; }
      const html = renderManagementPackHtml(model);
      if (format === 'pdf') {
        setPreviewContent(html);
        setPreviewType('pdf');
        setShowExportModal(false);
        setLogs(prev => [...prev, { t: 'ok', m: `✓ Management Pack PDF ready (${lang}). Click "Print to PDF" or use Ctrl+P.` }]);
      } else if (format === 'pptx') {
        // Generate PowerPoint
        generateManagementPackPPTX(model, lang);
      } else {
        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        downloadBlob(blob, `${(companyName||'Company').replace(/[^a-zA-Z0-9]/g,'_')}_MgmtPack_${currentYear}_${lang}.html`);
        setLogs(prev => [...prev, { t: 'ok', m: `✓ Management Pack downloaded (${lang})` }]);
      }
    } catch (err) { console.error(err); alert('Error: ' + err.message); }
  };

  // ==========================================================
  // MANAGEMENT ACCOUNTS HTML EXPORT — ashcore MAA V1.0
  // Proper internal MA document — NOT statutory accounts.
  // Sections: Cover · Executive Summary · P&L · BS · CF ·
  //           Expense Schedule · AR/AP Ageing · PPE · Borrowings
  // ==========================================================
  const generateManagementAccountsHtml = (lang = 'EN') => {
    if (!res) return null;
    const isEN = lang !== 'BM';
    const is = res.is, bs = res.bs, cf = res.cf;

    // ── Helpers ──────────────────────────────────────────────
    const fmtN  = (n) => n == null ? '-' : Number(n).toLocaleString('en-MY', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
    const fmtP  = (n) => (n == null || isNaN(n)) ? '-' : n.toFixed(1) + '%';
    const fmtVar = (cy, py) => { const v = growthFromPositiveBase(cy, py); return v === null ? '—' : v.toFixed(1) + '%'; };
    const varStyle = () => '';
    const bracket = (n) => n < 0 ? `(${fmtN(Math.abs(n))})` : fmtN(n);

    // ── Ratios ────────────────────────────────────────────────
    const R = {
      gpM: is.rev > 0 ? is.gp / is.rev * 100 : null,
      npM: is.rev > 0 ? is.np / is.rev * 100 : null,
      cr:  bs.totCL > 0 ? bs.totCA / bs.totCL : null,
      qr:  bs.totCL > 0 ? (bs.totCA - (bs.inv||0)) / bs.totCL : null,
      de:  bs.totE  > 0 ? bs.totL  / bs.totE  : null,
      roe: bs.totE  > 0 ? is.np    / bs.totE  * 100 : null,
      roa: bs.totA  > 0 ? is.np    / bs.totA  * 100 : null,
      wc:  bs.totCA - bs.totCL,
      dso: is.rev > 0 ? (bs.tr||0) / is.rev * 365 : 0,
      dpo: is.cos > 0 ? (bs.tp||0) / is.cos * 365 : 0,
    };

    // ── Ageing ────────────────────────────────────────────────
    const ageingAsOf = bankReportingPeriod?.end ?? null;
    const age = (items, party) => {
      const a = calculateOpenItemAgeing(items, ageingAsOf, party).ageing;
      return { ...a, cur: a.current, ov: a.over90, tot: a.total };
    };
    const arA = age(tradeReceivables, 'customerName'), apA = age(tradePayables, 'supplierName');

    // ── Meta ──────────────────────────────────────────────────
    const coName   = companyName || 'Company';
    const coReg    = companyRegNo ? `(${companyRegNo})` : '';
    const stdLabel = config?.standard || 'MPERS';
    const coType   = config?.name || '';
    const period   = managementPeriodLabel(bankReportingPeriod);
    const periodFor = (isEN ? 'Reporting period: ' : 'Tempoh pelaporan: ') + period;
    const genDate  = new Date().toLocaleDateString('en-MY', { day:'2-digit', month:'long', year:'numeric' });

    // ── Expense line items ────────────────────────────────────
    const EXP_LBL = {
      SALARY:'Salaries & Wages', EPF:'EPF Contribution', SOCSO:'SOCSO / EIS', HRDF:'HRDF Levy',
      DIRECTOR_FEE:'Director Fee', RENT:'Rental', UTILITIES:'Utilities', TELEPHONE:'Telephone & Internet',
      ADVERTISING:'Advertising & Marketing', ENTERTAINMENT:'Entertainment', TRAVEL:'Travelling',
      PROFESSIONAL_FEE:'Professional Fees', AUDIT_FEE:'Audit Fee', LICENSE_FEE:'Licences & Subscriptions',
      INSURANCE:'Insurance', OFFICE_SUPPLIES:'Office Supplies', REPAIR_MAINTENANCE:'Repairs & Maintenance',
      CLEANING:'Cleaning', DEPRECIATION:'Depreciation', BAD_DEBT:'Bad Debts',
      BANK_CHARGES:'Bank Charges', INTEREST_EXP:'Interest Expense',
      FOREX_LOSS:'Forex Loss', OTHER_EXPENSE:'Other Expenses',
    };
    const EXP_LBL_BM = {
      SALARY:'Gaji & Upah', EPF:'Caruman KWSP', SOCSO:'SOCSO / EIS', HRDF:'Levi HRDF',
      DIRECTOR_FEE:'Yuran Pengarah', RENT:'Sewa', UTILITIES:'Utiliti', TELEPHONE:'Telefon & Internet',
      ADVERTISING:'Pengiklanan & Pemasaran', ENTERTAINMENT:'Hiburan', TRAVEL:'Perjalanan',
      PROFESSIONAL_FEE:'Yuran Profesional', AUDIT_FEE:'Yuran Audit', LICENSE_FEE:'Lesen & Langganan',
      INSURANCE:'Insurans', OFFICE_SUPPLIES:'Bekalan Pejabat', REPAIR_MAINTENANCE:'Baik Pulih & Penyelenggaraan',
      CLEANING:'Pembersihan', DEPRECIATION:'Susut Nilai', BAD_DEBT:'Hutang Lapuk',
      BANK_CHARGES:'Caj Bank', INTEREST_EXP:'Belanja Faedah',
      FOREX_LOSS:'Kerugian Pertukaran Wang', OTHER_EXPENSE:'Perbelanjaan Lain',
    };
    const lblMap = isEN ? EXP_LBL : EXP_LBL_BM;
    const expLines = Object.entries(lblMap)
      .map(([k,lbl]) => ({ key:k, lbl, amt: is.details?.[k] || 0 }))
      .filter(e => e.amt > 0).sort((a,b) => b.amt - a.amt);
    const totExp = is.adm + is.fin + (is.oe||0);

    // ashcore brand colours
    const BRAND  = '#E85525';
    const BRANDD = '#c94419';
    const DARK   = '#1a1a2e';
    const LIGHT  = '#fff8f5';

    // ashcore SVG bullseye logo (inline)
    const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="none" stroke="#1a1a2e" stroke-width="7"/><circle cx="50" cy="50" r="28" fill="${BRAND}"/><circle cx="50" cy="50" r="11" fill="#fff"/></svg>`;

    // ── CSS ────────────────────────────────────────────────────
    const css = `
      @page{size:A4;margin:14mm 12mm}
      @media print{.pg{page-break-after:always}.pg:last-child{page-break-after:avoid}}
      *{box-sizing:border-box;margin:0;padding:0}
      body{font-family:'Segoe UI',Arial,sans-serif;font-size:8.5pt;color:#1e293b;background:#fff;max-width:210mm;margin:0 auto}
      .pg{padding:10px;min-height:267mm;position:relative}
      /* Cover */
      .cover{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:262mm;text-align:center;background:${DARK};color:#fff;border-radius:4px;padding:40px 30px;position:relative;overflow:hidden}
      .cover::before{content:'';position:absolute;top:-60px;right:-60px;width:260px;height:260px;border-radius:50%;border:40px solid rgba(232,85,37,0.12)}
      .cover::after{content:'';position:absolute;bottom:-80px;left:-40px;width:200px;height:200px;border-radius:50%;border:30px solid rgba(232,85,37,0.08)}
      .cover .logo-wrap{margin-bottom:24px}
      .cover .brand{font-size:28pt;font-weight:800;letter-spacing:-1px;margin-bottom:4px}
      .cover .brand span{color:${BRAND}}
      .cover .doc-type{font-size:13pt;font-weight:300;opacity:.8;letter-spacing:2px;margin-bottom:28px}
      .cover .divider{width:50px;height:3px;background:${BRAND};margin:16px auto}
      .cover .co{font-size:15pt;font-weight:700;margin-bottom:4px}
      .cover .period{font-size:9pt;opacity:.75}
      .cover .meta-foot{font-size:7pt;opacity:.55;margin-top:32px;line-height:1.8}
      .cover .badge{display:inline-block;border:1px solid rgba(232,85,37,0.6);color:${BRAND};padding:3px 14px;border-radius:20px;font-size:7.5pt;font-weight:600;margin-top:10px}
      /* Page header */
      .phdr{background:${DARK};color:#fff;padding:8px 12px;border-radius:4px;margin-bottom:9px;display:flex;justify-content:space-between;align-items:center}
      .phdr .ptitle{font-size:10pt;font-weight:700}
      .phdr .psub{font-size:7pt;opacity:.75;margin-top:1px}
      .phdr .pmeta{font-size:7pt;opacity:.65;text-align:right}
      .phdr .unaud{display:inline-block;background:rgba(232,85,37,0.2);border:1px solid rgba(232,85,37,0.5);color:${BRAND};padding:1px 8px;border-radius:10px;font-size:6.5pt;font-weight:700;margin-left:4px}
      /* Section heading */
      .sh{font-size:8.5pt;font-weight:700;color:${DARK};border-bottom:2px solid ${BRAND};padding-bottom:2px;margin:8px 0 5px}
      /* Tables */
      table{width:100%;border-collapse:collapse;font-size:8pt}
      th,td{padding:3px 6px;text-align:left}
      th{background:${DARK};color:#fff;font-size:7.5pt;font-weight:600}
      td{border-bottom:1px solid #f1f5f9}
      .tr-sec td{background:#fff3ee;font-weight:700;color:${BRANDD};font-size:8pt;border-top:1px solid #fbd5c5}
      .tr-tot td{background:#ffe8dc!important;font-weight:700;border-top:2px solid ${BRAND};border-bottom:2px solid ${BRAND};color:${DARK}}
      .tr-hi td{background:#f0fdf4;font-weight:700;color:#059669}
      .tr-lo td{background:#fef2f2;font-weight:700;color:#dc2626}
      .tr-sub td{background:#fafafa;color:#64748b;font-style:italic;font-size:7.5pt}
      .r{text-align:right}.b{font-weight:700}
      .ind{padding-left:14px!important}.ind2{padding-left:26px!important}
      /* Layout */
      .g2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
      .g4{display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:6px}
      /* KPI cards */
      .card{background:#f8fafc;border:1px solid #e2e8f0;border-radius:5px;padding:8px}
      .card.or{background:linear-gradient(135deg,#fff3ee,#ffe8dc);border-color:#fbd5c5}
      .card.gr{background:linear-gradient(135deg,#f0fdf4,#dcfce7);border-color:#86efac}
      .card.re{background:linear-gradient(135deg,#fef2f2,#fee2e2);border-color:#fca5a5}
      .card.bl{background:linear-gradient(135deg,#eff6ff,#dbeafe);border-color:#93c5fd}
      .kpi{text-align:center}
      .kv{font-size:13pt;font-weight:800;color:${DARK}}
      .kv.o{color:${BRAND}}.kv.g{color:#059669}.kv.r{color:#dc2626}
      .kl{font-size:6.5pt;color:#64748b;text-transform:uppercase;margin-top:2px;letter-spacing:.5px}
      .ks{font-size:7pt;color:#6b7280}
      /* Bar */
      .bw{height:9px;background:#e5e7eb;border-radius:3px;overflow:hidden}
      .bf{height:100%;border-radius:3px}
      /* Footer */
      .ftr{position:absolute;bottom:7px;left:10px;right:10px;font-size:6.5pt;color:#94a3b8;border-top:1px solid #e5e7eb;padding-top:3px;display:flex;justify-content:space-between}
      /* Insight */
      .ins{padding:4px 8px;border-radius:4px;margin-bottom:3px;font-size:7.5pt}
      .ins.g{background:#f0fdf4;border-left:3px solid #22c55e;color:#166534}
      .ins.w{background:#fffbeb;border-left:3px solid #f59e0b;color:#92400e}
      .ins.i{background:#fff3ee;border-left:3px solid ${BRAND};color:${BRANDD}}
    `;

    const bar = (pct, col = BRAND) => `<div class="bw"><div class="bf" style="width:${Math.min(pct||0,100).toFixed(0)}%;background:${col}"></div></div>`;

    const phdr = (title, sub='') =>
      `<div class="phdr"><div><div class="ptitle">${title}</div>${sub ? `<div class="psub">${sub}</div>` : ''}</div>` +
      `<div class="pmeta">${coName}${coReg ? ' ' + coReg : ''}<br>${period}<span class="unaud">${isEN ? 'UNAUDITED' : 'TIDAK DIAUDIT'}</span></div></div>`;

    const ftr = (pg) =>
      `<div class="ftr"><span>${coName} — ${isEN ? 'Management Accounts' : 'Akaun Pengurusan'} FY${currentYear}</span>` +
      `<span style="color:${BRAND};font-weight:700">ashcore</span>` +
      `<span>${isEN ? 'Page' : 'Muka Surat'} ${pg} • ${isEN ? 'UNAUDITED' : 'TIDAK DIAUDIT'}</span></div>`;

    // ═══════════════════════════════════════════════════════════
    // PAGE 1 — COVER
    // ═══════════════════════════════════════════════════════════
    let html = `<!DOCTYPE html><html lang="${isEN ? 'en' : 'ms'}"><head><meta charset="UTF-8">` +
      `<title>${coName} — ${isEN ? 'Management Accounts' : 'Akaun Pengurusan'} ${currentYear}</title>` +
      `<style>${css}</style></head><body>`;

    html += `<div class="pg"><div class="cover">
      <div class="logo-wrap">${logoSvg}</div>
      <div class="brand"><span>ash</span>core</div>
      <div class="doc-type">${isEN ? 'MANAGEMENT ACCOUNTS' : 'AKAUN PENGURUSAN'}</div>
      <div class="divider"></div>
      <div class="co">${coName.toUpperCase()}</div>
      ${coReg ? `<div style="font-size:8pt;opacity:.65;margin-top:2px">${coReg}</div>` : ''}
      ${coType ? `<div style="font-size:8pt;opacity:.6;margin-top:4px">${coType}</div>` : ''}
      <div class="period" style="margin-top:10px">${periodFor.toUpperCase()}</div>
      <div class="badge">${isEN ? 'UNAUDITED — FOR INTERNAL USE ONLY' : 'TIDAK DIAUDIT — KEGUNAAN DALAMAN SAHAJA'}</div>
      <div class="meta-foot">
        ${isEN ? 'Prepared' : 'Disediakan'}: ${genDate}<br>
        ${isEN ? 'Reporting Standard' : 'Piawaian'}: ${stdLabel}<br>
        ${isEN ? 'Generated by' : 'Dijana oleh'}: ashcore Management Account Automation ${APP_VERSION}
      </div>
    </div></div>`;

    // ═══════════════════════════════════════════════════════════
    // PAGE 2 — EXECUTIVE SUMMARY
    // ═══════════════════════════════════════════════════════════
    const hasPriorIS = priorManagementAvailable(priorISItems);
    const pyRev = hasPriorIS ? is.py_rev : null, pyGp = hasPriorIS ? is.py_gp : null, pyNp = hasPriorIS ? is.py_np : null;
    const insights = [];
    if (is.np > 0) insights.push({ t:'g', m: isEN ? `Profitable year — Net Profit RM ${fmtN(is.np)} (${fmtP(R.npM)} margin)` : `Tahun menguntungkan — Untung Bersih RM ${fmtN(is.np)} (margin ${fmtP(R.npM)})` });
    else if (is.np < 0) insights.push({ t:'w', m: isEN ? `Loss year — Net Loss RM ${fmtN(Math.abs(is.np))}. Review cost structure.` : `Tahun kerugian — Kerugian Bersih RM ${fmtN(Math.abs(is.np))}.` });
    if (bs.totCL > bs.totCA) insights.push({ t:'w', m: isEN ? 'Current liabilities exceed current assets. Compare payment dates with the cash outlook.' : 'Liabiliti semasa melebihi aset semasa. Bandingkan tarikh bayaran dengan unjuran tunai.' });
    if (priorManagementAvailable(priorISItems) && pyRev > 0) insights.push({ t:'i', m: isEN ? 'Revenue change vs prior year: ' + fmtVar(is.rev, pyRev) : 'Perubahan hasil berbanding tahun lalu: ' + fmtVar(is.rev, pyRev) });
    if (arA.ov > 0 && arA.tot > 0) insights.push({ t:'w', m: isEN ? `RM ${fmtN(arA.ov)} (${fmtP(arA.ov/arA.tot*100)}) receivables overdue >90 days` : `RM ${fmtN(arA.ov)} (${fmtP(arA.ov/arA.tot*100)}) penghutang tertunggak >90 hari` });

    html += `<div class="pg">
      ${phdr(isEN ? '📋 Executive Summary' : '📋 Ringkasan Eksekutif', periodFor)}
      <div class="g4" style="margin-bottom:8px">
        <div class="card or kpi"><div class="kv o">RM ${is.rev > 0 ? fmtN(is.rev) : '0'}</div><div class="kl">${isEN ? 'Revenue' : 'Hasil'}</div>${pyRev > 0 ? `<div class="ks" style="${varStyle(is.rev,pyRev)}">${fmtVar(is.rev,pyRev)} YoY</div>` : ''}</div>
        <div class="card ${is.gp>=0?'gr':'re'} kpi"><div class="kv ${is.gp>=0?'g':'r'}">RM ${fmtN(is.gp)}</div><div class="kl">${isEN ? 'Gross Profit' : 'Untung Kasar'}</div><div class="ks">${fmtP(R.gpM)}</div></div>
        <div class="card ${is.np>=0?'gr':'re'} kpi"><div class="kv ${is.np>=0?'g':'r'}">RM ${fmtN(Math.abs(is.np))}${is.np<0?' (Loss)':''}</div><div class="kl">${isEN ? 'Net Profit' : 'Untung Bersih'}</div><div class="ks">${fmtP(R.npM)}</div></div>
        <div class="card bl kpi"><div class="kv" style="color:#1d4ed8">RM ${fmtN(bs.cash)}</div><div class="kl">${isEN ? 'Cash & Bank' : 'Tunai & Bank'}</div></div>
      </div>
      <p>${isEN ? 'Ratios use generated period figures and closing balances. No external thresholds or peer benchmarks have been applied.' :
        'Nisbah menggunakan angka tempoh dan baki penutup yang dijana. Tiada ambang atau penanda aras luaran digunakan.'}</p>
      <div class="g2">
        <div>
          <div class="sh">${isEN ? 'Financial Ratios' : 'Nisbah Kewangan'}</div>
          <table>
            <tr><th colspan="3">${isEN ? 'Profitability' : 'Keberuntungan'}</th></tr>
            <tr><td>${isEN ? 'Gross Profit Margin' : 'Margin Untung Kasar'}</td><td class="r b">${fmtP(R.gpM)}</td><td style="width:65px">${bar(Math.max(0,R.gpM),'#10b981')}</td></tr>
            <tr><td>${isEN ? 'Net Profit Margin' : 'Margin Untung Bersih'}</td><td class="r b" style="${R.npM>=0?'color:#059669':'color:#dc2626'}">${fmtP(R.npM)}</td><td>${bar(Math.max(0,R.npM), R.npM>=0?BRAND:'#ef4444')}</td></tr>
            <tr><td>${isEN ? 'Return on Closing Equity' : 'Pulangan Ekuiti Penutup'}</td><td class="r b">${fmtP(R.roe)}</td><td>${bar(Math.max(0,R.roe/30*100),BRAND)}</td></tr>
            <tr><td>${isEN ? 'Return on Closing Assets' : 'Pulangan Aset Penutup'}</td><td class="r b">${fmtP(R.roa)}</td><td>${bar(Math.max(0,R.roa/20*100),BRAND)}</td></tr>
            <tr><th colspan="3">${isEN ? 'Liquidity' : 'Kecairan'}</th></tr>
            <tr><td>${isEN ? 'Current Ratio' : 'Nisbah Semasa'}</td><td class="r b" >${R.cr == null ? '—' : R.cr.toFixed(2) + '×'}</td><td>${bar(Math.min(R.cr/2*100,100), BRAND)}</td></tr>
            <tr><td>${isEN ? 'Quick Ratio' : 'Nisbah Cepat'}</td><td class="r b" >${R.qr == null ? '—' : R.qr.toFixed(2) + '×'}</td><td>${bar(Math.min(R.qr/2*100,100), BRAND)}</td></tr>
            <tr><td>${isEN ? 'Working Capital' : 'Modal Kerja'}</td><td class="r b" style="${R.wc>=0?'color:#059669':'color:#dc2626'}">RM ${fmtN(R.wc)}</td><td></td></tr>
            <tr><th colspan="3">${isEN ? 'Leverage' : 'Leveraj'}</th></tr>
            <tr><td>${isEN ? 'Total Liabilities / Closing Equity' : 'Jumlah Liabiliti / Ekuiti Penutup'}</td><td class="r b" >${R.de == null ? '—' : R.de.toFixed(2) + '×'}</td><td>${bar(Math.min(R.de/2*100,100), BRAND)}</td></tr>
            ${R.dso > 0 ? `<tr><th colspan="3">${isEN ? 'Efficiency' : 'Kecekapan'}</th></tr><tr><td>${isEN ? 'Days Sales Outstanding' : 'Hari Jualan Tertunggak'}</td><td class="r b">${R.dso.toFixed(0)}d</td><td></td></tr>${R.dpo > 0 ? `<tr><td>${isEN ? 'Days Payable Outstanding' : 'Hari Hutang Tertunggak'}</td><td class="r b">${R.dpo.toFixed(0)}d</td><td></td></tr>` : ''}` : ''}
          </table>
        </div>
        <div>
          <div class="sh">${isEN ? 'Management Commentary' : 'Ulasan Pengurusan'}</div>
          ${insights.map(i => `<div class="ins ${i.t}">● ${i.m}</div>`).join('')}
          ${pyRev > 0 ? `
          <div class="sh" style="margin-top:8px">${isEN ? 'Year-on-Year Summary' : 'Ringkasan Tahun ke Tahun'}</div>
          <table>
            <tr><th></th><th class="r">FY${currentYear}</th><th class="r">FY${priorFSYear}</th><th class="r">${isEN ? 'Change' : 'Perubahan'}</th></tr>
            <tr><td>${isEN ? 'Revenue' : 'Hasil'}</td><td class="r">${fmtN(is.rev)}</td><td class="r">${fmtN(pyRev)}</td><td class="r" style="${varStyle(is.rev,pyRev)}">${fmtVar(is.rev,pyRev)}</td></tr>
            <tr><td>${isEN ? 'Gross Profit' : 'Untung Kasar'}</td><td class="r">${fmtN(is.gp)}</td><td class="r">${fmtN(pyGp)}</td><td class="r" style="${varStyle(is.gp,pyGp)}">${fmtVar(is.gp,pyGp)}</td></tr>
            <tr class="tr-tot"><td>${isEN ? 'Net Profit' : 'Untung Bersih'}</td><td class="r">${fmtN(is.np)}</td><td class="r">${fmtN(pyNp)}</td><td class="r" style="${varStyle(is.np,pyNp)}">${fmtVar(is.np,pyNp)}</td></tr>
          </table>` : ''}
        </div>
      </div>
      ${ftr(2)}
    </div>`;

    // ═══════════════════════════════════════════════════════════
    // PAGE 3 — PROFIT & LOSS
    // ═══════════════════════════════════════════════════════════
    const hasPY = !!is.py_rev;
    const cols  = hasPY ? 4 : 3;
    const plRow = (lbl, cy, py, ind=false, bold=false, style='', neg=false) => {
      const cyD = cy===0 ? '-' : (neg && cy>0 ? `(${fmtN(cy)})` : fmtN(cy));
      const pyD = hasPY ? (py==null||py===0 ? '-' : (neg && py>0 ? `(${fmtN(py)})` : fmtN(py))) : '';
      const pD  = is.rev > 0 && cy !== 0 ? fmtP(Math.abs(cy)/is.rev*100) : '-';
      return `<tr style="${style}"><td class="${ind?'ind':''} ${bold?'b':''}">${lbl}</td><td class="r ${bold?'b':''}">${cyD}</td>${hasPY?`<td class="r">${pyD}</td>`:''}<td class="r" style="color:#94a3b8;font-size:7pt">${pD}</td></tr>`;
    };

    html += `<div class="pg">
      ${phdr(isEN ? '📈 Statement of Profit or Loss' : '📈 Penyata Untung Rugi', periodFor)}
      <table>
        <tr><th style="width:44%">${isEN ? 'Description' : 'Keterangan'}</th><th class="r" style="width:16%">FY${currentYear} RM</th>${hasPY?`<th class="r" style="width:16%">FY${priorFSYear} RM</th>`:''}<th class="r" style="width:11%">% Rev</th></tr>
        <tr class="tr-sec"><td class="b" colspan="${cols}">${isEN ? 'REVENUE' : 'HASIL'}</td></tr>
        ${(is.details?.SALES||0) > 0 ? plRow(isEN ? 'Sales Revenue' : 'Hasil Jualan', is.details.SALES, null, true) : ''}
        ${(is.details?.SERVICE_REVENUE||0) > 0 ? plRow(isEN ? 'Service Revenue' : 'Hasil Perkhidmatan', is.details.SERVICE_REVENUE, null, true) : ''}
        ${plRow(isEN ? 'Total Revenue' : 'Jumlah Hasil', is.rev, pyRev, false, true, `background:#fff3ee`)}
        ${(is.oi||0) > 0 ? plRow(isEN ? 'Other Income' : 'Pendapatan Lain', is.oi, is.py_oi||0, true) : ''}
        <tr class="tr-sec"><td class="b" colspan="${cols}">${isEN ? 'COST OF SALES' : 'KOS JUALAN'}</td></tr>
        ${(is.details?.PURCHASE||0) > 0 ? plRow(isEN ? 'Purchases' : 'Pembelian', is.details.PURCHASE, null, true, false, '', true) : ''}
        ${(is.details?.DIRECT_COSTS||0) > 0 ? plRow(isEN ? 'Direct Costs' : 'Kos Langsung', is.details.DIRECT_COSTS, null, true, false, '', true) : ''}
        ${(is.details?.FREIGHT_IN||0) > 0 ? plRow(isEN ? 'Freight & Delivery' : 'Pengangkutan', is.details.FREIGHT_IN, null, true, false, '', true) : ''}
        ${is.cos > 0 ? plRow(isEN ? 'Total Cost of Sales' : 'Jumlah Kos Jualan', is.cos, is.py_cos||0, false, true, 'background:#fee2e2', true) : ''}
        ${plRow(isEN ? 'GROSS PROFIT' : 'UNTUNG KASAR', is.gp, pyGp, false, true, `background:${is.gp>=0?'#fff3ee':'#fee2e2'}`)}
        <tr class="tr-sec"><td class="b" colspan="${cols}">${isEN ? 'OPERATING EXPENSES' : 'PERBELANJAAN OPERASI'}</td></tr>
        ${expLines.filter(e => !['BANK_CHARGES','INTEREST_EXP','FOREX_LOSS','OTHER_EXPENSE'].includes(e.key)).map(e => plRow(e.lbl, e.amt, null, true, false, '', true)).join('')}
        ${plRow(isEN ? 'Total Operating Expenses' : 'Jumlah Perbelanjaan Operasi', is.adm, is.py_adm||is.py_totalAdm||0, false, true, 'background:#fef3c7', true)}
        ${plRow(isEN ? 'OPERATING PROFIT / (LOSS)' : 'KEUNTUNGAN / (KERUGIAN) OPERASI', is.op, is.py_op||0, false, true, `background:${is.op>=0?'#f0fdf4':'#fef2f2'}`)}
        ${(is.fin > 0 || (is.oe||0) > 0) ? `<tr class="tr-sec"><td class="b" colspan="${cols}">${isEN ? 'FINANCE COSTS & OTHER EXPENSES' : 'KOS KEWANGAN & PERBELANJAAN LAIN'}</td></tr>` : ''}
        ${expLines.filter(e => ['BANK_CHARGES','INTEREST_EXP','FOREX_LOSS','OTHER_EXPENSE'].includes(e.key)).map(e => plRow(e.lbl, e.amt, null, true, false, '', true)).join('')}
        ${plRow(isEN ? 'PROFIT BEFORE TAXATION' : 'UNTUNG SEBELUM CUKAI', is.pbt, is.py_pbt||0, false, true, `background:${is.pbt>=0?'#dbeafe':'#fee2e2'}`)}
        ${is.tax > 0 ? plRow(isEN ? 'Income Tax Expense' : 'Cukai Pendapatan', is.tax, is.py_tax||0, true, false, '', true) : ''}
        ${plRow(isEN ? 'NET PROFIT / (LOSS) FOR THE YEAR' : 'UNTUNG / (KERUGIAN) BERSIH BAGI TAHUN', is.np, pyNp, false, true, `background:${is.np>=0?'#dcfce7':'#fecaca'}`)}
      </table>
      ${ftr(3)}
    </div>`;

    // ═══════════════════════════════════════════════════════════
    // PAGE 4 — BALANCE SHEET
    // ═══════════════════════════════════════════════════════════
    const hasPYBS = !!(bs.py_totA);
    const bsCols  = hasPYBS ? 3 : 2;
    const bsRow   = (lbl, cy, py, ind=false, bold=false, style='') => {
      const cyD = cy===0 ? '-' : fmtN(cy);
      const pyD = hasPYBS ? (py==null||py===0 ? '-' : fmtN(py)) : '';
      return `<tr style="${style}"><td class="${ind?'ind':''} ${bold?'b':''}">${lbl}</td><td class="r ${bold?'b':''}">${cyD}</td>${hasPYBS?`<td class="r">${pyD}</td>`:''}</tr>`;
    };

    html += `<div class="pg">
      ${phdr(isEN ? '🏦 Statement of Financial Position' : '🏦 Penyata Kedudukan Kewangan', isEN ? `As at ${period}` : `Pada ${period}`)}
      <div class="g2">
        <table>
          <tr><th style="width:58%">${isEN ? 'Assets' : 'Aset'}</th><th class="r">FY${currentYear}</th>${hasPYBS?`<th class="r">FY${priorFSYear}</th>`:''}</tr>
          <tr class="tr-sec"><td class="b" colspan="${bsCols}">${isEN ? 'NON-CURRENT ASSETS' : 'ASET BUKAN SEMASA'}</td></tr>
          ${(bs.ppe||0) > 0 ? bsRow(isEN ? 'Property, Plant & Equipment (Net)' : 'Hartanah, Loji & Peralatan (Bersih)', bs.ppe, bs.py_ppe, true) : ''}
          ${(bs.ppe_cost||0) > 0 ? `<tr class="tr-sub"><td class="ind2">${isEN ? 'At cost' : 'Pada kos'}</td><td class="r">${fmtN(bs.ppe_cost)}</td>${hasPYBS?'<td></td>':''}</tr>` : ''}
          ${(bs.ppe_accDep||0) > 0 ? `<tr class="tr-sub"><td class="ind2">${isEN ? 'Acc. Depreciation' : 'Susut Nilai Terkumpul'}</td><td class="r">(${fmtN(bs.ppe_accDep)})</td>${hasPYBS?'<td></td>':''}</tr>` : ''}
          ${(bs.intangibles||0) > 0 ? bsRow(isEN ? 'Intangible Assets' : 'Aset Tidak Ketara', bs.intangibles||0, bs.py_intangibles||0, true) : ''}
          ${(bs.investments||0) > 0 ? bsRow(isEN ? 'Investments' : 'Pelaburan', bs.investments||0, bs.py_investments||0, true) : ''}
          ${bsRow(isEN ? 'Total Non-Current Assets' : 'Jumlah Aset Bukan Semasa', bs.totNCA, bs.py_totNCA||0, false, true, 'background:#fff3ee')}
          <tr class="tr-sec"><td class="b" colspan="${bsCols}">${isEN ? 'CURRENT ASSETS' : 'ASET SEMASA'}</td></tr>
          ${(bs.inv||0) > 0 ? bsRow(isEN ? 'Inventories' : 'Inventori', bs.inv, bs.py_inv||0, true) : ''}
          ${(bs.tr||0)  > 0 ? bsRow(isEN ? 'Trade Receivables' : 'Penghutang Perdagangan', bs.tr, bs.py_tr||0, true) : ''}
          ${(bs.or||0)  > 0 ? bsRow(isEN ? 'Other Receivables & Deposits' : 'Penghutang Lain & Deposit', bs.or, bs.py_or||0, true) : ''}
          ${(bs.taxPrepaid||0) > 0 ? bsRow(isEN ? 'Tax Prepaid' : 'Cukai Prabayar', bs.taxPrepaid||0, 0, true) : ''}
          ${bsRow(isEN ? 'Cash & Bank Balances' : 'Tunai & Baki Bank', bs.cash, bs.py_cash||0, true)}
          ${bsRow(isEN ? 'Total Current Assets' : 'Jumlah Aset Semasa', bs.totCA, bs.py_totCA||0, false, true, 'background:#fff3ee')}
          <tr class="tr-tot"><td>${isEN ? 'TOTAL ASSETS' : 'JUMLAH ASET'}</td><td class="r">${fmtN(bs.totA)}</td>${hasPYBS?`<td class="r">${fmtN(bs.py_totA||0)}</td>`:''}</tr>
        </table>
        <table>
          <tr><th style="width:58%">${isEN ? 'Equity & Liabilities' : 'Ekuiti & Liabiliti'}</th><th class="r">FY${currentYear}</th>${hasPYBS?`<th class="r">FY${priorFSYear}</th>`:''}</tr>
          <tr class="tr-sec"><td class="b" colspan="${bsCols}">${isEN ? 'EQUITY' : 'EKUITI'}</td></tr>
          ${bsRow(isEN ? "Share/Owner's Capital" : "Modal Saham / Modal Pemilik", bs.cap, bs.py_cap||0, true)}
          ${(bs.ret||0) > 0 ? bsRow(isEN ? 'Retained Earnings (Opening)' : 'Pendapatan Tertahan (Buka)', bs.ret, bs.py_ret||0, true) : ''}
          ${bsRow(isEN ? 'Current Year Profit / (Loss)' : 'Keuntungan / (Kerugian) Semasa', bs.cyp, is.py_np||0, true, false, bs.cyp>=0?'background:#f0fdf4':'background:#fef2f2')}
          ${bsRow(isEN ? 'Total Equity' : 'Jumlah Ekuiti', bs.totE, bs.py_totE||0, false, true, 'background:#dcfce7')}
          <tr class="tr-sec"><td class="b" colspan="${bsCols}">${isEN ? 'NON-CURRENT LIABILITIES' : 'LIABILITI BUKAN SEMASA'}</td></tr>
          ${(bs.ltBorr||0) > 0 ? bsRow(isEN ? 'Long-Term Borrowings' : 'Pinjaman Jangka Panjang', bs.ltBorr, bs.py_ltLoan||0, true) : ''}
          ${(bs.defTax||0) > 0 ? bsRow(isEN ? 'Deferred Tax' : 'Cukai Tertangguh', bs.defTax, bs.py_defTax||0, true) : ''}
          ${bsRow(isEN ? 'Total Non-Current Liabilities' : 'Jumlah Liabiliti Bukan Semasa', bs.totNCL, bs.py_totNCL||0, false, true, 'background:#fff3ee')}
          <tr class="tr-sec"><td class="b" colspan="${bsCols}">${isEN ? 'CURRENT LIABILITIES' : 'LIABILITI SEMASA'}</td></tr>
          ${(bs.borr||0) > 0 ? bsRow(isEN ? 'Short-Term Borrowings' : 'Pinjaman Jangka Pendek', bs.borr, bs.py_loan||0, true) : ''}
          ${(bs.tp||0)   > 0 ? bsRow(isEN ? 'Trade Payables' : 'Pemiutang Perdagangan', bs.tp, bs.py_tp||0, true) : ''}
          ${(bs.op||0)   > 0 ? bsRow(isEN ? 'Other Payables & Accruals' : 'Pemiutang Lain & Akruan', bs.op, bs.py_op||0, true) : ''}
          ${(bs.taxPay||0) > 0 ? bsRow(isEN ? 'Tax Payable' : 'Cukai Kena Bayar', bs.taxPay, bs.py_taxPay||0, true) : ''}
          ${(bs.gstSst||0) > 0 ? bsRow(isEN ? 'GST/SST Payable' : 'GST/SST Kena Bayar', bs.gstSst||0, 0, true) : ''}
          ${bsRow(isEN ? 'Total Current Liabilities' : 'Jumlah Liabiliti Semasa', bs.totCL, bs.py_totCL||0, false, true, 'background:#fff3ee')}
          <tr class="tr-tot"><td>${isEN ? 'TOTAL EQUITY & LIABILITIES' : 'JUMLAH EKUITI & LIABILITI'}</td><td class="r">${fmtN(bs.totE + bs.totL)}</td>${hasPYBS?`<td class="r">${fmtN((bs.py_totE||0)+(bs.py_totL||0))}</td>`:''}</tr>
          ${(() => { const d = bs.totA - (bs.totE + bs.totL); return Math.abs(d) < 1 ? `<tr style="background:#f0fdf4"><td style="color:#059669;font-size:7pt" colspan="${bsCols}">✓ ${isEN ? 'Balance Sheet balances' : 'Kunci Kira-kira Seimbang'}</td></tr>` : `<tr style="background:#fef2f2"><td style="color:#dc2626;font-size:7pt">⚠ ${isEN ? 'Difference' : 'Perbezaan'}</td><td class="r" style="color:#dc2626;font-size:7pt">${fmtN(d)}</td>${hasPYBS?'<td></td>':''}</tr>`; })()}
        </table>
      </div>
      ${ftr(4)}
    </div>`;

    // ═══════════════════════════════════════════════════════════
    // PAGE 5 — CASH FLOW
    // ═══════════════════════════════════════════════════════════
    const cfR = (lbl, val, ind=false, bold=false, style='') => {
      const v = val===0 ? '-' : (val<0 ? `(${fmtN(Math.abs(val))})` : fmtN(val));
      return `<tr style="${style}"><td class="${ind?'ind':''} ${bold?'b':''}">${lbl}</td><td class="r ${bold?'b':''}">${v}</td></tr>`;
    };

    html += `<div class="pg">
      ${phdr(isEN ? '💸 Statement of Cash Flows (Indirect Method)' : '💸 Penyata Aliran Tunai (Kaedah Tidak Langsung)', periodFor)}
      <div class="g2">
        <table>
          <tr><th style="width:68%">${isEN ? 'Operating Activities' : 'Aktiviti Operasi'}</th><th class="r">RM</th></tr>
          ${cfR(isEN ? 'Profit Before Taxation' : 'Untung Sebelum Cukai', cf.pbt)}
          <tr class="tr-sub"><td class="ind" colspan="2">${isEN ? 'Adjustments:' : 'Pelarasan:'}</td></tr>
          ${cf.adjustments.depreciation > 0 ? cfR(isEN ? '  Depreciation' : '  Susut Nilai', cf.adjustments.depreciation, true) : ''}
          ${cf.adjustments.interestExpense > 0 ? cfR(isEN ? '  Interest expense add-back' : '  Tambah balik belanja faedah', cf.adjustments.interestExpense, true) : ''}
          ${cf.adjustments.interestIncome !== 0 ? cfR(isEN ? '  Interest income deduct' : '  Tolak pendapatan faedah', cf.adjustments.interestIncome, true) : ''}
          <tr class="tr-sub"><td class="ind" colspan="2">${isEN ? 'Working Capital Changes:' : 'Perubahan Modal Kerja:'}</td></tr>
          ${cf.workingCapitalChanges.inventory !== 0 ? cfR(isEN ? '  Inventory' : '  Inventori', cf.workingCapitalChanges.inventory, true) : ''}
          ${cf.workingCapitalChanges.tradeReceivables !== 0 ? cfR(isEN ? '  Trade Receivables' : '  Penghutang', cf.workingCapitalChanges.tradeReceivables, true) : ''}
          ${cf.workingCapitalChanges.otherReceivables !== 0 ? cfR(isEN ? '  Other Receivables' : '  Penghutang Lain', cf.workingCapitalChanges.otherReceivables, true) : ''}
          ${cf.workingCapitalChanges.tradePayables !== 0 ? cfR(isEN ? '  Trade Payables' : '  Pemiutang', cf.workingCapitalChanges.tradePayables, true) : ''}
          ${cf.workingCapitalChanges.otherPayables !== 0 ? cfR(isEN ? '  Other Payables' : '  Pemiutang Lain', cf.workingCapitalChanges.otherPayables, true) : ''}
          ${cfR(isEN ? 'Cash from Operations' : 'Tunai dari Operasi', cf.cashFromOperations, false, 'background:#f8fafc')}
          ${cf.taxPaid !== 0 ? cfR(isEN ? 'Tax Paid' : 'Cukai Dibayar', -Math.abs(cf.taxPaid), true) : ''}
          ${cf.interestPaid !== 0 ? cfR(isEN ? 'Interest Paid' : 'Faedah Dibayar', -Math.abs(cf.interestPaid), true) : ''}
          ${cfR(isEN ? 'NET CASH — OPERATING' : 'TUNAI BERSIH — OPERASI', cf.netOperating, false, true, `background:${cf.netOperating>=0?'#fff3ee':'#fee2e2'}`)}
        </table>
        <div>
          <table style="margin-bottom:8px">
            <tr><th style="width:68%">${isEN ? 'Investing Activities' : 'Aktiviti Pelaburan'}</th><th class="r">RM</th></tr>
            ${cf.ppePurchases !== 0 ? cfR(isEN ? 'Purchase of PPE' : 'Pembelian PPE', cf.ppePurchases, true) : ''}
            ${cf.ppeDisposals > 0  ? cfR(isEN ? 'Proceeds — PPE Disposal' : 'Hasil Pelupusan PPE', cf.ppeDisposals, true) : ''}
            ${cf.investmentPurchases !== 0 ? cfR(isEN ? 'Investment Purchases' : 'Pembelian Pelaburan', cf.investmentPurchases, true) : ''}
            ${cf.investmentDisposals > 0  ? cfR(isEN ? 'Investment Disposals' : 'Pelupusan Pelaburan', cf.investmentDisposals, true) : ''}
            ${cf.interestReceived > 0 ? cfR(isEN ? 'Interest Received' : 'Faedah Diterima', cf.interestReceived, true) : ''}
            ${cfR(isEN ? 'NET CASH — INVESTING' : 'TUNAI BERSIH — PELABURAN', cf.netInvesting, false, true, `background:${cf.netInvesting>=0?'#fff3ee':'#fee2e2'}`)}
          </table>
          <table style="margin-bottom:8px">
            <tr><th style="width:68%">${isEN ? 'Financing Activities' : 'Aktiviti Pembiayaan'}</th><th class="r">RM</th></tr>
            ${cf.loanProceeds > 0 ? cfR(isEN ? 'Borrowing Proceeds' : 'Hasil Pinjaman', cf.loanProceeds, true) : ''}
            ${cf.loanRepayments < 0 ? cfR(isEN ? 'Loan Repayments' : 'Bayar Balik Pinjaman', cf.loanRepayments, true) : ''}
            ${cf.capitalInjection > 0 ? cfR(isEN ? 'Capital Injection' : 'Suntikan Modal', cf.capitalInjection, true) : ''}
            ${cf.drawingsWithdrawals !== 0 ? cfR(isEN ? 'Drawings / Withdrawals' : 'Pengeluaran Pemilik', cf.drawingsWithdrawals, true) : ''}
            ${cfR(isEN ? 'NET CASH — FINANCING' : 'TUNAI BERSIH — PEMBIAYAAN', cf.netFinancing, false, true, `background:${cf.netFinancing>=0?'#fff3ee':'#fee2e2'}`)}
          </table>
          <table>
            <tr><th colspan="2">${isEN ? 'Cash Reconciliation' : 'Penyesuaian Tunai'}</th></tr>
            ${cfR(isEN ? 'Net change in cash' : 'Perubahan bersih tunai', cf.netChangeInCash, false, true)}
            ${cfR(isEN ? 'Opening cash & bank' : 'Tunai & bank pembuka', cf.openingCash)}
            ${cfR(isEN ? 'Closing cash & bank' : 'Tunai & bank penutup', cf.closingCash, false, true, 'background:#fff3ee')}
            ${cfR(isEN ? 'Cash per Balance Sheet' : 'Tunai per Kedudukan Kewangan', cf.cashPerBS)}
            <tr style="${Math.abs(cf.difference)<1?'background:#f0fdf4':'background:#fef2f2'}">
              <td style="color:${Math.abs(cf.difference)<1?'#059669':'#dc2626'};font-size:7pt">${Math.abs(cf.difference)<1?'✓ ':' ⚠ '}${isEN ? 'Reconciliation Diff' : 'Perbezaan Penyesuaian'}</td>
              <td class="r" style="color:${Math.abs(cf.difference)<1?'#059669':'#dc2626'};font-size:7pt">${Math.abs(cf.difference)<1?'Nil':fmtN(cf.difference)}</td>
            </tr>
          </table>
        </div>
      </div>
      ${ftr(5)}
    </div>`;

    // ═══════════════════════════════════════════════════════════
    // PAGE 6 — EXPENSE ANALYSIS + AR/AP AGEING
    // ═══════════════════════════════════════════════════════════
    html += `<div class="pg">
      ${phdr(isEN ? '📊 Expense Analysis & Receivables/Payables Ageing' : '📊 Analisis Perbelanjaan & Pengumuran AR/AP', periodFor)}
      <div class="sh">${isEN ? 'Operating Expense Schedule' : 'Jadual Perbelanjaan Operasi'}</div>
      <table style="margin-bottom:9px">
        <tr><th style="width:42%">${isEN ? 'Category' : 'Kategori'}</th><th class="r">FY${currentYear} RM</th><th class="r">% Rev</th><th class="r">% Total</th><th style="width:70px"></th></tr>
        ${expLines.map(e => `<tr><td>${e.lbl}</td><td class="r">${fmtN(e.amt)}</td><td class="r" style="color:#94a3b8">${is.rev > 0 ? fmtP(e.amt/is.rev*100) : '-'}</td><td class="r" style="color:#94a3b8">${totExp > 0 ? fmtP(e.amt/totExp*100) : '-'}</td><td>${bar(totExp > 0 ? e.amt/totExp*100 : 0)}</td></tr>`).join('')}
        <tr class="tr-tot"><td>${isEN ? 'Total Expenses' : 'Jumlah Perbelanjaan'}</td><td class="r">${fmtN(totExp)}</td><td class="r">${is.rev > 0 ? fmtP(totExp/is.rev*100) : '-'}</td><td class="r">100%</td><td></td></tr>
      </table>
      <div class="g2">
        <div>
          <div class="sh">📥 ${isEN ? 'Trade Receivables Ageing' : 'Pengumuran Penghutang Perdagangan'}</div>
          ${arA.tot > 0 ? `<table>
            <tr><th>${isEN ? 'Bucket' : 'Tempoh'}</th><th class="r">RM</th><th class="r">%</th><th style="width:55px"></th></tr>
            <tr><td>${isEN ? 'Current (not due)' : 'Semasa'}</td><td class="r">${fmtN(arA.cur)}</td><td class="r">${fmtP(arA.cur/arA.tot*100)}</td><td>${bar(arA.cur/arA.tot*100,'#10b981')}</td></tr>
            <tr><td>1–30 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtN(arA.d30)}</td><td class="r">${fmtP(arA.d30/arA.tot*100)}</td><td>${bar(arA.d30/arA.tot*100,'#3b82f6')}</td></tr>
            <tr><td>31–60 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtN(arA.d60)}</td><td class="r">${fmtP(arA.d60/arA.tot*100)}</td><td>${bar(arA.d60/arA.tot*100,'#f59e0b')}</td></tr>
            <tr><td>61–90 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtN(arA.d90)}</td><td class="r">${fmtP(arA.d90/arA.tot*100)}</td><td>${bar(arA.d90/arA.tot*100,'#f97316')}</td></tr>
            <tr style="background:#fef2f2"><td class="b">> 90 ${isEN ? 'days' : 'hari'}</td><td class="r b" style="color:#dc2626">${fmtN(arA.ov)}</td><td class="r" style="color:#dc2626">${fmtP(arA.ov/arA.tot*100)}</td><td>${bar(arA.ov/arA.tot*100,'#ef4444')}</td></tr>
            ${arA.undated > 0 ? `<tr><td>${isEN ? 'Undated / review' : 'Tiada tarikh / semak'}</td><td class="r">${fmtN(arA.undated)}</td><td></td><td></td></tr>` : ''}
            <tr class="tr-tot"><td>${isEN ? 'Total Outstanding' : 'Jumlah Tertunggak'}</td><td class="r">${fmtN(arA.tot)}</td><td class="r">100%</td><td></td></tr>
          </table>
          ${tradeReceivables.length > 0 ? `<div class="sh" style="margin-top:5px">${isEN ? 'Top Debtors' : 'Penghutang Utama'}</div>
          <table><tr><th>${isEN ? 'Customer' : 'Pelanggan'}</th><th class="r">${isEN ? 'Outstanding' : 'Tertunggak'}</th></tr>
          ${[...tradeReceivables].sort((a,b)=>((parseFloat(b.amount)||0)-(parseFloat(b.paid)||0))-((parseFloat(a.amount)||0)-(parseFloat(a.paid)||0))).slice(0,5).map(r=>{const o=(parseFloat(r.amount)||0)-(parseFloat(r.paid)||0);return o>0?`<tr><td>${r.customerName||r.invoiceNo||'N/A'}</td><td class="r">${fmtN(o)}</td></tr>`:''}).join('')}
          </table>` : ''}` : `<div style="color:#94a3b8;text-align:center;padding:12px;font-size:7.5pt">${isEN ? 'No receivables — add in Subledger tab' : 'Tiada data penghutang'}</div>`}
        </div>
        <div>
          <div class="sh">📤 ${isEN ? 'Trade Payables Ageing' : 'Pengumuran Pemiutang Perdagangan'}</div>
          ${apA.tot > 0 ? `<table>
            <tr><th>${isEN ? 'Bucket' : 'Tempoh'}</th><th class="r">RM</th><th class="r">%</th><th style="width:55px"></th></tr>
            <tr><td>${isEN ? 'Current (not due)' : 'Semasa'}</td><td class="r">${fmtN(apA.cur)}</td><td class="r">${fmtP(apA.cur/apA.tot*100)}</td><td>${bar(apA.cur/apA.tot*100,'#10b981')}</td></tr>
            <tr><td>1–30 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtN(apA.d30)}</td><td class="r">${fmtP(apA.d30/apA.tot*100)}</td><td>${bar(apA.d30/apA.tot*100,'#3b82f6')}</td></tr>
            <tr><td>31–60 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtN(apA.d60)}</td><td class="r">${fmtP(apA.d60/apA.tot*100)}</td><td>${bar(apA.d60/apA.tot*100,'#f59e0b')}</td></tr>
            <tr><td>61–90 ${isEN ? 'days' : 'hari'}</td><td class="r">${fmtN(apA.d90)}</td><td class="r">${fmtP(apA.d90/apA.tot*100)}</td><td>${bar(apA.d90/apA.tot*100,'#f97316')}</td></tr>
            <tr><td class="b">> 90 ${isEN ? 'days' : 'hari'}</td><td class="r b">${fmtN(apA.ov)}</td><td class="r">${fmtP(apA.ov/apA.tot*100)}</td><td>${bar(apA.ov/apA.tot*100,'#ef4444')}</td></tr>
            ${apA.undated > 0 ? `<tr><td>${isEN ? 'Undated / review' : 'Tiada tarikh / semak'}</td><td class="r">${fmtN(apA.undated)}</td><td></td><td></td></tr>` : ''}
            <tr class="tr-tot"><td>${isEN ? 'Total Outstanding' : 'Jumlah Tertunggak'}</td><td class="r">${fmtN(apA.tot)}</td><td class="r">100%</td><td></td></tr>
          </table>
          ${tradePayables.length > 0 ? `<div class="sh" style="margin-top:5px">${isEN ? 'Top Creditors' : 'Pemiutang Utama'}</div>
          <table><tr><th>${isEN ? 'Supplier' : 'Pembekal'}</th><th class="r">${isEN ? 'Outstanding' : 'Tertunggak'}</th></tr>
          ${[...tradePayables].sort((a,b)=>((parseFloat(b.amount)||0)-(parseFloat(b.paid)||0))-((parseFloat(a.amount)||0)-(parseFloat(a.paid)||0))).slice(0,5).map(r=>{const o=(parseFloat(r.amount)||0)-(parseFloat(r.paid)||0);return o>0?`<tr><td>${r.supplierName||r.invoiceNo||'N/A'}</td><td class="r">${fmtN(o)}</td></tr>`:''}).join('')}
          </table>` : ''}` : `<div style="color:#94a3b8;text-align:center;padding:12px;font-size:7.5pt">${isEN ? 'No payables — add in Subledger tab' : 'Tiada data pemiutang'}</div>`}
        </div>
      </div>
      ${ftr(6)}
    </div>`;

    // ═══════════════════════════════════════════════════════════
    // PAGE 7 — PPE + BORROWINGS SCHEDULES (conditional)
    // ═══════════════════════════════════════════════════════════
    const activePPE  = ppeRegister.filter(a => !a.disposed);
    const hasBorrows = shortTermBorrowings.length > 0 || longTermBorrowings.length > 0;
    if (activePPE.length > 0 || hasBorrows) {
      html += `<div class="pg">
        ${phdr(isEN ? '🏢 Supporting Schedules' : '🏢 Jadual Sokongan', periodFor)}
        ${activePPE.length > 0 ? `
        <div class="sh">${isEN ? 'Property, Plant & Equipment' : 'Hartanah, Loji & Peralatan'}</div>
        <table style="margin-bottom:10px">
          <tr><th>${isEN ? 'Description' : 'Keterangan'}</th><th>${isEN ? 'Category' : 'Kategori'}</th><th class="r">${isEN ? 'Cost' : 'Kos'}</th><th class="r">${isEN ? 'Acc.Dep B/F' : 'S.N. B/B'}</th><th class="r">${isEN ? 'Curr. Dep' : 'S.N. Semasa'}</th><th class="r">${isEN ? 'Acc.Dep C/F' : 'S.N. B/H'}</th><th class="r">${isEN ? 'NBV' : 'NBT'}</th></tr>
          ${activePPE.map(a => {
            const dep = calculatePPEDepreciation(a);
            const cat = PPE_CATEGORIES[a.category] || PPE_CATEGORIES['OFFICE_EQUIPMENT'];
            return `<tr><td>${a.description||'Asset'}</td><td style="font-size:7pt;color:#64748b">${cat?.label||a.category}</td><td class="r">${fmtN(parseFloat(a.cost)||0)}</td><td class="r">${fmtN(parseFloat(a.accDepBF)||0)}</td><td class="r">${fmtN(dep.currentDep)}</td><td class="r">${fmtN(dep.accDepCF)}</td><td class="r b">${fmtN(dep.nbv)}</td></tr>`;
          }).join('')}
          <tr class="tr-tot"><td>${isEN ? 'Total' : 'Jumlah'}</td><td></td>
            <td class="r">${fmtN(activePPE.reduce((s,a)=>s+(parseFloat(a.cost)||0),0))}</td>
            <td class="r">${fmtN(activePPE.reduce((s,a)=>s+(parseFloat(a.accDepBF)||0),0))}</td>
            <td class="r">${fmtN(activePPE.reduce((s,a)=>s+calculatePPEDepreciation(a).currentDep,0))}</td>
            <td class="r">${fmtN(activePPE.reduce((s,a)=>s+calculatePPEDepreciation(a).accDepCF,0))}</td>
            <td class="r">${fmtN(activePPE.reduce((s,a)=>s+calculatePPEDepreciation(a).nbv,0))}</td>
          </tr>
        </table>` : ''}
        ${hasBorrows ? `
        <div class="sh">${isEN ? 'Borrowings Schedule' : 'Jadual Pinjaman'}</div>
        <table>
          <tr><th>${isEN ? 'Lender' : 'Pemberi Pinjam'}</th><th>${isEN ? 'Type' : 'Jenis'}</th><th class="r">${isEN ? 'Opening' : 'Buka'}</th><th class="r">${isEN ? 'Drawdown' : 'Keluaran'}</th><th class="r">${isEN ? 'Repayment' : 'Bayar Balik'}</th><th class="r">${isEN ? 'Closing' : 'Tutup'}</th></tr>
          ${[...shortTermBorrowings.map(b=>({...b,_lt:false})), ...longTermBorrowings.map(b=>({...b,_lt:true}))].map(b => {
            const op=parseFloat(b.openingBalance)||0, dd=parseFloat(b.drawdown)||0, rp=parseFloat(b.repayment)||0;
            return `<tr><td>${b.lender||'N/A'}</td><td style="font-size:7pt">${b.loanType||(b._lt?'Term Loan':'ST Loan')}</td><td class="r">${fmtN(op)}</td><td class="r">${dd>0?fmtN(dd):'-'}</td><td class="r">${rp>0?`(${fmtN(rp)})`:'-'}</td><td class="r b">${fmtN(op+dd-rp)}</td></tr>`;
          }).join('')}
          <tr class="tr-tot"><td>${isEN ? 'Total' : 'Jumlah'}</td><td></td>
            <td class="r">${fmtN([...shortTermBorrowings,...longTermBorrowings].reduce((s,b)=>s+(parseFloat(b.openingBalance)||0),0))}</td>
            <td class="r">${fmtN([...shortTermBorrowings,...longTermBorrowings].reduce((s,b)=>s+(parseFloat(b.drawdown)||0),0))}</td>
            <td class="r">(${fmtN([...shortTermBorrowings,...longTermBorrowings].reduce((s,b)=>s+(parseFloat(b.repayment)||0),0))})</td>
            <td class="r">${fmtN((bs.borr||0)+(bs.ltBorr||0))}</td>
          </tr>
        </table>` : ''}
        ${ftr(7)}
      </div>`;
    }

    const planning = managementPlanningHtml(isEN, amount => amount == null ? '—' : amount.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    if (planning) html += '<div class="pg">' + phdr(isEN ? 'Management planning' : 'Perancangan pengurusan', periodFor) + planning + '</div>';
    return html + '</body></html>';
  };

  // Generate Management Pack PowerPoint
  const generateManagementPackPPTX = async (model, lang, writer = downloadBlob) => {
    const isEN = lang !== 'BM';
    const { meta, is, bs, ratios, expenses, arAgeing, apAgeing } = model;
    const { fmtNum, fmtPct, fmtK } = model.helpers;
    
    try {
      // Dynamic import PptxGenJS (browser & Electron safe)
      let PptxGenJS;
      if (typeof window !== 'undefined' && window.PptxGenJS) {
        PptxGenJS = window.PptxGenJS;
      } else {
        try {
          const module = await import('pptxgenjs');
          PptxGenJS = module.default || module;
        } catch (importErr) {
          console.error('Failed to import PptxGenJS:', importErr);
          alert('PowerPoint export requires PptxGenJS library.\n\nPlease use PDF or HTML export instead, or ensure pptxgenjs is installed.');
          return;
        }
      }
      
      // Create new presentation
      const pptx = new PptxGenJS();
      pptx.author = 'Management Account Automation';
      pptx.title = `${meta.companyName} - Management Report FY${meta.year}`;
      pptx.subject = 'Management Report';
      
      // Slide 1: Title
      let slide = pptx.addSlide();
      slide.addText(meta.companyName, { x: 0.5, y: 2, w: 9, h: 1, fontSize: 36, bold: true, color: '1e3a8a', align: 'center' });
      slide.addText(isEN ? 'Management Report' : 'Laporan Pengurusan', { x: 0.5, y: 3, w: 9, h: 0.5, fontSize: 24, color: '3b82f6', align: 'center' });
      slide.addText(`FY ${meta.year}`, { x: 0.5, y: 3.6, w: 9, h: 0.5, fontSize: 18, color: '64748b', align: 'center' });
      slide.addText(`${isEN ? 'Generated' : 'Dijana'}: ${meta.generated}`, { x: 0.5, y: 5, w: 9, h: 0.3, fontSize: 10, color: '9ca3af', align: 'center' });
      
      // Slide 2: KPIs
      slide = pptx.addSlide();
      slide.addText(isEN ? 'Key Performance Indicators' : 'Petunjuk Prestasi Utama', { x: 0.3, y: 0.3, w: 9.4, h: 0.5, fontSize: 24, bold: true, color: '1e3a8a' });
      
      const kpiData = [
        { label: isEN ? 'Revenue' : 'Hasil', value: `RM ${fmtK(is.rev)}`, color: '3b82f6' },
        { label: isEN ? 'Gross Profit' : 'Untung Kasar', value: `RM ${fmtK(is.gp)}`, sub: fmtPct(ratios.gpMargin), color: is.gp >= 0 ? '10b981' : 'ef4444' },
        { label: isEN ? 'Net Profit' : 'Untung Bersih', value: `RM ${fmtK(is.np)}`, sub: fmtPct(ratios.npMargin), color: is.np >= 0 ? '10b981' : 'ef4444' },
        { label: isEN ? 'Cash Balance' : 'Baki Tunai', value: `RM ${fmtK(bs.cash)}`, color: '3b82f6' }
      ];
      
      kpiData.forEach((kpi, i) => {
        const x = 0.3 + (i * 2.4);
        slide.addShape(pptx.ShapeType.roundRect, { x, y: 1, w: 2.2, h: 1.2, fill: { color: 'f8fafc' }, line: { color: kpi.color, pt: 2 } });
        slide.addText(kpi.value, { x, y: 1.1, w: 2.2, h: 0.6, fontSize: 18, bold: true, color: kpi.color, align: 'center' });
        slide.addText(kpi.label, { x, y: 1.6, w: 2.2, h: 0.3, fontSize: 10, color: '64748b', align: 'center' });
        if (kpi.sub) slide.addText(kpi.sub, { x, y: 1.9, w: 2.2, h: 0.2, fontSize: 9, color: '9ca3af', align: 'center' });
      });
      
      // Add narrative insights
      slide.addText(isEN ? 'Unaudited figures from the generated statements. No external benchmarks applied.' :
        'Angka tidak diaudit daripada penyata yang dijana. Tiada penanda aras luaran.', { x: 0.5, y: 3, w: 9, h: 0.4, fontSize: 11, color: '475569' });

      // Slide 3: P&L
      slide = pptx.addSlide();
      slide.addText(isEN ? 'Profit & Loss Summary' : 'Ringkasan Untung Rugi', { x: 0.3, y: 0.3, w: 9.4, h: 0.5, fontSize: 24, bold: true, color: '1e3a8a' });
      
      const pnlRows = [
        [isEN ? 'Revenue' : 'Hasil', fmtNum(is.rev), '100%'],
        [isEN ? 'Cost of Sales' : 'Kos Jualan', `(${fmtNum(is.cos)})`, fmtPct(is.rev > 0 ? is.cos/is.rev*100 : 0)],
        [isEN ? 'Gross Profit' : 'Untung Kasar', fmtNum(is.gp), fmtPct(ratios.gpMargin)],
        [isEN ? 'Operating Expenses' : 'Perbelanjaan', `(${fmtNum(is.adm)})`, fmtPct(is.rev > 0 ? is.adm/is.rev*100 : 0)],
        [isEN ? 'Net Profit' : 'Untung Bersih', fmtNum(is.np), fmtPct(ratios.npMargin)]
      ];
      
      slide.addTable(pnlRows, { x: 0.5, y: 1, w: 6, colW: [3, 1.5, 1.5], border: { pt: 0.5, color: 'e5e7eb' }, fontFace: 'Arial', fontSize: 11,
        color: '1f2937', align: 'left', valign: 'middle' });
      
      // Slide 4: Financial Ratios
      slide = pptx.addSlide();
      slide.addText(isEN ? 'Financial Ratios' : 'Nisbah Kewangan', { x: 0.3, y: 0.3, w: 9.4, h: 0.5, fontSize: 24, bold: true, color: '1e3a8a' });
      
      const ratioRows = [
        [isEN ? 'Current Ratio' : 'Nisbah Semasa', fmtR(ratios.currentRatio)],
        [isEN ? 'Quick Ratio' : 'Nisbah Cepat', fmtR(ratios.quickRatio)],
        [isEN ? 'Debt to Equity' : 'Hutang/Ekuiti', fmtR(ratios.debtToEquity)],
        [isEN ? 'Return on Equity' : 'Pulangan Ekuiti', fmtPct(ratios.roe)],
        [isEN ? 'Working Capital' : 'Modal Kerja', `RM ${fmtNum(ratios.workingCapital)}`]
      ];
      
      slide.addTable(ratioRows, { x: 0.5, y: 1, w: 6, colW: [3, 1.5, 1], border: { pt: 0.5, color: 'e5e7eb' }, fontFace: 'Arial', fontSize: 11 });
      
      // Slide 5: AR/AP Ageing
      slide = pptx.addSlide();
      slide.addText(isEN ? 'Receivables & Payables' : 'Penghutang & Pemiutang', { x: 0.3, y: 0.3, w: 9.4, h: 0.5, fontSize: 24, bold: true, color: '1e3a8a' });
      
      const ageingHeaders = [[isEN ? 'Ageing' : 'Umur', isEN ? 'AR Amount' : 'Penghutang', isEN ? 'AP Amount' : 'Pemiutang']];
      const ageingRows = [
        [isEN ? 'Current' : 'Semasa', fmtNum(arAgeing.current), fmtNum(apAgeing.current)],
        ['1-30 ' + (isEN ? 'days' : 'hari'), fmtNum(arAgeing.d30), fmtNum(apAgeing.d30)],
        ['31-60 ' + (isEN ? 'days' : 'hari'), fmtNum(arAgeing.d60), fmtNum(apAgeing.d60)],
        ['61-90 ' + (isEN ? 'days' : 'hari'), fmtNum(arAgeing.d90), fmtNum(apAgeing.d90)],
        ['> 90 ' + (isEN ? 'days' : 'hari'), fmtNum(arAgeing.over90), fmtNum(apAgeing.over90)],
        [isEN ? 'Undated / review' : 'Tiada tarikh / semak', fmtNum(arAgeing.undated), fmtNum(apAgeing.undated)],
        [isEN ? 'Total' : 'Jumlah', fmtNum(arAgeing.total), fmtNum(apAgeing.total)]
      ];
      
      slide.addTable([...ageingHeaders, ...ageingRows], { x: 0.5, y: 1, w: 6, colW: [2, 2, 2], border: { pt: 0.5, color: 'e5e7eb' }, fontFace: 'Arial', fontSize: 11 });
      
      // Generate and download using Blob (browser & Electron safe)
      const fileName = `${(meta.companyName || 'Company').replace(/[^a-zA-Z0-9]/g, '_')}_MgmtPack_${meta.year}_${lang}.pptx`;
      const buffer = await pptx.write('arraybuffer');
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
      writer(blob, fileName);
      setLogs(prev => [...prev, { t: 'ok', m: `✓ Management Pack PPTX downloaded (${lang})` }]);
      setShowExportModal(false);
    } catch (err) {
      console.error('PPTX generation error:', err);
      alert('Error generating PowerPoint: ' + err.message + '\n\nNote: PowerPoint export requires PptxGenJS library. If not available, please use PDF or HTML export.');
    }
  };

  // ===================== END V8: MANAGEMENT PACK =====================

  // ===================== END FULL FS EXPORT PATCH =====================

  // Native Excel draft has the same values, signs and absent comparatives as HTML/Word/PDF.
  const generateExcelFS = (lang, writer = downloadBlob) => {
    const model = getStatutoryDraft(lang);
    if (!model) return;
    const wb = XLSX.utils.book_new();
    for (const item of statutoryDraftWorkbookRows(model)) {
      const sheet = XLSX.utils.aoa_to_sheet(item.rows);
      sheet['!cols'] = [{ wch: 64 }, { wch: 25 }, { wch: 25 }, { wch: 25 }];
      // Use real numeric cells in the workbook, with accounting signs.
      for (const [cell, value] of Object.entries(sheet)) if (!cell.startsWith('!') && value.t === 'n') {
        value.z = '#,##0.00;(#,##0.00);0.00';
      }
      XLSX.utils.book_append_sheet(wb, sheet, item.name);
    }
    const fileName = (companyName || 'Financial_Statements').replace(/[^a-zA-Z0-9]/g, '_') + '_FS_' + model.years.current + '_' + lang + '.xlsx';
    if (!downloadXlsx(wb, fileName, writer)) {
      alert('The draft workbook could not be downloaded.');
      return;
    }
    setShowExportModal(false);
    setLogs(prev => [...prev, { t: 'ok', m: `✓ Draft Excel file ${fileName} downloaded` }]);
  };

  // Download the same HTML used by the draft PDF preview.
  const exportFullFS = (lang, writer = downloadBlob) => {
    const html = generateFullFS(lang);
    if (!html) return;
    const filename = (companyName || 'Financial_Statements').replace(/[^a-zA-Z0-9]/g, '_') + '_FS_' + currentYear + '_' + lang + '.html';
    writer(new Blob([html], { type: 'text/html;charset=utf-8' }), filename);
    setShowExportModal(false);
    setLogs(prev => [...prev, { t: 'ok', m: `✓ Draft FS HTML downloaded (${lang})` }]);
  };

  const previewReport = (html) => {
    if (!html) return;
    setPreviewContent(html);
    setPreviewType('pdf');
    setShowExportModal(false);
  };
  const exportManagementReport = (format, lang) => {
    if (!reportReady) return;
    if (format === 'pptx') {
      const model = buildManagementPackModel({ lang });
      if (model) { setShowExportModal(false); generateManagementPackPPTX(model, lang); }
    } else previewReport(generateManagementAccountsHtml(lang));
  };
  const exportStatutoryReport = async (format, lang, writer = downloadBlob) => {
    if (!reportReady) return;
    if (format === 'xlsx') return generateExcelFS(lang,writer);
    if (format === 'html') return exportFullFS(lang,writer);
    if (format === 'word') {
      const model = getStatutoryDraft(lang);
      if (!model) return;
      const name = (companyName || 'Financial_Statements').replace(/[^a-zA-Z0-9]/g, '_');
      try {
        const { buildStatutoryWordBlob } = await import('./statutoryWord.js');
        const blob = await buildStatutoryWordBlob(model);
        writer(blob, `${name}_FS_${currentYear}_${lang}.docx`);
        setShowExportModal(false);
      } catch (error) {
        console.error('Statutory Word export failed:', error);
        alert('The editable Word draft could not be downloaded. Please try again.');
      }
    } else {
      previewReport(generateFullFS(lang));
    }
  };
  const dashboardOptions = () => {
    const standardPeriod = getReportingPeriod({ currentYear, financialYearEnd, isNewCompany: false });
    const comparable = !!bankReportingPeriod && bankReportingPeriod.start === standardPeriod?.start
      && bankReportingPeriod.end === standardPeriod?.end;
    return {result:res, company:companyName, period:managementPeriodLabel(bankReportingPeriod),
      year:currentYear, priorYear:priorFSYear, comparable, reportsCurrent: reportReady,
      priorIncome:priorManagementAvailable(priorISItems), priorBalance:priorManagementAvailable(priorBSItems)};
  };
  const exportDashboardPdf = (lang = 'EN') => {
    if (!reportReady) return alert(closeMessage); else previewReport(renderDashboardExportHtml({...dashboardOptions(),lang}));
  };
  const exportKpiReport = (format, lang, writer = downloadBlob) => {
    if (!reportReady) return;
    const model = kpiReportData({result:res,hasPrior:priorManagementAvailable(priorISItems),companyName,
      period:managementPeriodLabel(bankReportingPeriod), currentYear, priorYear:priorFSYear,lang});
    if (format === 'xlsx') {
      const book = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet(kpiWorkbookRows(model));
      sheet['!cols'] = [{wch:53},{wch:26},{wch:23}];
      XLSX.utils.book_append_sheet(book,sheet,'KPI');
      const name = (companyName || 'Ashcore').replace(/[^a-zA-Z0-9]/g, '_');
      if (!downloadXlsx(book,`${name}_KPI_${currentYear}_${lang}.xlsx`,writer)) { alert('The KPI workbook could not be downloaded.'); return; }
      setShowExportModal(false);
    } else previewReport(renderKpiReport(model));
  };

  const exportTaxComputation = (format, lang = 'EN', writer = downloadBlob) => {
    if (!reportReady) {
      alert('Regenerate financial statements before exporting the tax working paper.');
      return;
    }
    const model = buildTaxWorkingPaper({
      lang, companyName, companyRegNo, companyType, enterpriseTaxProfile, year: currentYear,
      reportingPeriod: bankReportingPeriod, basis: getCaPeriod(), result: res, ca: getCapitalAllowanceSummary(),
      taxSettings, smeQualified, smeReview, paidUpCapital, grossBusinessIncome,
    });
    if (!model) {
      alert('Tax computation is unavailable. Review tax settings and regenerate the financial statements.');
      return;
    }
    try {
      if (format === 'print') {
        setPreviewContent(renderTaxWorkingPaperHtml(model));
        setPreviewType('pdf');
      } else if (format === 'xlsx') {
        const wb = XLSX.utils.book_new();
        for (const { name, rows } of taxWorkingPaperWorkbookRows(model)) {
          const sheet = XLSX.utils.aoa_to_sheet(rows);
          const review = name.startsWith('Review') || name.startsWith('Semakan');
          sheet['!cols'] = Array.from({ length: Math.max(...rows.map(row => row.length)) }, (_, i) =>
            ({ wch: review ? (i ? 65 : 90) : (i ? (i > 4 ? 17 : 25) : 48) }));
          for (const [address, cell] of Object.entries(sheet)) if (address[0] !== '!' && cell.t === 'n') cell.z = '#,##0.00;[Red](#,##0.00)';
          XLSX.utils.book_append_sheet(wb, sheet, name);
        }
        const safeEntity = (companyName || 'Ashcore').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 65);
        const filename = `${safeEntity}_YA${currentYear}_Tax_Working_Paper_${lang}.xlsx`;
        writer(new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })],
          { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename);
      } else return;
      setShowExportModal(false);
    } catch (err) {
      console.error('Tax working paper export failed', err);
      alert('The tax working paper could not be exported. No filing was submitted.');
    }
  };

  const exp = () => {
    if (!reportsCurrent) {
      alert('The reports are out of date. Go to Opening and generate the financial statements again.');
      return;
    }
    if (res.postingIssues?.length || res.controlIssues?.length) {
      alert('Export is blocked until you resolve the posting and control-account differences shown in Journal Entries.');
      return;
    }
    const movement = res.tb.reduce((sum, row) => sum + (row.cl || 0), 0);
    const balance = (res.bs.totA || 0) - (res.bs.totL || 0) - (res.bs.totE || 0);
    if ([movement, balance, res.cf.difference, res.bs.py_diff ?? 0].some(v => !Number.isFinite(v) || Math.abs(v) >= 0.01) || res.susp?.length) {
      alert('Export is blocked until trial balance, balance sheet, comparative balances, cash flow and suspense reconcile. Review the generated statements.');
      return;
    }
    setShowExportModal(true);
  };

  // ============================================
  // SUBLEDGER EXPORT FUNCTIONS
  // ============================================
  
  // Export to CSV
  const exportToCSV = (data, headers, filename, writer = downloadBlob) => {
    const csvContent = [
      headers.map(csvCell).join(','),
      ...data.map(row=>row.map(csvCell).join(','))
    ].join('\n');
    
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    writer(blob, `${filename}.csv`);
    setLogs(prev => [...prev, { t: 'ok', m: `✓ Exported ${filename}.csv` }]);
  };

  // Export to Excel (fixed version using downloadXlsx helper)
  const exportToExcel = (data, headers, filename, sheetName = 'Sheet1', writer = downloadBlob) => {
    const wsData = [headers, ...data];
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    
    // Auto-size columns
    const colWidths = headers.map((h, i) => {
      const maxLen = Math.max(
        h.length,
        ...data.map(row => String(row[i] ?? '').length)
      );
      return { wch: Math.min(maxLen + 2, 40) };
    });
    ws['!cols'] = colWidths;
    
    // Create workbook
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName.substring(0, 31));
    
    // Use reliable download method
    if (downloadXlsx(wb, `${filename}.xlsx`, writer)) {
      setLogs(prev => [...prev, { t: 'ok', m: `✓ Exported ${filename}.xlsx` }]);
    } else {
      setLogs(prev => [...prev, { t: 'error', m: `✗ Failed to export ${filename}.xlsx` }]);
    }
  };

  // Generic export function that handles both formats
  const exportData = (data, headers, filename, sheetName, format = 'xlsx', writer = downloadBlob) => {
    if (format === 'csv') {
      exportToCSV(data, headers, filename, writer);
    } else {
      exportToExcel(data, headers, filename, sheetName, writer);
    }
  };

  // Export PPE Register
  // V9: Enhanced with persistent assetId, disposal status, and CA fields
  const exportPPERegister = (format = 'xlsx') => {
    const headers = ['GL Code', 'Asset ID', 'Description', 'Category', 'Acquisition Date', 'Cost (RM)', 'Useful Life (Yrs)', 'Dep Rate (%)', 'Acc Dep B/F (RM)', 'Current Dep (RM)', 'Acc Dep C/F (RM)', 'NBV (RM)', 'Status', 'Disposal Date', 'Disposal Proceeds', 'Include CA', 'Tax Category', 'Qualifying Cost'];
    const currentYearNum = parseInt(currentYear) || new Date().getFullYear();
    
    // V9: Filter out disposed assets by default, or show with status
    const activeAssets = ppeRegister.filter(a => !a.disposed);
    const disposedAssets = ppeRegister.filter(a => a.disposed);
    
    const mapAssetToRow = (asset) => {
      const categoryInfo = PPE_CATEGORIES[asset.category] || PPE_CATEGORIES['OFFICE_EQUIPMENT'];
      const cost = parseFloat(asset.cost) || 0;
      const accDepBF = parseFloat(asset.accDepBF) || 0;
      
      // V9: Use pro-rated depreciation for current year
      const { proratedDep } = calcProratedDep(asset, null, currentYearNum);
      const currentDep = asset.disposed ? 0 : proratedDep;
      const accDepCF = accDepBF + currentDep;
      const nbv = cost - accDepCF;
      
      return [
        '1000',
        asset.assetId || `PPE-LEGACY-${asset.id}`, // V9: Use persistent assetId
        asset.description,
        categoryInfo.label,
        asset.acquisitionDate,
        cost,
        categoryInfo.years,
        categoryInfo.rate,
        accDepBF,
        currentDep,
        accDepCF,
        nbv,
        asset.disposed ? 'DISPOSED' : 'ACTIVE',
        asset.disposalDate || '',
        parseFloat(asset.disposalProceeds) || 0,
        asset.includeForCA ? 'Yes' : 'No',
        asset.taxCategory || asset.category,
        nonnegativeNumber(asset.qualifyingCost) ?? ''
      ];
    };
    
    const data = activeAssets.map(mapAssetToRow);
    
    // Add totals for active assets
    const totals = data.reduce((acc, row) => {
      acc.cost += parseFloat(row[5]) || 0;
      acc.accDepBF += parseFloat(row[8]) || 0;
      acc.currentDep += parseFloat(row[9]) || 0;
      acc.accDepCF += parseFloat(row[10]) || 0;
      acc.nbv += parseFloat(row[11]) || 0;
      return acc;
    }, { cost: 0, accDepBF: 0, currentDep: 0, accDepCF: 0, nbv: 0 });
    
    data.push(['', '', 'TOTAL (ACTIVE)', '', '', totals.cost, '', '', totals.accDepBF, totals.currentDep, totals.accDepCF, totals.nbv, '', '', '', '', '', '']);
    
    // Add disposed assets section if any
    if (disposedAssets.length > 0) {
      data.push(['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']); // Blank row
      data.push(['', '', '--- DISPOSED ASSETS ---', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']);
      disposedAssets.forEach(asset => data.push(mapAssetToRow(asset)));
    }
    
    exportData(data, headers, `PPE_Register_${companyName.replace(/\s+/g, '_')}_${currentYear}`, 'PPE Register', format);
  };

  const inventoryExportRows = () => {
    const headers = ['GL Code', 'Item Code', 'Description', 'Category', 'Quantity', 'Unit Cost (RM)', 'Total Value (RM)', 'Location'];
    const data = inventoryLedger.map((item, i) => {
      const qty = parseFloat(item.qty) || 0;
      const unitCost = parseFloat(item.unitCost) || 0;
      return ['1500', item.itemCode || item.code || `INV-${String(i + 1).padStart(3, '0')}`, item.description,
        item.category || 'General', qty, unitCost, qty * unitCost, item.location || '-'];
    });
    data.push(['', '', 'TOTAL', '', '', '', subledgerTotals.inventory, '']);
    return { headers, data };
  };

  // Export Inventory Ledger
  const exportInventoryLedger = (format = 'xlsx') => {
    const { headers, data } = inventoryExportRows();
    exportData(data, headers, `Inventory_Ledger_${companyName.replace(/\s+/g, '_')}_${currentYear}`, 'Inventory', format);
  };

  // The registers and exported ageing use the same approved allocations.
  const exportTradeReceivables = (format = 'xlsx') => {
    const {headers,data}=exportOpenItems(tradeReceivables,bankReportingPeriod?.end,'customer');
    exportData(data,headers,`Trade_Receivables_${companyName.replace(/\s+/g, '_')}_${currentYear}`,'AR',format);
  };
  const exportTradePayables = (format = 'xlsx') => {
    const {headers,data}=exportOpenItems(tradePayables,bankReportingPeriod?.end,'supplier');
    exportData(data,headers,`Trade_Payables_${companyName.replace(/\s+/g, '_')}_${currentYear}`,'AP',format);
  };

  // Export Other Debtors
  const exportOtherDebtors = (format = 'xlsx') => {
    const headers = ['GL Code', 'Reference', 'Description', 'Type', 'Amount (RM)'];
    const data = otherDebtors.map((item, i) => [
      '1700',
      item.ref || `OD-${String(i + 1).padStart(3, '0')}`,
      item.description,
      item.type || 'Deposit',
      parseFloat(item.amount) || 0
    ]);
    
    const totalAmount = data.reduce((sum, row) => sum + (parseFloat(row[4]) || 0), 0);
    data.push(['', '', 'TOTAL', '', totalAmount]);
    
    exportData(data, headers, `Other_Debtors_${companyName.replace(/\s+/g, '_')}_${currentYear}`, 'Other Debtors', format);
  };

  // Export Other Creditors
  const exportOtherCreditors = (format = 'xlsx') => {
    const headers = ['GL Code', 'Reference', 'Description', 'Type', 'Amount (RM)'];
    const data = otherCreditors.map((item, i) => [
      '2700',
      item.ref || `OC-${String(i + 1).padStart(3, '0')}`,
      item.description,
      item.type || 'Accrual',
      parseFloat(item.amount) || 0
    ]);
    
    const totalAmount = data.reduce((sum, row) => sum + (parseFloat(row[4]) || 0), 0);
    data.push(['', '', 'TOTAL', '', totalAmount]);
    
    exportData(data, headers, `Other_Creditors_${companyName.replace(/\s+/g, '_')}_${currentYear}`, 'Other Creditors', format);
  };

  // The same book schedule drives the screen and both export routes.
  const cashBookRows = () => cashBookSchedule({
    tb: reportsCurrent ? res.tb : null,
    balanceSheetCash: reportsCurrent ? res.bs.cash : null,
    period: bankReportingPeriod,
    bankNames: new Map(banks.map(bank => [`bank_${bank.name.toLowerCase().replace(/\s+/g, '_')}`, bank.name])),
    bankNumber: new Map(banks.map(bank => [`bank_${bank.name.toLowerCase().replace(/\s+/g, '_')}`, bank.accNo])),
    ruleType: key => FSEngine.rules[key.toUpperCase()]?.type,
    codeFor: chartCodeFor,
  });

  const exportCashBankLedger = (format = 'xlsx') => {
    const [headers, ...data] = cashBookRows();
    exportData(data, headers, `Cash_Bank_Ledger_${companyName.replace(/\s+/g, '_')}_${currentYear}`, 'Cash & Bank', format);
  };

  // Export All Subledgers to single Excel file with multiple sheets
  // V9: Uses persistent assetId and includes disposal/CA fields
  const exportAllSubledgersExcel = (writer = downloadBlob) => {
    const wb = XLSX.utils.book_new();
    const currentYearNum = parseInt(currentYear) || new Date().getFullYear();
    
    // PPE Register - V9: Enhanced headers and persistent assetId
    const ppeHeaders = ['GL Code', 'Asset ID', 'Description', 'Category', 'Acquisition Date', 'Cost (RM)', 'Useful Life', 'Dep Rate (%)', 'Acc Dep B/F', 'Current Dep', 'Acc Dep C/F', 'NBV', 'Status', 'Include CA'];
    const activeAssets = ppeRegister.filter(a => !a.disposed);
    const ppeData = activeAssets.map((asset) => {
      const categoryInfo = PPE_CATEGORIES[asset.category] || PPE_CATEGORIES['OFFICE_EQUIPMENT'];
      const cost = parseFloat(asset.cost) || 0;
      const accDepBF = parseFloat(asset.accDepBF) || 0;
      const { proratedDep } = calcProratedDep(asset, null, currentYearNum);
      const currentDep = proratedDep;
      return [
        '1000', 
        asset.assetId || `PPE-LEGACY-${asset.id}`, // V9: Use persistent assetId
        asset.description, 
        categoryInfo.label, 
        asset.acquisitionDate, 
        cost, 
        categoryInfo.years, 
        categoryInfo.rate, 
        accDepBF, 
        currentDep, 
        accDepBF + currentDep, 
        cost - accDepBF - currentDep,
        'ACTIVE',
        asset.includeForCA ? 'Yes' : 'No'
      ];
    });
    const ppeWs = XLSX.utils.aoa_to_sheet([ppeHeaders, ...ppeData]);
    XLSX.utils.book_append_sheet(wb, ppeWs, 'PPE Register');
    
    // Use the same quantities, costs and totals as the standalone export.
    const { headers: invHeaders, data: invData } = inventoryExportRows();
    const invWs = XLSX.utils.aoa_to_sheet([invHeaders, ...invData]);
    XLSX.utils.book_append_sheet(wb, invWs, 'Inventory');

    const arBook=exportOpenItems(tradeReceivables,bankReportingPeriod?.end,'customer');
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([arBook.headers,...arBook.data]),'Trade Receivables');
    const apBook=exportOpenItems(tradePayables,bankReportingPeriod?.end,'supplier');
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([apBook.headers,...apBook.data]),'Trade Payables');
    
    // Other Debtors
    const odHeaders = ['GL Code', 'Reference', 'Description', 'Type', 'Amount'];
    const odData = otherDebtors.map((item, i) => ['1700', item.ref || `OD-${String(i + 1).padStart(3, '0')}`, item.description, item.type || 'Deposit', parseFloat(item.amount) || 0]);
    const odWs = XLSX.utils.aoa_to_sheet([odHeaders, ...odData]);
    XLSX.utils.book_append_sheet(wb, odWs, 'Other Debtors');
    
    // Other Creditors
    const ocHeaders = ['GL Code', 'Reference', 'Description', 'Type', 'Amount'];
    const ocData = otherCreditors.map((item, i) => ['2700', item.ref || `OC-${String(i + 1).padStart(3, '0')}`, item.description, item.type || 'Accrual', parseFloat(item.amount) || 0]);
    const ocWs = XLSX.utils.aoa_to_sheet([ocHeaders, ...ocData]);
    XLSX.utils.book_append_sheet(wb, ocWs, 'Other Creditors');
    
    // Cash & Bank
    const cbWs = XLSX.utils.aoa_to_sheet(cashBookRows());
    XLSX.utils.book_append_sheet(wb, cbWs, 'Cash & Bank');
    
    // Use reliable download method
    const filename = `Subledgers_${(companyName || 'Company').replace(/[^a-zA-Z0-9]/g, '_')}_${currentYear}.xlsx`;
    if (downloadXlsx(wb, filename, writer)) {
      setLogs(prev => [...prev, { t: 'ok', m: '✓ All subledgers exported to Excel (7 sheets)' }]);
    } else {
      setLogs(prev => [...prev, { t: 'error', m: '✗ Failed to export subledgers to Excel' }]);
    }
  };

  // Export All Subledgers (CSV - multiple files)
  const exportAllSubledgersCSV = () => {
    exportPPERegister('csv');
    exportInventoryLedger('csv');
    exportTradeReceivables('csv');
    exportTradePayables('csv');
    exportOtherDebtors('csv');
    exportOtherCreditors('csv');
    exportCashBankLedger('csv');
  };

  // One account resolver powers both the ledger view and the export. Keep bank accounts and ledger keys distinct.
  const exportTrialBalance = (format = 'xlsx', writer = downloadBlob) => {
    if (!reportReady) {
      alert(closeMessage);
      return;
    }
    const headers = ['GL Code', 'Account Name', 'Ledger Key', 'Opening Debit (RM)', 'Opening Credit (RM)', 'Movement Debit (RM)', 'Movement Credit (RM)', 'Closing Debit (RM)', 'Closing Credit (RM)'];
    const data = closingTrialBalance([...tbGroups.values()], chartCodeFor, accountLabel);
    [...tbGroups.values()].forEach((row,i)=>{data[i][2]=row.keys.join(' + ');});
    exportData(data, headers, `Trial_Balance_${companyName.replace(/\s+/g, '_')}_${currentYear}`, 'Trial Balance', format, writer);
  };

  const exportChartOfAccounts = (format = 'xlsx') => {
    const headers = ['GL Code', 'Account Name', 'Type', 'FS Line Item', 'Group', 'Ledger Mapping'];
    const shared = Object.fromEntries(Object.keys(ruleGLCodes).map(key => [key,chartCodeFor(key)]));
    for (const key of ['fixed_asset','accumulated_depreciation','tax_expense','bank','cash_on_hand','tax_payable','reserves','transfer_suspense','suspense']) shared[key] = chartCodeFor(key);
    const data = Object.entries(CHART_OF_ACCOUNTS).sort((a,b)=>a[0].localeCompare(b[0])).map(([code, acc]) => [
      code, chartLabelMap(chartLabels)[code] || acc.name, acc.type, acc.fsId || '-', acc.group || '-',
      code === '1920' ? 'Named bank accounts use individual ledger keys' :
        Object.keys(shared).filter(key=>shared[key]===code).join(', ') || 'Reference category'
    ]);
    exportData(data, headers, `Chart_of_Accounts_${companyName.replace(/\s+/g, '_')}`, 'COA', format);
  };

  // Save entire session to file
  const advancedSession = hasSettlementHistory({
    customerReceiptLinks, supplierPaymentLinks, offlineCloseArchives,
    tradeReceivables: rawTradeReceivables, tradePayables: rawTradePayables,
  });
  const saveSession = (rollback = false, writer = downloadBlob) => {
    if (rollback && (!reportReady || !advancedSession)) return;
    const sessionData = {
      version: SESSION_VERSION,
      workspaceId,
      savedAt: new Date().toISOString(),
      // Company info
      companyName,
      companyRegNo,
      companyType,
      accountingStandard,
      financialYearEnd,
      currentYear,
      priorFSYear,
      priorStatutoryPeriod: isNewCompany ? blankPriorPeriod() : priorStatutoryPeriod,
      priorCashFlow: isNewCompany ? newPriorCashDraft() : priorCashFlow,
      priorOpeningApplied: !isNewCompany && priorOpeningApplied,
      statutoryDisclosures,
      // V10: New company workflow
      isNewCompany,
      incorporationDate,
      reportingPeriodStart,
      reportingPeriodEnd,
      // V10: SME qualification
      paidUpCapital,
      grossBusinessIncome,
      smeQualified,
      smeReview,
      enterpriseTaxProfile,
      // Prior year data (save the items, not the computed values)
      priorISItems,
      priorBSItems,
      // Banks and transactions
      banks,
      bankStatements,
      txs,
      cashTxs,
      ob,
      // Subledger data
      ppeRegister,
      inventoryLedger,
      tradeReceivables: rawTradeReceivables,
      customerReceiptLinks,
      tradePayables: rawTradePayables,
      supplierPaymentLinks,
      offlineCloseArchives,
      otherDebtors,
      otherCreditors,
      cashBankLedger,
      shortTermBorrowings,
      longTermBorrowings,
      // Capital Allowance Schedule
      caScheduleItems,
      // V9: CA Rates configuration
      effectiveTaxYear: currentYear,
      // Tax settings
      taxSettings,
      chartLabels,
      managementPlan,
      // Snapshots and adjustments
      fsSnapshots,
      adjustmentLog,
      manualJournals,
      // Results (if generated)
      res
    };
    
    const compatibility = rollback ? {
      txs: receiptState.transactions.map((tx,i)=>supplierState.byIndex.has(i)?supplierState.transactions[i]:tx),
      tradeReceivables, tradePayables,
    } : null;
    const jsonStr = JSON.stringify(settlementSession(sessionData,compatibility), null, 2);
    
    // Try download first
    try {
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const fileName = (companyName || 'fs-session').replace(/[^a-zA-Z0-9]/g, '_') + '_FY' + currentYear + (rollback ? '_prior-version_FINANCIAL_COPY.json' : advancedSession ? '_reviewed_session.json' : '_session.json');
      writer(blob, fileName);
      setLogs(prev => [...prev, { t: 'ok', m: 'Session saved: ' + fileName }]);
    } catch (err) {
      // If download fails, show in preview modal
      setPreviewContent(jsonStr);
      setPreviewType('json');
    }
  };

  const exportInternalReviewPack = async (lang) => {
    if (!reportReady || packing) return;
    const epoch = workspaceEpoch.current;
    const version = packVersion.current;
    const files = [];
    const writer = (blob, name) => files.push([name, blob]);
    setPacking(true);
    try {
      saveSession(false, writer);
      exportTrialBalance('xlsx', writer);
      exportTrialBalance('csv', writer);
      exportAllSubledgersExcel(writer);
      await exportStatutoryReport('xlsx', lang, writer);
      await exportStatutoryReport('html', lang, writer);
      await exportStatutoryReport('word', lang, writer);
      exportKpiReport('xlsx', lang, writer);
      exportTaxComputation('xlsx', lang, writer);
      const model = buildManagementPackModel({lang});
      if (model) await generateManagementPackPPTX(model, lang, writer);
      const archive = await compileReviewPack(XLSX, files);
      if (epoch !== workspaceEpoch.current || version !== packVersion.current)
        throw Error('Workspace changed while building the pack. Regenerate statements and try again.');
      const name = (companyName || 'Ashcore').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 65);
      downloadBlob(archive, `${name}_FY${currentYear}_Internal_Review_${lang}.zip`);
      setLogs(prev => [...prev, {t:'ok', m:'Internal review pack exported (10 files). Cash reconciliation must still be reviewed separately.'}]);
    } catch (error) {
      alert(error.message);
    } finally {
      setPacking(false);
    }
  };

  const normalizeSession = file => {
    const data=sessionPayload(file);
    const normalized=normalizeWorkspace(data, {
    types: Object.keys(COMPANY_TYPES), defaultTax: makeDefaultTaxSettings(), defaultSme: EMPTY_SME_REVIEW,
    defaultPriorIS: generateInitialPriorIS(), defaultPriorBS: generateInitialPriorBS(),
    });
    return {...normalized,customerReceiptLinks:retireAutomaticReceiptLinks(data.customerReceiptLinks),supplierPaymentLinks:retireAutomaticReceiptLinks(data.supplierPaymentLinks),offlineCloseArchives:normalizeCloseArchives(data.offlineCloseArchives)};
  };

  // Called only with a fully validated replacement. Never overlay the current
  // entity, prior-year data, or partially specified tax settings.
  const applyWorkspace = data => {
    workspaceEpoch.current++;
    didMigratePpeIdsRef.current = false;
    setWorkspaceId(data.workspaceId);
    setCompanyName(data.companyName);
    setCompanyRegNo(data.companyRegNo);
    setCompanyType(data.companyType);
    setAccountingStandard(data.accountingStandard);
    setFinancialYearEnd(data.financialYearEnd);
    setCurrentYear(data.currentYear);
    setPriorFSYear(data.priorFSYear);
    setPriorCashFlow(data.priorCashFlow);
    setSavedPriorPeriod(data.priorStatutoryPeriod);
    setStatutoryDisclosures(data.statutoryDisclosures);
    setIsNewCompany(data.isNewCompany);
    setIncorporationDate(data.incorporationDate);
    setReportingPeriodStart(data.reportingPeriodStart);
    setReportingPeriodEnd(data.reportingPeriodEnd);
    setPaidUpCapital(data.paidUpCapital);
    setGrossBusinessIncome(data.grossBusinessIncome);
    setSmeReview(data.smeReview);
    setEnterpriseTaxProfile(data.enterpriseTaxProfile);
    setTaxSettings(data.taxSettings);
    setChartLabels(data.chartLabels);
    setManagementPlan(data.managementPlan);
    setPriorISItems(data.priorISItems);
    setPriorBSItems(data.priorBSItems);
    setBanks(data.banks);
    setBankStatements(data.bankStatements);
    setTxs(data.txs);
    setCashTxs(data.cashTxs);
    setOb(data.ob);
    setPpeRegister(data.ppeRegister);
    setInventoryLedger(data.inventoryLedger);
    setTradeReceivables(data.tradeReceivables);
    setCustomerReceiptLinks(data.customerReceiptLinks);
    setTradePayables(data.tradePayables);
    setSupplierPaymentLinks(data.supplierPaymentLinks);
    setOfflineCloseArchives(data.offlineCloseArchives);
    setOtherDebtors(data.otherDebtors);
    setOtherCreditors(data.otherCreditors);
    setCashBankLedger(data.cashBankLedger);
    setShortTermBorrowings(data.shortTermBorrowings);
    setLongTermBorrowings(data.longTermBorrowings);
    setCaScheduleItems(data.caScheduleItems);
    setFsSnapshots(data.fsSnapshots);
    setAdjustmentLog(data.adjustmentLog);
    setRegister('Overview');
    setManualJournals(data.manualJournals);

    setRes(null);
    setGeneratedFrom(null);
    setShowExportModal(false);
    setPreviewContent(null);
    setPreviewType(null);
    setPriorOpeningApplied(data.priorOpeningApplied);
    setPriorDepreciation('');
    setPriorFSMode('manual');
    setPriorFSFile(null);
    setPriorFSRawData([]);
    setPriorFSMapping({});
    setPriorFSPastedText('');
    setSuggestedObFromBank({});
    setNewOb({ acc: '', amt: '' });
    setNewBank({ name: '', accNo: '' });
    setSelectedBank('');
    setSelectedMonth('Jan');
    setPdfText('');
    setClassifyFilter('ALL');
    setClassifySearch('');
    setSelectedTxIndices(new Set());
    setBulkClassification('');
    setShowSnapshotModal(false);
    setSnapshotForm({ periodType: 'Monthly', periodLabel: '', note: '', createdBy: 'Accountant' });
    setAdjustmentForm({ periodLabel: '', type: 'Correction', amount: '', description: '' });
    setJournalForm({ date: '', ref: '', desc: '', amount: '', debit: '', credit: '' });
    setCvForm({
      date: new Date().toISOString().split('T')[0], description: '',
      reference: `CV-${String(data.cashTxs.length + 1).padStart(3, '0')}`, amount: '', type: 'out', classification: '', transferBankId: '',
    });
    if (fileRef.current) fileRef.current.value = '';
    setLogs([]);
  };

  const hasOpenWorkspace = () => Boolean(companyName || companyRegNo || txs.length || cashTxs.length ||
    banks.length || ppeRegister.length || manualJournals.length || Object.keys(ob).length);
  const loadSessionFile = useRef(null);
  const loadSession = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || busy || sessionLoadLock.current) return;
    sessionLoadLock.current = true;
    setBusy(true);
    try {
      // Validate everything before applying any client mutations.
      const data = normalizeSession(JSON.parse(await file.text()));
      if (hasOpenWorkspace() && !confirm('Open this file and replace the current workspace? Unsaved changes will be lost.')) return;
      applyWorkspace(data);
      setLogs([{
        t: 'ok', m: `Session loaded: ${file.name}. Generate financial statements again to review the restored inputs.`,
      }, ...(data.excludedSnapshots ? [{
        t: 'warn', m: `${data.excludedSnapshots} snapshot(s) could not be matched to this client and fiscal period. They were not loaded; review the original file separately.`,
      }] : [])]);
      if (data.excludedSnapshots) alert(`${data.excludedSnapshots} saved snapshot(s) did not match this client and fiscal period. The original file is unchanged.`);
      setTab(data.txs.length || data.cashTxs.length || data.hadSavedResult ? 'balances' : data.companyType ? 'priorfs' : 'setup');
    } catch (err) {
      setLogs(prev => [...prev, { t: 'error', m: `Error loading session: ${err.message}` }]);
      alert('Session not loaded. ' + err.message);
    } finally {
      sessionLoadLock.current = false;
      setBusy(false);
    }
  };

  const openSampleWorkspace = () => {
    if (busy || sessionLoadLock.current) return;
    if (hasOpenWorkspace() && !confirm('Open the sample as a separate workspace? Unsaved changes will be lost.')) return;
    applyWorkspace(normalizeSession({}));
    loadSample();
  };

  const clearAll = () => {
    if (busy || sessionLoadLock.current) return;
    if (!confirm('Clear this open workspace? Save a session file first if you need to keep the current work.')) return;
    applyWorkspace(normalizeSession({}));
    setTab('setup');
  };

  // Get upload status summary
  const getUploadSummary = () => {
    let total = 0, uploaded = 0;
    banks.forEach(bank => {
      MONTHS.forEach(month => {
        total++;
        if (bankStatements[bank.id]?.[month]?.uploaded) uploaded++;
      });
    });
    return { total, uploaded, percent: total > 0 ? Math.round((uploaded / total) * 100) : 0 };
  };

  const uploadSummary = getUploadSummary();

  const inputStyle = { padding: '8px 10px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 6, color: '#e5e7eb', fontSize: 13, width: '100%' };
  const numInputStyle = { ...inputStyle, textAlign: 'right', fontFamily: 'monospace' };
  const tabStyle = (id) => ({
    padding: '12px 10px', background: tab === id ? 'rgba(232,85,37,0.12)' : 'transparent',
    borderBottom: tab === id ? '2px solid #E85525' : '2px solid transparent',
    color: tab === id ? '#E85525' : '#6b7280', fontSize: 11, fontWeight: tab === id ? 700 : 600, cursor: 'pointer', border: 'none', whiteSpace: 'nowrap'
  });
  const sectionTitle = { fontSize: 11, fontWeight: 700, color: '#9ca3af', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 1 };
  
  // Navigation buttons
  const backBtnStyle = { padding: '8px 16px', background: 'rgba(75,85,99,0.3)', border: '1px solid rgba(75,85,99,0.4)', borderRadius: 6, color: '#9ca3af', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 };
  const nextBtnStyle = { padding: '8px 16px', background: 'linear-gradient(135deg, #6366f1, #4f46e5)', border: 'none', borderRadius: 6, color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 };
  const navTabs = ['setup', 'priorfs', 'banks', 'upload', 'review', 'classify', 'cashvoucher', 'subledger', 'balances', 'journal', 'trial', 'income', 'balance', 'cashflow', 'tax', 'snapshots', 'dashboard'];
  const goBack = () => { const idx = navTabs.indexOf(tab); if (idx > 0) setTab(navTabs[idx - 1]); };
  const goNext = () => { const idx = navTabs.indexOf(tab); if (idx < navTabs.length - 1) setTab(navTabs[idx + 1]); };

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(145deg, #111827 0%, #1f2937 100%)', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', color: '#e5e7eb' }}>
      
      {packing && <div role="status" style={{position:'fixed', inset:0, zIndex:500, display:'grid', placeItems:'center', background:'rgba(17,24,39,.8)'}}>
        Preparing the private review pack…
      </div>}
      {/* Hidden file input for loading sessions */}
      <input type="file" ref={loadSessionFile} onChange={loadSession} accept=".json" style={{ display: 'none' }} />
      
      {/* Export Modal */}
      {showExportModal && reportReady && (
        <ExportCentre framework={statutoryDraftFramework(accountingStandard, companyType)}
          onClose={() => setShowExportModal(false)} onManage={exportManagementReport}
          onStatutory={exportStatutoryReport} onKpi={exportKpiReport} onTax={exportTaxComputation} onDashboardPdf={exportDashboardPdf} onPack={exportInternalReviewPack}
          onDisclosures={noteScope ? () => {
            setShowExportModal(false);
            setTab('setup');
            requestAnimationFrame(() => requestAnimationFrame(() => {
              const notes = document.getElementById('statutory-disclosure-notes');
              if (notes) { notes.open = true; notes.scrollIntoView({block:'start'}); notes.querySelector('summary')?.focus({preventScroll:true}); }
            }));
          } : null} />
      )}

      {/* Preview Modal - shown when download doesn't work */}
      {previewContent && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.95)', display: 'flex', flexDirection: 'column', zIndex: 100 }}>
          <div style={{ padding: 16, background: '#1f2937', borderBottom: '1px solid rgba(75,85,99,0.3)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                {previewType === 'pdf' ? 'Report preview' : previewType === 'html' ? '📄 HTML Preview' : '💾 Session Data'}
              </h3>
              <p style={{ margin: '4px 0 0 0', fontSize: 11, color: '#9ca3af' }}>
                {previewType === 'pdf' 
                  ? 'Click "Print to PDF" or press Ctrl+P, then select "Save as PDF" as printer.'
                  : previewType === 'html' 
                  ? 'Preview of generated content.'
                  : 'Copy and save as .json file to restore later.'}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(previewType === 'pdf' || previewType === 'html') && (
                <>
                  <button 
                    onClick={() => {
                      const frame = document.getElementById('fs-preview-iframe');
                      try {
                        if (!frame?.contentWindow) throw new Error('Preview unavailable');
                        frame.contentWindow.focus();
                        frame.contentWindow.print();
                      } catch {
                        alert('Download the HTML preview, open it in your browser and use Print → Save as PDF.');
                      }
                    }}
                    style={{ padding: '8px 16px', background: 'linear-gradient(135deg, #ef4444, #dc2626)', border: 'none', borderRadius: 6, color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                  >🖨️ Print / Save as PDF</button>
                  <button 
                    onClick={() => {
                      // Download as HTML file using helper
                      const filename = `${(companyName || 'FS').replace(/[^a-zA-Z0-9]/g, '_')}_${currentYear}.html`;
                      const blob = new Blob([previewContent], { type: 'text/html;charset=utf-8' });
                      downloadBlob(blob, filename);
                      setLogs(prev => [...prev, { t: 'ok', m: `✓ Downloaded ${filename}` }]);
                    }}
                    style={{ padding: '8px 16px', background: 'linear-gradient(135deg, #059669, #10b981)', border: 'none', borderRadius: 6, color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                  >📥 Download HTML</button>
                </>
              )}
              <button 
                onClick={() => {
                  try {
                    navigator.clipboard.writeText(previewContent);
                    alert('Copied to clipboard!\n\nTo save as PDF:\n1. Paste into text editor\n2. Save as .html file\n3. Open in browser\n4. Ctrl+P → Save as PDF');
                  } catch (e) {
                    alert('Copy failed. Please select all text manually.');
                  }
                }}
                style={{ padding: '8px 16px', background: 'linear-gradient(135deg, #6366f1, #4f46e5)', border: 'none', borderRadius: 6, color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
              >📋 Copy HTML</button>
              <button 
                onClick={() => { setPreviewContent(null); setPreviewType(null); }}
                style={{ padding: '8px 16px', background: 'rgba(239,68,68,0.2)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 6, color: '#fca5a5', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
              >✕ Close</button>
            </div>
          </div>
          
          {(previewType === 'html' || previewType === 'pdf') ? (
            <div style={{ flex: 1, overflow: 'hidden', background: '#fff' }}>
              <iframe 
                id="fs-preview-iframe"
                srcDoc={previewContent} 
                style={{ width: '100%', height: '100%', border: 'none' }}
                title="Financial Statements Preview"
              />
            </div>
          ) : (
            <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>
              <pre style={{ 
                background: 'rgba(17,24,39,0.8)', 
                padding: 16, 
                borderRadius: 8, 
                fontSize: 10, 
                color: '#a5b4fc',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all',
                maxHeight: '100%',
                overflow: 'auto'
              }}>
                {previewContent}
              </pre>
            </div>
          )}
        </div>
      )}
      
      {/* Header */}
      <header style={{ background: 'rgba(26,26,46,0.97)', borderBottom: '1px solid rgba(232,85,37,0.25)', padding: '12px 20px', position: 'sticky', top: 0, zIndex: 50 }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {/* ashcore bullseye logo */}
            <svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 100 100" style={{ flexShrink: 0 }}>
              <circle cx="50" cy="50" r="46" fill="none" stroke="#1a1a2e" strokeWidth="7"/>
              <circle cx="50" cy="50" r="28" fill="#E85525"/>
              <circle cx="50" cy="50" r="11" fill="#fff"/>
            </svg>
            <div>
              <div style={{ fontSize: 15, fontWeight: 800, letterSpacing: '-0.3px' }}>
                <span style={{ color: '#E85525' }}>ash</span><span style={{ color: '#fff' }}>core</span>
                {companyName ? <span style={{ color: '#9ca3af', fontWeight: 400, fontSize: 13 }}> — {companyName}</span> : ''}
              </div>
              <div style={{ fontSize: 10, color: '#9ca3af' }}>
                {companyName && fyeDisplay ? `FYE ${fyeDisplay} • ` : ''}{config ? `${config.name} • ${config.standard}` : 'Management Account Automation — Select company type to begin'}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {companyType && companyName && (
              <span style={{ fontSize: 10, background: 'rgba(232,85,37,0.15)', color: '#E85525', padding: '4px 10px', borderRadius: 4, fontWeight: 700 }}>
                FY{currentYear}
              </span>
            )}
            {/* Load Session */}
            <button 
              onClick={() => loadSessionFile.current?.click()} disabled={busy}
              style={{ padding: '6px 12px', background: 'rgba(139,92,246,0.15)', border: '1px solid rgba(139,92,246,0.3)', borderRadius: 6, color: '#c4b5fd', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
              title="Load a previously saved session"
            >📂 Load</button>
            {/* Save Session */}
            {(companyName || txs.length > 0) && (
              <button 
                onClick={() => saveSession()} disabled={busy}
                style={{ padding: '6px 12px', background: 'rgba(59,130,246,0.15)', border: '1px solid rgba(59,130,246,0.3)', borderRadius: 6, color: '#93c5fd', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                title="Save current session to file"
              >💾 Save</button>
            )}
            {advancedSession && reportReady && <button type="button" className="ac-link"
              title="Financial copy for the earlier app. Keep the normal Save file for reviewed allocations, reversals and evidence."
              onClick={() => saveSession(true)} disabled={busy}>Prior-version financial copy</button>}
            <button onClick={openSampleWorkspace} disabled={busy} style={{ padding: '6px 12px', background: 'rgba(99,102,241,0.15)', border: '1px solid rgba(99,102,241,0.3)', borderRadius: 6, color: '#a5b4fc', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>Sample</button>
            {(companyName || txs.length > 0 || cashTxs.length > 0) && <button onClick={clearAll} disabled={busy} style={{ padding: '6px 12px', background: 'rgba(239,68,68,0.15)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 6, color: '#fca5a5', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>Clear</button>}
            {res && <button onClick={exp} style={{ padding: '6px 12px', background: 'linear-gradient(135deg, #10b981, #059669)', border: 'none', borderRadius: 6, color: '#fff', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>Export</button>}
          </div>
        </div>
      </header>

      {/* Tabs */}
      <nav style={{ background: 'rgba(26,26,46,0.85)', borderBottom: '1px solid rgba(232,85,37,0.15)', padding: '0 20px', overflowX: 'auto' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex' }}>
          <button style={tabStyle('setup')} onClick={() => setTab('setup')}>⚙️ Setup</button>
          <button style={{ ...tabStyle('priorfs'), opacity: companyType ? 1 : 0.4 }} onClick={() => companyType && setTab('priorfs')}>📅 Prior FS</button>
          <button style={{ ...tabStyle('banks'), opacity: companyType ? 1 : 0.4 }} onClick={() => companyType && setTab('banks')}>🏦 Banks</button>
          <button style={{ ...tabStyle('upload'), opacity: companyType ? 1 : 0.4 }} onClick={() => companyType && setTab('upload')}>📤 Upload</button>
          <button style={{ ...tabStyle('review'), opacity: companyType ? 1 : 0.4 }} onClick={() => companyType && setTab('review')}>📋 Review ({txs.length})</button>
          <button style={{ ...tabStyle('classify'), opacity: txs.length > 0 ? 1 : 0.4 }} onClick={() => txs.length > 0 && setTab('classify')}>🏷️ Classify</button>
          <button style={{ ...tabStyle('cashvoucher'), opacity: companyType ? 1 : 0.4 }} onClick={() => companyType && setTab('cashvoucher')}>💵 Cash ({cashTxs.length})</button>
          <button style={{ ...tabStyle('subledger'), opacity: companyType ? 1 : 0.4 }} onClick={() => { if(companyType){setRegister('Overview');setTab('subledger');} }}>📒 Subledger</button>
          <button style={{ ...tabStyle('balances'), opacity: companyType ? 1 : 0.4 }} onClick={() => companyType && setTab('balances')}>💰 Opening</button>
          <button style={{ ...tabStyle('journal'), opacity: res ? 1 : 0.4 }} onClick={() => res && setTab('journal')}>📒 JE</button>
          <button style={{ ...tabStyle('trial'), opacity: res ? 1 : 0.4 }} onClick={() => res && setTab('trial')}>⚖️ TB</button>
          <button style={{ ...tabStyle('income'), opacity: res ? 1 : 0.4 }} onClick={() => res && setTab('income')}>📈 P&L</button>
          <button style={{ ...tabStyle('balance'), opacity: res ? 1 : 0.4 }} onClick={() => res && setTab('balance')}>📊 BS</button>
          <button style={{ ...tabStyle('cashflow'), opacity: res ? 1 : 0.4 }} onClick={() => res && setTab('cashflow')}>💸 CF</button>
          <button style={{ ...tabStyle('tax'), opacity: res ? 1 : 0.4 }} onClick={() => res && setTab('tax')}>💵 Tax</button>
          <button style={{ ...tabStyle('snapshots'), opacity: companyType ? 1 : 0.4 }} onClick={() => companyType && setTab('snapshots')}>📦 Snaps ({fsSnapshots.length})</button>
          <button style={{ ...tabStyle('dashboard'), opacity: res ? 1 : 0.4 }} onClick={() => res && setTab('dashboard')}>📊 Dashboard</button>
        </div>
      </nav>

      {/* Main */}
      <main style={{ maxWidth: 1200, margin: '0 auto', padding: '20px' }}>
        {res && !reportReady && ['journal','trial','income','balance','cashflow','tax','dashboard','snapshots','subledger'].includes(tab) &&
          <aside role="alert" style={{padding:14,background:'#39291d',color:'#ffdaae',borderRadius:8,marginBottom:14,fontSize:13}}>
            <b>{reportsCurrent?'Review required':'Reports out of date'}</b> · {closeMessage}
            <button style={{...backBtnStyle,display:'inline-block',marginLeft:10,color:'#fff'}} onClick={()=>setTab(reportsCurrent?'journal':'balances')}>{reportsCurrent?'View issues':'Go to Opening'} →</button>
          </aside>}
        
        {/* Setup Tab - Company Type Selection */}
        {tab === 'setup' && (
          <div style={{ maxWidth: 700, margin: '0 auto' }}>
            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 12, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
              <div style={{ padding: '16px 20px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'linear-gradient(135deg, rgba(99,102,241,0.1), rgba(139,92,246,0.1))' }}>
                <div style={{ fontWeight: 700, fontSize: 16 }}>⚙️ Company Setup</div>
                <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>Enter your company details and select the applicable accounting standard</div>
              </div>
              <div style={{ padding: 20 }}>
                {/* V10: New Company Toggle */}
                <div style={{ marginBottom: 24, padding: 16, background: 'rgba(99,102,241,0.1)', borderRadius: 8, border: '1px solid rgba(99,102,241,0.3)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
                    <input 
                      type="checkbox" 
                      id="isNewCompany"
                      checked={isNewCompany} 
                      onChange={e => {
                        setIsNewCompany(e.target.checked);
                        if (e.target.checked) {
                          // Reset prior FS fields for new company
                          setPriorOpeningApplied(false);
                          setOb({});
                        } else {
                          setReportingPeriodStart('');
                          setReportingPeriodEnd('');
                        }
                      }}
                      style={{ width: 18, height: 18, cursor: 'pointer' }}
                    />
                    <label htmlFor="isNewCompany" style={{ fontSize: 14, fontWeight: 600, color: '#a5b4fc', cursor: 'pointer' }}>
                      🆕 This is a newly incorporated company
                    </label>
                  </div>
                  <div style={{ fontSize: 11, color: '#9ca3af', marginLeft: 30 }}>
                    Enable this if the company has no prior financial statements (first accounting period)
                  </div>
                  
                  {isNewCompany && (
                    <div style={{ marginTop: 16, padding: 12, background: 'rgba(52,211,153,0.1)', borderRadius: 6 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#34d399', marginBottom: 12 }}>New Company Details:</div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
                        <div>
                          <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Incorporation Date</label>
                          <input 
                            type="date" 
                            value={incorporationDate} 
                            onChange={e => {
                              setIncorporationDate(e.target.value);
                              // Auto-set reporting period start to incorporation date
                              if (!reportingPeriodStart) setReportingPeriodStart(e.target.value);
                            }}
                            style={{ ...inputStyle, width: '100%', padding: '8px 10px' }} 
                          />
                        </div>
                        <div>
                          <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Reporting Period Start</label>
                          <input 
                            type="date" 
                            value={reportingPeriodStart} 
                            onChange={e => setReportingPeriodStart(e.target.value)}
                            style={{ ...inputStyle, width: '100%', padding: '8px 10px' }} 
                          />
                        </div>
                        <div>
                          <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Reporting Period End</label>
                          <input 
                            type="date" 
                            value={reportingPeriodEnd} 
                            onChange={e => setReportingPeriodEnd(e.target.value)}
                            style={{ ...inputStyle, width: '100%', padding: '8px 10px' }} 
                          />
                        </div>
                      </div>
                      {reportingPeriodStart && reportingPeriodEnd && (
                        <div style={{ marginTop: 12, fontSize: 11, color: '#6b7280' }}>
                          📅 Reporting Period: {getTotalPeriodMonths()} months 
                          {getTotalPeriodMonths() > 12 && <span style={{ color: '#fbbf24' }}> (extended first period)</span>}
                          {getTotalPeriodMonths() > 18 && <span style={{ color: '#f87171' }}> ⚠️ Exceeds 18 months - please verify</span>}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                
                {/* Company Details */}
                <div style={{ marginBottom: 24 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12, color: '#a5b4fc' }}>Company Details:</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <div>
                      <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Company Name *</label>
                      <input 
                        value={companyName} 
                        onChange={e => setCompanyName(e.target.value)} 
                        placeholder="e.g. ABC Trading Sdn Bhd"
                        style={{ ...inputStyle, width: '100%', padding: '10px 12px' }} 
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Registration No.</label>
                      <input 
                        value={companyRegNo} 
                        onChange={e => setCompanyRegNo(e.target.value)} 
                        placeholder="e.g. 202301012345 (12345-X)"
                        style={{ ...inputStyle, width: '100%', padding: '10px 12px' }} 
                      />
                    </div>
                  </div>
                </div>
                
                {/* Financial Year - Hide standard FY fields for new companies with custom period */}
                {!isNewCompany && (
                <div style={{ marginBottom: 24 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12, color: '#a5b4fc' }}>Financial Year:</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
                    <div>
                      <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Year End Month</label>
                      <select 
                        value={financialYearEnd} 
                        onChange={e => setFinancialYearEnd(e.target.value)}
                        style={{ ...inputStyle, width: '100%', padding: '10px 12px', cursor: 'pointer' }}
                      >
                        <option value="1">January</option>
                        <option value="2">February</option>
                        <option value="3">March</option>
                        <option value="4">April</option>
                        <option value="5">May</option>
                        <option value="6">June</option>
                        <option value="7">July</option>
                        <option value="8">August</option>
                        <option value="9">September</option>
                        <option value="10">October</option>
                        <option value="11">November</option>
                        <option value="12">December</option>
                      </select>
                    </div>
                    <div>
                      <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Current FY Year</label>
                      <input 
                        type="number" 
                        value={currentYear} 
                        onChange={e => {
                          setCurrentYear(parseInt(e.target.value) || new Date().getFullYear());
                          setPriorFSYear((parseInt(e.target.value) || new Date().getFullYear()) - 1);
                        }} 
                        style={{ ...inputStyle, width: '100%', padding: '10px 12px' }} 
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Prior FY Year</label>
                      <input 
                        type="number" 
                        value={priorFSYear} 
                        onChange={e => setPriorFSYear(parseInt(e.target.value) || new Date().getFullYear() - 1)} 
                        style={{ ...inputStyle, width: '100%', padding: '10px 12px' }} 
                      />
                    </div>
                  </div>
                  {companyName && financialYearEnd && (
                    <div style={{ marginTop: 12, padding: 10, background: 'rgba(52,211,153,0.1)', borderRadius: 6, fontSize: 11, color: '#34d399' }}>
                      📅 Financial Year End: <strong>{fyeDisplay}</strong> (FY{currentYear})
                    </div>
                  )}
                </div>
                )}
                
                {/* Company Type Selection */}
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 16, color: '#a5b4fc' }}>Select Company Type:</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {Object.entries(COMPANY_TYPES).map(([key, value]) => (
                    <div 
                      key={key}
                      onClick={() => {
                        setCompanyType(key);
                        setAccountingStandard(getDefaultStandard(key));
                      }}
                      style={{ 
                        padding: 16, 
                        background: companyType === key ? 'rgba(99,102,241,0.2)' : 'rgba(17,24,39,0.4)', 
                        border: companyType === key ? '2px solid #6366f1' : '1px solid rgba(75,85,99,0.3)', 
                        borderRadius: 10, 
                        cursor: 'pointer',
                        transition: 'all 0.2s'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4, color: companyType === key ? '#a5b4fc' : '#e5e7eb' }}>{value.name}</div>
                          <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 6 }}>Default: {value.fullStandard}</div>
                          <div style={{ display: 'flex', gap: 12 }}>
                            <span style={{ fontSize: 10, background: 'rgba(52,211,153,0.2)', color: '#34d399', padding: '2px 8px', borderRadius: 4 }}>{value.standard}</span>
                            <span style={{ fontSize: 10, background: 'rgba(251,191,36,0.2)', color: '#fbbf24', padding: '2px 8px', borderRadius: 4 }}>{key === 'SDN_BHD' ? (smeQualified ? value.taxInfo : value.taxInfoNonSME) : value.taxInfo}</span>
                          </div>
                        </div>
                        {companyType === key && (
                          <div style={{ width: 24, height: 24, background: '#6366f1', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 14 }}>✓</div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                
                {/* V10: SME Qualification for Sdn Bhd */}
                {companyType === 'SDN_BHD' && (
                  <div style={{ marginTop: 24, padding: 16, background: smeQualified ? 'rgba(52,211,153,0.1)' : 'rgba(248,113,113,0.1)', borderRadius: 8, border: `1px solid ${smeQualified ? 'rgba(52,211,153,0.3)' : 'rgba(248,113,113,0.3)'}` }}>
                    <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12, color: smeQualified ? '#34d399' : '#f87171' }}>
                      {smeQualified ? '✓ SME Qualified (3-Tier Tax Rates)' : '✗ Non-SME (Flat 24% Tax Rate)'}
                    </div>
                    <div style={{ fontSize: 10, color: '#9ca3af', marginBottom: 12 }}>
                      Verify paid-up ordinary capital at the start of the basis period, gross business income, incorporation/residence, group restrictions and foreign ownership.
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                      <div>
                        <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Paid-up Capital (RM)</label>
                        <input 
                          type="number" 
                          value={paidUpCapital} 
                          onChange={e => { setPaidUpCapital(e.target.value); setSmeReview(v => ({ ...v, confirmed: false })); }}
                          style={{ ...inputStyle, width: '100%', padding: '8px 10px' }} 
                        />
                        {paidUpCapital > 2500000 && (
                          <div style={{ fontSize: 9, color: '#f87171', marginTop: 4 }}>⚠️ Exceeds RM2.5M threshold</div>
                        )}
                      </div>
                      <div>
                        <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Gross Business Income (RM)</label>
                        <input 
                          type="number" 
                          value={grossBusinessIncome} 
                          onChange={e => { setGrossBusinessIncome(e.target.value); setSmeReview(v => ({ ...v, confirmed: false })); }}
                          placeholder="Enter confirmed gross business income"
                          style={{ ...inputStyle, width: '100%', padding: '8px 10px' }} 
                        />
                        {grossBusinessIncome > 50000000 && (
                          <div style={{ fontSize: 9, color: '#f87171', marginTop: 4 }}>⚠️ Exceeds RM50M threshold</div>
                        )}
                      </div>
                    </div>
                    <div style={{ display: 'grid', gap: 8, marginTop: 12, fontSize: 11 }}>
                      <label><input type="checkbox" checked={smeReview.incorporatedResident} onChange={e => setSmeReview(v => ({ ...v, incorporatedResident: e.target.checked, confirmed: false }))} /> Incorporated and resident in Malaysia</label>
                      <label><input type="checkbox" checked={smeReview.groupCleared} onChange={e => setSmeReview(v => ({ ...v, groupCleared: e.target.checked, confirmed: false }))} /> No disqualifying related-company ownership under Schedule 1</label>
                      <label>Relevant foreign ownership (%) <input type="number" min="0" max="100" value={smeReview.foreignOwnership} onChange={e => setSmeReview(v => ({ ...v, foreignOwnership: e.target.value, confirmed: false }))} style={inputStyle} /></label>
                      <label><input type="checkbox" checked={smeReview.confirmed && String(smeReview.assessmentYear) === String(currentYear)} onChange={e => setSmeReview(v => ({ ...v, confirmed: e.target.checked, assessmentYear: currentYear }))} /> I verified the eligibility evidence for YA {currentYear}</label>
                    </div>
                    <div style={{ marginTop: 12, padding: 10, background: 'rgba(17,24,39,0.3)', borderRadius: 6, fontSize: 10 }}>
                      <div style={{ fontWeight: 600, marginBottom: 6, color: '#a5b4fc' }}>Tax Rates (YA2023 onwards):</div>
                      {smeQualified ? (
                        <div style={{ color: '#9ca3af' }}>
                          • First RM150,000: <span style={{ color: '#34d399' }}>15%</span><br/>
                          • Next RM450,000: <span style={{ color: '#34d399' }}>17%</span><br/>
                          • Balance (above RM600,000): <span style={{ color: '#fbbf24' }}>24%</span>
                        </div>
                      ) : (
                        <div style={{ color: '#f87171' }}>
                          • All chargeable income: <span style={{ fontWeight: 600 }}>24% flat rate</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
                
                {companyType === 'ENTERPRISE' && (
                  <div style={{ marginTop: 18, fontSize: 12 }}>
                    <label>Enterprise tax treatment: <select value={enterpriseTaxProfile} onChange={e => setEnterpriseTaxProfile(e.target.value)} style={inputStyle}>
                      <option value="unconfirmed">Partnership, non-resident or not verified — no personal estimate</option>
                      <option value="resident-sole">Confirmed resident sole proprietor — standalone estimate only</option>
                    </select></label>
                  </div>
                )}
                {/* Accounting Standard Selection */}
                {(companyType === 'SDN_BHD' || companyType === 'BERHAD') && (
                  <div style={{ marginTop: 24 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12, color: '#a5b4fc' }}>Select Accounting Standard:</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                      {Object.entries(ACCOUNTING_STANDARDS).filter(([key]) => companyType === 'SDN_BHD' || key === 'MFRS').map(([key, std]) => (
                        <button type="button" aria-pressed={accountingStandard === key}
                          key={key}
                          onClick={() => setAccountingStandard(key)}
                          style={{ 
                            padding: 12, 
                            background: accountingStandard === key ? 'rgba(52,211,153,0.2)' : 'rgba(17,24,39,0.4)', 
                            border: accountingStandard === key ? '2px solid #34d399' : '1px solid rgba(75,85,99,0.3)', 
                            borderRadius: 8, 
                            cursor: 'pointer',
                            transition: 'all 0.2s',
                            textAlign: 'center'
                          }}
                        >
                          <div style={{ fontWeight: 700, fontSize: 12, color: accountingStandard === key ? '#34d399' : '#e5e7eb' }}>{std.name}</div>
                          <div style={{ fontSize: 10, color: '#cbd5e1', marginTop: 4 }}>{std.desc}</div>
                        </button>
                      ))}
                    </div>
                    <div style={{ marginTop: 12, padding: 10, background: 'rgba(99,102,241,0.1)', borderRadius: 6 }}>
                      <div style={{ fontSize: 10, color: '#a5b4fc' }}>
                        <strong>Selected:</strong> {statutoryDraftFramework(accountingStandard, companyType).label}
                      </div>
                      <div style={{ fontSize: 9, color: '#6b7280', marginTop: 4 }}>
                        Select the applicable basis after checking eligibility. Choosing a framework does not convert the ledger or verify compliance.
                      </div>
                    </div>
                  </div>
                )}
                
                <StatutoryDisclosureEditor scope={noteScope} workspace={statutoryDisclosures}
                  verified={currentStatutoryDisclosures} update={updateStatutoryDisclosure} />

                {/* V10: Dynamic Continue Button */}
                {companyType && companyName && (
                  <button 
                    onClick={() => setTab(isNewCompany ? 'banks' : 'priorfs')} 
                    style={{ ...nextBtnStyle, width: '100%', marginTop: 20, padding: '14px', fontSize: 14, justifyContent: 'center' }}
                  >
                    {isNewCompany ? 'Continue to Bank Setup →' : 'Continue to Prior Year FS →'}
                  </button>
                )}
                
                {companyType && !companyName && (
                  <div style={{ marginTop: 16, padding: 10, background: 'rgba(251,191,36,0.1)', borderRadius: 6, fontSize: 11, color: '#fbbf24', textAlign: 'center' }}>
                    ⚠️ Please enter your company name to continue
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Banks Tab */}
        {tab === 'banks' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <button onClick={goBack} style={backBtnStyle}>← Prior FS</button>
                  <span style={{ fontWeight: 700, fontSize: 14 }}>🏦 Bank Accounts</span>
                </div>
                <button onClick={goNext} style={nextBtnStyle}>Next: Upload →</button>
              </div>
              <div style={{ padding: 16 }}>
                <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                  <input placeholder="Bank Name (e.g. Maybank)" value={newBank.name} onChange={e => setNewBank(p => ({ ...p, name: e.target.value }))} style={{ ...inputStyle, flex: 1 }} />
                  <input placeholder="Account No" value={newBank.accNo} onChange={e => setNewBank(p => ({ ...p, accNo: e.target.value }))} style={{ ...inputStyle, width: 120 }} />
                  <button onClick={addBank} style={{ padding: '8px 16px', background: 'linear-gradient(135deg, #6366f1, #4f46e5)', border: 'none', borderRadius: 6, color: '#fff', fontWeight: 700, cursor: 'pointer' }}>+</button>
                </div>
                
                {banks.length === 0 ? (
                  <div style={{ padding: 24, textAlign: 'center', color: '#6b7280' }}>
                    <div style={{ fontSize: 32, marginBottom: 8 }}>🏦</div>
                    <div style={{ fontSize: 13 }}>Add your bank accounts first</div>
                    <div style={{ fontSize: 11, marginTop: 4 }}>Each bank will have 12 months of statements</div>
                  </div>
                ) : (
                  <div>
                    {banks.map((bank, i) => {
                      const stmts = bankStatements[bank.id] || {};
                      const uploadedCount = MONTHS.filter(m => stmts[m]?.uploaded).length;
                      return (
                        <div key={bank.id} style={{ padding: 12, background: i % 2 ? 'transparent' : 'rgba(17,24,39,0.3)', borderRadius: 6, marginBottom: 8 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                            <div>
                              <div style={{ fontWeight: 600 }}>{bank.name}</div>
                              <div style={{ fontSize: 11, color: '#6b7280' }}>{bank.accNo}</div>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <span style={{ fontSize: 11, color: uploadedCount === 12 ? '#34d399' : '#fbbf24' }}>{uploadedCount}/12 months</span>
                              <div style={{ width: 60, height: 6, background: 'rgba(75,85,99,0.3)', borderRadius: 3 }}>
                                <div style={{ width: `${(uploadedCount/12)*100}%`, height: '100%', background: uploadedCount === 12 ? '#34d399' : '#6366f1', borderRadius: 3 }} />
                              </div>
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {MONTHS.map(m => (
                              <div key={m} style={{ 
                                padding: '2px 6px', borderRadius: 4, fontSize: 9, fontWeight: 600,
                                background: stmts[m]?.uploaded ? 'rgba(52,211,153,0.2)' : 'rgba(75,85,99,0.2)',
                                color: stmts[m]?.uploaded ? '#34d399' : '#6b7280'
                              }}>{m}</div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', fontWeight: 700, fontSize: 14 }}>📊 Upload Progress</div>
              <div style={{ padding: 16 }}>
                {banks.length === 0 ? (
                  <div style={{ padding: 24, textAlign: 'center', color: '#6b7280', fontSize: 13 }}>Add bank accounts to start</div>
                ) : (
                  <>
                    <div style={{ textAlign: 'center', marginBottom: 20 }}>
                      <div style={{ fontSize: 48, fontWeight: 700, color: uploadSummary.percent === 100 ? '#34d399' : '#a5b4fc' }}>{uploadSummary.percent}%</div>
                      <div style={{ fontSize: 12, color: '#6b7280' }}>{uploadSummary.uploaded} of {uploadSummary.total} statements uploaded</div>
                    </div>
                    
                    <div style={{ marginBottom: 16 }}>
                      <div style={{ height: 8, background: 'rgba(75,85,99,0.3)', borderRadius: 4 }}>
                        <div style={{ width: `${uploadSummary.percent}%`, height: '100%', background: 'linear-gradient(90deg, #6366f1, #8b5cf6)', borderRadius: 4, transition: 'width 0.3s' }} />
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <div style={{ padding: 12, background: 'rgba(17,24,39,0.4)', borderRadius: 6, textAlign: 'center' }}>
                        <div style={{ fontSize: 24, fontWeight: 700, color: '#a5b4fc' }}>{banks.length}</div>
                        <div style={{ fontSize: 11, color: '#6b7280' }}>Bank Accounts</div>
                      </div>
                      <div style={{ padding: 12, background: 'rgba(17,24,39,0.4)', borderRadius: 6, textAlign: 'center' }}>
                        <div style={{ fontSize: 24, fontWeight: 700, color: '#34d399' }}>{txs.length}</div>
                        <div style={{ fontSize: 11, color: '#6b7280' }}>Transactions</div>
                      </div>
                    </div>

                    {banks.length > 0 && (
                      <button onClick={() => setTab('upload')} style={{ width: '100%', marginTop: 16, padding: '12px', background: 'linear-gradient(135deg, #8b5cf6, #7c3aed)', border: 'none', borderRadius: 8, color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                        Upload Bank Statements →
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Upload Tab */}
        {tab === 'upload' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <button onClick={goBack} style={backBtnStyle}>← Back</button>
                  <span style={{ fontWeight: 700, fontSize: 14 }}>📤 Upload Bank Statement</span>
                </div>
                <button onClick={goNext} style={nextBtnStyle}>Next →</button>
              </div>
              <div style={{ padding: 16 }}>
                {banks.length === 0 ? (
                  <div style={{ padding: 24, textAlign: 'center', color: '#6b7280' }}>
                    <div style={{ fontSize: 13 }}>Please add bank accounts first</div>
                    <button onClick={() => setTab('banks')} style={{ marginTop: 12, padding: '8px 16px', background: 'rgba(99,102,241,0.15)', border: '1px solid rgba(99,102,241,0.3)', borderRadius: 6, color: '#a5b4fc', fontSize: 12, cursor: 'pointer' }}>Go to Banks Tab</button>
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 16 }}>
                      <div>
                        <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 4 }}>Select Bank</div>
                        <select value={selectedBank} onChange={e => setSelectedBank(e.target.value)} style={{ ...inputStyle, cursor: 'pointer' }}>
                          <option value="">-- Select Bank --</option>
                          {banks.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </select>
                      </div>
                      <div>
                        <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 4 }}>Select Month</div>
                        <select value={activeStatementMonth} onChange={e => setSelectedMonth(e.target.value)} style={{ ...inputStyle, cursor: 'pointer' }}>
                          {!bankUploadMonths.length && <option value="">Confirm the reporting period in Setup</option>}
                          {bankUploadMonths.map(m => <option key={m} value={m}>{bankUploadMonthLabel(m)}</option>)}
                        </select>
                      </div>
                    </div>

                    {/* Show current selection status */}
                    {selectedBank && (() => {
                      const stmt = bankStatements[selectedBank]?.[activeStatementMonth];
                      const bank = banks.find(b => b.id === selectedBank);
                      if (stmt?.uploaded) {
                        return (
                          <div style={{ background: 'rgba(52,211,153,0.1)', border: '1px solid rgba(52,211,153,0.3)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <div>
                                <div style={{ fontSize: 12, fontWeight: 600, color: '#34d399' }}>✓ {bank?.name} - {activeStatementMonth}</div>
                                <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 2 }}>{stmt.file} • {txs.filter(tx => belongsToStatement(tx, { bankId: selectedBank, bankName: bank?.name || selectedBank, month: activeStatementMonth })).length} transactions</div>
                              </div>
                              <button 
                                onClick={() => removeStatementTxs(selectedBank, activeStatementMonth)} disabled={busy}
                                style={{ 
                                  padding: '6px 12px', background: 'rgba(239,68,68,0.2)', 
                                  border: '1px solid rgba(239,68,68,0.3)', borderRadius: 6,
                                  color: '#f87171', fontSize: 11, fontWeight: 600, cursor: 'pointer'
                                }}
                              >
                                🗑️ Remove & Re-upload
                              </button>
                            </div>
                          </div>
                        );
                      }
                      return null;
                    })()}

                    <div style={{ border: '2px dashed rgba(99,102,241,0.4)', borderRadius: 8, padding: 20, textAlign: 'center', cursor: selectedBank ? 'pointer' : 'not-allowed', marginBottom: 12, opacity: selectedBank ? 1 : 0.5 }} onClick={() => selectedBank && activeStatementMonth && !busy && fileRef.current?.click()}>
                      <input ref={fileRef} type="file" accept=".csv,.txt,.tsv,.pdf,.xlsx,.xls" multiple disabled={busy || !activeStatementMonth} onChange={handleFileUpload} style={{ display: 'none' }} />
                      <div style={{ fontSize: 28, marginBottom: 8 }}>📄</div>
                      <div style={{ fontWeight: 600, fontSize: 12 }}>{busy ? 'Processing...' : 'Click to upload CSV, Excel, TXT or PDF'}</div>
                      <div style={{ fontSize: 10, color: '#6b7280', marginTop: 4 }}>Supports .csv, .xlsx, .xls, .txt, .pdf</div>
                    </div>

                    {/* PDF Text Paste Area */}
                    <div style={{ marginBottom: 12 }}>
                      <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 6, color: '#fbbf24' }}>📋 For PDF files - paste extracted text:</div>
                      <textarea value={pdfText} onChange={e => setPdfText(e.target.value)} placeholder="If your bank only provides PDF statements, open the PDF, select all text (Ctrl+A), copy (Ctrl+C), and paste here..." style={{ width: '100%', height: 80, background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 6, padding: 8, color: '#e5e7eb', fontSize: 11, resize: 'vertical' }} />
                      <button onClick={parsePastedText} disabled={busy || !pdfText.trim() || !selectedBank || !activeStatementMonth} style={{ marginTop: 6, padding: '6px 14px', background: (pdfText.trim() && selectedBank) ? 'linear-gradient(135deg, #f59e0b, #d97706)' : 'rgba(75,85,99,0.3)', border: 'none', borderRadius: 6, color: '#fff', fontSize: 11, fontWeight: 600, cursor: (pdfText.trim() && selectedBank) ? 'pointer' : 'not-allowed' }}>Parse PDF Text</button>
                    </div>

                    {logs.length > 0 && (
                      <div style={{ background: 'rgba(17,24,39,0.5)', borderRadius: 6, padding: 10, maxHeight: 120, overflowY: 'auto' }}>
                        {logs.slice(-10).map((l, i) => (
                          <div key={i} style={{ fontSize: 10, padding: '2px 0', color: l.t === 'ok' ? '#34d399' : l.t === 'err' ? '#f87171' : l.t === 'warn' ? '#fbbf24' : '#9ca3af' }}>{l.m}</div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', fontWeight: 700, fontSize: 14 }}>📅 Upload Matrix</div>
              <div style={{ padding: 16, overflowX: 'auto' }}>
                {banks.length === 0 ? (
                  <div style={{ padding: 24, textAlign: 'center', color: '#6b7280', fontSize: 13 }}>No banks configured</div>
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}>
                    <thead>
                      <tr>
                        <th style={{ padding: 6, textAlign: 'left', borderBottom: '1px solid rgba(75,85,99,0.3)' }}>Bank</th>
                        {bankUploadMonths.map(m => <th key={m} style={{ padding: 4, textAlign: 'center', borderBottom: '1px solid rgba(75,85,99,0.3)', fontSize: 9 }}>{bankUploadMonthLabel(m)}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {banks.map(bank => (
                        <tr key={bank.id}>
                          <td style={{ padding: 6, fontWeight: 600 }}>{bank.name}</td>
                          {bankUploadMonths.map(m => {
                            const stmt = bankStatements[bank.id]?.[m];
                            return (
                              <td key={m} style={{ padding: 4, textAlign: 'center' }}>
                                <div 
                                  style={{ 
                                    width: 24, height: 24, borderRadius: 4, margin: '0 auto',
                                    background: stmt?.uploaded ? 'rgba(52,211,153,0.3)' : 'rgba(75,85,99,0.2)',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    color: stmt?.uploaded ? '#34d399' : '#6b7280', fontSize: 9,
                                    cursor: 'pointer', position: 'relative'
                                  }} 
                                  onClick={() => { setSelectedBank(bank.id); setSelectedMonth(m); }} 
                                  title={stmt?.uploaded ? `${stmt.file} (${stmt.txCount} txns) - Click to select` : 'Click to select'}
                                >
                                  {stmt?.uploaded ? stmt.txCount : ''}
                                </div>
                                {stmt?.uploaded && (
                                  <button 
                                    onClick={(e) => { e.stopPropagation(); removeStatementTxs(bank.id, m); }}
                                    style={{ 
                                      fontSize: 8, padding: '1px 4px', marginTop: 2,
                                      background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 3,
                                      color: '#f87171', cursor: 'pointer'
                                    }}
                                    title="Remove transactions for this month"
                                  >
                                    ×
                                  </button>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                
                {txs.length > 0 && (
                  <button onClick={() => setTab('review')} style={{ width: '100%', marginTop: 16, padding: '10px', background: 'linear-gradient(135deg, #8b5cf6, #7c3aed)', border: 'none', borderRadius: 8, color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                    Next: Review Transactions →
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Prior Year FS Tab */}
        {tab === 'priorfs' && (
          <div className="prior-financial-statements">
            <div className="prior-workflow-title">
              <h2>Prior-year financial statements</h2>
              <p>{isNewCompany ? 'This is the first accounting period. There are no prior-year statements to carry forward.' : 'Enter or upload last year’s accounts. Then review what will carry into this year’s opening balances.'}</p>
            </div>
            <div className="prior-nav">
              <button onClick={goBack} style={{ ...backBtnStyle, color: 'var(--prior-fg)', borderColor: 'var(--prior-boundary)' }}>← Setup</button>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {!isNewCompany && <><label htmlFor="prior-fs-year" style={{ fontSize: 11, color: 'var(--prior-muted)' }}>Prior Year:</label>
                <input id="prior-fs-year" type="number" value={priorFSYear} onChange={e => setPriorFSYear(parseInt(e.target.value))} style={{ width: 70, padding: '4px 8px', fontSize: 12 }} /></>}
                {!isNewCompany && <a className="prior-review-link" href="#prior-review" onClick={event => {
                  event.preventDefault();
                  const target = document.getElementById('prior-review');
                  target?.focus({preventScroll:true});
                  target?.scrollIntoView({block:'start'});
                }}>Review opening balances ↓</a>}
                <button onClick={goNext} style={{ ...nextBtnStyle, background: '#4338ca' }}>{(isNewCompany || (priorOpeningApplied && !priorOpeningStale)) ? 'Continue to Banks →' : 'Go to Banks without applying →'}</button>
              </div>
            </div>
            
            {!isNewCompany && <>
            {priorOpeningStale && <p className="prior-status prior-warning" role="status"><strong>Changes not applied.</strong> Review and reapply before generating statements.</p>}
            {/* Mode Toggle & Upload */}
            <div style={{ background: 'var(--prior-surface)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', marginBottom: 16, padding: 16 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 12 }}>
                <strong>1. Enter or upload prior-year accounts</strong>
                <button 
                  onClick={() => setPriorFSMode('manual')}
                  className="prior-fs-mode" aria-pressed={priorFSMode === 'manual'}
                >
                  Manual Entry
                </button>
                <button 
                  onClick={() => setPriorFSMode('upload')}
                  className="prior-fs-mode" aria-pressed={priorFSMode === 'upload'}
                >
                  Upload Prior FS
                </button>
              </div>
              
              {priorFSMode === 'upload' && (
                <div>
                  {/* File Upload Row */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 12 }}>
                    <input 
                      type="file" aria-label="Upload prior financial statements"
                      accept=".csv,.txt,.xlsx,.xls,.pdf"
                      onChange={handlePriorFSUpload}
                      style={{ fontSize: 11 }}
                    />
                    {priorFSRawData.length > 0 && (
                      <>
                        <span style={{ fontSize: 11, color: '#34d399' }}>✓ {priorFSRawData.length} items found</span>
                        <button onClick={autoMapPriorFS} style={{ padding: '6px 12px', background: '#5b21b6', border: 'none', borderRadius: 6, color: '#fff', fontSize: 11, cursor: 'pointer' }}>
                          Auto-Map
                        </button>
                      </>
                    )}
                  </div>
                  
                  {/* PDF Text Paste Area */}
                  <div style={{ marginBottom: 12, padding: 12, background: 'rgba(251,191,36,0.05)', border: '1px solid rgba(251,191,36,0.2)', borderRadius: 8 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 8, color: '#fbbf24' }}>
                      📄 For PDF files - paste extracted text here:
                    </div>
                    <textarea aria-label="Paste prior financial statement text"
                      value={priorFSPastedText} 
                      onChange={e => setPriorFSPastedText(e.target.value)} 
                      placeholder="Open the PDF in any viewer, select all text (Ctrl+A), copy (Ctrl+C), and paste here. The system will extract financial statement line items automatically."
                      style={{ 
                        width: '100%', 
                        height: 100, 
                        borderRadius: 6, 
                        padding: 10, 
                        fontSize: 11, 
                        resize: 'vertical',
                        fontFamily: 'monospace'
                      }} 
                    />
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <button 
                        onClick={() => parsePriorFSText(priorFSPastedText)} 
                        disabled={!priorFSPastedText.trim()}
                        style={{ 
                          padding: '6px 14px', 
                          background: priorFSPastedText.trim() ? '#eab308' : '#293548',
                          border: 'none', 
                          borderRadius: 6, 
                          color: priorFSPastedText.trim() ? '#251707' : 'var(--prior-muted)',
                          fontSize: 11, 
                          fontWeight: 600, 
                          cursor: priorFSPastedText.trim() ? 'pointer' : 'not-allowed' 
                        }}
                      >
                        Parse PDF Text
                      </button>
                      {priorFSPastedText && (
                        <button 
                          onClick={() => setPriorFSPastedText('')}
                          style={{ 
                            padding: '6px 14px', 
                            background: 'rgba(239,68,68,0.2)', 
                            border: '1px solid rgba(239,68,68,0.3)', 
                            borderRadius: 6, 
                            color: '#fda4af',
                            fontSize: 11, 
                            cursor: 'pointer' 
                          }}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  
                  {/* Tip for Excel with multiple sheets */}
                  <div style={{ fontSize: 10, color: 'var(--prior-muted)', marginBottom: 8 }}>
                    💡 <strong>Tips:</strong> Excel files with multiple sheets will be read from all tabs. PDF files can be uploaded or paste text directly above.
                  </div>
                </div>
              )}
              
              {priorFSMode === 'upload' && priorFSRawData.length > 0 && (
                <div style={{ marginTop: 12, maxHeight: 200, overflowY: 'auto', background: 'rgba(17,24,39,0.4)', borderRadius: 6, padding: 10 }}>
                  <div style={{ fontSize: 10, color: 'var(--prior-muted)', marginBottom: 6 }}>
                    Parsed Items ({priorFSRawData.length} total)
                    {priorFSRawData[0]?.sheet && (
                      <span style={{ marginLeft: 8, color: '#a5b4fc' }}>
                        from sheets: {[...new Set(priorFSRawData.map(d => d.sheet))].join(', ')}
                      </span>
                    )}:
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {priorFSRawData.slice(0, 30).map((item, i) => (
                      <span 
                        key={i} 
                        style={{ 
                          fontSize: 9, 
                          background: item.sheet ? 'rgba(139,92,246,0.2)' : 'rgba(99,102,241,0.2)', 
                          color: '#a5b4fc', 
                          padding: '3px 8px', 
                          borderRadius: 4,
                          border: item.value < 0 ? '1px solid rgba(239,68,68,0.3)' : '1px solid transparent'
                        }}
                        title={item.sheet ? `Sheet: ${item.sheet}` : ''}
                      >
                        {item.label.substring(0, 25)}{item.label.length > 25 ? '...' : ''}: 
                        <span style={{ color: item.value >= 0 ? '#34d399' : '#fda4af', marginLeft: 4 }}>
                          {item.value < 0 ? `(${fmt(Math.abs(item.value))})` : fmt(item.value)}
                        </span>
                      </span>
                    ))}
                    {priorFSRawData.length > 30 && (
                      <span style={{ fontSize: 9, color: 'var(--prior-muted)', padding: '3px 8px' }}>
                        +{priorFSRawData.length - 30} more items
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="prior-fs-statements-grid">
              {/* Prior Year P&L */}
              <div style={{ background: 'var(--prior-surface)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 700, fontSize: 14 }}>📈 Prior Year Income Statement</span>
                </div>
                <div style={{ padding: 16, maxHeight: 400, overflowY: 'auto' }}>
                  {/* Revenue Section */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ ...sectionTitle, color: 'var(--prior-muted)' }}>Revenue</span>
                    <button onClick={() => addPriorISItem('revenue')} style={{ padding: '2px 8px', background: 'rgba(52,211,153,0.2)', border: 'none', borderRadius: 4, color: '#34d399', fontSize: 9, cursor: 'pointer' }}>+ Add</button>
                  </div>
                  {priorISItems.filter(i => i.section === 'revenue' || i.type === 'revenue').map(item => (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <input 
                        aria-label={item.label + " line item"} value={item.label}
                        onChange={e => updatePriorISItem(item.id, 'label', e.target.value)}
                        style={{ flex: 1, fontSize: 11, padding: '4px 8px' }}
                      />
                      <input 
                        type="number" 
                        placeholder="0" 
                        aria-label={item.label + " amount (RM)"} value={item.value}
                        onChange={e => updatePriorISItem(item.id, 'value', e.target.value)}
                        style={{ textAlign: 'right', fontFamily: 'monospace', width: 100, fontSize: 11, padding: '4px 8px' }}
                      />
                      {item.custom && <button onClick={() => removePriorISItem(item.id)} style={{ padding: '2px 6px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 10, cursor: 'pointer' }}>×</button>}
                      {item.mapped && <span style={{ fontSize: 8, color: '#34d399' }}>✓</span>}
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', fontWeight: 600, fontSize: 11, borderTop: '1px solid rgba(75,85,99,0.2)', marginTop: 4 }}>
                    <span>Total Revenue</span><span style={{ fontFamily: 'monospace', color: '#34d399' }}>{fmt(priorCalc.revenue)}</span>
                  </div>
                  
                  {/* Cost of Sales */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, marginBottom: 6 }}>
                    <span style={{ ...sectionTitle, color: 'var(--prior-muted)' }}>Cost of Sales</span>
                    <button onClick={() => addPriorISItem('cogs')} style={{ padding: '2px 8px', background: 'rgba(251,191,36,0.2)', border: 'none', borderRadius: 4, color: '#fbbf24', fontSize: 9, cursor: 'pointer' }}>+ Add</button>
                  </div>
                  {priorISItems.filter(i => i.section === 'cost_of_sales' || i.type === 'cogs').map(item => (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <input aria-label={item.label + " line item"} value={item.label} onChange={e => updatePriorISItem(item.id, 'label', e.target.value)} style={{ flex: 1, fontSize: 11, padding: '4px 8px' }} />
                      <input type="number" placeholder="0" aria-label={item.label + " amount (RM)"} value={item.value} onChange={e => updatePriorISItem(item.id, 'value', e.target.value)} style={{ textAlign: 'right', fontFamily: 'monospace', width: 100, fontSize: 11, padding: '4px 8px' }} />
                      {item.custom && <button onClick={() => removePriorISItem(item.id)} style={{ padding: '2px 6px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 10, cursor: 'pointer' }}>×</button>}
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px', background: 'rgba(52,211,153,0.1)', borderRadius: 6, fontWeight: 700, fontSize: 12, marginTop: 4 }}>
                    <span>Gross Profit</span><span style={{ fontFamily: 'monospace', color: priorCalc.gp >= 0 ? '#34d399' : '#fda4af' }}>{fmt(priorCalc.gp)}</span>
                  </div>
                  
                  {/* Operating Expenses */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, marginBottom: 6 }}>
                    <span style={{ ...sectionTitle, color: 'var(--prior-muted)' }}>Operating Expenses</span>
                    <button onClick={() => addPriorISItem('expense')} style={{ padding: '2px 8px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 9, cursor: 'pointer' }}>+ Add</button>
                  </div>
                  {priorISItems.filter(i => i.section === 'operating_expenses' || i.type === 'expense').map(item => (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <input aria-label={item.label + " line item"} value={item.label} onChange={e => updatePriorISItem(item.id, 'label', e.target.value)} style={{ flex: 1, fontSize: 11, padding: '4px 8px' }} />
                      <input type="number" placeholder="0" aria-label={item.label + " amount (RM)"} value={item.value} onChange={e => updatePriorISItem(item.id, 'value', e.target.value)} style={{ textAlign: 'right', fontFamily: 'monospace', width: 100, fontSize: 11, padding: '4px 8px' }} />
                      {item.custom && <button onClick={() => removePriorISItem(item.id)} style={{ padding: '2px 6px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 10, cursor: 'pointer' }}>×</button>}
                    </div>
                  ))}
                  
                  {/* Other Income */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, marginBottom: 6 }}>
                    <span style={{ ...sectionTitle, color: 'var(--prior-muted)' }}>Other Income</span>
                    <button onClick={() => addPriorISItem('other_income')} style={{ padding: '2px 8px', background: 'rgba(52,211,153,0.2)', border: 'none', borderRadius: 4, color: '#34d399', fontSize: 9, cursor: 'pointer' }}>+ Add</button>
                  </div>
                  {priorISItems.filter(i => i.section === 'other_income' || i.type === 'other_income').map(item => (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <input aria-label={item.label + " line item"} value={item.label} onChange={e => updatePriorISItem(item.id, 'label', e.target.value)} style={{ flex: 1, fontSize: 11, padding: '4px 8px' }} />
                      <input type="number" placeholder="0" aria-label={item.label + " amount (RM)"} value={item.value} onChange={e => updatePriorISItem(item.id, 'value', e.target.value)} style={{ textAlign: 'right', fontFamily: 'monospace', width: 100, fontSize: 11, padding: '4px 8px' }} />
                      {item.custom && <button onClick={() => removePriorISItem(item.id)} style={{ padding: '2px 6px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 10, cursor: 'pointer' }}>×</button>}
                    </div>
                  ))}
                  
                  {/* Other Expenses */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, marginBottom: 6 }}>
                    <span style={{ ...sectionTitle, color: 'var(--prior-muted)' }}>Other Expenses</span>
                    <button onClick={() => addPriorISItem('other_expense')} style={{ padding: '2px 8px', background: 'rgba(251,191,36,0.2)', border: 'none', borderRadius: 4, color: '#fbbf24', fontSize: 9, cursor: 'pointer' }}>+ Add</button>
                  </div>
                  {priorISItems.filter(i => i.section === 'other_expenses' || i.type === 'other_expense').map(item => (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <input aria-label={item.label + " line item"} value={item.label} onChange={e => updatePriorISItem(item.id, 'label', e.target.value)} style={{ flex: 1, fontSize: 11, padding: '4px 8px' }} />
                      <input type="number" placeholder="0" aria-label={item.label + " amount (RM)"} value={item.value} onChange={e => updatePriorISItem(item.id, 'value', e.target.value)} style={{ textAlign: 'right', fontFamily: 'monospace', width: 100, fontSize: 11, padding: '4px 8px' }} />
                      {item.custom && <button onClick={() => removePriorISItem(item.id)} style={{ padding: '2px 6px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 10, cursor: 'pointer' }}>×</button>}
                    </div>
                  ))}
                  
                  {/* Finance Costs */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, marginBottom: 6 }}>
                    <span style={{ ...sectionTitle, color: 'var(--prior-muted)' }}>Finance Costs</span>
                    <button onClick={() => addPriorISItem('finance')} style={{ padding: '2px 8px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 9, cursor: 'pointer' }}>+ Add</button>
                  </div>
                  {priorISItems.filter(i => i.section === 'finance_costs' || i.type === 'finance').map(item => (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <input aria-label={item.label + " line item"} value={item.label} onChange={e => updatePriorISItem(item.id, 'label', e.target.value)} style={{ flex: 1, fontSize: 11, padding: '4px 8px' }} />
                      <input type="number" placeholder="0" aria-label={item.label + " amount (RM)"} value={item.value} onChange={e => updatePriorISItem(item.id, 'value', e.target.value)} style={{ textAlign: 'right', fontFamily: 'monospace', width: 100, fontSize: 11, padding: '4px 8px' }} />
                      {item.custom && <button onClick={() => removePriorISItem(item.id)} style={{ padding: '2px 6px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 10, cursor: 'pointer' }}>×</button>}
                    </div>
                  ))}
                  
                  {/* Tax */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, marginBottom: 6 }}>
                    <span style={{ ...sectionTitle, color: 'var(--prior-muted)' }}>Taxation</span>
                  </div>
                  {priorISItems.filter(i => i.section === 'tax' || i.type === 'tax').map(item => (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <input aria-label={item.label + " line item"} value={item.label} onChange={e => updatePriorISItem(item.id, 'label', e.target.value)} style={{ flex: 1, fontSize: 11, padding: '4px 8px' }} />
                      <input type="number" placeholder="0" aria-label={item.label + " amount (RM)"} value={item.value} onChange={e => updatePriorISItem(item.id, 'value', e.target.value)} style={{ textAlign: 'right', fontFamily: 'monospace', width: 100, fontSize: 11, padding: '4px 8px' }} />
                    </div>
                  ))}
                  
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px', background: 'linear-gradient(135deg, rgba(52,211,153,0.2), rgba(99,102,241,0.2))', borderRadius: 6, marginTop: 12 }}>
                    <span style={{ fontWeight: 700 }}>Net Profit / (Loss)</span>
                    <span style={{ fontFamily: 'monospace', fontWeight: 700, color: priorCalc.np >= 0 ? '#34d399' : '#fda4af' }}>{fmt(priorCalc.np)}</span>
                  </div>
                </div>
              </div>

              {/* Prior Year BS */}
              <div style={{ background: 'var(--prior-surface)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 700, fontSize: 14 }}>📊 Prior Year Balance Sheet</span>
                  {/* Balance indicator */}
                  <div style={{ padding: '4px 10px', borderRadius: 6, fontSize: 10, fontWeight: 600, background: priorCalc.balanced ? 'rgba(52,211,153,0.15)' : 'rgba(239,68,68,0.15)', color: priorCalc.balanced ? '#34d399' : '#fda4af' }}>
                    {priorCalc.balanced ? '✓ Balanced' : `Diff: ${fmt(priorCalc.diff)}`}
                  </div>
                </div>
                <div style={{ padding: 16, maxHeight: 400, overflowY: 'auto' }}>
                  {/* Non-Current Assets */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ ...sectionTitle, color: 'var(--prior-muted)' }}>Non-Current Assets</span>
                    <button onClick={() => addPriorBSItem('nca')} style={{ padding: '2px 8px', background: 'rgba(99,102,241,0.2)', border: 'none', borderRadius: 4, color: '#a5b4fc', fontSize: 9, cursor: 'pointer' }}>+ Add</button>
                  </div>
                  {priorBSItems.filter(i => i.type === 'nca').map(item => (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <input 
                        aria-label={item.label + " line item"} value={item.label}
                        onChange={e => updatePriorBSItem(item.id, 'label', e.target.value)} 
                        style={{ 
                          flex: 1, 
                          fontSize: 11, 
                          padding: '4px 8px',
                          paddingLeft: item.isContra ? 20 : 8, // Indent contra accounts
                          fontStyle: item.isContra ? 'italic' : 'normal',
                          color: item.isContra ? '#fda4af' : undefined
                        }} 
                      />
                      <input 
                        type="number" 
                        placeholder="0" 
                        aria-label={item.label + " amount (RM)"} value={item.value}
                        onChange={e => updatePriorBSItem(item.id, 'value', e.target.value)} 
                        style={{ 
                          textAlign: 'right', fontFamily: 'monospace',
                          width: 90, 
                          fontSize: 11, 
                          padding: '4px 8px',
                          color: item.isContra ? '#fda4af' : undefined
                        }} 
                      />
                      {item.custom && <button onClick={() => removePriorBSItem(item.id)} style={{ padding: '2px 6px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 10, cursor: 'pointer' }}>×</button>}
                    </div>
                  ))}
                  {/* V10: Show computed PPE NBV */}
                  {(priorCalc.ppeCost > 0) && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 8px', background: 'rgba(52,211,153,0.1)', borderRadius: 4, fontSize: 10, marginBottom: 6 }}>
                      <span style={{ color: '#34d399', fontWeight: 600 }}>→ PPE Net Book Value</span>
                      <span style={{ fontFamily: 'monospace', color: '#34d399' }}>{fmt(priorCalc.ppe)}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 10, color: 'var(--prior-muted)' }}>
                    <span>Total NCA</span><span style={{ fontFamily: 'monospace' }}>{fmt(priorCalc.nca)}</span>
                  </div>
                  
                  {/* Current Assets */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, marginBottom: 6 }}>
                    <span style={{ ...sectionTitle, color: 'var(--prior-muted)' }}>Current Assets</span>
                    <button onClick={() => addPriorBSItem('ca')} style={{ padding: '2px 8px', background: 'rgba(52,211,153,0.2)', border: 'none', borderRadius: 4, color: '#34d399', fontSize: 9, cursor: 'pointer' }}>+ Add</button>
                  </div>
                  {priorBSItems.filter(i => i.type === 'ca').map(item => (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <input aria-label={item.label + " line item"} value={item.label} onChange={e => updatePriorBSItem(item.id, 'label', e.target.value)} style={{ flex: 1, fontSize: 11, padding: '4px 8px' }} />
                      <input type="number" placeholder="0" aria-label={item.label + " amount (RM)"} value={item.value} onChange={e => updatePriorBSItem(item.id, 'value', e.target.value)} style={{ textAlign: 'right', fontFamily: 'monospace', width: 90, fontSize: 11, padding: '4px 8px' }} />
                      {item.custom && <button onClick={() => removePriorBSItem(item.id)} style={{ padding: '2px 6px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 10, cursor: 'pointer' }}>×</button>}
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 10, color: 'var(--prior-muted)' }}>
                    <span>Total CA</span><span style={{ fontFamily: 'monospace' }}>{fmt(priorCalc.ca)}</span>
                  </div>
                  
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px', background: 'rgba(99,102,241,0.1)', borderRadius: 6, fontWeight: 600, fontSize: 11, marginTop: 8 }}>
                    <span>TOTAL ASSETS</span><span style={{ fontFamily: 'monospace' }}>{fmt(priorCalc.totA)}</span>
                  </div>
                  
                  {/* Non-Current Liabilities */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, marginBottom: 6 }}>
                    <span style={{ ...sectionTitle, color: 'var(--prior-muted)' }}>Non-Current Liabilities</span>
                    <button onClick={() => addPriorBSItem('ncl')} style={{ padding: '2px 8px', background: 'rgba(251,191,36,0.2)', border: 'none', borderRadius: 4, color: '#fbbf24', fontSize: 9, cursor: 'pointer' }}>+ Add</button>
                  </div>
                  {priorBSItems.filter(i => i.type === 'ncl').map(item => (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <input aria-label={item.label + " line item"} value={item.label} onChange={e => updatePriorBSItem(item.id, 'label', e.target.value)} style={{ flex: 1, fontSize: 11, padding: '4px 8px' }} />
                      <input type="number" placeholder="0" aria-label={item.label + " amount (RM)"} value={item.value} onChange={e => updatePriorBSItem(item.id, 'value', e.target.value)} style={{ textAlign: 'right', fontFamily: 'monospace', width: 90, fontSize: 11, padding: '4px 8px' }} />
                      {item.custom && <button onClick={() => removePriorBSItem(item.id)} style={{ padding: '2px 6px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 10, cursor: 'pointer' }}>×</button>}
                    </div>
                  ))}
                  
                  {/* Current Liabilities */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, marginBottom: 6 }}>
                    <span style={{ ...sectionTitle, color: 'var(--prior-muted)' }}>Current Liabilities</span>
                    <button onClick={() => addPriorBSItem('cl')} style={{ padding: '2px 8px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 9, cursor: 'pointer' }}>+ Add</button>
                  </div>
                  {priorBSItems.filter(i => i.type === 'cl').map(item => (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <input aria-label={item.label + " line item"} value={item.label} onChange={e => updatePriorBSItem(item.id, 'label', e.target.value)} style={{ flex: 1, fontSize: 11, padding: '4px 8px' }} />
                      <input type="number" placeholder="0" aria-label={item.label + " amount (RM)"} value={item.value} onChange={e => updatePriorBSItem(item.id, 'value', e.target.value)} style={{ textAlign: 'right', fontFamily: 'monospace', width: 90, fontSize: 11, padding: '4px 8px' }} />
                      {item.custom && <button onClick={() => removePriorBSItem(item.id)} style={{ padding: '2px 6px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 10, cursor: 'pointer' }}>×</button>}
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 10, color: 'var(--prior-muted)' }}>
                    <span>Total Liabilities</span><span style={{ fontFamily: 'monospace' }}>{fmt(priorCalc.totL)}</span>
                  </div>
                  
                  {/* Equity */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, marginBottom: 6 }}>
                    <span style={{ ...sectionTitle, color: 'var(--prior-muted)' }}>Equity</span>
                    <button onClick={() => addPriorBSItem('equity')} style={{ padding: '2px 8px', background: 'rgba(139,92,246,0.2)', border: 'none', borderRadius: 4, color: '#c4b5fd', fontSize: 9, cursor: 'pointer' }}>+ Add</button>
                  </div>
                  {priorBSItems.filter(i => i.type === 'equity').map(item => (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <input aria-label={item.label + " line item"} value={item.label} onChange={e => updatePriorBSItem(item.id, 'label', e.target.value)} style={{ flex: 1, fontSize: 11, padding: '4px 8px' }} />
                      <input type="number" placeholder="0" aria-label={item.label + " amount (RM)"} value={item.value} onChange={e => updatePriorBSItem(item.id, 'value', e.target.value)} style={{ textAlign: 'right', fontFamily: 'monospace', width: 90, fontSize: 11, padding: '4px 8px' }} />
                      {item.custom && <button onClick={() => removePriorBSItem(item.id)} style={{ padding: '2px 6px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#fda4af', fontSize: 10, cursor: 'pointer' }}>×</button>}
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 10, color: 'var(--prior-muted)' }}>
                    <span>Total Equity</span><span style={{ fontFamily: 'monospace' }}>{fmt(priorCalc.totE)}</span>
                  </div>
                  
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px', background: 'rgba(239,68,68,0.1)', borderRadius: 6, fontWeight: 600, fontSize: 11, marginTop: 8 }}>
                    <span>TOTAL L + E</span><span style={{ fontFamily: 'monospace' }}>{fmt(priorCalc.totLE)}</span>
                  </div>

                  <div style={{ padding: 10, background: priorCalc.balanced ? 'rgba(52,211,153,0.1)' : 'rgba(251,191,36,0.1)', borderRadius: 6, marginTop: 12, fontSize: 11 }}>
                    <div style={{ fontWeight: 700, color: priorCalc.balanced ? '#34d399' : '#fbbf24', marginBottom: 4 }}>
                      {priorCalc.balanced ? '✓ Balance Sheet is Balanced' : '⚠ Not Balanced - Check entries'}
                    </div>
                    <div>Difference: {fmt(Math.abs(priorCalc.totA - priorCalc.totLE))}</div>
                  </div>
                </div>
              </div>
            </div>
          
          <section id="prior-review" tabIndex={-1} className="prior-review" aria-labelledby="prior-review-heading">
            <h3 id="prior-review-heading">2. Review and apply opening balances</h3>
            <p>Only the prior balance sheet carries forward. Prior-year income stays in the comparison column. Balances entered directly in Opening can be kept by continuing without applying.</p>
            {priorOpeningApplied && !priorOpeningStale && <p className="prior-status prior-success" role="status">Applied. The prior balance sheet matches Opening.</p>}
            {(hasPriorOpeningData || priorOpeningApplied) && priorOpeningReview.issue &&
              <p className="prior-status prior-warning" role="status">{priorOpeningReview.issue} <button type="button" onClick={()=>setTab('balances')}>Open Opening balances</button></p>}
            {!hasPriorOpeningData && !priorOpeningApplied && <p className="prior-status">Add prior-year balance sheet figures to enable Apply.</p>}
            <div className="prior-actions">
              {(!priorOpeningApplied || priorOpeningStale) && <button type="button" className="prior-primary" onClick={applyPriorFS}
                disabled={(!hasPriorOpeningData && !priorOpeningApplied) || !!priorOpeningReview.issue}>{priorOpeningStale ? 'Reapply opening balances' : 'Apply opening balances'}</button>}
              <button type="button" onClick={goNext} style={backBtnStyle}>Continue to Banks →</button>
            </div>
          </section>
          <details className="prior-optional">
            <summary>Prior-year reporting details <span>Optional</span></summary>
            <p>Used in the draft report only. These fields do not change Opening.</p>
            <fieldset className="prior-optional-fields" style={{ margin: '0 0 16px', padding: 16, border: '1px solid var(--prior-boundary)', background: 'var(--prior-surface)', borderRadius: 10 }}>
              <legend>Optional dates from the prior financial statements</legend>
              <p style={{ fontSize: 12, color: 'var(--prior-muted)' }}>Copy the actual prior period start and end from the prior accounts. Leave both blank if unknown. The export then uses the prior year only.</p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 10 }}>
                {['start','end'].map(key => <label key={key} style={{ fontSize: 12 }}>
                  {key === 'start' ? 'Prior period start' : 'Prior period end'}
                  <input type="date" disabled={!comparativeScope} value={priorStatutoryPeriod[key]} onChange={e=>updatePriorPeriod(key,e.target.value)} style={{display:'block', width:'100%'}} />
                </label>)}
              </div>
              {!priorPeriodCheck.valid && <p role="status" style={{ fontSize: 12, color:'var(--prior-fg)' }}>Dates are not used until both are valid, the prior period ends in the selected prior year, and it ends before the current period starts.</p>}
            </fieldset>
            <fieldset className="prior-optional-fields" style={{ margin: '0 0 16px', padding: 16, border: '1px solid var(--prior-boundary)', background: 'var(--prior-surface)', borderRadius: 10 }}>
              <legend>Optional prior cash-flow comparative</legend>
              <p style={{ fontSize: 12, color: 'var(--prior-muted)' }}>Use the totals in the sourced prior cash-flow statement. Enter outflows as negative amounts. An unconfirmed comparative is not exported.</p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 10 }}>
                {[
                  ['openingCash', 'Prior opening cash (RM)'],
                  ['netOperating', 'Prior operating cash flow (RM)'],
                  ['netInvesting', 'Prior investing cash flow (RM)'],
                  ['netFinancing', 'Prior financing cash flow (RM)'],
                  ['closingCash', 'Prior closing cash (RM)'],
                ].map(([key, label]) => <label key={key} style={{ fontSize: 12 }}>{label}
                  <input type="number" step="0.01" style={{ display: 'block', width: '100%' }}
                    value={priorCashFlow[key]} onChange={e => { const value = e.target.value; setPriorCashFlow(prev => ({ ...prev, [key]: value, confirmed: false })); }} />
                </label>)}
                <label style={{ fontSize: 12 }}>Prior cash-flow source reference
                  <input type="text" maxLength={200} style={{ display: 'block', width: '100%' }}
                    value={priorCashFlow.sourceRef} onChange={e => { const sourceRef = e.target.value; setPriorCashFlow(prev => ({ ...prev, sourceRef, confirmed: false })); }} />
                </label>
              </div>
              <label style={{ display: 'block', marginTop: 10, fontSize: 12 }}>
                <input type="checkbox" checked={priorCashFlow.confirmed}
                  onChange={e => { const confirmed = e.target.checked; setPriorCashFlow(prev => ({ ...prev, confirmed, priorYear: priorFSYear })); }} />
                Confirm these totals against the sourced prior cash-flow statement
              </label>
              {priorCashFlow.confirmed && (() => {
                const evidence = priorBSItems.filter(row => row.id === 'CASH_BANK');
                const priorCash = priorFinancialEvidence(evidence) ? priorCalc.bank : null;
                const check = verifyPriorCashFlow(priorCashFlow, priorFSYear, priorCash);
                return <p role="status" style={{ fontSize: 12, color: check.status === 'verified' ? '#86efac' : '#fda4af' }}>{check.status === 'verified' ? 'Prior cash-flow totals reconcile to prior balance sheet cash.' : check.reason}</p>;
              })()}
            </fieldset>
          </details>
          </>}
          </div>
        )}

        {/* Review Tab */}
        {tab === 'review' && (
          <div>
            {/* Bank Statement Summary */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 16 }}>
              {(() => {
                // Calculate totals per bank
                const bankSummary = {};
                txs.forEach(tx => {
                  const bank = tx.bankAccount || 'Unknown';
                  if (!bankSummary[bank]) {
                    bankSummary[bank] = { count: 0, credits: 0, debits: 0, net: 0 };
                  }
                  bankSummary[bank].count++;
                  if (tx.amount >= 0) {
                    bankSummary[bank].credits += tx.amount;
                  } else {
                    bankSummary[bank].debits += Math.abs(tx.amount);
                  }
                  bankSummary[bank].net += tx.amount;
                });
                
                return Object.entries(bankSummary).map(([bank, data]) => (
                  <div key={bank} style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', padding: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <span style={{ fontWeight: 700, fontSize: 12 }}>🏦 {bank}</span>
                      <span style={{ background: 'rgba(99,102,241,0.2)', color: '#a5b4fc', padding: '2px 8px', borderRadius: 10, fontSize: 10 }}>{data.count} txns</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 10 }}>
                      <div style={{ background: 'rgba(52,211,153,0.1)', padding: '6px 8px', borderRadius: 6 }}>
                        <div style={{ color: '#9ca3af', fontSize: 9 }}>Total Credits</div>
                        <div style={{ fontFamily: 'monospace', fontWeight: 600, color: '#34d399' }}>{fmt(data.credits)}</div>
                      </div>
                      <div style={{ background: 'rgba(239,68,68,0.1)', padding: '6px 8px', borderRadius: 6 }}>
                        <div style={{ color: '#9ca3af', fontSize: 9 }}>Total Debits</div>
                        <div style={{ fontFamily: 'monospace', fontWeight: 600, color: '#f87171' }}>{fmt(data.debits)}</div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, padding: '6px 8px', background: 'rgba(99,102,241,0.1)', borderRadius: 6 }}>
                      <span style={{ fontSize: 10, fontWeight: 600 }}>Net Movement</span>
                      <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 11, color: data.net >= 0 ? '#34d399' : '#f87171' }}>{fmt(data.net)}</span>
                    </div>
                  </div>
                ));
              })()}
              
              {/* Grand Total */}
              {txs.length > 0 && (
                <div style={{ background: 'linear-gradient(135deg, rgba(99,102,241,0.2), rgba(139,92,246,0.2))', borderRadius: 10, border: '1px solid rgba(99,102,241,0.3)', padding: 12 }}>
                  <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 8 }}>📊 All Banks Total</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 10 }}>
                    <div>
                      <div style={{ color: '#9ca3af', fontSize: 9 }}>Total Credits</div>
                      <div style={{ fontFamily: 'monospace', fontWeight: 600, color: '#34d399' }}>{fmt(txs.filter(t => t.amount >= 0).reduce((s, t) => s + t.amount, 0))}</div>
                    </div>
                    <div>
                      <div style={{ color: '#9ca3af', fontSize: 9 }}>Total Debits</div>
                      <div style={{ fontFamily: 'monospace', fontWeight: 600, color: '#f87171' }}>{fmt(Math.abs(txs.filter(t => t.amount < 0).reduce((s, t) => s + t.amount, 0)))}</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, padding: '8px', background: 'rgba(17,24,39,0.4)', borderRadius: 6 }}>
                    <span style={{ fontWeight: 700 }}>Net Movement</span>
                    <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 12, color: txs.reduce((s, t) => s + t.amount, 0) >= 0 ? '#34d399' : '#f87171' }}>
                      {fmt(txs.reduce((s, t) => s + t.amount, 0))}
                    </span>
                  </div>
                </div>
              )}
            </div>
            
            {/* Monthly Breakdown Table */}
            {txs.length > 0 && (
              <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', marginBottom: 16, overflow: 'hidden' }}>
                <div style={{ padding: '10px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', fontWeight: 700, fontSize: 12 }}>📅 Monthly Breakdown by Bank</div>
                <div style={{ padding: 12, overflowX: 'auto' }}>
                  {(() => {
                    const bankNames = [...new Set(txs.map(tx => tx.bankAccount || 'Unknown'))];
                    // Build FY-ordered month list (e.g. FYE=Dec → Jan…Dec, FYE=Feb → Mar…Feb)
                    const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
                    const fyeIdx = (parseInt(financialYearEnd) || 12) - 1;
                    const fyStartIdx = (fyeIdx + 1) % 12;
                    const fyMonthOrder = Array.from({ length: 12 }, (_, i) => MONTH_NAMES[(fyStartIdx + i) % 12]);
                    // NOTE: activeMonths is computed PER BANK below, not globally.
                    // This ensures a bank that starts in May (FYE=Dec) gets May as its
                    // opening month, not January — even if another bank started in January.

                    return bankNames.map((bankName, bi) => {
                      const bankTxs = txs.filter(tx => (tx.bankAccount || 'Unknown') === bankName);
                      const obKey = `bank_${bankName.toLowerCase().replace(/\s+/g, '_')}`;
                      // Opening balance: from ob state (editable)
                      const bankOpening = parseFloat(ob[obKey]) || 0;
                      const bfSugg = suggestedObFromBank[obKey];
                      // Subledger entry for reconciliation check
                      const ledgerEntry = cashBankLedger.find(c =>
                        c.accountName?.toLowerCase().includes(bankName.toLowerCase()) ||
                        c.bankName?.toLowerCase().includes(bankName.toLowerCase())
                      );
                      // Active months for THIS bank only, in FY order
                      // e.g. Bank started May with FYE=Dec → [May,Jun,Jul,Aug,Sep,Oct,Nov,Dec]
                      const activeMonths = fyMonthOrder.filter(m => bankTxs.some(tx => tx.month === m));

                      // Calculate running balance for each month (FY-ordered)
                      let runningBalance = bankOpening;
                      const monthlyData = activeMonths.map(month => {
                        const monthTxs = bankTxs.filter(tx => tx.month === month);
                        const debits = monthTxs.filter(tx => parseFloat(tx.amount) < 0).reduce((s, t) => s + Math.abs(parseFloat(t.amount) || 0), 0);
                        const credits = monthTxs.filter(tx => parseFloat(tx.amount) > 0).reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
                        const opening = runningBalance;
                        const closing = opening + credits - debits;
                        runningBalance = closing;
                        return { month, opening, debits, credits, closing, txCount: monthTxs.length };
                      });

                      // Reconciliation check against subledger closing balance
                      const expectedClosing = ledgerEntry ? (parseFloat(ledgerEntry.closingBalance) || 0) : null;
                      const calculatedClosing = runningBalance;
                      const hasDiff = expectedClosing !== null && Math.abs(expectedClosing - calculatedClosing) > 0.01;
                      
                      return (
                        <div key={bankName} style={{ marginBottom: 16 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: 'rgba(59,130,246,0.1)', borderRadius: '6px 6px 0 0', borderBottom: '1px solid rgba(75,85,99,0.3)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <span style={{ fontWeight: 700, fontSize: 11 }}>🏦 {bankName}</span>
                              <span style={{ fontSize: 9, color: '#6b7280' }}>{bankTxs.length} transactions</span>
                              {bfSugg && (
                                <span onClick={() => { setOb(p=>({...p,[obKey]:bfSugg.amount})); setSuggestedObFromBank(p=>{const n={...p};delete n[obKey];return n;}); }}
                                  style={{ fontSize:9, color:'#E85525', background:'rgba(232,85,37,0.12)', border:'1px solid rgba(232,85,37,0.35)', padding:'2px 8px', borderRadius:3, cursor:'pointer' }}>
                                  💡 B/F: RM {bfSugg.amount.toLocaleString('en-MY')} — click to apply
                                </span>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10 }}>
                              <span style={{ color: '#9ca3af' }}>Opening ({activeMonths[0]}):</span>
                              <input type="number" value={bankOpening || ''} placeholder="0.00" step="0.01"
                                onChange={e => { const v=e.target.value===''?undefined:parseFloat(e.target.value); setOb(p=>{const n={...p}; if(v===undefined||isNaN(v))delete n[obKey]; else n[obKey]=v; return n;}); }}
                                style={{ background:'rgba(17,24,39,0.8)', border:`1px solid ${bfSugg?'rgba(232,85,37,0.5)':'rgba(52,211,153,0.4)'}`, borderRadius:4, color:'#34d399', fontFamily:'monospace', fontWeight:700, fontSize:11, padding:'3px 8px', width:110, textAlign:'right' }}
                              />
                            </div>
                          </div>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 9 }}>
                            <thead>
                              <tr style={{ background: 'rgba(17,24,39,0.5)' }}>
                                <th style={{ padding: 6, textAlign: 'left', fontWeight: 600, width: 50 }}>Month</th>
                                <th style={{ padding: 6, textAlign: 'right', fontWeight: 600, color: '#9ca3af' }}>Opening</th>
                                <th style={{ padding: 6, textAlign: 'right', fontWeight: 600, color: '#34d399' }}>Credit (+)</th>
                                <th style={{ padding: 6, textAlign: 'right', fontWeight: 600, color: '#f87171' }}>Debit (-)</th>
                                <th style={{ padding: 6, textAlign: 'right', fontWeight: 600, color: '#60a5fa' }}>Closing</th>
                                <th style={{ padding: 6, textAlign: 'center', fontWeight: 600, color: '#6b7280', width: 40 }}>Txns</th>
                              </tr>
                            </thead>
                            <tbody>
                              {monthlyData.map((data, mi) => (
                                <tr key={data.month} style={{ background: mi % 2 ? 'transparent' : 'rgba(17,24,39,0.3)' }}>
                                  <td style={{ padding: 6, fontWeight: 600 }}>{data.month}</td>
                                  <td style={{ padding: 6, textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>
                                    {fmt(data.opening).replace('MYR', '')}
                                  </td>
                                  <td style={{ padding: 6, textAlign: 'right', fontFamily: 'monospace', color: '#34d399' }}>
                                    {data.credits > 0 ? fmt(data.credits).replace('MYR', '') : '-'}
                                  </td>
                                  <td style={{ padding: 6, textAlign: 'right', fontFamily: 'monospace', color: '#f87171' }}>
                                    {data.debits > 0 ? `(${fmt(data.debits).replace('MYR', '')})` : '-'}
                                  </td>
                                  <td style={{ padding: 6, textAlign: 'right', fontFamily: 'monospace', color: '#60a5fa', fontWeight: 600 }}>
                                    {fmt(data.closing).replace('MYR', '')}
                                  </td>
                                  <td style={{ padding: 6, textAlign: 'center', color: '#6b7280' }}>
                                    {data.txCount}
                                  </td>
                                </tr>
                              ))}
                              {/* Summary Row */}
                              <tr style={{ background: 'rgba(99,102,241,0.15)', fontWeight: 700 }}>
                                <td style={{ padding: 6 }}>TOTAL</td>
                                <td style={{ padding: 6, textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>
                                  {fmt(bankOpening).replace('MYR', '')}
                                </td>
                                <td style={{ padding: 6, textAlign: 'right', fontFamily: 'monospace', color: '#34d399' }}>
                                  {fmt(monthlyData.reduce((s, d) => s + d.credits, 0)).replace('MYR', '')}
                                </td>
                                <td style={{ padding: 6, textAlign: 'right', fontFamily: 'monospace', color: '#f87171' }}>
                                  ({fmt(monthlyData.reduce((s, d) => s + d.debits, 0)).replace('MYR', '')})
                                </td>
                                <td style={{ padding: 6, textAlign: 'right', fontFamily: 'monospace', color: '#60a5fa' }}>
                                  {fmt(calculatedClosing).replace('MYR', '')}
                                </td>
                                <td style={{ padding: 6, textAlign: 'center', color: '#6b7280' }}>
                                  {bankTxs.length}
                                </td>
                              </tr>
                              {/* Show reconciliation row if there's a difference */}
                              {hasDiff && (
                                <tr style={{ background: 'rgba(251,191,36,0.1)' }}>
                                  <td colSpan={4} style={{ padding: 6, fontSize: 9, color: '#fbbf24' }}>
                                    ⚠️ Bank Statement Closing (from subledger)
                                  </td>
                                  <td style={{ padding: 6, textAlign: 'right', fontFamily: 'monospace', color: '#fbbf24', fontWeight: 700 }}>
                                    {fmt(expectedClosing).replace('MYR', '')}
                                  </td>
                                  <td style={{ padding: 6, textAlign: 'center', fontSize: 8, color: '#f87171' }}>
                                    Diff: {fmt(expectedClosing - calculatedClosing).replace('MYR', '')}
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            )}
            
            {/* Transactions List */}
            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <button onClick={goBack} style={backBtnStyle}>← Upload</button>
                  <span style={{ fontWeight: 700, fontSize: 14 }}>Review Transactions ({txs.length})</span>
                </div>
                <button onClick={goNext} style={nextBtnStyle}>Next: Classify →</button>
              </div>
              <div style={{ padding: 12, maxHeight: 350, overflowY: 'auto' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '70px 60px 1fr 60px 80px 50px 50px 20px', gap: 4, padding: '6px 8px', background: 'rgba(99,102,241,0.1)', borderRadius: 4, fontSize: 9, fontWeight: 600, color: '#9ca3af', marginBottom: 4 }}>
                  <span>Date</span><span>Bank</span><span>Description</span><span>Ref</span><span style={{ textAlign: 'right' }}>Amount</span><span>Month</span><span>Class</span><span></span>
                </div>
                {txs.map((tx, i) => {
                  const code=bankClassFor(tx,i), locked=allocatedBank(i);
                  return (
                    <div key={i} style={{ display: 'grid', gridTemplateColumns: '70px 60px 1fr 60px 80px 50px 50px 20px', gap: 4, padding: '4px 8px', background: i % 2 ? 'transparent' : 'rgba(17,24,39,0.3)', borderRadius: 4, alignItems: 'center', fontSize: 10 }}>
                      <input type="date" readOnly={locked} value={tx.date} onChange={e => updateTx(i, 'date', e.target.value)} style={{ ...inputStyle, padding: '2px 4px', fontSize: 9 }} />
                      <span style={{ fontSize: 9, color: '#9ca3af' }}>{tx.bankAccount?.substring(0, 6)}</span>
                      <input readOnly={locked} value={tx.description} onChange={e => updateTx(i, 'description', e.target.value)} style={{ ...inputStyle, padding: '2px 4px', fontSize: 9 }} />
                      <span style={{ fontSize: 9, color: '#6b7280' }}>{tx.reference?.substring(0, 8)}</span>
                      <input type="number" readOnly={locked} value={tx.amount} onChange={e => updateTx(i, 'amount', e.target.value)} style={{ ...numInputStyle, padding: '2px 4px', fontSize: 9, color: tx.amount >= 0 ? '#34d399' : '#f87171' }} />
                      <span style={{ fontSize: 9, color: '#6b7280' }}>{tx.month}</span>
                      <span style={{ background: code === 'SUSPENSE' ? 'rgba(251,191,36,0.2)' : 'rgba(139,92,246,0.2)', color: code === 'SUSPENSE' ? '#fbbf24' : '#c4b5fd', padding: '1px 3px', borderRadius: 2, fontSize: 7, textAlign: 'center' }} title={locked?"Approved allocation: reverse it in Subledger to edit":"Bank classification"}>{locked?'Linked':code.substring(0, 5)}</span>
                      <button disabled={locked} onClick={() => rmTx(i)} style={{ width: 16, height: 16, background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 2, color: '#f87171', cursor: 'pointer', fontSize: 9 }}>×</button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Classification Review Tab */}
        {tab === 'classify' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <button onClick={goBack} style={backBtnStyle}>← Review</button>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span style={{ fontSize: 11, color: '#9ca3af' }}>Review auto-classifications and correct if needed</span>
                <button onClick={goNext} style={nextBtnStyle}>Next: Subledger →</button>
              </div>
            </div>
            
            {(receiptState.byIndex.size+supplierState.byIndex.size)>0 && <p role="status">Bank rows with an approved allocation are locked here. Reverse the allocation in Subledger to edit them.</p>}
            {/* Classification Summary */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 16 }}>
              {(() => {
                const summary = {};
                txs.forEach((tx,i) => {
                  const cls = bankClassFor(tx,i);
                  if (!summary[cls]) summary[cls] = { count: 0, total: 0 };
                  summary[cls].count++;
                  summary[cls].total += tx.amount;
                });
                
                const colors = {
                  SALES: '#34d399', PURCHASE: '#f87171', SALARY: '#fbbf24', RENT: '#a78bfa',
                  UTILITIES: '#60a5fa', BANK_CHARGES: '#f472b6', TRANSFER: '#94a3b8', SUSPENSE: '#fbbf24',
                  LOAN: '#c084fc', FIXED_ASSET: '#2dd4bf', INTEREST_INC: '#4ade80', INTEREST_EXP: '#fb7185',
                  // Payment classifications
                  PAY_SUPPLIER: '#f97316', PAY_CREDITOR: '#fb923c', LOAN_REPAY_ST: '#a855f7', LOAN_REPAY_LT: '#8b5cf6',
                  TAX_PAYMENT: '#ef4444', GST_SST: '#f43f5e',
                  // Receipt classifications  
                  RECEIPT_DEBTOR: '#22c55e', DEPOSIT_RECEIVED: '#14b8a6', LOAN_DRAWDOWN: '#06b6d4',
                  DUITNOW_OUT: '#64748b', DRAWINGS: '#ec4899', CAPITAL: '#10b981'
                };
                
                return Object.entries(summary).sort((a, b) => b[1].count - a[1].count).map(([cls, data]) => (
                  <div 
                    key={cls} 
                    onClick={() => setClassifyFilter(classifyFilter === cls ? 'ALL' : cls)}
                    style={{ 
                      background: classifyFilter === cls ? 'rgba(99,102,241,0.3)' : 'rgba(31,41,55,0.6)', 
                      borderRadius: 8, 
                      border: classifyFilter === cls ? '2px solid rgba(99,102,241,0.6)' : '1px solid rgba(75,85,99,0.3)', 
                      padding: 10,
                      cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <span style={{ fontSize: 10, fontWeight: 700, color: colors[cls] || '#9ca3af' }}>{cls}</span>
                      <span style={{ background: 'rgba(99,102,241,0.2)', color: '#a5b4fc', padding: '1px 6px', borderRadius: 8, fontSize: 9 }}>{data.count}</span>
                    </div>
                    <div style={{ fontFamily: 'monospace', fontSize: 11, fontWeight: 600, color: data.total >= 0 ? '#34d399' : '#f87171' }}>
                      {fmt(data.total)}
                    </div>
                  </div>
                ));
              })()}
            </div>
            
            {/* Classification Editor */}
            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <span style={{ fontWeight: 700, fontSize: 14 }}>🏷️ Transaction Classifications</span>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  {/* Search Input */}
                  <input 
                    type="text"
                    placeholder="🔍 Search description..."
                    value={classifySearch}
                    onChange={e => setClassifySearch(e.target.value)}
                    style={{ 
                      padding: '5px 10px', 
                      background: 'rgba(17,24,39,0.6)', 
                      border: '1px solid rgba(75,85,99,0.4)', 
                      borderRadius: 6, 
                      color: '#e5e7eb', 
                      fontSize: 10,
                      width: 150
                    }}
                  />
                  {/* Filter Dropdown */}
                  <select
                    value={classifyFilter}
                    onChange={e => setClassifyFilter(e.target.value)}
                    style={{ 
                      padding: '5px 10px', 
                      background: 'rgba(99,102,241,0.15)', 
                      border: '1px solid rgba(99,102,241,0.3)', 
                      borderRadius: 6, 
                      color: '#a5b4fc', 
                      fontSize: 10,
                      cursor: 'pointer'
                    }}
                  >
                    <option value="ALL">All Classifications</option>
                    <option value="SUSPENSE">⚠ Unclassified Only</option>
                    <optgroup label="📈 Revenue">
                      {FS_STRUCTURE.income.revenue.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </optgroup>
                    <optgroup label="📦 Cost of Sales">
                      {FS_STRUCTURE.income.cost_of_sales.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </optgroup>
                    <optgroup label="💼 Operating Expenses">
                      {FS_STRUCTURE.income.operating_expenses.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </optgroup>
                    <optgroup label="💰 Other Income">
                      {FS_STRUCTURE.income.other_income.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </optgroup>
                    <optgroup label="📉 Other Expenses">
                      {FS_STRUCTURE.income.other_expenses.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </optgroup>
                    <optgroup label="🏦 Finance Costs">
                      {FS_STRUCTURE.income.finance_costs.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </optgroup>
                    <optgroup label="📊 Balance Sheet">
                      <option value="FIXED_ASSET">Fixed Asset Purchase</option>
                      <option value="LOAN">Loan/Borrowing (Legacy)</option>
                      <option value="CAPITAL">Capital Injection</option>
                      <option value="DRAWINGS">Drawings</option>
                      <option value="GST_SST">GST/SST</option>
                    </optgroup>
                    <optgroup label="💳 Payments (Reduce Liabilities)">
                      <option value="PAY_SUPPLIER">Payment to Supplier (↓ AP)</option>
                      <option value="PAY_CREDITOR">Payment to Creditor (↓ Other Pay)</option>
                      <option value="LOAN_REPAY_ST">Loan Repayment - ST (↓ ST Borr)</option>
                      <option value="LOAN_REPAY_LT">Loan Repayment - LT (↓ LT Borr)</option>
                      <option value="TAX_PAYMENT">Tax Payment (↓ Tax Pay)</option>
                    </optgroup>
                    <optgroup label="💰 Receipts (Reduce Assets/Increase Liab)">
                      <option value="RECEIPT_DEBTOR">Receipt from Debtor (↓ AR)</option>
                      <option value="DEPOSIT_RECEIVED">Deposit Received (↑ Other Pay)</option>
                      <option value="LOAN_DRAWDOWN">Loan Drawdown (↑ Borrowings)</option>
                    </optgroup>
                    <optgroup label="🔄 Other">
                      <option value="TRANSFER">Transfer (Internal)</option>
                      <option value="DUITNOW_OUT">DuitNow</option>
                    </optgroup>
                  </select>
                  {/* Clear Filter Button */}
                  {(classifyFilter !== 'ALL' || classifySearch) && (
                    <button
                      onClick={() => { setClassifyFilter('ALL'); setClassifySearch(''); }}
                      style={{ 
                        padding: '5px 10px', 
                        background: 'rgba(239,68,68,0.15)', 
                        border: '1px solid rgba(239,68,68,0.3)', 
                        borderRadius: 6, 
                        color: '#fca5a5', 
                        fontSize: 10,
                        cursor: 'pointer'
                      }}
                    >✕ Clear</button>
                  )}
                  <span style={{ fontSize: 10, color: '#fbbf24', background: 'rgba(251,191,36,0.1)', padding: '4px 8px', borderRadius: 4 }}>
                    ⚠ {txs.filter((tx,i) => bankClassFor(tx,i) === 'SUSPENSE').length} unclassified
                  </span>
                </div>
              </div>
              
              {/* Bulk Action Bar */}
              <div style={{ padding: '10px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'rgba(99,102,241,0.05)', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input 
                    type="checkbox"
                    checked={(() => {
                      const filteredIndices = txs.map((tx, i) => ({ tx, i })).filter(({tx,i}) => {
                        if(allocatedBank(i))return false;
                        const currentCls=bankClassFor(tx,i);
                        const matchesFilter = classifyFilter === 'ALL' || currentCls === classifyFilter;
                        const matchesSearch = !classifySearch || tx.description.toLowerCase().includes(classifySearch.toLowerCase());
                        return matchesFilter && matchesSearch;
                      }).map(({ i }) => i);
                      return filteredIndices.length > 0 && filteredIndices.every(i => selectedTxIndices.has(i));
                    })()}
                    onChange={(e) => {
                      const filteredIndices = txs.map((tx, i) => ({ tx, i })).filter(({tx,i}) => {
                        if(allocatedBank(i))return false;
                        const currentCls=bankClassFor(tx,i);
                        const matchesFilter = classifyFilter === 'ALL' || currentCls === classifyFilter;
                        const matchesSearch = !classifySearch || tx.description.toLowerCase().includes(classifySearch.toLowerCase());
                        return matchesFilter && matchesSearch;
                      }).map(({ i }) => i);
                      
                      if (e.target.checked) {
                        setSelectedTxIndices(new Set([...selectedTxIndices, ...filteredIndices]));
                      } else {
                        const newSet = new Set(selectedTxIndices);
                        filteredIndices.forEach(i => newSet.delete(i));
                        setSelectedTxIndices(newSet);
                      }
                    }}
                    style={{ width: 16, height: 16, cursor: 'pointer' }}
                  />
                  <span style={{ fontSize: 11, color: '#a5b4fc', fontWeight: 600 }}>
                    {selectedTxIndices.size > 0 ? `${selectedTxIndices.size} selected` : 'Select All'}
                  </span>
                </div>
                
                {selectedTxIndices.size > 0 && (
                  <>
                    <div style={{ height: 20, width: 1, background: 'rgba(75,85,99,0.5)' }} />
                    <span style={{ fontSize: 10, color: '#9ca3af' }}>Bulk classify to:</span>
                    <select
                      value={bulkClassification}
                      onChange={e => setBulkClassification(e.target.value)}
                      style={{ 
                        padding: '5px 10px', 
                        background: 'rgba(52,211,153,0.15)', 
                        border: '1px solid rgba(52,211,153,0.3)', 
                        borderRadius: 6, 
                        color: '#34d399', 
                        fontSize: 10,
                        cursor: 'pointer',
                        minWidth: 150
                      }}
                    >
                      <option value="">-- Select Classification --</option>
                      <optgroup label="📈 Revenue">
                        {FS_STRUCTURE.income.revenue.map(item => (
                          <option key={item.id} value={item.id}>{item.label}</option>
                        ))}
                      </optgroup>
                      <optgroup label="📦 Cost of Sales">
                        {FS_STRUCTURE.income.cost_of_sales.map(item => (
                          <option key={item.id} value={item.id}>{item.label}</option>
                        ))}
                      </optgroup>
                      <optgroup label="💰 Other Income">
                        {FS_STRUCTURE.income.other_income.map(item => (
                          <option key={item.id} value={item.id}>{item.label}</option>
                        ))}
                      </optgroup>
                      <optgroup label="💼 Operating Expenses">
                        {FS_STRUCTURE.income.operating_expenses.map(item => (
                          <option key={item.id} value={item.id}>{item.label}</option>
                        ))}
                      </optgroup>
                      <optgroup label="📉 Other Expenses">
                        {FS_STRUCTURE.income.other_expenses.map(item => (
                          <option key={item.id} value={item.id}>{item.label}</option>
                        ))}
                      </optgroup>
                      <optgroup label="🏦 Finance Costs">
                        {FS_STRUCTURE.income.finance_costs.map(item => (
                          <option key={item.id} value={item.id}>{item.label}</option>
                        ))}
                      </optgroup>
                      <optgroup label="📊 Balance Sheet">
                        <option value="FIXED_ASSET">Fixed Asset Purchase</option>
                        <option value="LOAN">Loan/Borrowing (Legacy)</option>
                        <option value="CAPITAL">Capital Injection</option>
                        <option value="DRAWINGS">Drawings</option>
                      </optgroup>
                      <optgroup label="💳 Payments (↓ Liabilities)">
                        <option value="PAY_SUPPLIER">Payment to Supplier (↓ AP)</option>
                        <option value="PAY_CREDITOR">Payment to Creditor (↓ Other Pay)</option>
                        <option value="LOAN_REPAY_ST">Loan Repayment - ST</option>
                        <option value="LOAN_REPAY_LT">Loan Repayment - LT</option>
                        <option value="TAX_PAYMENT">Tax Payment</option>
                        <option value="GST_SST">GST/SST Payment</option>
                      </optgroup>
                      <optgroup label="💰 Receipts">
                        <option value="RECEIPT_DEBTOR">Receipt from Debtor (↓ AR)</option>
                        <option value="DEPOSIT_RECEIVED">Deposit Received</option>
                        <option value="LOAN_DRAWDOWN">Loan Drawdown</option>
                      </optgroup>
                      <optgroup label="🔄 Others">
                        <option value="TRANSFER">Transfer (Internal)</option>
                        <option value="DUITNOW_OUT">DuitNow</option>
                        <option value="SUSPENSE">Suspense</option>
                      </optgroup>
                    </select>
                    <button
                      onClick={() => {
                        if (!bulkClassification) return;
                        setTxs(prev => prev.map((tx, i) => 
                          selectedTxIndices.has(i) && !allocatedBank(i) ? { ...tx, classification: bulkClassification } : tx
                        ));
                        setSelectedTxIndices(new Set());
                        setBulkClassification('');
                      }}
                      disabled={!bulkClassification}
                      style={{ 
                        padding: '6px 14px', 
                        background: bulkClassification ? 'linear-gradient(135deg, #10b981, #059669)' : 'rgba(75,85,99,0.3)', 
                        border: 'none', 
                        borderRadius: 6, 
                        color: '#fff', 
                        fontSize: 10,
                        fontWeight: 600,
                        cursor: bulkClassification ? 'pointer' : 'not-allowed'
                      }}
                    >
                      ✓ Apply to {selectedTxIndices.size} items
                    </button>
                    <button
                      onClick={() => {
                        setTxs(prev => prev.filter((_, i) => !selectedTxIndices.has(i)));
                        setSelectedTxIndices(new Set());
                      }}
                      style={{ 
                        padding: '6px 14px', 
                        background: 'rgba(239,68,68,0.2)', 
                        border: '1px solid rgba(239,68,68,0.3)', 
                        borderRadius: 6, 
                        color: '#f87171', 
                        fontSize: 10,
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      🗑️ Delete Selected
                    </button>
                    <button
                      onClick={() => setSelectedTxIndices(new Set())}
                      style={{ 
                        padding: '6px 10px', 
                        background: 'transparent', 
                        border: '1px solid rgba(75,85,99,0.3)', 
                        borderRadius: 6, 
                        color: '#9ca3af', 
                        fontSize: 10,
                        cursor: 'pointer'
                      }}
                    >
                      Clear Selection
                    </button>
                  </>
                )}
              </div>
              
              <div style={{ padding: 12, maxHeight: 400, overflowY: 'auto' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '30px 70px 1fr 100px 120px 30px', gap: 4, padding: '6px 8px', background: 'rgba(99,102,241,0.1)', borderRadius: 4, fontSize: 9, fontWeight: 600, color: '#9ca3af', marginBottom: 4 }}>
                  <span></span><span>Date</span><span>Description</span><span style={{ textAlign: 'right' }}>Amount</span><span>Classification</span><span></span>
                </div>
                {(() => {
                  // Apply filters
                  const filteredTxs = txs.map((tx, i) => ({ ...tx, originalIndex: i })).filter(tx => {
                    const currentCls = bankClassFor(tx,tx.originalIndex);
                    const matchesFilter = classifyFilter === 'ALL' || currentCls === classifyFilter;
                    const matchesSearch = !classifySearch || tx.description.toLowerCase().includes(classifySearch.toLowerCase());
                    return matchesFilter && matchesSearch;
                  });

                  if (filteredTxs.length === 0) {
                    return (
                      <div style={{ padding: 20, textAlign: 'center', color: '#9ca3af', fontSize: 12 }}>
                        No transactions match the current filter.
                      </div>
                    );
                  }

                  return filteredTxs.map((tx, displayIndex) => {
                    const i = tx.originalIndex;
                    const currentCls=bankClassFor(tx,i),locked=allocatedBank(i);
                    const isSelected = selectedTxIndices.has(i);
                    
                    return (
                      <div key={i} style={{ display: 'grid', gridTemplateColumns: '30px 70px 1fr 100px 120px 30px', gap: 4, padding: '6px 8px', background: isSelected ? 'rgba(99,102,241,0.2)' : (displayIndex % 2 ? 'transparent' : 'rgba(17,24,39,0.3)'), borderRadius: 4, alignItems: 'center', fontSize: 10, borderLeft: currentCls === 'SUSPENSE' ? '3px solid #fbbf24' : (isSelected ? '3px solid #6366f1' : '3px solid transparent') }}>
                        <input
                          type="checkbox"
                          checked={isSelected&&!locked}
                          disabled={locked}
                          onChange={(e) => {
                            const newSet = new Set(selectedTxIndices);
                            if (e.target.checked) {
                              newSet.add(i);
                            } else {
                              newSet.delete(i);
                            }
                            setSelectedTxIndices(newSet);
                          }}
                          style={{ width: 14, height: 14, cursor: 'pointer' }}
                        />
                        <span style={{ color: '#9ca3af' }}>{tx.date}</span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={tx.description}>{tx.description}</span>
                        <input 
                          type="number" 
                          value={tx.amount} readOnly={locked}
                          onChange={e => updateTx(i, 'amount', e.target.value)}
                          style={{ 
                            ...numInputStyle, 
                            padding: '3px 6px', 
                            fontSize: 10, 
                            textAlign: 'right',
                            color: tx.amount >= 0 ? '#34d399' : '#f87171',
                            background: 'rgba(17,24,39,0.5)'
                          }} 
                        />
                        <select 
                          value={currentCls} disabled={locked} title={locked?'Approved allocation: reverse it in Subledger to edit':undefined}
                          onChange={e => updateTx(i, 'classification', e.target.value)}
                          style={{ 
                            background: currentCls === 'SUSPENSE' ? 'rgba(251,191,36,0.2)' : 'rgba(99,102,241,0.1)', 
                            border: '1px solid rgba(75,85,99,0.3)', borderRadius: 4, padding: '3px 6px', 
                            color: currentCls === 'SUSPENSE' ? '#fbbf24' : '#e5e7eb', fontSize: 9, cursor: 'pointer'
                          }}
                        >
                          {Object.keys(FSEngine.rules).map(code => <option key={code} value={code}>{choiceText(code)}</option>)}
                          <option value="SUSPENSE">Review: unclassified</option>
                        </select>
                        <button 
                          disabled={locked} onClick={() => setTxs(prev => prev.filter((_, j) => j !== i))}
                          style={{ width: 20, height: 20, background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 3, color: '#f87171', cursor: 'pointer', fontSize: 10 }}
                          title="Delete transaction"
                        >×</button>
                      </div>
                    );
                  });
                })()}
              </div>
              {/* Filter status bar */}
              {(classifyFilter !== 'ALL' || classifySearch) && (
                <div style={{ padding: '8px 16px', borderTop: '1px solid rgba(75,85,99,0.2)', background: 'rgba(99,102,241,0.1)', fontSize: 10, color: '#a5b4fc' }}>
                  Showing {txs.filter((tx,i) => {
                    const currentCls=bankClassFor(tx,i);
                    const matchesFilter = classifyFilter === 'ALL' || currentCls === classifyFilter;
                    const matchesSearch = !classifySearch || tx.description.toLowerCase().includes(classifySearch.toLowerCase());
                    return matchesFilter && matchesSearch;
                  }).length} of {txs.length} transactions
                  {classifyFilter !== 'ALL' && <span> • Filter: <strong>{classifyFilter}</strong></span>}
                  {classifySearch && <span> • Search: <strong>"{classifySearch}"</strong></span>}
                </div>
              )}
            </div>
            
            {/* Tip */}
            <div style={{ marginTop: 16, padding: 12, background: 'rgba(99,102,241,0.1)', borderRadius: 8, border: '1px solid rgba(99,102,241,0.2)' }}>
              <div style={{ fontSize: 11, color: '#a5b4fc' }}>
                💡 <strong>Tip:</strong> Click on a category card above to filter by that classification. Use the search box to find specific transactions.
                Review transactions marked as SUSPENSE (yellow) and assign the correct classification. 
                You can also <strong>edit amounts</strong> if the sign is wrong (positive = credit/inflow, negative = debit/outflow).
              </div>
            </div>
          </div>
        )}


        {/* Cash Voucher Tab */}
        {tab === 'cashvoucher' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <button onClick={goBack} style={backBtnStyle}>← Classify</button>
              <button onClick={goNext} style={nextBtnStyle}>Subledger →</button>
            </div>
            
            {/* Summary Cards */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 16 }}>
              <div style={{ background: 'rgba(52,211,153,0.1)', border: '1px solid rgba(52,211,153,0.3)', borderRadius: 8, padding: 12, textAlign: 'center' }}>
                <div style={{ fontSize: 10, color: '#34d399', marginBottom: 4 }}>Voucher In (including pending)</div>
                <div style={{ fontSize: 18, fontWeight: 700, color: '#34d399' }}>{fmt(cashTxs.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0))}</div>
              </div>
              <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 8, padding: 12, textAlign: 'center' }}>
                <div style={{ fontSize: 10, color: '#f87171', marginBottom: 4 }}>Voucher Out (including pending)</div>
                <div style={{ fontSize: 18, fontWeight: 700, color: '#f87171' }}>{fmt(Math.abs(cashTxs.filter(t => t.amount < 0).reduce((s, t) => s + t.amount, 0)))}</div>
              </div>
              <div style={{ background: 'rgba(99,102,241,0.1)', border: '1px solid rgba(99,102,241,0.3)', borderRadius: 8, padding: 12, textAlign: 'center' }}>
                <div style={{ fontSize: 10, color: '#a5b4fc', marginBottom: 4 }}>Net Entered Vouchers</div>
                <div style={{ fontSize: 18, fontWeight: 700, color: '#a5b4fc' }}>{fmt(cashTxs.reduce((s, t) => s + t.amount, 0))}</div>
              </div>
            </div>
            
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 16 }}>
              {/* Add Cash Voucher Form */}
              <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 12, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'linear-gradient(135deg, rgba(251,191,36,0.1), rgba(245,158,11,0.1))' }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>➕ Add Cash Voucher</div>
                </div>
                <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div>
                    <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Date</label>
                    <input type="date" value={cvForm.date} onChange={e => setCvForm(p => ({...p, date: e.target.value}))} style={{ width: '100%', padding: '8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 6, color: '#e5e7eb', fontSize: 12, boxSizing: 'border-box' }} />
                  </div>
                  <div>
                    <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Type</label>
                    <select value={cvForm.type} onChange={e => setCvForm(p => ({...p, type: e.target.value}))} style={{ width: '100%', padding: '8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 6, color: '#e5e7eb', fontSize: 12 }}>
                      <option value="in">💰 Cash Received</option>
                      <option value="out">💸 Cash Paid</option>
                      <option value="bank_to_cash">🏦→💵 Bank to Cash</option>
                      <option value="cash_to_bank">💵→🏦 Cash to Bank</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Description</label>
                    <input type="text" value={cvForm.description} onChange={e => setCvForm(p => ({...p, description: e.target.value}))} placeholder="e.g. Office supplies" style={{ width: '100%', padding: '8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 6, color: '#e5e7eb', fontSize: 12, boxSizing: 'border-box' }} />
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <div>
                      <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Reference</label>
                      <input type="text" value={cvForm.reference} onChange={e => setCvForm(p => ({...p, reference: e.target.value}))} style={{ width: '100%', padding: '8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 6, color: '#e5e7eb', fontSize: 12, boxSizing: 'border-box' }} />
                    </div>
                    <div>
                      <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Amount (RM)</label>
                      <input type="number" value={cvForm.amount} onChange={e => setCvForm(p => ({...p, amount: e.target.value}))} placeholder="0.00" step="0.01" style={{ width: '100%', padding: '8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 6, color: '#e5e7eb', fontSize: 12, textAlign: 'right', boxSizing: 'border-box' }} />
                    </div>
                  </div>
                  {cvForm.type.includes('bank') && <label style={{ fontSize: 10 }}>
                    Transfer bank
                    <select aria-label="New transfer bank" value={cvForm.transferBankId || ''} onChange={e => setCvForm(p => ({ ...p, transferBankId: e.target.value }))} style={{ ...inputStyle, width: '100%' }}>
                      <option value="">Choose exact bank account</option>
                      {banks.map(bank => <option key={bank.id} value={bank.id}>{bank.name}{bank.accNo ? ` (…${String(bank.accNo).slice(-4)})` : ''}</option>)}
                    </select>
                    <span style={{ color: '#fbbf24' }}>After adding, confirm the matching line from the imported bank statement.</span>
                  </label>}
                  {!cvForm.type.includes('bank') && (
                    <div>
                      <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Classification</label>
                      <select value={cvForm.classification} onChange={e => setCvForm(p => ({...p, classification: e.target.value}))} style={{ width: '100%', padding: '8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 6, color: '#e5e7eb', fontSize: 11 }}>
                        <option value="">-- Select --</option>
                        <option value="SALES">Sales Revenue</option>
                        <option value="OTHER_INCOME">Other Income</option>
                        <option value="PURCHASE">Purchases / COGS</option>
                        <option value="OFFICE_SUPPLIES">Office Supplies</option>
                        <option value="TRAVEL">Travel</option>
                        <option value="ENTERTAINMENT">Entertainment</option>
                        <option value="UTILITIES">Utilities</option>
                        <option value="MISCELLANEOUS">Misc Expense</option>
                        <option value="DRAWINGS">Drawings</option>
                        <option value="SUSPENSE">Suspense</option>
                      </select>
                    </div>
                  )}
                  
                  {/* Suggested Double Entry Preview */}
                  {(() => {
                    const je = suggestJEForCashVoucher();
                    if (!je) return null;
                    return (
                      <div style={{ marginTop: 8, padding: 8, background: 'rgba(99,102,241,0.1)', border: '1px solid rgba(99,102,241,0.2)', borderRadius: 6 }}>
                        <div style={{ fontSize: 9, color: '#a5b4fc', fontWeight: 600, marginBottom: 6 }}>📋 Suggested Double Entry:</div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 4, fontSize: 10 }}>
                          <span>Dr: {je.drAcc}</span>
                          <span style={{ fontFamily: 'monospace', color: '#34d399' }}>{fmt(je.amt)}</span>
                          <span style={{ paddingLeft: 12 }}>Cr: {je.crAcc}</span>
                          <span style={{ fontFamily: 'monospace', color: '#f87171' }}>{fmt(je.amt)}</span>
                        </div>
                      </div>
                    );
                  })()}
                  
                  <button onClick={addCashVoucher} style={{ width: '100%', padding: '10px', background: 'linear-gradient(135deg, #fbbf24, #f59e0b)', border: 'none', borderRadius: 6, color: '#1f2937', fontSize: 12, fontWeight: 700, cursor: 'pointer', marginTop: 8 }}>
                    + Add Cash Voucher
                  </button>
                </div>
              </div>
              
              {/* Cash Vouchers List */}
              <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 12, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <span style={{ fontWeight: 700, fontSize: 14 }}>💵 Cash Vouchers</span>
                    <span style={{ marginLeft: 8, background: 'rgba(251,191,36,0.2)', color: '#fbbf24', padding: '2px 8px', borderRadius: 8, fontSize: 10 }}>{cashTxs.length}</span>
                  </div>
                </div>
                <div style={{ maxHeight: 400, overflowY: 'auto' }}>
                  {cashTxs.length > 0 ? (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                      <thead>
                        <tr style={{ background: 'rgba(99,102,241,0.1)' }}>
                          <th style={{ padding: 8, textAlign: 'left', borderBottom: '1px solid rgba(75,85,99,0.3)' }}>Date</th>
                          <th style={{ padding: 8, textAlign: 'left', borderBottom: '1px solid rgba(75,85,99,0.3)' }}>Ref</th>
                          <th style={{ padding: 8, textAlign: 'left', borderBottom: '1px solid rgba(75,85,99,0.3)' }}>Description</th>
                          <th style={{ padding: 8, textAlign: 'left', borderBottom: '1px solid rgba(75,85,99,0.3)' }}>Class</th>
                          <th style={{ padding: 8, textAlign: 'right', borderBottom: '1px solid rgba(75,85,99,0.3)' }}>In</th>
                          <th style={{ padding: 8, textAlign: 'right', borderBottom: '1px solid rgba(75,85,99,0.3)' }}>Out</th>
                          <th style={{ padding: 8, borderBottom: '1px solid rgba(75,85,99,0.3)' }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {cashTxs.map((tx, i) => (
                          <tr key={i} style={{ borderBottom: '1px solid rgba(75,85,99,0.2)' }}>
                            <td style={{ padding: 8 }}>{tx.date}</td>
                            <td style={{ padding: 8, color: '#a5b4fc' }}>{tx.reference}</td>
                            <td style={{ padding: 8 }}>{tx.description}{cashVoucherIsTransfer(tx) && voucherMatchFields(tx, i)}</td>
                            <td style={{ padding: 8 }}>
                              <select disabled={Boolean(tx.transferDirection)} value={tx.classification || ''} onChange={e => updateCashVoucher(i, { classification: e.target.value })} style={{ padding: '4px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 4, color: '#e5e7eb', fontSize: 10 }}>
                                <option value="">--</option>
                                <option value="SALES">Sales</option>
                                <option value="OTHER_INCOME">Other Income</option>
                                <option value="PURCHASE">Purchases</option>
                                <option value="OFFICE_SUPPLIES">Office Supplies</option>
                                <option value="TRAVEL">Travel</option>
                                <option value="UTILITIES">Utilities</option>
                                <option value="MISCELLANEOUS">Misc Expense</option>
                                <option value="DRAWINGS">Drawings</option>
                                <option value="CASH_TRANSFER">Transfer</option>
                                <option value="SUSPENSE">Suspense</option>
                              </select>
                            </td>
                            <td style={{ padding: 8, textAlign: 'right', color: '#34d399', fontFamily: 'monospace' }}>{tx.amount > 0 ? fmt(tx.amount) : '-'}</td>
                            <td style={{ padding: 8, textAlign: 'right', color: '#f87171', fontFamily: 'monospace' }}>{tx.amount < 0 ? fmt(Math.abs(tx.amount)) : '-'}</td>
                            <td style={{ padding: 8 }}>
                              <button onClick={() => setCashTxs(prev => prev.filter((_, j) => j !== i))} style={{ padding: '2px 6px', background: 'rgba(239,68,68,0.15)', border: 'none', borderRadius: 4, color: '#fca5a5', fontSize: 10, cursor: 'pointer' }}>×</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr style={{ background: 'rgba(99,102,241,0.1)', fontWeight: 600 }}>
                          <td colSpan={4} style={{ padding: 8 }}>TOTAL</td>
                          <td style={{ padding: 8, textAlign: 'right', color: '#34d399' }}>{fmt(cashTxs.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0))}</td>
                          <td style={{ padding: 8, textAlign: 'right', color: '#f87171' }}>{fmt(Math.abs(cashTxs.filter(t => t.amount < 0).reduce((s, t) => s + t.amount, 0)))}</td>
                          <td></td>
                        </tr>
                      </tfoot>
                    </table>
                  ) : (
                    <div style={{ padding: 40, textAlign: 'center', color: '#6b7280' }}>
                      <div style={{ fontSize: 32, marginBottom: 8 }}>💵</div>
                      <div style={{ fontSize: 12 }}>No cash vouchers yet</div>
                      <div style={{ fontSize: 10 }}>Add petty cash transactions</div>
                    </div>
                  )}
                </div>
              </div>
            </div>
            
            {/* Info Box */}
            <div style={{ marginTop: 16, padding: 12, background: 'rgba(251,191,36,0.1)', border: '1px solid rgba(251,191,36,0.3)', borderRadius: 8, fontSize: 11, color: '#fbbf24' }}>
              <strong>💡 Cash Vouchers</strong> record petty-cash income and payments. For bank transfers, import the statement line, classify it as Cash Transfer (Bank↔Cash), and explicitly match it to the voucher. It posts one journal, not two.
            </div>
          </div>
        )}


        {/* Subledger Tab */}
        {tab === 'subledger' && (
          <div className="ac-ledgers">
            <style>{`
              .ac-ledgers {font-size:13px;line-height:1.5}
              .ac-ledgers button {cursor:pointer}
              .ac-ledgers .ac-switch {display:flex;gap:6px;flex-wrap:wrap;margin:12px 0 18px}
              .ac-switch button,.ac-ledgers .ac-link {padding:8px 12px;border:1px solid #414957;border-radius:7px;color:#dce1e9;background:#1c2330;font:inherit}
              .ac-switch button[aria-pressed=true] {background:#f9e0d3;color:#682b12;border-color:#efa783;font-weight:700}
              .ac-ledgers .ac-link {color:#ffc29d;padding:4px 9px}
              .ac-ledgers,.ac-panel,.ac-panel-frame {min-width:0;max-width:100%}
              .ac-ledgers .ac-panel {margin:14px 0 20px}
              .ac-panel .ac-panel-frame {background:#171e29!important;border:1px solid #374253!important;border-radius:10px!important}
              .ac-panel .ac-panel-frame>header {display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:14px 16px!important;border-bottom:1px solid #374253!important}
              .ac-panel header h3 {margin:0;font-size:16px;font-weight:650}
              .ac-panel header small {color:#b7c2d2;font-size:12px;font-weight:500}
              .ac-panel header button {background:#f9e0d3!important;color:#682b12!important;border-radius:6px!important;font-size:13px!important;font-weight:650;padding:7px 12px!important}
              .ac-panel .ac-table-wrap {overflow:auto!important;max-height:clamp(250px,65vh,700px)!important;padding:0 0 8px!important;scroll-padding-top:54px}
              .ac-panel .ac-table-wrap:focus-visible {outline:2px solid #efa783;outline-offset:-2px}
              .ac-panel .ac-table-wrap>div:first-child:not(.ac-head):not(.ac-row) {color:#b7c2d2!important;font-size:13px!important}
              .ac-panel .ac-head,.ac-panel .ac-row,.ac-panel .ac-total {box-sizing:border-box;width:100%;min-width:var(--ledger-width);gap:10px!important;padding:9px 14px!important;margin:0!important;border-radius:0!important;font-size:13px!important;align-items:center}
              .ac-panel .ac-head {position:sticky;top:0;z-index:1;color:#dbe3ef!important;background:#293546!important;border-bottom:1px solid #465367;min-height:42px;font-weight:650!important}
              .ac-panel .ac-row {background:#171e29!important;border-bottom:1px solid #303c4d!important;color:#e7edf6;min-height:47px}
              .ac-panel .ac-row:nth-child(even) {background:#1e2735!important}
              .ac-panel .ac-row:focus-within {background:#263346!important}
              .ac-panel .ac-total {background:#293546!important;color:#f0f4fa;min-height:42px;border-top:1px solid #465367}
              .ac-panel .ac-head>*,.ac-panel .ac-row>*,.ac-panel .ac-total>* {min-width:0;overflow-wrap:anywhere}
              .ac-panel[data-numbers="5-10"] :is(.ac-head,.ac-row,.ac-total)>:nth-child(n+5):nth-child(-n+10),
              .ac-panel[data-numbers="4-6"] :is(.ac-head,.ac-row,.ac-total)>:nth-child(n+4):nth-child(-n+6),
              .ac-panel[data-numbers="3-5"] :is(.ac-head,.ac-row,.ac-total)>:nth-child(n+3):nth-child(-n+5),
              .ac-panel[data-numbers="3-3"] :is(.ac-head,.ac-row,.ac-total)>:nth-child(n+3):nth-child(-n+3),
              .ac-panel[data-numbers="2-4"] :is(.ac-head,.ac-row,.ac-total)>:nth-child(n+2):nth-child(-n+4) {text-align:right;font-variant-numeric:tabular-nums}
              .ac-panel :is(.ac-row,.ac-total) span[style*="monospace"] {font-variant-numeric:tabular-nums}
              .ac-panel input:not([type=checkbox]),.ac-panel select {min-width:0;width:100%;padding:7px 8px!important;box-sizing:border-box;font:inherit;font-size:13px!important}
              .ac-panel .ac-row>span {font-size:13px!important}
              .ac-panel .ac-row>button {min-height:28px;min-width:28px;display:grid;place-items:center;padding:0;font-size:15px!important}
              .ac-panel .ac-detail {grid-column:1/-1;color:#cbd5e1;font-size:12px}
              .ac-panel .ac-detail summary {cursor:pointer;width:fit-content}
              .ac-panel .ac-detail>div {display:grid;grid-template-columns:repeat(2,minmax(130px,155px)) minmax(185px,260px);gap:10px;margin-top:8px}
              .ac-panel .ac-adjustment {color:#fcd58a!important;background:#29281f!important}
              .ac-ledgers .ac-recon {overflow:auto;max-height:65vh;scroll-padding-top:48px;border:1px solid #374253;border-radius:9px}
              .ac-ledgers table {min-width:700px}
              .ac-ledgers td,.ac-ledgers th {padding:10px 14px!important;font-size:13px;font-variant-numeric:tabular-nums}
              .ac-ledgers thead th {position:sticky;top:0;background:#293546;color:#dbe3ef;z-index:1}
              .ac-ledgers tbody tr:nth-child(even) {background:#1e2735}
              .ac-panel input:invalid {outline:2px solid #f59e0b}
              .ac-ledgers label {display:grid;gap:5px;min-width:0}
              .ac-ledgers label>* {width:100%;box-sizing:border-box}
              .ac-ledgers .ac-note {padding:12px 16px;border-left:3px solid #e85525;background:#222b38;color:#e6eaf0;margin-bottom:12px}
            `}</style>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,flexWrap:'wrap'}}>
              <button onClick={goBack} style={backBtnStyle}>← Cash</button>
              <strong style={{fontSize:19}}>Subledger</strong>
              <button onClick={goNext} style={nextBtnStyle}>Opening balances →</button>
            </div>
            <nav aria-label="Registers" className="ac-switch">{registerNames.map(name=>
              <button key={name} aria-pressed={register===name} onClick={()=>setRegister(name)}>{name}</button>)}</nav>
            {register==='Overview' && <OfflineMonthlyClose key={workspaceId} months={reportingPeriodMonths(bankReportingPeriod)}
              period={bankReportingPeriod} ar={rawTradeReceivables} ap={rawTradePayables} arState={receiptState} apState={supplierState}
              txs={txs} result={reportsCurrent?res:null} issues={[...customerCollectionIssues,...supplierPaymentIssues]} ready={reportReady}
              banks={banks} bankStatements={bankStatements} archives={offlineCloseArchives}
              onArchive={archive=>setOfflineCloseArchives(log=>[...log,archive])} />}
            {register==='Overview' && <div className="ac-note">Choose a register to update its supporting records. Then go to Opening balances and generate the statements to compare each schedule with the ledger.</div>}
            {register==='Loans' && <div className="ac-note">Enter one row per loan. Use principal only for drawdowns and repayments. Record interest separately. These schedules check the ledger and do not create additional payments.</div>}
            {register==='Inventory' && <div className="ac-note">Enter the physical count at year end and cost per unit. A confirmed zero count is valid.</div>}
            {[...stockErrors.map(x=>'Inventory · '+x),...paymentErrors].filter(x=>register==='Overview'||x.startsWith(register)).map((x,i)=><p role="alert" key={i} style={{color:'#fdba74'}}>{x}</p>)}
            {['Customers','Suppliers'].includes(register) && (() => {
              const ar=register==='Customers';
              const {open,credits}=openBalances(ar?tradeReceivables:tradePayables);
              const net=moneyRound(open-credits);
              const gl=reportsCurrent?(res.tb.find(r=>r.acc===(ar?'trade_receivables':'trade_payables'))?.cl||0)*(ar?1:-1):null;
              return <div className="ac-note">Open items <b>{fmt(open)}</b> − credits <b>{fmt(credits)}</b> = net <b>{fmt(net)}</b>
                {gl!==null && <> · GL {fmt(gl)} · Difference {fmt(moneyRound(gl-net))}</>}
                {credits>0 && <div>Review credits separately. Ageing shows positive open items only.</div>}
                {!ar && <div>Use schedule only for opening bills. Select an expense account for new credit purchases. Use the bank payment queue, not a second manual Paid entry.</div>}
              </div>;
            })()}
            {register==='Adjustments' && <>
            <section style={{ padding: 12, border: '1px solid #374151', borderRadius: 8 }}>
              <h3>Non-cash adjustments</h3>
              <div className="ac-note">Use this for accruals, prepayments, deferrals and corrections. For an unpaid expense, debit the expense and credit other payables. Update the matching supporting schedule too. Use Banks or Cash for payments. Do not repeat invoices or automatic depreciation here.</div>
              <p>{bankReportingPeriod ? bankReportingPeriod.start+' to '+bankReportingPeriod.end : 'Set the reporting period in Setup.'} · Entries post when you generate statements.</p>
              <form style={{ display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,230px),1fr))',gap:12 }} onSubmit={e => {
                e.preventDefault();
                const candidate = [...manualJournals, journalForm];
                const result = documentPostings({ journals: candidate, period: bankReportingPeriod, invoiceAccounts, journalAccounts: new Set(Object.keys(journalAccounts)) });
                if (result.issues.length) { alert(result.issues.join('\n')); return; }
                setManualJournals(candidate);
                setJournalForm({ date: '', ref: '', desc: '', amount: '', debit: '', credit: '' });
              }}>
                <label>Posting date<input required aria-label="Journal date" type="date" min={bankReportingPeriod?.start} max={bankReportingPeriod?.end} style={inputStyle} value={journalForm.date} onChange={e => setJournalForm({ ...journalForm, date: e.target.value })} /></label>
                {['ref','desc','amount'].map(field => <label key={field}>{{ref:'Reference',desc:'Description',amount:'Amount (RM)'}[field]}<input min={field==='amount'?0.01:undefined} required aria-label={'Journal ' + field} placeholder={{ref:'Reference',desc:'Description',amount:'Amount (RM)'}[field]} type={field === 'amount' ? 'number' : 'text'} step={field === 'amount' ? '0.01' : undefined} style={inputStyle} value={journalForm[field]} onChange={e => setJournalForm({ ...journalForm, [field]: e.target.value })} /></label>)}
                {['debit','credit'].map(side => <label key={side}>{side==='debit'?'Debit':'Credit'}<select required aria-label={'Journal ' + side} style={inputStyle} value={journalForm[side]} onChange={e => setJournalForm({ ...journalForm, [side]: e.target.value })}><option value="">{side === 'debit' ? 'Debit account' : 'Credit account'}</option>{Object.entries(journalAccounts).map(([code,label]) => <option key={code} value={code}>{label}</option>)}</select></label>)}
                <div style={{gridColumn:'1/-1'}}>Dr {journalAccounts[journalForm.debit]||'—'} · Cr {journalAccounts[journalForm.credit]||'—'} · <b>{fmt(Number(journalForm.amount)||0)}</b></div>
                <button type="submit" style={nextBtnStyle}>Add adjustment</button>
              </form>
              <h4>Adjustments ({manualJournals.length})</h4>
              {manualJournals.map((row,i)=><div key={i} style={{borderTop:'1px solid #475569',padding:'12px 0'}}>
                <b>{row.date} · {row.ref} · {fmt(Number(row.amount))}</b> — {row.desc}
                <p>Dr {journalAccounts[row.debit]||row.debit} · Cr {journalAccounts[row.credit]||row.credit}</p>
                <button className="ac-link" onClick={()=>{
                  if(Object.values(journalForm).some(Boolean)&&!confirm('Replace the unfinished form with a reversal?'))return;
                  setJournalForm({date:'',ref:'REV-'+row.ref,desc:'Reversal of '+row.ref,amount:row.amount,debit:row.credit,credit:row.debit});
                  document.querySelector('.ac-ledgers input[type=date]')?.focus();
                }}>Prepare reversal</button>{' '}
                <button className="ac-link" onClick={()=>{if(confirm('Remove this entry from the working session? Regenerate statements afterwards.'))setManualJournals(rows=>rows.filter((_,n)=>n!==i))}}>Remove</button>
              </div>)}
            </section> </>}

            {register==='Overview' && <>

              <div style={{ display: 'flex', flexWrap:'wrap', marginBottom:12, gap: 8, alignItems: 'center' }}>
                <button onClick={() => exportAllSubledgersExcel()} style={{ padding: '6px 12px', background: 'linear-gradient(135deg, #059669, #10b981)', border: 'none', borderRadius: 6, color: '#fff', fontSize: 11, cursor: 'pointer', fontWeight: 600 }}>
                  📥 Export All (Excel)
                </button>
                <button onClick={exportAllSubledgersCSV} style={{ padding: '6px 12px', background: 'rgba(5,150,105,0.3)', border: '1px solid rgba(16,185,129,0.5)', borderRadius: 6, color: '#34d399', fontSize: 11, cursor: 'pointer', fontWeight: 600 }}>
                  📥 Export All (CSV)
                </button>
                <button onClick={() => exportChartOfAccounts('xlsx')} style={{ padding: '6px 12px', background: 'linear-gradient(135deg, #0891b2, #06b6d4)', border: 'none', borderRadius: 6, color: '#fff', fontSize: 11, cursor: 'pointer', fontWeight: 600 }}>
                  📋 Export COA
                </button>

              </div>

            {/* Reconciliation Summary */}
            <section aria-label="Subledger roll-forward" style={{ marginTop:16, padding:16, border:'1px solid #4b5563',borderRadius:10 }}>
              <div style={{fontWeight:700,marginBottom:8}}>Reconciliation · select an account to open its register</div>
              {!reportsCurrent ? <p style={{fontSize:11}}>Generate or regenerate statements to compare schedules with the posted closing trial balance.</p> :
                <div className="ac-recon" tabIndex={0} role="region" aria-label="General ledger comparison"><table style={{width:'100%',borderCollapse:'collapse',fontSize:11}}>
                  <thead><tr>{['Account','GL opening','GL net movement','GL closing','Schedule closing','Difference'].map(x=><th key={x} style={{padding:6,textAlign:x==='Account'?'left':'right'}}>{x}</th>)}</tr></thead>
                  <tbody>{(res.controlChecks || []).map(({label,accounts,expected,sign})=>{
                    const hit=res.tb.filter(row=>accounts.includes(row.acc));
                    const opening=moneyRound(sign*hit.reduce((total,row)=>total+row.op,0));
                    const closing=moneyRound(sign*hit.reduce((total,row)=>total+row.cl,0));
                    const diff=moneyRound(closing-expected);
                    return <tr key={label} style={{borderTop:'1px solid #374151'}}>
                      <th style={{padding:6,textAlign:'left'}}><button className="ac-link" onClick={()=>setRegister(registerFor(label))}>{label}</button></th>
                      {[opening,moneyRound(closing-opening),closing,expected,diff].map((v,i)=><td key={i} style={{padding:6,textAlign:'right',color:i===4&&diff?'#fbbf24':undefined}}>{i===3&&((label==='Short-term debt'&&!shortTermBorrowings.length)||(label==='Long-term debt'&&!longTermBorrowings.length))&&hit.some(r=>r.op||r.dr||r.cr)?'Missing':fmt(v)}</td>)}
                    </tr>;
                  })}</tbody>
                </table></div>}
              <p style={{fontSize:10,color:'#9ca3af'}}>Controls compare signed closing balances. Per-invoice payment allocation still requires review. Inventory is a periodic count at cost.</p>
            </section>
            <details style={{ marginBottom: 12, padding: 10, border: '1px solid #374151', borderRadius:8 }}>
              <summary style={{ cursor:'pointer', fontSize:12 }}>Client chart labels and account codes</summary>
              <p style={{ fontSize:11, color:'#9ca3af' }}>Customize the display labels saved with this client file. Standard account codes and financial statement mappings stay fixed. This is not a custom posting-account editor.</p>
              <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(235px,1fr))', gap:8 }}>
                {Object.entries(CHART_OF_ACCOUNTS).filter(([code,acc]) => !acc.subAccount || ['4020','5020','6020','6030','2820','1910'].includes(code)).map(([code,acc]) => (
                  <label key={code} style={{ fontSize:10 }}>{code} · {acc.name}
                    <input aria-label={`Chart label ${code}`} maxLength={80} value={chartLabels[code] || ''} onChange={e=>setChartLabels(prev=>({...prev,[code]:e.target.value}))} placeholder={acc.name} style={{...inputStyle,display:'block'}} />
                  </label>
                ))}
              </div>
            </details>
            {/* Subledger Summary Cards - with individual export buttons */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(242px,1fr))', gap: 10, marginBottom: 16 }}>
              <div style={{ background: 'rgba(99,102,241,0.1)', borderRadius: 10, border: '1px solid rgba(99,102,241,0.3)', padding: 10, position: 'relative' }}>
                <div style={{ position: 'absolute', top: 6, right: 6, display: 'flex', gap: 2 }}>
                  <button onClick={() => exportPPERegister('xlsx')} title="Export Excel" style={{ padding: '2px 4px', background: 'rgba(99,102,241,0.4)', border: 'none', borderRadius: 3, color: '#a5b4fc', fontSize: 8, cursor: 'pointer' }}>XLS</button>
                  <button onClick={() => exportPPERegister('csv')} title="Export CSV" style={{ padding: '2px 4px', background: 'rgba(99,102,241,0.2)', border: 'none', borderRadius: 3, color: '#a5b4fc', fontSize: 8, cursor: 'pointer' }}>CSV</button>
                </div>
                <button className="ac-link" onClick={()=>setRegister('Fixed assets') }>Fixed assets</button>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#a5b4fc', fontFamily: 'monospace' }}>{fmt(subledgerTotals.ppe.nbv).replace('MYR ', '')}</div>
                <div style={{ fontSize: 8, color: '#6b7280' }}>{ppeRegister.length} assets</div>
              </div>
              <div style={{ background: 'rgba(52,211,153,0.1)', borderRadius: 10, border: '1px solid rgba(52,211,153,0.3)', padding: 10, position: 'relative' }}>
                <div style={{ position: 'absolute', top: 6, right: 6, display: 'flex', gap: 2 }}>
                  <button onClick={() => exportInventoryLedger('xlsx')} title="Export Excel" style={{ padding: '2px 4px', background: 'rgba(52,211,153,0.4)', border: 'none', borderRadius: 3, color: '#34d399', fontSize: 8, cursor: 'pointer' }}>XLS</button>
                  <button onClick={() => exportInventoryLedger('csv')} title="Export CSV" style={{ padding: '2px 4px', background: 'rgba(52,211,153,0.2)', border: 'none', borderRadius: 3, color: '#34d399', fontSize: 8, cursor: 'pointer' }}>CSV</button>
                </div>
                <button className="ac-link" onClick={()=>setRegister('Inventory') }>Inventory</button>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#34d399', fontFamily: 'monospace' }}>{fmt(subledgerTotals.inventory).replace('MYR ', '')}</div>
                <div style={{ fontSize: 8, color: '#6b7280' }}>{inventoryLedger.length} items</div>
              </div>
              <div style={{ background: 'rgba(251,191,36,0.1)', borderRadius: 10, border: '1px solid rgba(251,191,36,0.3)', padding: 10, position: 'relative' }}>
                <div style={{ position: 'absolute', top: 6, right: 6, display: 'flex', gap: 2 }}>
                  <button onClick={() => exportTradeReceivables('xlsx')} title="Export Excel" style={{ padding: '2px 4px', background: 'rgba(251,191,36,0.4)', border: 'none', borderRadius: 3, color: '#fbbf24', fontSize: 8, cursor: 'pointer' }}>XLS</button>
                  <button onClick={() => exportTradeReceivables('csv')} title="Export CSV" style={{ padding: '2px 4px', background: 'rgba(251,191,36,0.2)', border: 'none', borderRadius: 3, color: '#fbbf24', fontSize: 8, cursor: 'pointer' }}>CSV</button>
                </div>
                <button className="ac-link" onClick={()=>setRegister('Customers') }>Customers</button>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#fbbf24', fontFamily: 'monospace' }}>{fmt(subledgerTotals.receivables).replace('MYR ', '')}</div>
                <div style={{ fontSize: 8, color: '#6b7280' }}>{tradeReceivables.length} customers</div>
              </div>
              <div style={{ background: 'rgba(139,92,246,0.1)', borderRadius: 10, border: '1px solid rgba(139,92,246,0.3)', padding: 10, position: 'relative' }}>
                <div style={{ position: 'absolute', top: 6, right: 6, display: 'flex', gap: 2 }}>
                  <button onClick={() => exportOtherDebtors('xlsx')} title="Export Excel" style={{ padding: '2px 4px', background: 'rgba(139,92,246,0.4)', border: 'none', borderRadius: 3, color: '#c084fc', fontSize: 8, cursor: 'pointer' }}>XLS</button>
                  <button onClick={() => exportOtherDebtors('csv')} title="Export CSV" style={{ padding: '2px 4px', background: 'rgba(139,92,246,0.2)', border: 'none', borderRadius: 3, color: '#c084fc', fontSize: 8, cursor: 'pointer' }}>CSV</button>
                </div>
                <button className="ac-link" onClick={()=>setRegister('Other debtors') }>Other debtors</button>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#c084fc', fontFamily: 'monospace' }}>{fmt(subledgerTotals.otherDebtors).replace('MYR ', '')}</div>
                <div style={{ fontSize: 8, color: '#6b7280' }}>{otherDebtors.length} items</div>
              </div>
              <div style={{ background: 'rgba(239,68,68,0.1)', borderRadius: 10, border: '1px solid rgba(239,68,68,0.3)', padding: 10, position: 'relative' }}>
                <div style={{ position: 'absolute', top: 6, right: 6, display: 'flex', gap: 2 }}>
                  <button onClick={() => exportTradePayables('xlsx')} title="Export Excel" style={{ padding: '2px 4px', background: 'rgba(239,68,68,0.4)', border: 'none', borderRadius: 3, color: '#f87171', fontSize: 8, cursor: 'pointer' }}>XLS</button>
                  <button onClick={() => exportTradePayables('csv')} title="Export CSV" style={{ padding: '2px 4px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 3, color: '#f87171', fontSize: 8, cursor: 'pointer' }}>CSV</button>
                </div>
                <button className="ac-link" onClick={()=>setRegister('Suppliers') }>Suppliers</button>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#f87171', fontFamily: 'monospace' }}>{fmt(subledgerTotals.payables).replace('MYR ', '')}</div>
                <div style={{ fontSize: 8, color: '#6b7280' }}>{tradePayables.length} suppliers</div>
              </div>
              <div style={{ background: 'rgba(244,114,182,0.1)', borderRadius: 10, border: '1px solid rgba(244,114,182,0.3)', padding: 10, position: 'relative' }}>
                <div style={{ position: 'absolute', top: 6, right: 6, display: 'flex', gap: 2 }}>
                  <button onClick={() => exportOtherCreditors('xlsx')} title="Export Excel" style={{ padding: '2px 4px', background: 'rgba(244,114,182,0.4)', border: 'none', borderRadius: 3, color: '#f472b6', fontSize: 8, cursor: 'pointer' }}>XLS</button>
                  <button onClick={() => exportOtherCreditors('csv')} title="Export CSV" style={{ padding: '2px 4px', background: 'rgba(244,114,182,0.2)', border: 'none', borderRadius: 3, color: '#f472b6', fontSize: 8, cursor: 'pointer' }}>CSV</button>
                </div>
                <button className="ac-link" onClick={()=>setRegister('Other creditors') }>Other creditors</button>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#f472b6', fontFamily: 'monospace' }}>{fmt(subledgerTotals.otherCreditors).replace('MYR ', '')}</div>
                <div style={{ fontSize: 8, color: '#6b7280' }}>{otherCreditors.length} items</div>
              </div>
              <div style={{ background: 'rgba(59,130,246,0.1)', borderRadius: 10, border: '1px solid rgba(59,130,246,0.3)', padding: 10, position: 'relative' }}>
                <div style={{ position: 'absolute', top: 6, right: 6, display: 'flex', gap: 2 }}>
                  <button onClick={() => exportCashBankLedger('xlsx')} title="Export Excel" style={{ padding: '2px 4px', background: 'rgba(59,130,246,0.4)', border: 'none', borderRadius: 3, color: '#60a5fa', fontSize: 8, cursor: 'pointer' }}>XLS</button>
                  <button onClick={() => exportCashBankLedger('csv')} title="Export CSV" style={{ padding: '2px 4px', background: 'rgba(59,130,246,0.2)', border: 'none', borderRadius: 3, color: '#60a5fa', fontSize: 8, cursor: 'pointer' }}>CSV</button>
                </div>
                <button className="ac-link" onClick={()=>setRegister('Cash & bank') }>Cash & bank</button>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#60a5fa', fontFamily: 'monospace' }}>{fmt(subledgerTotals.cashBank).replace('MYR ', '')}</div>
                <div style={{ fontSize: 8, color: '#6b7280' }}>{cashBankLedger.length} accounts</div>
              </div>
            </div> </>}
            

              {/* PPE Register - V9 Enhanced with Asset ID, Acquisition Date, CA Toggle, Disposal */}
            {register==='Fixed assets' && <div className="ac-panel" data-numbers="5-10" style={{'--ledger-width':'1150px'}}>
              <div className="ac-panel-frame" style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <header style={{ padding: '10px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <h3>Fixed asset register <small>(RM)</small></h3>

                  </div>
                  <button onClick={addPPE} style={{ padding: '4px 10px', background: 'rgba(99,102,241,0.2)', border: 'none', borderRadius: 4, color: '#a5b4fc', fontSize: 10, cursor: 'pointer' }}>+ Add Asset</button>
                </header>
                <div className="ac-table-wrap" role="region" aria-label="Fixed assets table" tabIndex={0}>
                  {ppeRegister.filter(a => !a.disposed).length === 0 ? (
                    <div style={{ padding: 20, textAlign: 'center', color: '#6b7280', fontSize: 11 }}>No active assets registered. Click "+ Add Asset" to add.</div>
                  ) : (
                    <>
                      {/* V9 Enhanced Header */}
                      <div className="ac-head" style={{ display: 'grid', gridTemplateColumns: '86px minmax(146px,1.6fr) minmax(119px,1fr) 120px 84px 36px repeat(4,minmax(82px,.75fr)) 34px 32px', gap: 4, padding: '6px 8px', background: 'rgba(99,102,241,0.1)', borderRadius: 4, fontSize: 8, fontWeight: 600, color: '#9ca3af', marginBottom: 4, minWidth: 800 }}>
                        <span>Asset ID</span>
                        <span>Description</span>
                        <span>Category</span>
                        <span>Acquired on</span>
                        <span style={{ textAlign: 'right' }}>Cost</span>
                        <span style={{ textAlign: 'center' }}>Life</span>
                        <span style={{ textAlign: 'right' }}>Accum. dep. opening</span>
                        <span style={{ textAlign: 'right' }}>Dep. this year</span>
                        <span style={{ textAlign: 'right' }}>Accum. dep. closing</span>
                        <span style={{ textAlign: 'right' }}>Net book value</span>
                        <span style={{ textAlign: 'center' }}>CA</span>
                        <span></span>
                      </div>
                      {/* Active Assets */}
                      {ppeRegister.filter(a => !a.disposed).map((item, i) => {
                        const dep = calculatePPEDepreciation(item);
                        const categoryInfo = PPE_CATEGORIES[item.category] || PPE_CATEGORIES['OFFICE_EQUIPMENT'];
                        const warnings = validatePpeAsset(item);
                        const hasWarning = warnings.length > 0;
                        return (
                          <div className="ac-row" key={item.id} style={{ display: 'grid', gridTemplateColumns: '86px minmax(146px,1.6fr) minmax(119px,1fr) 120px 84px 36px repeat(4,minmax(82px,.75fr)) 34px 32px', gap: 4, padding: '4px 8px', background: hasWarning ? 'rgba(251,191,36,0.1)' : (i % 2 ? 'transparent' : 'rgba(17,24,39,0.3)'), borderRadius: 4, alignItems: 'center', fontSize: 9, minWidth: 800, border: hasWarning ? '1px solid rgba(251,191,36,0.3)' : 'none' }}>
                            {/* Asset ID (read-only) */}
                            <span style={{ fontFamily: 'monospace', fontSize: 7, color: '#6b7280', overflow: 'hidden', textOverflow: 'ellipsis' }} title={item.assetId || 'Not assigned'}>{item.assetId ? item.assetId.slice(-12) : 'N/A'}</span>
                            {/* Description */}
                            <input value={item.description} onChange={e => updatePPE(item.id, 'description', e.target.value)} placeholder="Asset name" style={{ ...inputStyle, padding: '3px 6px', fontSize: 9 }} />
                            {/* Category */}
                            <select value={item.category} onChange={e => updatePPE(item.id, 'category', e.target.value)} style={{ ...inputStyle, padding: '3px 4px', fontSize: 8, cursor: 'pointer' }}>
                              {Object.entries(PPE_CATEGORIES).map(([key, cat]) => (
                                <option key={key} value={key}>{cat.label}</option>
                              ))}
                            </select>
                            {/* Acquisition Date - V9 NEW */}
                            <input aria-label="Acquisition date" type="date" value={item.acquisitionDate || ''} onChange={e => updatePPE(item.id, 'acquisitionDate', e.target.value)} style={{ ...inputStyle, padding: '2px 4px', fontSize: 8 }} title={hasWarning ? warnings.join(', ') : 'Acquisition date'} />
                            {/* Cost */}
                            <input aria-label="Cost (RM)" type="number" value={item.cost} onChange={e => updatePPE(item.id, 'cost', e.target.value)} style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9 }} />
                            {/* Life */}
                            <span style={{ textAlign: 'center', fontSize: 8, color: '#9ca3af' }}>{categoryInfo.years > 0 ? `${categoryInfo.years}y` : '-'}</span>
                            {/* Acc Dep B/F */}
                            <input aria-label="Accumulated depreciation opening (RM)" type="number" value={item.accDepBF} onChange={e => updatePPE(item.id, 'accDepBF', e.target.value)} placeholder="0" style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9 }} />
                            {/* Current Dep */}
                            <span style={{ fontFamily: 'monospace', fontSize: 9, color: '#fbbf24', textAlign: 'right' }}>{dep.currentDep > 0 ? fmt(dep.currentDep).replace(/^(?:MYR|RM)\s*/, '') : '-'}</span>
                            {/* Acc Dep C/F */}
                            <span style={{ fontFamily: 'monospace', fontSize: 9, color: '#f87171', textAlign: 'right' }}>{fmt(dep.accDepCF).replace(/^(?:MYR|RM)\s*/, '')}</span>
                            {/* NBV */}
                            <span style={{ fontFamily: 'monospace', fontSize: 9, color: '#34d399', textAlign: 'right', fontWeight: 600 }}>{fmt(dep.nbv).replace(/^(?:MYR|RM)\s*/, '')}</span>
                            {/* CA Toggle - V9 NEW */}
                            <div style={{ textAlign: 'center' }}>
                              <input type="checkbox" checked={item.includeForCA !== false} onChange={e => updatePPE(item.id, 'includeForCA', e.target.checked)} style={{ cursor: 'pointer', width: 14, height: 14 }} title="Include in Capital Allowance calculation" />
                            </div>
                            {/* Dispose Button - V9: Now marks as disposed instead of deleting */}
                            <button onClick={() => removePPE(item.id)} style={{ width: 18, height: 18, background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 2, color: '#f87171', cursor: 'pointer', fontSize: 10 }} title="Mark as disposed">×</button>
                          </div>
                        );
                      })}
                      
                      {/* Totals Row */}
                      <div className="ac-total" style={{ display: 'grid', gridTemplateColumns: '86px minmax(146px,1.6fr) minmax(119px,1fr) 120px 84px 36px repeat(4,minmax(82px,.75fr)) 34px 32px', gap: 4, padding: '8px', background: 'rgba(99,102,241,0.15)', borderRadius: 4, marginTop: 8, fontSize: 9, fontWeight: 700, minWidth: 800 }}>
                        <span></span>
                        <span>Total (active: {ppeRegister.filter(a => !a.disposed).length})</span>
                        <span></span>
                        <span></span>
                        <span style={{ fontFamily: 'monospace', textAlign: 'right' }}>{fmt(subledgerTotals.ppe.cost).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span></span>
                        <span style={{ fontFamily: 'monospace', textAlign: 'right' }}>{fmt(subledgerTotals.ppe.accDepBF).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span style={{ fontFamily: 'monospace', color: '#fbbf24', textAlign: 'right' }}>{fmt(subledgerTotals.ppe.currentDep).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span style={{ fontFamily: 'monospace', color: '#f87171', textAlign: 'right' }}>{fmt(subledgerTotals.ppe.accDepCF).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span style={{ fontFamily: 'monospace', color: '#34d399', textAlign: 'right' }}>{fmt(subledgerTotals.ppe.nbv).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span style={{ fontSize: 8, textAlign: 'center', color: '#a5b4fc' }} title="Assets included for CA">{ppeRegister.filter(a => !a.disposed && a.includeForCA !== false).length}</span>
                        <span></span>
                      </div>
                      
                      {/* Depreciation Summary by Category */}
                      <div style={{ marginTop: 12, padding: 10, background: 'rgba(17,24,39,0.4)', borderRadius: 6 }}>
                        <div style={{ fontSize: 10, fontWeight: 600, marginBottom: 8, color: '#a5b4fc' }}>📊 Depreciation Summary by Category</div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
                          {(() => {
                            const byCat = {};
                            ppeRegister.filter(a => !a.disposed).forEach(item => {
                              const cat = item.category || 'OFFICE_EQUIPMENT';
                              const dep = calculatePPEDepreciation(item);
                              if (!byCat[cat]) byCat[cat] = { cost: 0, currentDep: 0, nbv: 0, count: 0 };
                              byCat[cat].cost += parseFloat(item.cost) || 0;
                              byCat[cat].currentDep += dep.currentDep;
                              byCat[cat].nbv += dep.nbv;
                              byCat[cat].count++;
                            });
                            return Object.entries(byCat).map(([cat, data]) => (
                              <div key={cat} style={{ background: 'rgba(99,102,241,0.1)', padding: 8, borderRadius: 4 }}>
                                <div style={{ fontSize: 9, fontWeight: 600, color: '#e5e7eb' }}>{PPE_CATEGORIES[cat]?.label || cat}</div>
                                <div style={{ fontSize: 8, color: '#6b7280' }}>{data.count} asset(s) • {PPE_CATEGORIES[cat]?.years || 0}yr life</div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 9 }}>
                                  <span style={{ color: '#9ca3af' }}>Dep:</span>
                                  <span style={{ fontFamily: 'monospace', color: '#fbbf24' }}>{fmt(data.currentDep).replace(/^(?:MYR|RM)\s*/, '')}</span>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9 }}>
                                  <span style={{ color: '#9ca3af' }}>NBV:</span>
                                  <span style={{ fontFamily: 'monospace', color: '#34d399' }}>{fmt(data.nbv).replace(/^(?:MYR|RM)\s*/, '')}</span>
                                </div>
                              </div>
                            ));
                          })()}
                        </div>
                      </div>
                    </>
                  )}
                      {/* V9: Disposed Assets Section */}
                      {ppeRegister.filter(a => a.disposed).length > 0 && (
                        <details style={{ marginTop: 12, background: 'rgba(239,68,68,0.05)', borderRadius: 6, border: '1px solid rgba(239,68,68,0.2)' }}>
                          <summary style={{ cursor: 'pointer', fontSize: 10, color: '#f87171', padding: '8px 12px', fontWeight: 600 }}>
                            📦 Disposed Assets ({ppeRegister.filter(a => a.disposed).length}) - Click to expand
                          </summary>
                          <div style={{ padding: '8px 12px' }}>
                            <div className="ac-head" style={{ display: 'grid', gridTemplateColumns: '110px minmax(165px,1fr) 150px 137px 110px 110px 32px', gap: 4, padding: '4px 8px', background: 'rgba(239,68,68,0.1)', borderRadius: 4, fontSize: 8, fontWeight: 600, color: '#9ca3af', marginBottom: 4 }}>
                              <span>Asset ID</span>
                              <span>Description</span>
                              <span>Category</span>
                              <span>Disposal Date</span>
                              <span style={{ textAlign: 'right' }}>Cost</span>
                              <span style={{ textAlign: 'right' }}>Proceeds</span>
                              <span></span>
                            </div>
                            {ppeRegister.filter(a => a.disposed).map((item) => {
                              const categoryInfo = PPE_CATEGORIES[item.category] || PPE_CATEGORIES['OFFICE_EQUIPMENT'];
                              return (
                                <div className="ac-row" key={item.id} style={{ display: 'grid', gridTemplateColumns: '110px minmax(165px,1fr) 150px 137px 110px 110px 32px', gap: 4, padding: '4px 8px', background: 'rgba(17,24,39,0.3)', borderRadius: 4, alignItems: 'center', fontSize: 9, marginBottom: 2, opacity: 0.8 }}>
                                  <span style={{ fontFamily: 'monospace', fontSize: 7, color: '#6b7280' }}>{item.assetId ? item.assetId.slice(-12) : 'N/A'}</span>
                                  <span style={{ textDecoration: 'line-through', color: '#9ca3af' }}>{item.description}</span>
                                  <span style={{ color: '#9ca3af', fontSize: 8 }}>{categoryInfo.label}</span>
                                  <input type="date" value={item.disposalDate || ''} onChange={e => updatePPE(item.id, 'disposalDate', e.target.value)} style={{ ...inputStyle, padding: '2px 4px', fontSize: 8, background: 'rgba(239,68,68,0.1)' }} />
                                  <span style={{ fontFamily: 'monospace', fontSize: 9, textAlign: 'right', color: '#9ca3af' }}>{fmt(parseFloat(item.cost) || 0).replace(/^(?:MYR|RM)\s*/, '')}</span>
                                  <input type="number" value={item.disposalProceeds || 0} onChange={e => updatePPE(item.id, 'disposalProceeds', e.target.value)} placeholder="0" style={{ ...numInputStyle, padding: '2px 4px', fontSize: 8, background: 'rgba(52,211,153,0.1)' }} title="Disposal proceeds" />
                                  <button onClick={() => permanentlyDeletePPE(item.id)} style={{ width: 18, height: 18, background: 'rgba(239,68,68,0.3)', border: 'none', borderRadius: 2, color: '#f87171', cursor: 'pointer', fontSize: 10 }} title="Permanently delete">🗑</button>
                                </div>
                              );
                            })}
                          </div>
                        </details>
                      )}

                </div>
              </div> </div>}
              
              {/* Inventory Ledger */}
            {register==='Inventory' && <div className="ac-panel" data-numbers="4-6" style={{'--ledger-width':'760px'}}>
              <div className="ac-panel-frame" style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <header style={{ padding: '10px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3>Inventory Ledger</h3>
                  <button onClick={addInventoryItem} style={{ padding: '4px 10px', background: 'rgba(52,211,153,0.2)', border: 'none', borderRadius: 4, color: '#34d399', fontSize: 10, cursor: 'pointer' }}>+ Add Item</button>
                </header>
                <div className="ac-table-wrap" role="region" aria-label="Inventory table" tabIndex={0}>
                  {inventoryLedger.length === 0 ? (
                    <div style={{ padding: 20, textAlign: 'center', color: '#6b7280', fontSize: 11 }}>No inventory items. Click "+ Add Item" to add.</div>
                  ) : (
                    <>
                      <div className="ac-head" style={{ display: 'grid', gridTemplateColumns: '90px 1fr 135px 75px 90px 110px 26px', gap: 4, padding: '4px 6px', background: 'rgba(52,211,153,0.1)', borderRadius: 4, fontSize: 8, fontWeight: 600, color: '#9ca3af', marginBottom: 4 }}>
                        <span>Code</span><span>Description</span><span>Category</span><span>Quantity</span><span>Unit cost (RM)</span><span>Value (RM)</span><span></span>
                      </div>
                      {inventoryLedger.map((item, i) => {
                        const total = (parseFloat(item.qty) || 0) * (parseFloat(item.unitCost) || 0);
                        return (
                          <div className="ac-row" key={item.id} style={{ display: 'grid', gridTemplateColumns: '90px 1fr 135px 75px 90px 110px 26px', gap: 4, padding: '4px 6px', background: i % 2 ? 'transparent' : 'rgba(17,24,39,0.3)', borderRadius: 4, alignItems: 'center', fontSize: 9 }}>
                            <input value={item.itemCode} onChange={e => updateInventoryItem(item.id, 'itemCode', e.target.value)} placeholder="SKU" style={{ ...inputStyle, padding: '3px 6px', fontSize: 9 }} />
                            <input value={item.description} onChange={e => updateInventoryItem(item.id, 'description', e.target.value)} placeholder="Item name" style={{ ...inputStyle, padding: '3px 6px', fontSize: 9 }} />
                            <select aria-label="Inventory category" value={item.category || ''} onChange={e => updateInventoryItem(item.id, 'category', e.target.value)} style={{ ...inputStyle, padding: '3px 4px', fontSize: 9 }}>
                              <option value="">Unclassified</option>
                              <option value="MERCHANDISE">Merchandise</option>
                              <option value="RAW_MATERIALS">Raw materials</option>
                              <option value="WORK_IN_PROGRESS">Work in progress</option>
                              <option value="FINISHED_GOODS">Finished goods</option>
                              <option value="CONSUMABLES">Consumables</option>
                              {item.category && !['MERCHANDISE','RAW_MATERIALS','WORK_IN_PROGRESS','FINISHED_GOODS','CONSUMABLES'].includes(item.category) && <option value={item.category}>{item.category}</option>}
                            </select>
                            <input aria-label="Quantity" type="number" min="0" step="any" value={item.qty} onChange={e => updateInventoryItem(item.id, 'qty', e.target.value)} style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9 }} />
                            <input aria-label="Unit cost (RM)" type="number" min="0" step="any" value={item.unitCost} onChange={e => updateInventoryItem(item.id, 'unitCost', e.target.value)} style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9 }} />
                            <span style={{ fontFamily: 'monospace', fontSize: 9, color: '#34d399' }}>{fmt(total).replace(/^(?:MYR|RM)\s*/, '')}</span>
                            <button aria-label="Remove inventory item" onClick={() => removeInventoryItem(item.id)} style={{ width: 16, height: 16, background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 2, color: '#f87171', cursor: 'pointer', fontSize: 9 }}>×</button>
                          </div>
                        );
                      })}
                      <div className="ac-total" style={{ display: 'grid', gridTemplateColumns: '90px 1fr 135px 75px 90px 110px 26px', gap: 4, padding: '6px', background: 'rgba(52,211,153,0.15)', borderRadius: 4, marginTop: 6, fontSize: 9, fontWeight: 700 }}>
                        <span>Total</span><span></span><span></span><span></span><span></span>
                        <span style={{ fontFamily: 'monospace', color: '#34d399' }}>{fmt(subledgerTotals.inventory).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span></span>
                      </div>
                    </>
                  )}
                </div>
              </div> </div>}
              
              {/* Trade Receivables */}
            {register==='Customers' && <div className="ac-panel" data-numbers="3-5" style={{'--ledger-width':'760px'}}>
              <div className="ac-panel-frame" style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <header style={{ padding: '10px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3>Trade Receivables (Debtors)</h3>
                  <button onClick={addReceivable} style={{ padding: '4px 10px', background: 'rgba(251,191,36,0.2)', border: 'none', borderRadius: 4, color: '#fbbf24', fontSize: 10, cursor: 'pointer' }}>+ Add Customer</button>
                </header>

                <div style={{ padding: '10px 16px', color: '#b7c2d2', fontSize: 12 }}>
                  Select a posting account for each new credit invoice or credit note. Opening invoices and documents posted elsewhere stay schedule-only. Use the receipt queue to allocate bank collections. Do not enter the same payment manually as Paid.
                  {reportsCurrent && ` Closing AR in trial balance: ${fmt(res.tb.find(row => row.acc === 'trade_receivables')?.cl || 0)}.`}
                </div>
                <CustomerCollections key={workspaceId+'|'+bankReportingPeriod?.start+'|'+bankReportingPeriod?.end}
                  context={receiptContext} state={receiptState} effectiveInvoices={tradeReceivables} revenueAccounts={invoiceAccounts.AR}
                  classify={tx=>FSEngine.resolveClassification(tx).code} periodKey={workspaceId+'|'+bankReportingPeriod?.start+'|'+bankReportingPeriod?.end}
                  commitInvoices={rows=>setTradeReceivables(prev=>[...prev,...rows])} commitLinks={setCustomerReceiptLinks} issues={customerCollectionIssues} />
                <RegisterAgeing context={receiptContext} state={receiptState} />
                <div className="ac-table-wrap" role="region" aria-label="Customers table" tabIndex={0}>
                  {tradeReceivables.length === 0 ? (
                    <div style={{ padding: '8px 4px', textAlign: 'center', color: '#6b7280', fontSize: 10 }}>No per-customer detail yet. Click "+ Add Customer" to build an ageing schedule.</div>
                  ) : (
                    <>
                      <div className="ac-head" style={{ display: 'grid', gridTemplateColumns: '1fr 130px repeat(3,110px) 26px', gap: 4, padding: '4px 6px', background: 'rgba(251,191,36,0.1)', borderRadius: 4, fontSize: 8, fontWeight: 600, color: '#9ca3af', marginBottom: 4 }}>
                        <span>Customer</span><span>Reference</span><span>Amount (RM)</span><span>Paid (RM)</span><span>Outstanding (RM)</span><span></span>
                      </div>
                      {tradeReceivables.map((item, i) => {
                        const locked=receiptState.linkedIds.has(String(item.id));
                        const balance = (parseFloat(item.amount) || 0) - (parseFloat(item.paid) || 0);
                        return (
                          <div className="ac-row" key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr 130px repeat(3,110px) 26px', gap: 4, padding: '4px 6px', background: i % 2 ? 'transparent' : 'rgba(17,24,39,0.3)', borderRadius: 4, alignItems: 'center', fontSize: 9 }}>
                            <input readOnly={locked} aria-label="Customer" value={item.customerName} onChange={e => updateReceivable(item.id, 'customerName', e.target.value)} placeholder="Customer" style={{ ...inputStyle, padding: '3px 6px', fontSize: 9 }} />
                            <input readOnly={locked} aria-label="Document reference" value={item.invoiceNo} onChange={e => updateReceivable(item.id, 'invoiceNo', e.target.value)} placeholder="INV#" style={{ ...inputStyle, padding: '3px 6px', fontSize: 9 }} />
                            <input readOnly={locked} aria-label="Amount (RM)" type="number" value={item.amount} onChange={e => updateReceivable(item.id, 'amount', e.target.value)} style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9 }} />
                            <input readOnly={locked || !!item.importKind} aria-label="Paid (RM)" type="number" value={item.paid} onChange={e => updateReceivable(item.id, 'paid', e.target.value)} style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9 }} />
                            <span style={{ fontFamily: 'monospace', fontSize: 9, color: balance > 0 ? '#fbbf24' : '#34d399' }}>{fmt(balance).replace(/^(?:MYR|RM)\s*/, '')}</span>
                            <button disabled={locked} aria-label="Remove customer entry" onClick={() => removeReceivable(item.id)} style={{ width: 16, height: 16, background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 2, color: '#f87171', cursor: 'pointer', fontSize: 9 }}>×</button>

                            <details className="ac-detail"><summary>Details · {locked ? 'Paid from approved bank allocations · ' : ''}{item.postingAccount ? postingAccounts[item.postingAccount] || 'Account selected' : 'Schedule only'}{item.dueDate ? ' · Due ' + item.dueDate : ''}</summary><div>
                              <label>Document date <input readOnly={locked} type="date" aria-label="AR document date" value={item.invoiceDate || ''} onChange={e => updateReceivable(item.id, 'invoiceDate', e.target.value)} style={inputStyle} /></label>
                              <label>Due date <input readOnly={locked} type="date" aria-label="AR due date" value={item.dueDate || ''} onChange={e => updateReceivable(item.id, 'dueDate', e.target.value)} style={inputStyle} /></label>
                              <label>Posting account<select disabled={locked || !!item.importKind} aria-label="AR posting account" value={item.postingAccount || ''} onChange={e => updateReceivable(item.id, 'postingAccount', e.target.value)} style={inputStyle}>
                                <option value="">Schedule only (no posting)</option>
                                {[...invoiceAccounts.AR].map(code => <option key={code} value={code}>{postingAccounts[code]}</option>)}
                              </select></label>
                            </div></details>
                          </div>
                        );
                      })}
                      <div className="ac-total" style={{ display: 'grid', gridTemplateColumns: '1fr 130px repeat(3,110px) 26px', gap: 4, padding: '6px', background: 'rgba(251,191,36,0.15)', borderRadius: 4, marginTop: 6, fontSize: 9, fontWeight: 700 }}>
                        <span>Total</span><span></span>
                        <span style={{ fontFamily: 'monospace' }}>{fmt(tradeReceivables.reduce((s, i) => s + (parseFloat(i.amount) || 0), 0)).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span style={{ fontFamily: 'monospace' }}>{fmt(tradeReceivables.reduce((s, i) => s + (parseFloat(i.paid) || 0), 0)).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span style={{ fontFamily: 'monospace', color: '#fbbf24' }}>{fmt(subledgerTotals.receivables).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span></span>
                      </div>
                    </>
                  )}
                </div>
              </div> </div>}
              
              {/* Trade Payables */}
            {register==='Suppliers' && <div className="ac-panel" data-numbers="3-5" style={{'--ledger-width':'760px'}}>
              <div className="ac-panel-frame" style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <header style={{ padding: '10px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3>Trade Payables (Creditors)</h3>
                  <button onClick={addPayable} style={{ padding: '4px 10px', background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 4, color: '#f87171', fontSize: 10, cursor: 'pointer' }}>+ Add Supplier</button>
                </header>
                <CustomerCollections key={workspaceId+'|supplier|'+bankReportingPeriod?.start+'|'+bankReportingPeriod?.end} mode="supplier"
                  context={supplierContext} state={supplierState} effectiveInvoices={tradePayables} revenueAccounts={invoiceAccounts.AP}
                  classify={tx=>FSEngine.resolveClassification(tx).code} periodKey={workspaceId+'|'+bankReportingPeriod?.start+'|'+bankReportingPeriod?.end}
                  commitInvoices={rows=>setTradePayables(prev=>[...prev,...rows])} commitLinks={setSupplierPaymentLinks} issues={supplierPaymentIssues} />
                <RegisterAgeing context={supplierContext} state={supplierState} mode="supplier" />
                <div className="ac-table-wrap" role="region" aria-label="Suppliers table" tabIndex={0}>
                  {tradePayables.length === 0 ? (
                    <div style={{ padding: 20, textAlign: 'center', color: '#6b7280', fontSize: 11 }}>No payables. Click "+ Add Supplier" to add.</div>
                  ) : (
                    <>
                      <div className="ac-head" style={{ display: 'grid', gridTemplateColumns: '1fr 130px repeat(3,110px) 26px', gap: 4, padding: '4px 6px', background: 'rgba(239,68,68,0.1)', borderRadius: 4, fontSize: 8, fontWeight: 600, color: '#9ca3af', marginBottom: 4 }}>
                        <span>Supplier</span><span>Reference</span><span>Amount (RM)</span><span>Paid (RM)</span><span>Outstanding (RM)</span><span></span>
                      </div>
                      {tradePayables.map((item, i) => {
                        const locked=supplierState.linkedIds.has(String(item.id));
                        const balance = (parseFloat(item.amount) || 0) - (parseFloat(item.paid) || 0);
                        return (
                          <div className="ac-row" key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr 130px repeat(3,110px) 26px', gap: 4, padding: '4px 6px', background: i % 2 ? 'transparent' : 'rgba(17,24,39,0.3)', borderRadius: 4, alignItems: 'center', fontSize: 9 }}>
                            <input readOnly={locked} aria-label="Supplier" value={item.supplierName} onChange={e => updatePayable(item.id, 'supplierName', e.target.value)} placeholder="Supplier" style={{ ...inputStyle, padding: '3px 6px', fontSize: 9 }} />
                            <input readOnly={locked} aria-label="Document reference" value={item.invoiceNo} onChange={e => updatePayable(item.id, 'invoiceNo', e.target.value)} placeholder="INV#" style={{ ...inputStyle, padding: '3px 6px', fontSize: 9 }} />
                            <input readOnly={locked} aria-label="Amount (RM)" type="number" value={item.amount} onChange={e => updatePayable(item.id, 'amount', e.target.value)} style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9 }} />
                            <input readOnly={locked || !!item.importKind} aria-label="Paid (RM)" type="number" value={item.paid} onChange={e => updatePayable(item.id, 'paid', e.target.value)} style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9 }} />
                            <span style={{ fontFamily: 'monospace', fontSize: 9, color: balance > 0 ? '#f87171' : '#34d399' }}>{fmt(balance).replace(/^(?:MYR|RM)\s*/, '')}</span>
                            <button disabled={locked} aria-label="Remove supplier entry" onClick={() => removePayable(item.id)} style={{ width: 16, height: 16, background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 2, color: '#f87171', cursor: 'pointer', fontSize: 9 }}>×</button>

                            <details className="ac-detail"><summary>Details · {item.postingAccount ? postingAccounts[item.postingAccount] || 'Account selected' : 'Schedule only'}{item.dueDate ? ' · Due ' + item.dueDate : ''}</summary><div>
                              <label>Document date <input readOnly={locked} type="date" aria-label="AP document date" value={item.invoiceDate || ''} onChange={e => updatePayable(item.id, 'invoiceDate', e.target.value)} style={inputStyle} /></label>
                              <label>Due date <input readOnly={locked} type="date" aria-label="AP due date" value={item.dueDate || ''} onChange={e => updatePayable(item.id, 'dueDate', e.target.value)} style={inputStyle} /></label>
                              <label>Posting account<select disabled={locked || !!item.importKind} aria-label="AP posting account" value={item.postingAccount || ''} onChange={e => updatePayable(item.id, 'postingAccount', e.target.value)} style={inputStyle}>
                                <option value="">Schedule only (no posting)</option>
                                {[...invoiceAccounts.AP].map(code => <option key={code} value={code}>{postingAccounts[code]}</option>)}
                              </select></label>
                            </div></details>
                          </div>
                        );
                      })}
                      <div className="ac-total" style={{ display: 'grid', gridTemplateColumns: '1fr 130px repeat(3,110px) 26px', gap: 4, padding: '6px', background: 'rgba(239,68,68,0.15)', borderRadius: 4, marginTop: 6, fontSize: 9, fontWeight: 700 }}>
                        <span>Total</span><span></span>
                        <span style={{ fontFamily: 'monospace' }}>{fmt(tradePayables.reduce((s, i) => s + (parseFloat(i.amount) || 0), 0)).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span style={{ fontFamily: 'monospace' }}>{fmt(tradePayables.reduce((s, i) => s + (parseFloat(i.paid) || 0), 0)).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span style={{ fontFamily: 'monospace', color: '#f87171' }}>{fmt(subledgerTotals.payables).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span></span>
                      </div>
                    </>
                  )}
                </div>
              </div> </div>}

            
            {/* Second row: Other Debtors, Other Creditors, Cash & Bank */}

              {/* Other Debtors */}
            {register==='Other debtors' && <div className="ac-panel" data-numbers="3-3" style={{'--ledger-width':'520px'}}>
              <div className="ac-panel-frame" style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <header style={{ padding: '10px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3>Other Debtors</h3>
                  <button onClick={addOtherDebtor} style={{ padding: '4px 10px', background: 'rgba(139,92,246,0.2)', border: 'none', borderRadius: 4, color: '#c084fc', fontSize: 10, cursor: 'pointer' }}>+ Add</button>
                </header>
                <div className="ac-table-wrap" role="region" aria-label="Other debtors table" tabIndex={0}>
                  {otherDebtors.length === 0 ? (
                    <div style={{ padding: 20, textAlign: 'center', color: '#6b7280', fontSize: 11 }}>No items. Click "+ Add" to add deposits, prepayments, etc.</div>
                  ) : (
                    <>
                      <div className="ac-head" style={{ display: 'grid', gridTemplateColumns: '1fr 160px 140px 26px', gap: 4, padding: '4px 6px', background: 'rgba(139,92,246,0.1)', borderRadius: 4, fontSize: 8, fontWeight: 600, color: '#9ca3af', marginBottom: 4 }}>
                        <span>Description</span><span>Type</span><span style={{ textAlign: 'right' }}>Amount (RM)</span><span></span>
                      </div>
                      {otherDebtors.map((item, i) => (
                        <div className="ac-row" key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr 160px 140px 26px', gap: 4, padding: '4px 6px', background: i % 2 ? 'transparent' : 'rgba(17,24,39,0.3)', borderRadius: 4, alignItems: 'center', fontSize: 9 }}>
                          <input value={item.description} onChange={e => updateOtherDebtor(item.id, 'description', e.target.value)} placeholder="Description" style={{ ...inputStyle, padding: '3px 6px', fontSize: 9 }} />
                          <select aria-label="Type" value={item.type} onChange={e => updateOtherDebtor(item.id, 'type', e.target.value)} style={{ ...inputStyle, padding: '3px 4px', fontSize: 8, cursor: 'pointer' }}>
                            <option value="DEPOSIT">Deposit</option>
                            <option value="PREPAID">Prepaid</option>
                            <option value="ADVANCE">Advance</option>
                            <option value="LOAN_RECEIVABLE">Loan receivable</option>
                            <option value="RELATED_PARTY">Due from related parties</option>
                            <option value="OTHER">Other</option>
                          </select>
                          <input aria-label="Amount (RM)" type="number" value={item.amount} onChange={e => updateOtherDebtor(item.id, 'amount', e.target.value)} style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9 }} />
                          <button aria-label="Remove debtor entry" onClick={() => removeOtherDebtor(item.id)} style={{ width: 16, height: 16, background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 2, color: '#f87171', cursor: 'pointer', fontSize: 9 }}>×</button>
                        </div>
                      ))}
                      <div className="ac-total" style={{ display: 'grid', gridTemplateColumns: '1fr 160px 140px 26px', gap: 4, padding: '6px', background: 'rgba(139,92,246,0.15)', borderRadius: 4, marginTop: 6, fontSize: 9, fontWeight: 700 }}>
                        <span>Total</span><span></span>
                        <span style={{ fontFamily: 'monospace', color: '#c084fc', textAlign: 'right' }}>{fmt(subledgerTotals.otherDebtors).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span></span>
                      </div>
                    </>
                  )}
                </div>
              </div> </div>}
              
              {/* Other Creditors */}
            {register==='Other creditors' && <div className="ac-panel" data-numbers="3-3" style={{'--ledger-width':'520px'}}>
              <div className="ac-panel-frame" style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <header style={{ padding: '10px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3>Other Creditors</h3>
                  <button onClick={addOtherCreditor} style={{ padding: '4px 10px', background: 'rgba(244,114,182,0.2)', border: 'none', borderRadius: 4, color: '#f472b6', fontSize: 10, cursor: 'pointer' }}>+ Add</button>
                </header>
                <div className="ac-table-wrap" role="region" aria-label="Other creditors table" tabIndex={0}>
                  {otherCreditors.length === 0 ? (
                    <div style={{ padding: 20, textAlign: 'center', color: '#6b7280', fontSize: 11 }}>No items. Click "+ Add" to add accruals, deposits received, etc.</div>
                  ) : (
                    <>
                      <div className="ac-head" style={{ display: 'grid', gridTemplateColumns: '1fr 160px 140px 26px', gap: 4, padding: '4px 6px', background: 'rgba(244,114,182,0.1)', borderRadius: 4, fontSize: 8, fontWeight: 600, color: '#9ca3af', marginBottom: 4 }}>
                        <span>Description</span><span>Type</span><span style={{ textAlign: 'right' }}>Amount (RM)</span><span></span>
                      </div>
                      {otherCreditors.map((item, i) => (
                        <div className="ac-row" key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr 160px 140px 26px', gap: 4, padding: '4px 6px', background: i % 2 ? 'transparent' : 'rgba(17,24,39,0.3)', borderRadius: 4, alignItems: 'center', fontSize: 9 }}>
                          <input value={item.description} onChange={e => updateOtherCreditor(item.id, 'description', e.target.value)} placeholder="Description" style={{ ...inputStyle, padding: '3px 6px', fontSize: 9 }} />
                          <select aria-label="Type" value={item.type} onChange={e => updateOtherCreditor(item.id, 'type', e.target.value)} style={{ ...inputStyle, padding: '3px 4px', fontSize: 8, cursor: 'pointer' }}>
                            <option value="ACCRUAL">Accrual</option>
                            <option value="DEPOSIT_RECEIVED">Deposit Received</option>
                            <option value="ADVANCE_RECEIVED">Advance Received</option>
                            <option value="RELATED_PARTY">Due to related parties</option>
                            <option value="OTHER">Other</option>
                          </select>
                          <input aria-label="Amount (RM)" type="number" value={item.amount} onChange={e => updateOtherCreditor(item.id, 'amount', e.target.value)} style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9 }} />
                          <button aria-label="Remove creditor entry" onClick={() => removeOtherCreditor(item.id)} style={{ width: 16, height: 16, background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 2, color: '#f87171', cursor: 'pointer', fontSize: 9 }}>×</button>
                        </div>
                      ))}
                      <div className="ac-total" style={{ display: 'grid', gridTemplateColumns: '1fr 160px 140px 26px', gap: 4, padding: '6px', background: 'rgba(244,114,182,0.15)', borderRadius: 4, marginTop: 6, fontSize: 9, fontWeight: 700 }}>
                        <span>Total</span><span></span>
                        <span style={{ fontFamily: 'monospace', color: '#f472b6', textAlign: 'right' }}>{fmt(subledgerTotals.otherCreditors).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span></span>
                      </div>
                    </>
                  )}
                </div>
              </div> </div>}
              
              {/* Cash & Bank - V10: Auto-calculated from transactions */}
            {register==='Cash & bank' && <div className="ac-panel" data-numbers="2-4" style={{'--ledger-width':'630px'}}>
              <div className="ac-panel-frame" style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <header style={{ padding: '10px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3>Cash & Bank</h3>
                  <span style={{ fontSize: 9, color: '#b7c2d2' }}>Book balances · RM</span>
                </header>
                <div className="ac-table-wrap" role="region" aria-label="Cash and bank table" tabIndex={0} style={{ overflowX: 'auto' }}>
                  <p style={{ padding: '4px 12px', fontSize: 11, color: '#fbbf24' }}>
                    The balance sheet tie-out is an internal check. Review bank statements and physical cash counts separately.
                  </p>
                  <table style={{ width: '100%', textAlign: 'left', fontSize: 11 }}>
                    <thead><tr>{['Account name', 'Opening', 'Movement', 'Closing'].map(header =>
                      <th key={header} scope="col" style={{ padding: 7 }}>{header}</th>)}</tr></thead>
                    <tbody>{cashBookRows().slice(1).map((row, i) =>
                      <tr key={i}>{[row[1], ...row.slice(4, 7)].map((value, j) =>
                        <td key={j} style={{ padding: 7, whiteSpace: 'nowrap' }}>
                          {typeof value === 'number' ? fmt(value) : (value ?? '—')}
                        </td>)}</tr>
                    )}</tbody>
                  </table>
                  <p style={{ padding: '4px 12px', fontSize: 11 }}>
                    {cashBookRows().at(-1)[8]} · {cashBookRows().at(-1)[10]}
                  </p>
                  {cashBankLedger.every(c => !c.accountName?.toLowerCase().includes('cash')) && (
                    <button onClick={() => {
                      setCashBankLedger(prev => [...prev, { id: `cb_${Date.now()}`, accountName: 'Cash', bankName: '', accountNo: '', openingBalance: 0, closingBalance: 0, reconciled: false }]);
                    }} style={{ marginTop: 8 }}>+ Add Petty Cash Account</button>
                  )}
                </div>
              </div> </div>}

            
            {/* Third row: Borrowings */}

              {/* Short-Term Borrowings */}
            {register==='Loans' && <div className="ac-panel" data-numbers="3-5" style={{'--ledger-width':'790px'}}>
              <div className="ac-panel-frame" style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <header style={{ padding: '10px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3>Short-term borrowings <small>(RM)</small></h3>
                  <button onClick={addShortTermBorrowing} style={{ padding: '4px 10px', background: 'rgba(251,146,60,0.2)', border: 'none', borderRadius: 4, color: '#fb923c', fontSize: 10, cursor: 'pointer' }}>+ Add Loan</button>
                </header>
                <div className="ac-table-wrap" role="region" aria-label="Short-term borrowings table" tabIndex={0}>
                  {shortTermBorrowings.length === 0 ? (
                    <div style={{ padding: 20, textAlign: 'center', color: '#6b7280', fontSize: 11 }}>No short-term borrowings. Click "+ Add Loan" to add overdraft, short-term loans, etc.</div>
                  ) : (
                    <>
                      <div className="ac-head" style={{ display: 'grid', gridTemplateColumns: '1fr 140px repeat(3,110px) 26px', gap: 4, padding: '4px 6px', background: 'rgba(251,146,60,0.1)', borderRadius: 4, fontSize: 8, fontWeight: 600, color: '#9ca3af', marginBottom: 4 }}>
                        <span>Lender</span><span>Type</span><span style={{ textAlign: 'right' }}>Opening</span><span style={{ textAlign: 'right' }}>Drawdown</span><span style={{ textAlign: 'right' }}>Repaid</span><span></span>
                      </div>
                      {shortTermBorrowings.map((item, i) => (
                        <div className="ac-row" key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr 140px repeat(3,110px) 26px', gap: 4, padding: '4px 6px', background: i % 2 ? 'transparent' : 'rgba(17,24,39,0.3)', borderRadius: 4, alignItems: 'center', fontSize: 9 }}>
                          <input value={item.lender} onChange={e => updateShortTermBorrowing(item.id, 'lender', e.target.value)} placeholder="Lender name" style={{ ...inputStyle, padding: '3px 6px', fontSize: 9 }} />
                          <select aria-label="Loan type" value={item.loanType} onChange={e => updateShortTermBorrowing(item.id, 'loanType', e.target.value)} style={{ ...inputStyle, padding: '3px 4px', fontSize: 8, cursor: 'pointer' }}>
                            <option value="BANK_OVERDRAFT">Overdraft</option>
                            <option value="SHORT_TERM_LOAN">ST Loan</option>
                            <option value="HP_CURRENT">HP (Current)</option>
                            <option value="TRADE_FINANCING">Trade Finance</option>
                            <option value="OTHER">Other</option>
                          </select>
                          <input aria-label="Opening principal (RM)" type="number" value={item.openingBalance} onChange={e => updateShortTermBorrowing(item.id, 'openingBalance', e.target.value)} placeholder="0" style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9 }} />
                          <input aria-label="Drawdown (RM)" type="number" value={item.drawdown} onChange={e => updateShortTermBorrowing(item.id, 'drawdown', e.target.value)} placeholder="0" style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9, background: 'rgba(74,222,128,0.1)' }} />
                          <input aria-label="Principal repaid (RM)" type="number" value={item.repayment} onChange={e => updateShortTermBorrowing(item.id, 'repayment', e.target.value)} placeholder="0" style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9, background: 'rgba(248,113,113,0.1)' }} />
                          <button aria-label="Remove short-term loan" onClick={() => removeShortTermBorrowing(item.id)} style={{ width: 16, height: 16, background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 2, color: '#f87171', cursor: 'pointer', fontSize: 9 }}>×</button>
                        </div>
                      ))}
                      <div className="ac-total" style={{ display: 'grid', gridTemplateColumns: '1fr 140px repeat(3,110px) 26px', gap: 4, padding: '6px', background: 'rgba(251,146,60,0.15)', borderRadius: 4, marginTop: 6, fontSize: 9, fontWeight: 700 }}>
                        <span>Total</span><span></span>
                        <span style={{ fontFamily: 'monospace', color: '#9ca3af', textAlign: 'right' }}>{fmt(subledgerTotals.stBorrOpening || 0).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span style={{ fontFamily: 'monospace', color: '#4ade80', textAlign: 'right' }}>{fmt(shortTermBorrowings.reduce((s, i) => s + (parseFloat(i.drawdown) || 0), 0)).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span style={{ fontFamily: 'monospace', color: '#f87171', textAlign: 'right' }}>{fmt(shortTermBorrowings.reduce((s, i) => s + (parseFloat(i.repayment) || 0), 0)).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span></span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 6px', background: 'rgba(251,146,60,0.25)', borderRadius: 4, marginTop: 4, fontSize: 10, fontWeight: 700 }}>
                        <span>Closing Balance:</span>
                        <span style={{ fontFamily: 'monospace', color: '#fb923c' }}>{fmt(subledgerTotals.shortTermBorrowings || 0)}</span>
                      </div>
                    </>
                  )}
                </div>
              </div> </div>}
              
              {/* Long-Term Borrowings */}
            {register==='Loans' && <div className="ac-panel" data-numbers="3-5" style={{'--ledger-width':'790px'}}>
              <div className="ac-panel-frame" style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <header style={{ padding: '10px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3>Long-term borrowings <small>(RM)</small></h3>
                  <button onClick={addLongTermBorrowing} style={{ padding: '4px 10px', background: 'rgba(168,85,247,0.2)', border: 'none', borderRadius: 4, color: '#a855f7', fontSize: 10, cursor: 'pointer' }}>+ Add Loan</button>
                </header>
                <div className="ac-table-wrap" role="region" aria-label="Long-term borrowings table" tabIndex={0}>
                  {longTermBorrowings.length === 0 ? (
                    <div style={{ padding: 20, textAlign: 'center', color: '#6b7280', fontSize: 11 }}>No long-term borrowings. Click "+ Add Loan" to add term loans, HP, mortgages, etc.</div>
                  ) : (
                    <>
                      <div className="ac-head" style={{ display: 'grid', gridTemplateColumns: '1fr 140px repeat(3,110px) 26px', gap: 4, padding: '4px 6px', background: 'rgba(168,85,247,0.1)', borderRadius: 4, fontSize: 8, fontWeight: 600, color: '#9ca3af', marginBottom: 4 }}>
                        <span>Lender</span><span>Type</span><span style={{ textAlign: 'right' }}>Opening</span><span style={{ textAlign: 'right' }}>Drawdown</span><span style={{ textAlign: 'right' }}>Repaid</span><span></span>
                      </div>
                      {longTermBorrowings.map((item, i) => (
                        <div className="ac-row" key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr 140px repeat(3,110px) 26px', gap: 4, padding: '4px 6px', background: i % 2 ? 'transparent' : 'rgba(17,24,39,0.3)', borderRadius: 4, alignItems: 'center', fontSize: 9 }}>
                          <input value={item.lender} onChange={e => updateLongTermBorrowing(item.id, 'lender', e.target.value)} placeholder="Lender name" style={{ ...inputStyle, padding: '3px 6px', fontSize: 9 }} />
                          <select aria-label="Loan type" value={item.loanType} onChange={e => updateLongTermBorrowing(item.id, 'loanType', e.target.value)} style={{ ...inputStyle, padding: '3px 4px', fontSize: 8, cursor: 'pointer' }}>
                            <option value="TERM_LOAN">Term Loan</option>
                            <option value="HIRE_PURCHASE">Hire Purchase</option>
                            <option value="MORTGAGE">Mortgage</option>
                            <option value="DIRECTORS_LOAN">Directors Loan</option>
                            <option value="RELATED_PARTY_LOAN">Related Party</option>
                            <option value="OTHER">Other</option>
                          </select>
                          <input aria-label="Opening principal (RM)" type="number" value={item.openingBalance} onChange={e => updateLongTermBorrowing(item.id, 'openingBalance', e.target.value)} placeholder="0" style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9 }} />
                          <input aria-label="Drawdown (RM)" type="number" value={item.drawdown} onChange={e => updateLongTermBorrowing(item.id, 'drawdown', e.target.value)} placeholder="0" style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9, background: 'rgba(74,222,128,0.1)' }} />
                          <input aria-label="Principal repaid (RM)" type="number" value={item.repayment} onChange={e => updateLongTermBorrowing(item.id, 'repayment', e.target.value)} placeholder="0" style={{ ...numInputStyle, padding: '3px 4px', fontSize: 9, background: 'rgba(248,113,113,0.1)' }} />
                          <button aria-label="Remove long-term loan" onClick={() => removeLongTermBorrowing(item.id)} style={{ width: 16, height: 16, background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: 2, color: '#f87171', cursor: 'pointer', fontSize: 9 }}>×</button>
                        </div>
                      ))}
                      <div className="ac-total" style={{ display: 'grid', gridTemplateColumns: '1fr 140px repeat(3,110px) 26px', gap: 4, padding: '6px', background: 'rgba(168,85,247,0.15)', borderRadius: 4, marginTop: 6, fontSize: 9, fontWeight: 700 }}>
                        <span>Total</span><span></span>
                        <span style={{ fontFamily: 'monospace', color: '#9ca3af', textAlign: 'right' }}>{fmt(subledgerTotals.ltBorrOpening || 0).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span style={{ fontFamily: 'monospace', color: '#4ade80', textAlign: 'right' }}>{fmt(longTermBorrowings.reduce((s, i) => s + (parseFloat(i.drawdown) || 0), 0)).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span style={{ fontFamily: 'monospace', color: '#f87171', textAlign: 'right' }}>{fmt(longTermBorrowings.reduce((s, i) => s + (parseFloat(i.repayment) || 0), 0)).replace(/^(?:MYR|RM)\s*/, '')}</span>
                        <span></span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 6px', background: 'rgba(168,85,247,0.25)', borderRadius: 4, marginTop: 4, fontSize: 10, fontWeight: 700 }}>
                        <span>Closing Balance:</span>
                        <span style={{ fontFamily: 'monospace', color: '#a855f7' }}>{fmt(subledgerTotals.longTermBorrowings || 0)}</span>
                      </div>
                    </>
                  )}
                </div>
              </div> </div>}

            




















          </div>
        )}

        {/* Balances Tab */}
        {tab === 'balances' && priorOpeningStale && <div className="prior-opening-warning" role="alert">
          <strong>Prior-year changes not applied.</strong> Review the carry-forward before generating statements.
          <button onClick={()=>setTab('priorfs')} style={backBtnStyle}>Review Prior FS →</button>
        </div>}
        {tab === 'balances' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <button onClick={goBack} style={backBtnStyle}>← Subledger</button>
              <span style={{ fontSize: 12, color: '#9ca3af' }}>Enter each named bank and petty cash separately; totals must agree to Prior FS.</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', fontWeight: 700, fontSize: 14 }}>Opening Balances</div>
              <div style={{ padding: 16 }}>

                {/* ── Cash & Banks Opening Balances ── */}
                {banks.length > 0 && (
                  <div style={{ marginBottom: 14, padding: 10, background: 'rgba(17,24,39,0.4)', borderRadius: 8, border: '1px solid rgba(75,85,99,0.25)' }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 8 }}>
                      🏦 Cash &amp; Banks — Opening Balance
                    </div>
                    {banks.map(bank => {
                      const key = `bank_${bank.name.toLowerCase().replace(/\s+/g, '_')}`;
                      const val = ob[key];
                      const bfSugg = suggestedObFromBank[key];
                      return (
                        <div key={key} style={{ display:'grid', gridTemplateColumns:'1fr 150px', gap:8, alignItems:'center', padding:'4px 0', borderBottom:'1px solid rgba(75,85,99,0.1)' }}>
                          <div>
                            <span style={{ fontSize:11, fontWeight:600, color:'#e5e7eb' }}>{bank.name}</span>
                            {bank.accNo && <span style={{ fontSize:9, color:'#6b7280', marginLeft:5 }}>···{bank.accNo.slice(-4)}</span>}
                            {bfSugg && <span onClick={() => { setOb(p=>({...p,[key]:bfSugg.amount})); setSuggestedObFromBank(p=>{const n={...p};delete n[key];return n;}); }} style={{ marginLeft:8, fontSize:9, color:'#E85525', background:'rgba(232,85,37,0.12)', border:'1px solid rgba(232,85,37,0.35)', padding:'1px 6px', borderRadius:3, cursor:'pointer' }}>💡 B/F: RM {bfSugg.amount.toLocaleString('en-MY')} ✓</span>}
                          </div>
                          <input type="number" placeholder="0.00" value={val !== undefined ? val : ''} step="0.01"
                            onChange={e => { const v=e.target.value===''?undefined:parseFloat(e.target.value); setOb(p=>{const n={...p}; if(v===undefined||isNaN(v))delete n[key]; else n[key]=v; return n;}); }}
                            style={{ background:'rgba(17,24,39,0.7)', border:`1px solid ${bfSugg?'rgba(232,85,37,0.5)':val!==undefined?'rgba(52,211,153,0.35)':'rgba(75,85,99,0.4)'}`, borderRadius:5, color:'#34d399', fontFamily:'monospace', fontWeight:700, fontSize:11, padding:'4px 8px', width:'100%', textAlign:'right' }}
                          />
                        </div>
                      );
                    })}
                    {/* Petty Cash row */}
                    <div style={{ display:'grid', gridTemplateColumns:'1fr 150px', gap:8, alignItems:'center', padding:'4px 0', borderBottom:'1px solid rgba(75,85,99,0.1)' }}>
                      <span style={{ fontSize:11, fontWeight:600, color:'#e5e7eb' }}>💵 Petty Cash (on hand)</span>
                      <input type="number" placeholder="0.00" value={ob['cash_on_hand'] !== undefined ? ob['cash_on_hand'] : ''} step="0.01"
                        onChange={e => { const v=e.target.value===''?undefined:parseFloat(e.target.value); setOb(p=>{const n={...p}; if(v===undefined||isNaN(v))delete n['cash_on_hand']; else n['cash_on_hand']=v; return n;}); }}
                        style={{ background:'rgba(17,24,39,0.7)', border:'1px solid rgba(75,85,99,0.4)', borderRadius:5, color:'#34d399', fontFamily:'monospace', fontWeight:700, fontSize:11, padding:'4px 8px', width:'100%', textAlign:'right' }}
                      />
                    </div>
                    {/* Total */}
                    {(() => {
                      const total = banks.reduce((s,b) => s + (parseFloat(ob[`bank_${b.name.toLowerCase().replace(/\s+/g,'_')}`]) || 0), 0) + (parseFloat(ob['cash_on_hand']) || 0);
                      return (
                        <div style={{ display:'flex', justifyContent:'space-between', padding:'6px 0 2px', marginTop:4 }}>
                          <span style={{ fontSize:10, fontWeight:700, color:'#9ca3af' }}>Total Cash &amp; Banks</span>
                          <span style={{ fontFamily:'monospace', fontWeight:800, fontSize:12, color:'#34d399' }}>RM {total.toLocaleString('en-MY', {minimumFractionDigits:2})}</span>
                        </div>
                      );
                    })()}
                    <div style={{ fontSize:9, color:'#6b7280', marginTop:5 }}>These values set the opening balance for each bank. Also editable per month in the 🏷️ Classify tab.</div>
                  </div>
                )}

                {/* ── Suggested Opening Balances from Bank Statements ── */}
                {Object.keys(suggestedObFromBank).length > 0 && (
                  <div style={{ marginBottom: 12, background: 'rgba(232,85,37,0.08)', border: '1px solid rgba(232,85,37,0.35)', borderRadius: 8, padding: 10 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#E85525', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                      💡 Suggested Opening Balances
                      <span style={{ fontSize: 9, fontWeight: 400, color: '#9ca3af' }}>— detected from Balance B/F in your uploaded statements</span>
                    </div>
                    {Object.entries(suggestedObFromBank).map(([key, suggestion]) => {
                      const currentVal = ob[key];
                      const alreadyMatches = currentVal !== undefined && Math.abs(currentVal - suggestion.amount) < 0.01;
                      return (
                        <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid rgba(232,85,37,0.15)' }}>
                          <div style={{ flex: 1 }}>
                            <span style={{ fontSize: 11, color: '#e5e7eb', textTransform: 'capitalize' }}>{key.replace(/_/g, ' ')}</span>
                            <span style={{ fontSize: 10, color: '#9ca3af', marginLeft: 6 }}>({suggestion.bankName} · {suggestion.month})</span>
                          </div>
                          <span style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 700, color: '#E85525' }}>RM {suggestion.amount.toLocaleString('en-MY')}</span>
                          {alreadyMatches ? (
                            <span style={{ fontSize: 10, color: '#34d399', background: 'rgba(52,211,153,0.15)', padding: '2px 8px', borderRadius: 4 }}>✓ Applied</span>
                          ) : (
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button
                                onClick={() => {
                                  setOb(prev => ({ ...prev, [key]: suggestion.amount }));
                                  setSuggestedObFromBank(prev => { const n = { ...prev }; delete n[key]; return n; });
                                }}
                                style={{ padding: '3px 10px', background: 'linear-gradient(135deg, #E85525, #c94419)', border: 'none', borderRadius: 4, color: '#fff', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}
                              >✓ Apply</button>
                              <button
                                onClick={() => setSuggestedObFromBank(prev => { const n = { ...prev }; delete n[key]; return n; })}
                                style={{ padding: '3px 8px', background: 'rgba(75,85,99,0.3)', border: '1px solid rgba(75,85,99,0.4)', borderRadius: 4, color: '#9ca3af', fontSize: 10, cursor: 'pointer' }}
                              >✗</button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <div style={{ fontSize: 9, color: '#9ca3af', marginTop: 6 }}>
                      💬 If the amount looks correct, click ✓ Apply. If not, close with ✗ and enter manually below.
                    </div>
                  </div>
                )}

                {/* ── Manual OB entry ── */}
                <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
                  <input placeholder="Account" value={newOb.acc} onChange={e => setNewOb(p => ({ ...p, acc: e.target.value }))} style={{ ...inputStyle, flex: 1 }} />
                  <input type="number" placeholder="Amount" value={newOb.amt} onChange={e => setNewOb(p => ({ ...p, amt: e.target.value }))} style={{ ...inputStyle, width: 100 }} />
                  <button onClick={addOb} style={{ padding: '6px 12px', background: 'linear-gradient(135deg, #6366f1, #4f46e5)', border: 'none', borderRadius: 6, color: '#fff', fontWeight: 700, cursor: 'pointer' }}>+</button>
                </div>
                {Object.keys(ob).length === 0 ? (
                  <div style={{ padding: 16, textAlign: 'center', color: '#6b7280', fontSize: 12 }}>No balances. Use "Prior FS" tab or apply a suggestion above.</div>
                ) : (
                  <div style={{ maxHeight: 260, overflowY: 'auto' }}>
                    {/* Column headers */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px 22px', gap: 4, padding: '3px 8px', borderBottom: '1px solid rgba(75,85,99,0.2)', marginBottom: 3 }}>
                      <span style={{ fontSize: 9, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 1 }}>Account</span>
                      <span style={{ fontSize: 9, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 1, textAlign: 'right' }}>Amount (RM)</span>
                      <span />
                    </div>
                    {Object.entries(ob).map(([a, v], i) => {
                      const hasSuggestion = suggestedObFromBank[a] && Math.abs((suggestedObFromBank[a]?.amount || 0) - v) > 0.01;
                      const isBankAcc = a.startsWith('bank_') || a === 'cash_on_hand';
                      return (
                        <div key={a} style={{ display: 'grid', gridTemplateColumns: '1fr 120px 22px', gap: 4, alignItems: 'center', padding: '4px 8px', background: i % 2 ? 'transparent' : 'rgba(17,24,39,0.3)', borderRadius: 4 }}>
                          {/* Account label */}
                          <div>
                            <span style={{ fontSize: 11, textTransform: 'capitalize', color: '#e5e7eb' }}>{a.replace(/_/g, ' ')}</span>
                            {hasSuggestion && (
                              <span
                                title={`B/F from ${suggestedObFromBank[a]?.bankName} ${suggestedObFromBank[a]?.month} statement — click to apply`}
                                onClick={() => {
                                  setOb(prev => ({ ...prev, [a]: suggestedObFromBank[a].amount }));
                                  setSuggestedObFromBank(prev => { const n={...prev}; delete n[a]; return n; });
                                }}
                                style={{ marginLeft: 6, fontSize: 9, color: '#E85525', background: 'rgba(232,85,37,0.15)', border: '1px solid rgba(232,85,37,0.35)', padding: '1px 5px', borderRadius: 3, cursor: 'pointer' }}
                              >
                                💡 B/F: {Number(suggestedObFromBank[a].amount).toLocaleString('en-MY')} ✓
                              </span>
                            )}
                          </div>
                          {/* Inline editable amount */}
                          <input
                            type="number"
                            value={v}
                            step="0.01"
                            onChange={e => setOb(prev => ({ ...prev, [a]: parseFloat(e.target.value) || 0 }))}
                            style={{
                              background: 'rgba(17,24,39,0.6)',
                              border: `1px solid ${hasSuggestion ? 'rgba(232,85,37,0.4)' : 'rgba(75,85,99,0.4)'}`,
                              borderRadius: 4,
                              color: v >= 0 ? '#34d399' : '#f87171',
                              fontFamily: 'monospace',
                              fontWeight: 600,
                              fontSize: 11,
                              padding: '3px 6px',
                              width: '100%',
                              textAlign: 'right',
                            }}
                          />
                          {/* Delete */}
                          <button
                            onClick={() => setOb(prev => { const n={...prev}; delete n[a]; return n; })}
                            title="Remove this opening balance"
                            style={{ background:'none', border:'none', color:'#6b7280', cursor:'pointer', fontSize:14, padding:'0 2px', lineHeight:1 }}
                          >×</button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', fontWeight: 700, fontSize: 14 }}>Generate</div>
              <div style={{ padding: 16 }}>
                {[['Banks', banks.length], ['Transactions', txs.length], ['Opening Balances', Object.keys(ob).length], ['Suspense', txs.filter(t => FSEngine.classify(t.description, t.amount).code === 'SUSPENSE').length]].map(([l, v], i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid rgba(75,85,99,0.15)', fontSize: 12 }}>
                    <span>{l}</span><span style={{ fontWeight: 600 }}>{v}</span>
                  </div>
                ))}
                <button onClick={run} disabled={!hasLedgerInput || busy} style={{ width: '100%', marginTop: 16, padding: '12px', background: hasLedgerInput ? 'linear-gradient(135deg, #8b5cf6, #7c3aed)' : 'rgba(75,85,99,0.3)', border: 'none', borderRadius: 8, color: '#fff', fontSize: 14, fontWeight: 700, cursor: hasLedgerInput ? 'pointer' : 'not-allowed' }}>
                  {busy ? '⚙️ Processing...' : '🚀 Generate FS'}
                </button>
              </div>
            </div>
          </div>
          </div>
        )}

        {/* Journal Tab */}
        {tab === 'journal' && res && (
          <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <button onClick={goBack} style={backBtnStyle}>← Back</button>
                <span style={{ fontWeight: 700, fontSize: 14 }}>Journal Entries</span>
                <span style={{ background: 'rgba(52,211,153,0.2)', color: '#34d399', padding: '2px 8px', borderRadius: 8, fontSize: 10, fontWeight: 600 }}>{res.jes.length}</span>
                <span style={{ fontSize: 9, color: '#6b7280' }}>
                  (Bank: {res.jes.filter(j => j.documentType === 'BT').length} | Cash: {res.jes.filter(j => j.source === 'Cash').length} | Matched transfers: {res.jes.filter(j => j.documentType === 'CV/BT').length} | Other: {res.jes.filter(j => !j.documentType).length})
                </span>
              </div>
              <button onClick={goNext} style={nextBtnStyle}>Trial Balance →</button>
            </div>
            {(res.postingIssues?.length > 0 || res.controlIssues?.length > 0) && <aside role="alert" style={{ margin: 12, padding: 12, color: '#fbbf24', border: '1px solid #a16207' }}>
              <strong>Resolve these items before exporting statements</strong>
              <ul>{res.postingIssues?.map((issue, i) => <li key={'p' + i}>{issue}</li>)}
                {res.controlIssues?.map(({label, posted, expected}, i) => <li key={'c' + i}>{label}: trial balance {fmt(posted)}, schedule {fmt(expected)}.</li>)}
              </ul>
            </aside>}
            <div style={{ padding: 12, maxHeight: 450, overflowY: 'auto' }}>
              {res.jes.map((je, i) => (
                <div key={i} style={{ marginBottom: 8, background: 'rgba(17,24,39,0.4)', borderRadius: 6, border: je.source === 'Cash' ? '1px solid rgba(251,191,36,0.3)' : '1px solid rgba(75,85,99,0.2)', overflow: 'hidden' }}>
                  <div style={{ padding: '6px 10px', borderBottom: '1px solid rgba(75,85,99,0.15)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ background: 'rgba(99,102,241,0.2)', color: '#a5b4fc', padding: '1px 5px', borderRadius: 3, fontSize: 8, fontFamily: 'monospace' }}>JE-{String(i + 1).padStart(3, '0')}</span>
                      {je.ref && <span style={{ background: 'rgba(251,191,36,0.2)', color: '#fbbf24', padding: '1px 5px', borderRadius: 3, fontSize: 8 }}>{je.ref}</span>}
                      {je.bankReference && <span title={je.bankDescription} style={{ color: '#a5b4fc', fontSize: 8 }}>{je.bank} statement: {je.bankReference}</span>}
                      <span style={{ color: '#9ca3af', fontSize: 9 }}>{je.date}</span>
                      <span style={{ background: je.source === 'Cash' ? 'rgba(251,191,36,0.2)' : 'rgba(99,102,241,0.1)', color: je.source === 'Cash' ? '#fbbf24' : '#6b7280', padding: '1px 4px', borderRadius: 3, fontSize: 8 }}>{je.source === 'Cash' ? '💵 Cash' : je.documentType === 'BT' ? `🏦 ${je.bank}` : je.source}</span>
                      <span>{je.desc.substring(0, 35)}</span>
                    </div>
                    <span style={{ background: 'rgba(139,92,246,0.2)', color: '#c4b5fd', padding: '1px 6px', borderRadius: 3, fontSize: 8, fontWeight: 600 }}>{je.cls}</span>
                  </div>
                  <div style={{ padding: '4px 10px' }}>
                    {je.entries.map((e, j) => (
                      <div key={j} style={{ display: 'grid', gridTemplateColumns: '130px 1fr 1fr', padding: '2px 0', fontSize: 10 }}>
                        <span style={{ paddingLeft: e.dr > 0 ? 0 : 12, textTransform: 'capitalize' }}>{e.acc.replace(/_/g, ' ')}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace', color: e.dr > 0 ? '#e5e7eb' : '#6b7280' }}>{e.dr > 0 ? fmt(e.dr) : '-'}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace', color: e.cr > 0 ? '#e5e7eb' : '#6b7280' }}>{e.cr > 0 ? fmt(e.cr) : '-'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Trial Balance Tab */}
        {tab === 'trial' && res && (
          <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <button onClick={goBack} style={backBtnStyle}>← Back</button>
                <span style={{ fontWeight: 700, fontSize: 14 }}>Trial Balance</span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => exportTrialBalance('xlsx')} style={{ padding: '6px 12px', background: 'linear-gradient(135deg, #7c3aed, #8b5cf6)', border: 'none', borderRadius: 6, color: '#fff', fontSize: 11, cursor: 'pointer', fontWeight: 600 }}>
                  📊 Export TB (Excel)
                </button>
                <button onClick={() => exportTrialBalance('csv')} style={{ padding: '6px 12px', background: 'rgba(124,58,237,0.3)', border: '1px solid rgba(139,92,246,0.5)', borderRadius: 6, color: '#c4b5fd', fontSize: 11, cursor: 'pointer', fontWeight: 600 }}>
                  📊 Export TB (CSV)
                </button>
                <button onClick={goNext} style={nextBtnStyle}>Income Statement →</button>
              </div>
            </div>
            <div style={{ padding: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '140px repeat(5, 1fr)', padding: '6px 10px', background: 'rgba(99,102,241,0.1)', borderRadius: 4, fontSize: 9, fontWeight: 600, color: '#9ca3af', marginBottom: 4 }}>
                <span>Account</span><span style={{ textAlign: 'right' }}>Opening</span><span style={{ textAlign: 'right' }}>Debit</span><span style={{ textAlign: 'right' }}>Credit</span><span style={{ textAlign: 'right' }}>Closing</span><span style={{ textAlign: 'right' }}>Dr/Cr</span>
              </div>
              {[...tbGroups.values()].map((r, i) => (
                <div key={r.acc} style={{ display: 'grid', gridTemplateColumns: '140px repeat(5, 1fr)', padding: '5px 10px', background: i % 2 ? 'transparent' : 'rgba(17,24,39,0.3)', borderRadius: 4, fontSize: 10 }}>
                  <span title={r.keys.join(' + ')}>{chartCodeFor(r.acc) || 'UNMAPPED'} · {accountLabel(r.acc)}</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>{fmt(r.op)}</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(r.dr)}</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(r.cr)}</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace', fontWeight: 600, color: r.cl >= 0 ? '#34d399' : '#f87171' }}>{fmt(Math.abs(r.cl))}</span>
                  <span style={{ textAlign: 'right', fontSize: 8, fontWeight: 600, color: r.cl >= 0 ? '#a5b4fc' : '#f9a8d4' }}>{r.cl >= 0 ? 'DR' : 'CR'}</span>
                </div>
              ))}
              {/* TB Totals Row */}
              {(() => {
                const totalOp  = res.tb.reduce((s, r) => s + (r.op || 0), 0);
                const totalDr  = res.tb.reduce((s, r) => s + (r.dr || 0), 0);
                const totalCr  = res.tb.reduce((s, r) => s + (r.cr || 0), 0);
                const totalCl  = res.tb.reduce((s, r) => s + (r.cl || 0), 0);
                const balanced = Math.abs(totalCl) < 0.01;
                return (
                  <>
                    <div style={{ height: 1, background: 'rgba(99,102,241,0.4)', margin: '6px 0' }} />
                    <div style={{ display: 'grid', gridTemplateColumns: '140px repeat(5, 1fr)', padding: '6px 10px', background: balanced ? 'rgba(52,211,153,0.08)' : 'rgba(248,113,113,0.08)', borderRadius: 4, fontSize: 10, fontWeight: 700 }}>
                      <span style={{ color: balanced ? '#34d399' : '#f87171' }}>TOTAL {balanced ? '✓' : '⚠'}</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>{fmt(totalOp)}</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#a5b4fc' }}>{fmt(totalDr)}</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#a5b4fc' }}>{fmt(totalCr)}</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', color: balanced ? '#34d399' : '#f87171' }}>{fmt(Math.abs(totalCl))}</span>
                      <span style={{ textAlign: 'right', fontSize: 8, fontWeight: 600, color: balanced ? '#34d399' : '#f87171' }}>{balanced ? 'BALANCED' : totalCl >= 0 ? 'DR' : 'CR'}</span>
                    </div>
                    {!balanced && (
                      <div style={{ margin: '6px 10px 2px', fontSize: 9, color: '#f87171', background: 'rgba(248,113,113,0.08)', border: '1px solid rgba(248,113,113,0.2)', borderRadius: 4, padding: '4px 8px' }}>
                        TB out of balance by {fmt(Math.abs(totalCl))} — check for unbalanced opening balances or journal entries
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        )}

        {/* Income Statement Tab */}
        {tab === 'income' && res && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <button onClick={goBack} style={backBtnStyle}>← Trial Balance</button>
              <button onClick={goNext} style={nextBtnStyle}>Balance Sheet →</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 16 }}>
            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'linear-gradient(135deg, rgba(52,211,153,0.1), rgba(99,102,241,0.1))' }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{companyName || 'Company Name'}</div>
              <div style={{ fontWeight: 600, fontSize: 12, color: '#a5b4fc', marginTop: 2 }}>Statement of Profit or Loss</div>
              <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 4 }}>For the financial year ended {fyeDisplay} • {config?.standard}</div>
            </div>
            <div style={{ padding: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 110px', padding: '8px 12px', background: 'rgba(99,102,241,0.1)', borderRadius: 6, marginBottom: 8 }}>
                <span style={{ fontSize: 10, fontWeight: 600 }}></span>
                <span style={{ fontSize: 10, fontWeight: 600, textAlign: 'right' }}>{currentYear}</span>
                <span style={{ fontSize: 10, fontWeight: 600, textAlign: 'right', color: '#9ca3af' }}>{priorFSYear}</span>
              </div>
              
              {/* Dynamic IS based on priorISItems structure */}
              {(() => {
                const rows = [];
                const details = res.is.details || {};
                
                // Helper to check if row should be shown (has CY or PY value)
                const hasValue = (cy, py) => (cy !== 0 && cy !== null) || (py !== 0 && py !== null);
                
                // Revenue section - only show items with values
                const revenueItems = priorISItems.filter(i => i.section === 'revenue' || i.type === 'revenue');
                let hasRevenueDetails = false;
                revenueItems.forEach((item) => {
                  const pyVal = parseFloat(item.value) || 0;
                  const cyVal = details[item.id] || 0;
                  if (hasValue(cyVal, pyVal)) {
                    rows.push({ l: item.label, cy: cyVal, py: pyVal });
                    hasRevenueDetails = true;
                  }
                });
                // Show total only if there are details or aggregate has value
                if (hasRevenueDetails || hasValue(res.is.rev, priorCalc.revenue)) {
                  if (!hasRevenueDetails && hasValue(res.is.rev, priorCalc.revenue)) {
                    rows.push({ l: 'Revenue', cy: res.is.rev, py: priorCalc.revenue });
                  } else if (hasRevenueDetails) {
                    rows.push({ l: 'Total Revenue', cy: res.is.rev, py: priorCalc.revenue, b: true });
                  }
                }
                
                // Cost of Sales - only show items with values
                const cosItems = priorISItems.filter(i => i.section === 'cost_of_sales' || i.type === 'cogs');
                let hasCosDetails = false;
                cosItems.forEach((item) => {
                  const pyVal = parseFloat(item.value) || 0;
                  const cyVal = details[item.id] || 0;
                  if (hasValue(cyVal, pyVal)) {
                    rows.push({ l: item.label, cy: -cyVal, py: -pyVal });
                    hasCosDetails = true;
                  }
                });
                if (hasCosDetails || hasValue(res.is.cos, priorCalc.cos)) {
                  if (!hasCosDetails && hasValue(res.is.cos, priorCalc.cos)) {
                    rows.push({ l: 'Cost of Sales', cy: -res.is.cos, py: -priorCalc.cos });
                  } else if (hasCosDetails) {
                    rows.push({ l: 'Total Cost of Sales', cy: -res.is.cos, py: -priorCalc.cos, b: true });
                  }
                }
                
                // Gross Profit - always show if revenue or COS exists
                if (hasValue(res.is.rev, priorCalc.revenue) || hasValue(res.is.cos, priorCalc.cos)) {
                  rows.push({ l: 'Gross Profit', cy: res.is.gp, py: priorCalc.gp, b: true, h: true });
                }
                
                // Operating Expenses section - only show items with values
                const expenseItems = priorISItems.filter(i => i.section === 'operating_expenses' || i.type === 'expense');
                let hasExpDetails = false;
                let totalPyExp = 0;
                const expRows = [];
                expenseItems.forEach(item => {
                  const pyVal = parseFloat(item.value) || 0;
                  totalPyExp += pyVal;
                  const cyVal = details[item.id] || 0;
                  if (hasValue(cyVal, pyVal)) {
                    const isDep = item.id === 'DEPRECIATION';
                    expRows.push({ 
                      l: `  - ${item.label}`, 
                      cy: isDep ? -(res.is.dep || cyVal) : -cyVal, 
                      py: -pyVal, 
                      indent: true, 
                      dep: isDep 
                    });
                    hasExpDetails = true;
                  }
                });
                if (hasExpDetails || hasValue(res.is.adm, totalPyExp)) {
                  rows.push({ l: 'Operating Expenses:', cy: null, py: null, sub: true });
                  rows.push(...expRows);
                  rows.push({ l: 'Total Operating Expenses', cy: -res.is.adm, py: -totalPyExp, b: true });
                }
                
                // Operating Profit - show if there are any revenue/expenses
                if (hasValue(res.is.op, priorCalc.op)) {
                  rows.push({ l: 'Operating Profit', cy: res.is.op, py: priorCalc.op || 0, b: true, h: true });
                }
                
                // Other Income - only show items with values
                const oiItems = priorISItems.filter(i => i.section === 'other_income' || i.type === 'other_income');
                let hasOiDetails = false;
                oiItems.forEach(item => {
                  const pyVal = parseFloat(item.value) || 0;
                  const cyVal = details[item.id] || 0;
                  if (hasValue(cyVal, pyVal)) {
                    rows.push({ l: item.label, cy: cyVal, py: pyVal });
                    hasOiDetails = true;
                  }
                });
                if (hasOiDetails) {
                  rows.push({ l: 'Total Other Income', cy: res.is.oi, py: priorCalc.oi, b: true });
                } else if (hasValue(res.is.oi, priorCalc.oi)) {
                  rows.push({ l: 'Other Income', cy: res.is.oi, py: priorCalc.oi });
                }
                
                // Other Expenses - only show items with values
                const oeItems = priorISItems.filter(i => i.section === 'other_expenses' || i.type === 'other_expense');
                let hasOeDetails = false;
                oeItems.forEach(item => {
                  const pyVal = parseFloat(item.value) || 0;
                  const cyVal = details[item.id] || 0;
                  if (hasValue(cyVal, pyVal)) {
                    rows.push({ l: item.label, cy: -cyVal, py: -pyVal });
                    hasOeDetails = true;
                  }
                });
                if (hasOeDetails) {
                  rows.push({ l: 'Total Other Expenses', cy: -res.is.oe, py: -priorCalc.oe, b: true });
                } else if (hasValue(res.is.oe, priorCalc.oe)) {
                  rows.push({ l: 'Other Expenses', cy: -res.is.oe, py: -priorCalc.oe });
                }
                
                // Finance Costs - only show items with values
                const finItems = priorISItems.filter(i => i.section === 'finance_costs' || i.type === 'finance');
                let hasFinDetails = false;
                finItems.forEach(item => {
                  const pyVal = parseFloat(item.value) || 0;
                  const cyVal = details[item.id] || 0;
                  if (hasValue(cyVal, pyVal)) {
                    rows.push({ l: item.label, cy: -cyVal, py: -pyVal });
                    hasFinDetails = true;
                  }
                });
                if (hasFinDetails) {
                  rows.push({ l: 'Total Finance Costs', cy: -res.is.fin, py: -priorCalc.fin, b: true });
                } else if (hasValue(res.is.fin, priorCalc.fin)) {
                  rows.push({ l: 'Finance Costs', cy: -res.is.fin, py: -priorCalc.fin });
                }
                
                // Profit Before Tax - always show
                rows.push({ l: 'Profit Before Tax', cy: res.is.pbt, py: priorCalc.pbt || 0, b: true, h: true });
                
                // Tax - only show if there's tax
                if (hasValue(res.is.tax, priorCalc.tax)) {
                  rows.push({ l: `Tax (${config?.taxInfo || '24%'})`, cy: -res.is.tax, py: -priorCalc.tax });
                }
                
                // Net Profit - always show
                rows.push({ l: 'Net Profit/(Loss)', cy: res.is.np, py: priorCalc.np || 0, b: true, p: true });
                
                return rows.map((x, i) => (
                  x.sub ? (
                    <div key={i} style={{ padding: '6px 12px', fontSize: 10, fontWeight: 600, color: '#9ca3af' }}>{x.l}</div>
                  ) : (
                    <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 110px 110px', padding: x.h || x.p ? '8px 12px' : '5px 12px', background: x.p ? 'linear-gradient(135deg, rgba(52,211,153,0.2), rgba(99,102,241,0.2))' : x.h ? 'rgba(99,102,241,0.08)' : 'transparent', borderRadius: x.h || x.p ? 6 : 0, marginTop: x.h || x.p ? 4 : 0 }}>
                      <span style={{ fontWeight: x.b ? 700 : 500, fontSize: x.p ? 12 : 11, color: x.indent ? '#9ca3af' : (x.dep ? '#fbbf24' : '#e5e7eb') }}>{x.l}</span>
                      <span style={{ fontWeight: x.b ? 700 : 500, fontFamily: 'monospace', fontSize: x.p ? 12 : (x.indent ? 10 : 11), textAlign: 'right', color: x.cy === null ? 'transparent' : (x.cy >= 0 ? (x.p ? '#34d399' : (x.dep ? '#fbbf24' : '#e5e7eb')) : '#f87171') }}>
                        {x.cy === null ? '-' : (x.cy < 0 ? `(${fmt(Math.abs(x.cy))})` : fmt(x.cy))}
                      </span>
                      <span style={{ fontFamily: 'monospace', fontSize: 10, textAlign: 'right', color: x.dep ? '#fbbf24' : '#9ca3af' }}>
                        {x.py !== undefined && x.py !== null ? (x.py < 0 ? `(${fmt(Math.abs(x.py))})` : fmt(x.py)) : '-'}
                      </span>
                    </div>
                  )
                ));
              })()}
              
              {/* Subledger Note */}
              {(res.is.dep || 0) > 0 && (
                <div style={{ marginTop: 12, padding: 8, background: 'rgba(251,191,36,0.1)', borderRadius: 6, fontSize: 9, color: '#fbbf24' }}>
                  📝 Current year depreciation of {fmt(res.is.dep)} sourced from PPE Register (Subledger)
                </div>
              )}
            </div>
          </div>
          
          {/* Issues & Suggestions Panel for P&L */}
          <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'rgba(251,191,36,0.1)' }}>
              <div style={{ fontWeight: 700, fontSize: 13, color: '#fbbf24' }}>🔍 Issues & Suggestions</div>
            </div>
            <div style={{ padding: 12, maxHeight: 500, overflowY: 'auto' }}>
              {(() => {
                const issues = [];
                const suggestions = [];
                
                // Check for suspense items
                if (res.susp && res.susp.length > 0) {
                  issues.push({
                    type: 'error',
                    title: `${res.susp.length} Unclassified Transaction(s)`,
                    desc: 'Some transactions are in Suspense and not included in the financial statements.',
                    fix: 'Go to the Classify tab and assign appropriate classifications to all suspense items.'
                  });
                }
                
                // Check gross profit margin
                if (res.is.rev > 0) {
                  const gpMargin = (res.is.gp / res.is.rev) * 100;
                  if (gpMargin < 10) {
                    suggestions.push({
                      type: 'warning',
                      title: `Low Gross Profit Margin (${gpMargin.toFixed(1)}%)`,
                      desc: 'Gross profit margin is below 10%, which may indicate pricing or cost issues.',
                      fix: 'Review pricing strategy and supplier costs. Consider if all COGS items are correctly classified.'
                    });
                  } else if (gpMargin > 80) {
                    suggestions.push({
                      type: 'info',
                      title: `High Gross Profit Margin (${gpMargin.toFixed(1)}%)`,
                      desc: 'Very high margin - typical for services but unusual for trading.',
                      fix: 'Verify that all direct costs are captured in Cost of Sales. Service businesses typically show high margins.'
                    });
                  }
                }
                
                // Check if there's revenue but no expenses
                if (res.is.rev > 0 && res.is.adm === 0) {
                  suggestions.push({
                    type: 'warning',
                    title: 'No Operating Expenses Recorded',
                    desc: 'Revenue exists but no operating expenses. This is unusual for most businesses.',
                    fix: 'Check if expense transactions are correctly classified. Most businesses have staff costs, utilities, etc.'
                  });
                }
                
                // Check for negative profit before tax
                if (res.is.pbt < 0) {
                  suggestions.push({
                    type: 'info',
                    title: `Loss Before Tax: ${fmt(Math.abs(res.is.pbt))}`,
                    desc: 'The business is reporting a loss for this period.',
                    fix: 'This may be normal for startups or seasonal businesses. Review if all revenue is captured and expenses are reasonable.'
                  });
                }
                
                // Check expense to revenue ratio
                if (res.is.rev > 0) {
                  const expRatio = (res.is.adm / res.is.rev) * 100;
                  if (expRatio > 50) {
                    suggestions.push({
                      type: 'info',
                      title: `High Operating Expenses (${expRatio.toFixed(1)}% of Revenue)`,
                      desc: 'Operating expenses exceed 50% of revenue.',
                      fix: 'Review expense classifications. Some items classified as expenses might be COGS or capital expenditure.'
                    });
                  }
                }
                
                // No issues
                  if (!reportReady) return null;
                if (issues.length === 0 && suggestions.length === 0) {
                  return (
                    <div style={{ padding: 20, textAlign: 'center' }}>
                      <div style={{ fontSize: 32, marginBottom: 8 }}>✅</div>
                      <div style={{ fontSize: 12, color: '#34d399', fontWeight: 600 }}>All Clear!</div>
                      <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 4 }}>No issues detected with income statement</div>
                    </div>
                  );
                }
                
                return [...issues, ...suggestions].map((item, i) => (
                  <div key={i} style={{ 
                    padding: 12, 
                    marginBottom: 8, 
                    background: item.type === 'error' ? 'rgba(239,68,68,0.1)' : item.type === 'warning' ? 'rgba(251,191,36,0.1)' : 'rgba(99,102,241,0.1)',
                    border: `1px solid ${item.type === 'error' ? 'rgba(239,68,68,0.3)' : item.type === 'warning' ? 'rgba(251,191,36,0.3)' : 'rgba(99,102,241,0.3)'}`,
                    borderRadius: 8
                  }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: item.type === 'error' ? '#f87171' : item.type === 'warning' ? '#fbbf24' : '#a5b4fc', marginBottom: 4 }}>
                      {item.type === 'error' ? '❌' : item.type === 'warning' ? '⚠️' : 'ℹ️'} {item.title}
                    </div>
                    <div style={{ fontSize: 10, color: '#d1d5db', marginBottom: 6 }}>{item.desc}</div>
                    <div style={{ fontSize: 9, color: '#9ca3af', padding: 8, background: 'rgba(0,0,0,0.2)', borderRadius: 4 }}>
                      💡 <strong>Suggestion:</strong> {item.fix}
                    </div>
                  </div>
                ));
              })()}
            </div>
          </div>
          </div>
          </div>
        )}

        {/* Balance Sheet Tab */}
        {tab === 'balance' && res && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <button onClick={goBack} style={backBtnStyle}>← Income Statement</button>
              <button onClick={goNext} style={nextBtnStyle}>Cash Flow →</button>
            </div>
            
            {/* Balance Sheet Header */}
            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', padding: '12px 16px', marginBottom: 16, textAlign: 'center' }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{companyName || 'Company Name'}</div>
              <div style={{ fontWeight: 600, fontSize: 12, color: '#a5b4fc', marginTop: 2 }}>Statement of Financial Position</div>
              <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 4 }}>As at {fyeDisplay} • {config?.standard}</div>
              {/* Balance Check Indicator */}
              {(() => {
                const totA = res.bs.totA || 0;
                const totLE = (res.bs.totL || 0) + (res.bs.totE || 0);
                const diff = totA - totLE;
                const isBalanced = Math.abs(diff) < 1;
                return (
                  <div style={{ marginTop: 8, padding: '6px 12px', borderRadius: 6, display: 'inline-block', background: isBalanced ? 'rgba(52,211,153,0.15)' : 'rgba(239,68,68,0.15)', border: isBalanced ? '1px solid rgba(52,211,153,0.3)' : '1px solid rgba(239,68,68,0.3)' }}>
                    <span style={{ fontSize: 10, fontWeight: 600, color: isBalanced ? '#34d399' : '#f87171' }}>
                      {isBalanced ? '✓ Balanced' : `⚠ Difference: ${fmt(diff)}`}
                    </span>
                  </div>
                );
              })()}
            </div>
            
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'linear-gradient(135deg, rgba(99,102,241,0.1), rgba(139,92,246,0.1))', fontWeight: 700, fontSize: 14 }}>Assets</div>
              <div style={{ padding: 16 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', marginBottom: 8, fontSize: 10, fontWeight: 600, color: '#9ca3af' }}>
                  <span></span><span style={{ textAlign: 'right' }}>{currentYear}</span><span style={{ textAlign: 'right' }}>{priorFSYear}</span>
                </div>
                
                {/* Non-Current Assets - Dynamic based on priorBSItems */}
                {(() => {
                  const ncaItems = priorBSItems.filter(i => i.type === 'nca');
                  
                  // V10: Check if we have PPE data (from OB or subledger)
                  const hasPPEFromOB = (res.bs.ppe_cost > 0 || res.bs.ppe > 0);
                  const hasPPEFromSubledger = (subledgerTotals.ppe.cost > 0);
                  const hasPPE = hasPPEFromOB || hasPPEFromSubledger;
                  
                  // V10: Get prior year PPE values from priorBSItems
                  const pyPPECost = parseFloat(ncaItems.find(i => i.id === 'PPE_COST')?.value) || 0;
                  const pyPPEAccDep = parseFloat(ncaItems.find(i => i.id === 'PPE_ACC_DEP')?.value) || 0;
                  const pyPPENBV = pyPPECost - pyPPEAccDep;
                  
                  const hasAnyNCA = ncaItems.some(i => {
                    const pyVal = parseFloat(i.value) || 0;
                    let cyVal = 0;
                    if (i.id === 'PPE_COST') cyVal = res.bs.ppe_cost || 0;
                    else if (i.id === 'PPE_ACC_DEP') return false; // Don't count separately
                    else if (i.id === 'INTANGIBLES') cyVal = res.bs.intangibles || 0;
                    else if (i.id === 'INVESTMENTS') cyVal = res.bs.investments || 0;
                    return cyVal !== 0 || pyVal !== 0;
                  }) || hasPPE;
                  
                  if (!hasAnyNCA && res.bs.totNCA === 0) return null;
                  
                  return (
                    <>
                      <div style={sectionTitle}>Non-Current Assets</div>
                      
                      {/* V10: PPE with Cost/Acc Dep breakdown */}
                      {hasPPE && (
                        <div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '5px 10px', fontSize: 11, fontWeight: 600 }}>
                            <span>Property, Plant & Equipment</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace' }}></span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace' }}></span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '3px 10px 3px 20px', fontSize: 10, color: '#9ca3af' }}>
                            <span>At Cost</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(hasPPEFromSubledger ? subledgerTotals.ppe.cost : res.bs.ppe_cost)}</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{pyPPECost > 0 ? fmt(pyPPECost) : '-'}</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '3px 10px 3px 20px', fontSize: 10, color: '#f87171' }}>
                            <span>Less: Accumulated Depreciation</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>({fmt(hasPPEFromSubledger ? subledgerTotals.ppe.accDepCF : res.bs.ppe_accDep)})</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{pyPPEAccDep > 0 ? `(${fmt(pyPPEAccDep)})` : '-'}</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '5px 10px', fontSize: 11, fontWeight: 600, background: 'rgba(99,102,241,0.1)', borderRadius: 4, marginBottom: 4 }}>
                            <span>Net Book Value</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#a5b4fc' }}>{fmt(hasPPEFromSubledger ? subledgerTotals.ppe.nbv : res.bs.ppe)}</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>{pyPPENBV > 0 ? fmt(pyPPENBV) : (res.bs.py_ppe > 0 ? fmt(res.bs.py_ppe) : '-')}</span>
                          </div>
                        </div>
                      )}
                      
                      {/* Other NCA items (excluding PPE_COST and PPE_ACC_DEP which are handled above) */}
                      {ncaItems.filter(item => !['PPE_COST', 'PPE_ACC_DEP', 'PPE'].includes(item.id)).map((item, idx) => {
                        const pyVal = parseFloat(item.value) || 0;
                        let cyVal = 0;
                        if (item.id === 'INTANGIBLES') {
                          cyVal = res.bs.intangibles || 0;
                        } else if (item.id === 'INVESTMENTS') {
                          cyVal = res.bs.investments || 0;
                        }
                        // Suppress rows without data
                        if (cyVal === 0 && pyVal === 0) return null;
                        return (
                          <div key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '5px 10px', fontSize: 11 }}>
                            <span>{item.label}</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{cyVal !== 0 ? fmt(cyVal) : '-'}</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>{pyVal !== 0 ? fmt(pyVal) : '-'}</span>
                          </div>
                        );
                      })}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '4px 10px', fontSize: 10, color: '#9ca3af', marginTop: 4 }}>
                        <span>Total Non-Current Assets</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(res.bs.totNCA)}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{res.bs.py_totNCA ? fmt(res.bs.py_totNCA) : '-'}</span>
                      </div>
                    </>
                  );
                })()}
                
                {/* Current Assets - Dynamic */}
                <div style={{ ...sectionTitle, marginTop: 10 }}>Current Assets</div>
                {(() => {
                  const caItems = priorBSItems.filter(i => i.type === 'ca');
                  return caItems.map(item => {
                    const pyVal = parseFloat(item.value) || 0;
                    let cyVal = 0;
                    if (item.id === 'INVENTORY') cyVal = res.bs.inv;
                    else if (item.id === 'TRADE_RECEIVABLES') cyVal = res.bs.tr;
                    else if (item.id === 'OTHER_RECEIVABLES') cyVal = res.bs.or || 0;
                    else if (item.id === 'TAX_PREPAID') cyVal = res.bs.taxPrepaid || 0;
                    else if (item.id === 'CASH_BANK') cyVal = res.bs.cash;
                    // Suppress rows without data (except Cash which should always show)
                    if (cyVal === 0 && pyVal === 0 && item.id !== 'CASH_BANK') return null;
                    return (
                      <div key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '5px 10px', fontSize: 11 }}>
                        <span>{item.label}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(cyVal)}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>{pyVal !== 0 ? fmt(pyVal) : '-'}</span>
                      </div>
                    );
                  });
                })()}
                {/* Show Tax Prepaid if exists (computed, not in priorBSItems) */}
                {(res.bs.taxPrepaid || 0) > 0 && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '5px 10px', fontSize: 11 }}>
                    <span>Tax Prepaid</span>
                    <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(res.bs.taxPrepaid)}</span>
                    <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>-</span>
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '4px 10px', fontSize: 10, color: '#9ca3af', marginTop: 4 }}>
                  <span>Total Current Assets</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(res.bs.totCA)}</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{res.bs.py_totCA ? fmt(res.bs.py_totCA) : '-'}</span>
                </div>
                
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '10px', background: 'linear-gradient(135deg, rgba(99,102,241,0.2), rgba(139,92,246,0.2))', borderRadius: 6, marginTop: 10, fontWeight: 700, fontSize: 12 }}>
                  <span>TOTAL ASSETS</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(res.bs.totA)}</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>{res.bs.py_totA ? fmt(res.bs.py_totA) : '-'}</span>
                </div>
              </div>
            </div>
            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'linear-gradient(135deg, rgba(239,68,68,0.1), rgba(251,191,36,0.1))', fontWeight: 700, fontSize: 14 }}>Liabilities & Equity</div>
              <div style={{ padding: 16 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', marginBottom: 8, fontSize: 10, fontWeight: 600, color: '#9ca3af' }}>
                  <span></span><span style={{ textAlign: 'right' }}>{currentYear}</span><span style={{ textAlign: 'right' }}>{priorFSYear}</span>
                </div>
                
                {/* Non-Current Liabilities - Dynamic */}
                {(() => {
                  const nclItems = priorBSItems.filter(i => i.type === 'ncl');
                  const hasAnyNCL = nclItems.some(i => {
                    const pyVal = parseFloat(i.value) || 0;
                    let cyVal = 0;
                    if (i.id === 'LONG_TERM_LOAN') cyVal = res.bs.ltBorr || 0;
                    else if (i.id === 'DEFERRED_TAX') cyVal = res.bs.defTax || 0;
                    return cyVal !== 0 || pyVal !== 0;
                  });
                  
                  if (!hasAnyNCL) return null;
                  
                  return (
                    <>
                      <div style={sectionTitle}>Non-Current Liabilities</div>
                      {nclItems.map(item => {
                        const pyVal = parseFloat(item.value) || 0;
                        let cyVal = 0;
                        if (item.id === 'LONG_TERM_LOAN') cyVal = res.bs.ltBorr || 0;
                        else if (item.id === 'DEFERRED_TAX') cyVal = res.bs.defTax || 0;
                        if (cyVal === 0 && pyVal === 0) return null;
                        return (
                          <div key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '5px 10px', fontSize: 11 }}>
                            <span>{item.label}</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{cyVal !== 0 ? fmt(cyVal) : '-'}</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>{pyVal !== 0 ? fmt(pyVal) : '-'}</span>
                          </div>
                        );
                      })}
                    </>
                  );
                })()}
                
                {/* Current Liabilities - Dynamic */}
                <div style={sectionTitle}>Current Liabilities</div>
                {(() => {
                  const clItems = priorBSItems.filter(i => i.type === 'cl');
                  return clItems.map(item => {
                    const pyVal = parseFloat(item.value) || 0;
                    let cyVal = 0;
                    if (item.id === 'SHORT_TERM_LOAN') cyVal = res.bs.stBorr || res.bs.borr || 0;
                    else if (item.id === 'TRADE_PAYABLES') cyVal = res.bs.tp;
                    else if (item.id === 'OTHER_PAYABLES') cyVal = res.bs.op || 0;
                    else if (item.id === 'TAX_PAYABLE') cyVal = res.bs.taxPay || 0;
                    else if (item.id === 'GST_SST_PAYABLE') cyVal = res.bs.gstSst || 0;
                    // Suppress rows without data
                    if (cyVal === 0 && pyVal === 0) return null;
                    return (
                      <div key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '5px 10px', fontSize: 11 }}>
                        <span>{item.label}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(cyVal)}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>{pyVal !== 0 ? fmt(pyVal) : '-'}</span>
                      </div>
                    );
                  });
                })()}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '4px 10px', fontSize: 10, color: '#9ca3af', marginTop: 4 }}>
                  <span>Total Liabilities</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(res.bs.totL)}</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{res.bs.py_totL ? fmt(res.bs.py_totL) : '-'}</span>
                </div>
                
                {/* Equity - Dynamic */}
                <div style={{ ...sectionTitle, marginTop: 10 }}>Equity</div>
                {(() => {
                  const eqItems = priorBSItems.filter(i => i.type === 'equity');
                  return eqItems.map(item => {
                    const pyVal = parseFloat(item.value) || 0;
                    let cyVal = 0;
                    if (item.id === 'SHARE_CAPITAL') cyVal = res.bs.cap;
                    else if (item.id === 'RETAINED_PROFITS') cyVal = res.bs.ret;
                    // Suppress rows without data (except Share Capital)
                    if (cyVal === 0 && pyVal === 0 && item.id !== 'SHARE_CAPITAL') return null;
                    return (
                      <div key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '5px 10px', fontSize: 11 }}>
                        <span>{item.label}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(cyVal)}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>{pyVal !== 0 ? fmt(pyVal) : '-'}</span>
                      </div>
                    );
                  });
                })()}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '5px 10px', fontSize: 11 }}>
                  <span>Current Year Profit</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace', color: res.bs.cyp >= 0 ? '#34d399' : '#f87171' }}>{fmt(res.bs.cyp)}</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>-</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '4px 10px', fontSize: 10, color: '#9ca3af', marginTop: 4 }}>
                  <span>Total Equity</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(res.bs.totE)}</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{res.bs.py_totE ? fmt(res.bs.py_totE) : '-'}</span>
                </div>
                
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '10px', background: 'linear-gradient(135deg, rgba(239,68,68,0.2), rgba(251,191,36,0.2))', borderRadius: 6, marginTop: 10, fontWeight: 700, fontSize: 12 }}>
                  <span>TOTAL L + E</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(res.bs.totL + res.bs.totE)}</span>
                  <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>{(res.bs.py_totL !== undefined && res.bs.py_totE !== undefined) ? fmt(res.bs.py_totL + res.bs.py_totE) : '-'}</span>
                </div>
                {/* Difference indicator - single row for both CY and PY */}
                {(() => {
                  const cyDiff = (res.bs.totA || 0) - ((res.bs.totL || 0) + (res.bs.totE || 0));
                  const pyDiff = res.bs.py_totA ? (res.bs.py_totA - (res.bs.py_totL || 0) - (res.bs.py_totE || 0)) : 0;
                  const hasCyDiff = Math.abs(cyDiff) >= 1;
                  const hasPyDiff = res.bs.py_totA && Math.abs(pyDiff) >= 1;
                  
                  if (!hasCyDiff && !hasPyDiff) return null;
                  
                  return (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', padding: '8px 10px', marginTop: 8, background: 'rgba(239,68,68,0.1)', borderRadius: 6, border: '1px solid rgba(239,68,68,0.3)' }}>
                      <span style={{ fontSize: 10, color: '#f87171', fontWeight: 600 }}>Difference (A - L&E)</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', color: hasCyDiff ? '#f87171' : '#34d399', fontWeight: 700 }}>
                        {hasCyDiff ? fmt(cyDiff) : '✓'}
                      </span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', color: hasPyDiff ? '#fbbf24' : '#34d399', fontWeight: 700 }}>
                        {res.bs.py_totA ? (hasPyDiff ? fmt(pyDiff) : '✓') : '-'}
                      </span>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
          
          {/* Issues & Suggestions Panel for BS */}
          <div style={{ gridColumn: '1 / -1', marginTop: 16 }}>
            <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'rgba(251,191,36,0.1)' }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: '#fbbf24' }}>🔍 Balance Sheet Issues & Suggestions</div>
              </div>
              <div style={{ padding: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
                {(() => {
                  const items = [];
                  
                  // Check CY BS balance
                  const cyDiff = (res.bs.totA || 0) - ((res.bs.totL || 0) + (res.bs.totE || 0));
                  if (Math.abs(cyDiff) >= 1) {
                    // Find where the difference might be
                    const breakdown = [];
                    breakdown.push(`Assets: NCA ${fmt(res.bs.totNCA)} + CA ${fmt(res.bs.totCA)} = ${fmt(res.bs.totA)}`);
                    breakdown.push(`Liabilities: NCL ${fmt(res.bs.totNCL || 0)} + CL ${fmt(res.bs.totCL)} = ${fmt(res.bs.totL)}`);
                    breakdown.push(`Equity: Capital ${fmt(res.bs.cap)} + Retained ${fmt(res.bs.ret)} + CY Profit ${fmt(res.bs.cyp)} = ${fmt(res.bs.totE)}`);
                    
                    items.push({
                      type: 'error',
                      title: 'CY Balance Sheet Does Not Balance',
                      desc: `Assets (${fmt(res.bs.totA)}) ≠ L+E (${fmt(res.bs.totL + res.bs.totE)}). Difference: ${fmt(cyDiff)}`,
                      fix: breakdown.join(' | ')
                    });
                  }
                  
                  // Check PY BS balance
                  if (res.bs.py_totA && res.bs.py_totA > 0) {
                    const pyDiff = (res.bs.py_totA || 0) - ((res.bs.py_totL || 0) + (res.bs.py_totE || 0));
                    if (Math.abs(pyDiff) >= 1) {
                      const pyBreakdown = [];
                      pyBreakdown.push(`PY Assets: NCA ${fmt(res.bs.py_totNCA || 0)} + CA ${fmt(res.bs.py_totCA || 0)} = ${fmt(res.bs.py_totA)}`);
                      pyBreakdown.push(`PY Liabilities: NCL ${fmt(res.bs.py_totNCL || 0)} + CL ${fmt(res.bs.py_totCL || 0)} = ${fmt(res.bs.py_totL)}`);
                      pyBreakdown.push(`PY Equity: Capital ${fmt(res.bs.py_cap || 0)} + Retained ${fmt(res.bs.py_ret || 0)} = ${fmt(res.bs.py_totE)}`);
                      
                      items.push({
                        type: 'warning',
                        title: 'PY Balance Sheet Does Not Balance',
                        desc: `PY Assets (${fmt(res.bs.py_totA)}) ≠ PY L+E (${fmt((res.bs.py_totL || 0) + (res.bs.py_totE || 0))}). Difference: ${fmt(pyDiff)}`,
                        fix: pyBreakdown.join(' | ')
                      });
                    }
                  }
                  
                  // Check negative cash
                  if (res.bs.cash < 0) {
                    items.push({
                      type: 'warning',
                      title: 'Negative Cash Balance',
                      desc: `Cash shows ${fmt(res.bs.cash)}. Banks typically don't allow negative balances.`,
                      fix: 'This may indicate an overdraft (should be classified as liability) or missing deposits. Review bank reconciliation.'
                    });
                  }
                  
                  // Check negative inventory
                  if (res.bs.inv < 0) {
                    items.push({
                      type: 'error',
                      title: 'Negative Inventory',
                      desc: `Inventory is ${fmt(res.bs.inv)}. This is not possible in reality.`,
                      fix: 'Review inventory movements. You may have recorded more sales than available stock, or opening balance is wrong.'
                    });
                  }
                  
                  // Check if liabilities exceed assets
                  if (res.bs.totA > 0 && res.bs.totL > res.bs.totA) {
                    items.push({
                      type: 'warning',
                      title: 'Negative Net Assets',
                      desc: 'Total liabilities exceed total assets, indicating negative equity.',
                      fix: 'This may indicate the business is insolvent. Verify if this is correct or if assets/liabilities are misclassified.'
                    });
                  }
                  
                  // Check for missing prior year
                  if (!res.bs.py_totA || res.bs.py_totA === 0) {
                    items.push({
                      type: 'info',
                      title: 'No Prior Year Comparatives',
                      desc: 'Prior year Balance Sheet values are not entered.',
                      fix: 'Enter prior year figures in the Prior FS tab for meaningful year-on-year comparison.'
                    });
                  }
                  
                  // Check current ratio
                  if (res.bs.totCL > 0) {
                    const currentRatio = res.bs.totCA / res.bs.totCL;
                    if (currentRatio < 1) {
                      items.push({
                        type: 'warning',
                        title: `Low Current Ratio (${currentRatio.toFixed(2)})`,
                        desc: 'Current assets are less than current liabilities, indicating potential liquidity issues.',
                        fix: 'The business may have difficulty meeting short-term obligations. Review cash flow and consider restructuring debt.'
                      });
                    }
                  }
                  
                  // No issues
                  if (!reportReady) return null;
                  if (items.length === 0) {
                    return (
                      <div style={{ padding: 20, textAlign: 'center', gridColumn: '1 / -1' }}>
                        <div style={{ fontSize: 32, marginBottom: 8 }}>✅</div>
                        <div style={{ fontSize: 12, color: '#34d399', fontWeight: 600 }}>All Clear!</div>
                        <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 4 }}>Balance Sheet is balanced and no issues detected</div>
                      </div>
                    );
                  }
                  
                  return items.map((item, i) => (
                    <div key={i} style={{ 
                      padding: 12, 
                      background: item.type === 'error' ? 'rgba(239,68,68,0.1)' : item.type === 'warning' ? 'rgba(251,191,36,0.1)' : 'rgba(99,102,241,0.1)',
                      border: `1px solid ${item.type === 'error' ? 'rgba(239,68,68,0.3)' : item.type === 'warning' ? 'rgba(251,191,36,0.3)' : 'rgba(99,102,241,0.3)'}`,
                      borderRadius: 8
                    }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: item.type === 'error' ? '#f87171' : item.type === 'warning' ? '#fbbf24' : '#a5b4fc', marginBottom: 4 }}>
                        {item.type === 'error' ? '❌' : item.type === 'warning' ? '⚠️' : 'ℹ️'} {item.title}
                      </div>
                      <div style={{ fontSize: 10, color: '#d1d5db', marginBottom: 6 }}>{item.desc}</div>
                      <div style={{ fontSize: 9, color: '#9ca3af', padding: 8, background: 'rgba(0,0,0,0.2)', borderRadius: 4 }}>
                        💡 <strong>Suggestion:</strong> {item.fix}
                      </div>
                    </div>
                  ));
                })()}
              </div>
            </div>
          </div>
          </div>
        )}

        {/* Cash Flow Statement Tab */}
        {tab === 'cashflow' && res && res.cf && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <button onClick={goBack} style={backBtnStyle}>← Balance Sheet</button>
              <button onClick={goNext} style={nextBtnStyle}>Tax Computation →</button>
            </div>
            
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 350px', gap: 16 }}>
              {/* Cash Flow Statement */}
              <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'linear-gradient(135deg, rgba(52,211,153,0.1), rgba(34,197,94,0.1))' }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{companyName || 'Company Name'}</div>
                  <div style={{ fontWeight: 600, fontSize: 12, color: '#34d399', marginTop: 2 }}>Statement of Cash Flows</div>
                  <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 4 }}>For the financial year ended {fyeDisplay} • Indirect method</div>
                  <div style={{ fontSize: 9, color: '#6b7280', marginTop: 2, fontStyle: 'italic' }}>
                    ⓘ Derived from Balance Sheet movements. May require adjustment for disposals/non-cash items.
                  </div>
                </div>
                
                <div style={{ padding: 16 }}>
                  {/* Operating Activities */}
                  <div style={{ marginBottom: 16 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#34d399', marginBottom: 8, padding: '6px 10px', background: 'rgba(52,211,153,0.1)', borderRadius: 6 }}>
                      💼 Cash Flows from Operating Activities
                    </div>
                    
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '6px 10px', fontSize: 11 }}>
                      <span>Profit before taxation</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>{fmt(res.cf.pbt)}</span>
                    </div>
                    
                    <div style={{ fontSize: 10, color: '#9ca3af', padding: '4px 10px', marginTop: 6 }}>Adjustments for:</div>
                    {[
                      { label: 'Depreciation', value: res.cf.adjustments.depreciation },
                      { label: 'Interest expense', value: res.cf.adjustments.interestExpense },
                      { label: 'Interest income', value: res.cf.adjustments.interestIncome },
                    ].filter(x => x.value !== 0).map((item, i) => (
                      <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '4px 10px 4px 20px', fontSize: 10, color: '#d1d5db' }}>
                        <span>{item.label}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{item.value >= 0 ? fmt(item.value) : `(${fmt(Math.abs(item.value))})`}</span>
                      </div>
                    ))}
                    
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '6px 10px', fontSize: 11, background: 'rgba(75,85,99,0.2)', borderRadius: 4, marginTop: 4 }}>
                      <span style={{ fontWeight: 600 }}>Operating profit before working capital changes</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>{fmt(res.cf.pbt + res.cf.totalAdjustments)}</span>
                    </div>
                    
                    <div style={{ fontSize: 10, color: '#9ca3af', padding: '4px 10px', marginTop: 8 }}>Changes in working capital:</div>
                    {[
                      { label: '(Increase)/Decrease in inventories', value: res.cf.workingCapitalChanges.inventory },
                      { label: '(Increase)/Decrease in trade receivables', value: res.cf.workingCapitalChanges.tradeReceivables },
                      { label: '(Increase)/Decrease in other receivables', value: res.cf.workingCapitalChanges.otherReceivables },
                      { label: 'Increase/(Decrease) in trade payables', value: res.cf.workingCapitalChanges.tradePayables },
                      { label: 'Increase/(Decrease) in other payables', value: res.cf.workingCapitalChanges.otherPayables },
                    ].filter(x => x.value !== 0).map((item, i) => (
                      <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '4px 10px 4px 20px', fontSize: 10, color: '#d1d5db' }}>
                        <span>{item.label}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace', color: item.value >= 0 ? '#34d399' : '#f87171' }}>
                          {item.value >= 0 ? fmt(item.value) : `(${fmt(Math.abs(item.value))})`}
                        </span>
                      </div>
                    ))}
                    
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '6px 10px', fontSize: 11, background: 'rgba(52,211,153,0.15)', borderRadius: 4, marginTop: 4 }}>
                      <span style={{ fontWeight: 600 }}>Cash generated from operations</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>{fmt(res.cf.cashFromOperations)}</span>
                    </div>
                    
                    {(res.cf.taxPaid !== 0 || res.cf.interestPaid !== 0) && (
                      <>
                        {res.cf.taxPaid !== 0 && (
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '4px 10px', fontSize: 10, color: '#d1d5db' }}>
                            <span>Tax paid</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#f87171' }}>({fmt(Math.abs(res.cf.taxPaid))})</span>
                          </div>
                        )}
                        {res.cf.interestPaid !== 0 && (
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '4px 10px', fontSize: 10, color: '#d1d5db' }}>
                            <span>Interest paid</span>
                            <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#f87171' }}>({fmt(Math.abs(res.cf.interestPaid))})</span>
                          </div>
                        )}
                      </>
                    )}
                    
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '8px 10px', fontSize: 12, background: 'rgba(52,211,153,0.2)', borderRadius: 6, marginTop: 6, fontWeight: 700 }}>
                      <span>Net cash from operating activities</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', color: res.cf.netOperating >= 0 ? '#34d399' : '#f87171' }}>
                        {res.cf.netOperating >= 0 ? fmt(res.cf.netOperating) : `(${fmt(Math.abs(res.cf.netOperating))})`}
                      </span>
                    </div>
                  </div>
                  
                  {/* Investing Activities */}
                  <div style={{ marginBottom: 16 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#a5b4fc', marginBottom: 8, padding: '6px 10px', background: 'rgba(99,102,241,0.1)', borderRadius: 6 }}>
                      🏭 Cash Flows from Investing Activities
                    </div>
                    
                    {[
                      { label: 'Purchase of property, plant & equipment', value: res.cf.ppePurchases },
                      { label: 'Proceeds from disposal of PPE', value: res.cf.ppeDisposals },
                      { label: 'Purchase of investments', value: res.cf.investmentPurchases },
                      { label: 'Proceeds from disposal of investments', value: res.cf.investmentDisposals },
                      { label: 'Interest received', value: res.cf.interestReceived },
                    ].filter(x => x.value !== 0).map((item, i) => (
                      <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '4px 10px', fontSize: 10, color: '#d1d5db' }}>
                        <span>{item.label}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace', color: item.value >= 0 ? '#34d399' : '#f87171' }}>
                          {item.value >= 0 ? fmt(item.value) : `(${fmt(Math.abs(item.value))})`}
                        </span>
                      </div>
                    ))}
                    
                    {res.cf.netInvesting === 0 && (
                      <div style={{ padding: '4px 10px', fontSize: 10, color: '#6b7280', fontStyle: 'italic' }}>No investing activities</div>
                    )}
                    
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '8px 10px', fontSize: 12, background: 'rgba(99,102,241,0.2)', borderRadius: 6, marginTop: 6, fontWeight: 700 }}>
                      <span>Net cash from investing activities</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', color: res.cf.netInvesting >= 0 ? '#34d399' : '#f87171' }}>
                        {res.cf.netInvesting >= 0 ? fmt(res.cf.netInvesting) : `(${fmt(Math.abs(res.cf.netInvesting))})`}
                      </span>
                    </div>
                  </div>
                  
                  {/* Financing Activities */}
                  <div style={{ marginBottom: 16 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#fbbf24', marginBottom: 8, padding: '6px 10px', background: 'rgba(251,191,36,0.1)', borderRadius: 6 }}>
                      💰 Cash Flows from Financing Activities
                    </div>
                    
                    {[
                      { label: 'Proceeds from borrowings', value: res.cf.loanProceeds },
                      { label: 'Repayment of borrowings', value: res.cf.loanRepayments },
                      { label: 'Capital injection / Share issuance', value: res.cf.capitalInjection },
                      { label: 'Dividends paid', value: res.cf.dividendsPaid },
                      { label: 'Drawings / Withdrawals', value: res.cf.drawingsWithdrawals },
                    ].filter(x => x.value !== 0).map((item, i) => (
                      <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '4px 10px', fontSize: 10, color: '#d1d5db' }}>
                        <span>{item.label}</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace', color: item.value >= 0 ? '#34d399' : '#f87171' }}>
                          {item.value >= 0 ? fmt(item.value) : `(${fmt(Math.abs(item.value))})`}
                        </span>
                      </div>
                    ))}
                    
                    {res.cf.netFinancing === 0 && (
                      <div style={{ padding: '4px 10px', fontSize: 10, color: '#6b7280', fontStyle: 'italic' }}>No financing activities</div>
                    )}
                    
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '8px 10px', fontSize: 12, background: 'rgba(251,191,36,0.2)', borderRadius: 6, marginTop: 6, fontWeight: 700 }}>
                      <span>Net cash from financing activities</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', color: res.cf.netFinancing >= 0 ? '#34d399' : '#f87171' }}>
                        {res.cf.netFinancing >= 0 ? fmt(res.cf.netFinancing) : `(${fmt(Math.abs(res.cf.netFinancing))})`}
                      </span>
                    </div>
                  </div>
                  
                  {/* Summary */}
                  <div style={{ borderTop: '2px solid rgba(75,85,99,0.3)', paddingTop: 12 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '6px 10px', fontSize: 11, fontWeight: 600 }}>
                      <span>Net increase/(decrease) in cash</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', color: res.cf.netChangeInCash >= 0 ? '#34d399' : '#f87171' }}>
                        {res.cf.netChangeInCash >= 0 ? fmt(res.cf.netChangeInCash) : `(${fmt(Math.abs(res.cf.netChangeInCash))})`}
                      </span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '6px 10px', fontSize: 11 }}>
                      <span>Cash at beginning of year</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(res.cf.openingCash)}</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '10px', fontSize: 13, background: 'linear-gradient(135deg, rgba(52,211,153,0.2), rgba(99,102,241,0.2))', borderRadius: 6, marginTop: 4, fontWeight: 700 }}>
                      <span>Cash at end of year (per CF)</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#34d399' }}>{fmt(res.cf.closingCash)}</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '6px 10px', fontSize: 11, marginTop: 4 }}>
                      <span style={{ color: '#9ca3af' }}>Cash per Balance Sheet</span>
                      <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#9ca3af' }}>{fmt(res.cf.cashPerBS)}</span>
                    </div>
                    {Math.abs(res.cf.difference) >= 1 && (
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', padding: '6px 10px', fontSize: 11, background: 'rgba(239,68,68,0.1)', borderRadius: 4, marginTop: 4, border: '1px solid rgba(239,68,68,0.3)' }}>
                        <span style={{ color: '#f87171', fontWeight: 600 }}>⚠ Difference</span>
                        <span style={{ textAlign: 'right', fontFamily: 'monospace', color: '#f87171', fontWeight: 600 }}>{fmt(res.cf.difference)}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
              
              {/* Issues & Suggestions Panel */}
              <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'rgba(251,191,36,0.1)' }}>
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#fbbf24' }}>🔍 Issues & Suggestions</div>
                </div>
                <div style={{ padding: 12, maxHeight: 500, overflowY: 'auto' }}>
                  {(() => {
                    const issues = [];
                    const suggestions = [];
                    
                    // Check cash reconciliation
                    if (Math.abs(res.cf.difference) >= 1) {
                      issues.push({
                        type: 'error',
                        title: 'Cash Flow vs Balance Sheet Difference',
                        desc: `Calculated closing cash (${fmt(res.cf.closingCash)}) differs from BS cash (${fmt(res.cf.cashPerBS)}) by ${fmt(Math.abs(res.cf.difference))}`,
                        fix: 'Common causes: (1) Subledger values override TB for AR/AP/Inventory but transactions flow to cash differently, (2) Missing transactions like tax payments, dividends, or drawings, (3) Timing differences. The indirect method derives cash from BS changes - ensure all BS items are consistent.'
                      });
                    }
                    
                    // Check if opening cash is zero
                    if (res.cf.openingCash === 0 && res.bs.py_cash === 0) {
                      suggestions.push({
                        type: 'warning',
                        title: 'No Opening Cash Balance',
                        desc: 'Opening cash is zero. This is normal for a new company but check if prior year BS was entered.',
                        fix: 'Enter prior year Balance Sheet in the Prior FS tab to enable proper cash flow calculation.'
                      });
                    }
                    
                    // Check negative operating cash flow
                    if (res.cf.netOperating < 0 && res.is.np > 0) {
                      suggestions.push({
                        type: 'info',
                        title: 'Negative Operating Cash Despite Profit',
                        desc: `Operating cash flow is negative (${fmt(res.cf.netOperating)}) despite net profit of ${fmt(res.is.np)}`,
                        fix: 'This commonly occurs due to working capital increases (growing receivables/inventory). Review if collections are delayed or stock is building up.'
                      });
                    }
                    
                    // Check large working capital movements
                    const wcTotal = Math.abs(res.cf.totalWCChanges);
                    if (wcTotal > Math.abs(res.cf.pbt) * 0.5 && wcTotal > 10000) {
                      suggestions.push({
                        type: 'info',
                        title: 'Significant Working Capital Movement',
                        desc: `Working capital changed by ${fmt(wcTotal)}, which is significant relative to profit.`,
                        fix: 'Large swings may indicate seasonality, growth, or collection issues. Verify receivables aging and inventory levels.'
                      });
                    }
                    
                    // No issues
                  if (!reportReady) return null;
                    if (issues.length === 0 && suggestions.length === 0) {
                      return (
                        <div style={{ padding: 20, textAlign: 'center' }}>
                          <div style={{ fontSize: 32, marginBottom: 8 }}>✅</div>
                          <div style={{ fontSize: 12, color: '#34d399', fontWeight: 600 }}>All Clear!</div>
                          <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 4 }}>No issues detected with cash flow statement</div>
                        </div>
                      );
                    }
                    
                    return [...issues, ...suggestions].map((item, i) => (
                      <div key={i} style={{ 
                        padding: 12, 
                        marginBottom: 8, 
                        background: item.type === 'error' ? 'rgba(239,68,68,0.1)' : item.type === 'warning' ? 'rgba(251,191,36,0.1)' : 'rgba(99,102,241,0.1)',
                        border: `1px solid ${item.type === 'error' ? 'rgba(239,68,68,0.3)' : item.type === 'warning' ? 'rgba(251,191,36,0.3)' : 'rgba(99,102,241,0.3)'}`,
                        borderRadius: 8
                      }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: item.type === 'error' ? '#f87171' : item.type === 'warning' ? '#fbbf24' : '#a5b4fc', marginBottom: 4 }}>
                          {item.type === 'error' ? '❌' : item.type === 'warning' ? '⚠️' : 'ℹ️'} {item.title}
                        </div>
                        <div style={{ fontSize: 10, color: '#d1d5db', marginBottom: 6 }}>{item.desc}</div>
                        <div style={{ fontSize: 9, color: '#9ca3af', padding: 8, background: 'rgba(0,0,0,0.2)', borderRadius: 4 }}>
                          💡 <strong>Suggestion:</strong> {item.fix}
                        </div>
                      </div>
                    ));
                  })()}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tax Computation Tab */}
        {tab === 'tax' && res && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <button onClick={goBack} style={backBtnStyle}>← Cash Flow</button>
              <button onClick={goNext} style={nextBtnStyle}>Snapshots →</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              {/* Tax Computation */}
              <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'linear-gradient(135deg, rgba(251,191,36,0.1), rgba(245,158,11,0.1))' }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{companyName || 'Company Name'}</div>
                  <div style={{ fontWeight: 600, fontSize: 12, color: '#fbbf24', marginTop: 2 }}>💵 {reportsCurrent ? 'Draft Tax Computation • review before filing' : 'Tax preview • statements not updated'}</div>
                  <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 2 }}>Year of Assessment {currentYear} • {config?.taxInfo}</div>
                </div>
                <div style={{ padding: 16, maxHeight: 600, overflowY: 'auto' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', fontSize: 12, borderBottom: '1px solid rgba(75,85,99,0.2)' }}>
                    <span>Profit Before Tax</span>
                    <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{fmt(res.is.pbt)}</span>
                  </div>
                  
                  {/* ADD BACK: Non-Deductible Expenses Section */}
                  <div style={{ ...sectionTitle, marginTop: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: '#f87171' }}>➕ Add Back: Non-Deductible Expenses</span>
                    <span style={{ fontSize: 9, color: '#6b7280', fontWeight: 400 }}>Section 39 ITA 1967</span>
                  </div>
                  
                  <div style={{ background: 'rgba(248,113,113,0.05)', borderRadius: 8, border: '1px solid rgba(248,113,113,0.2)', padding: 8, marginBottom: 8 }}>
                    <div style={{ fontSize: 9, color: '#9ca3af', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 4 }}>
                      <span>💡</span> Expenses not wholly & exclusively for business must be added back to profit
                    </div>
                    
                    {NON_DEDUCTIBLE_EXPENSES_GUIDE.map((category, catIdx) => {
                      // V10: Filter items based on company type
                      const filteredItems = category.items.filter(item => {
                        // Show enterpriseOnly items only for Enterprise
                        if (item.enterpriseOnly && companyType !== 'ENTERPRISE') return false;
                        // Show sdn bhd only items only for Sdn Bhd
                        if (item.sdnBhdOnly && companyType !== 'SDN_BHD') return false;
                        return true;
                      });
                      
                      // Skip category if no items after filtering
                      if (filteredItems.length === 0) return null;
                      
                      return (
                      <div key={catIdx} style={{ marginBottom: 8 }}>
                        <div style={{ fontSize: 9, color: '#f87171', fontWeight: 600, marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                          {category.category}
                        </div>
                        {filteredItems.map(item => (
                          <div key={item.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 8px', fontSize: 10 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}>
                              <span>{item.label}</span>
                              {/* V10: Show badge for Enterprise-only items */}
                              {item.enterpriseOnly && (
                                <span style={{ 
                                  fontSize: 8, 
                                  padding: '1px 4px', 
                                  background: 'rgba(251,191,36,0.2)', 
                                  color: '#fbbf24', 
                                  borderRadius: 3,
                                  fontWeight: 600
                                }}>ENTERPRISE</span>
                              )}
                              <div style={{ position: 'relative', display: 'inline-block' }}>
                                <span 
                                  style={{ 
                                    cursor: 'help', 
                                    fontSize: 10, 
                                    color: '#6b7280',
                                    background: 'rgba(107,114,128,0.2)',
                                    borderRadius: '50%',
                                    width: 14,
                                    height: 14,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center'
                                  }}
                                  title={item.tooltip}
                                >?</span>
                              </div>
                            </div>
                            <input 
                              type="number" 
                              placeholder="0"
                              value={(taxSettings.addBackExpenses && taxSettings.addBackExpenses[item.key]) || ''} 
                              onChange={e => setTaxSettings(prev => ({ 
                                ...prev, 
                                addBackExpenses: { ...(prev.addBackExpenses || {}), [item.key]: e.target.value } 
                              }))} 
                              style={{ ...inputStyle, width: 90, padding: '3px 6px', fontSize: 10, fontFamily: 'monospace', textAlign: 'right' }} 
                            />
                          </div>
                        ))}
                      </div>
                      );
                    })}
                    
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', fontSize: 11, background: 'rgba(248,113,113,0.1)', borderRadius: 6, marginTop: 8, fontWeight: 600 }}>
                      <span>Total Add Back</span>
                      <span style={{ fontFamily: 'monospace', color: '#f87171' }}>
                        {fmt(computeTotalAddBack(res.is.dep || 0))}
                      </span>
                    </div>
                  </div>
                  
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', fontSize: 12, background: 'rgba(99,102,241,0.1)', borderRadius: 6, marginBottom: 8 }}>
                    <span style={{ fontWeight: 600 }}>Adjusted Profit</span>
                    <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{fmt(res.is.pbt + computeTotalAddBack(res.is.dep || 0))}</span>
                  </div>
                  
                  <div style={{ ...sectionTitle, marginTop: 12 }}>
                    {companyType === 'ENTERPRISE' ? '➖ Business Deductions & Personal Reliefs' : '➖ Tax Deductions & Allowances'}
                  </div>
                  
                  {(() => {
                    const ca = getCapitalAllowanceSummary();
                    return (
                      <div style={{ padding: '8px 12px', fontSize: 11, background: 'rgba(52,211,153,0.1)', borderRadius: 6, marginBottom: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                          <strong>Capital Allowance before absorption</strong>
                          <strong style={{ fontFamily: 'monospace', color: '#34d399' }}>({fmt(ca.appliedCA)})</strong>
                        </div>
                        <div style={{ color: '#9ca3af', marginTop: 4 }}>
                          {ca.overrideActive ? `Manual override in use · Schedule: ${fmt(ca.computedCA)}` : 'From CA Schedule'}
                          {' · '}{ca.itemCount} {ca.itemCount === 1 ? 'asset' : 'assets'}
                        </div>
                        {ca.issueCount > 0 && <div style={{ color: '#fbbf24', marginTop: 4 }}>{ca.issueCount} CA schedule {ca.issueCount === 1 ? 'issue requires' : 'issues require'} review. Tax is a draft estimate.</div>}
                      </div>
                    );
                  })()}

                  {companyType === 'ENTERPRISE' ? (
                    // Enterprise personal deductions (in addition to CA)
                    <>
                      <div style={{ fontSize: 10, color: '#9ca3af', marginBottom: 8, padding: '4px 8px', background: 'rgba(99,102,241,0.1)', borderRadius: 4 }}>
                        Review eligible personal reliefs for a confirmed resident sole proprietor. Partnership and non-resident estimates are not supported.
                      </div>
                      {[
                        { key: 'selfRelief', label: 'Self Relief', max: 9000 },
                        { key: 'spouseRelief', label: 'Spouse Relief', max: 4000 },
                        { key: 'childRelief', label: 'Child Relief', max: null },
                        { key: 'parentsMedical', label: 'Parents Medical', max: 8000 },
                        { key: 'epfContribution', label: 'EPF Contribution', max: 4000 },
                        { key: 'lifeInsurance', label: 'Life Insurance / Takaful', max: 3000 },
                        { key: 'educationFees', label: 'Education & Medical Insurance', max: 3000 },
                        { key: 'medicalExpenses', label: 'Medical Expenses', max: 10000 },
                        { key: 'lifestyleRelief', label: 'Lifestyle Relief', max: 2500 },
                        { key: 'socsoContribution', label: 'SOCSO Contribution', max: 350 },
                        { key: 'privateRetirement', label: 'Private Retirement Scheme', max: 3000 },
                        { key: 'sspnDeposit', label: 'SSPN Deposit', max: 8000 },
                      ].map(item => (
                        <div key={item.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 12px', fontSize: 11 }}>
                          <span>{item.label} {item.max && <span style={{ color: '#6b7280' }}>(max {fmt(item.max)})</span>}</span>
                          <input 
                            type="number" 
                            placeholder="0"
                            value={taxSettings.personalDeductions[item.key]} 
                            onChange={e => setTaxSettings(prev => ({ ...prev, personalDeductions: { ...prev.personalDeductions, [item.key]: e.target.value } }))} 
                            style={{ ...inputStyle, width: 100, padding: '4px 8px', fontSize: 11, fontFamily: 'monospace', textAlign: 'right' }} 
                          />
                        </div>
                      ))}
                    </>
                  ) : (
                    // Corporate deductions (Sdn Bhd / Berhad)
                    <>
                      {/* Other corporate deductions - manual input */}
                      {[
                        { key: 'reinvestmentAllowance', label: 'Reinvestment Allowance' },
                        { key: 'pioneerStatus', label: 'Pioneer Status Exemption' },
                        { key: 'investmentTaxAllowance', label: 'Investment Tax Allowance' },
                        { key: 'exportIncentive', label: 'Export Incentive' },
                        { key: 'rdDeduction', label: 'R&D Double Deduction' },
                        { key: 'lossCarryForward', label: 'Loss Carry Forward' },
                      ].map(item => (
                        <div key={item.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 12px', fontSize: 11 }}>
                          <span>{item.label}</span>
                          <input 
                            type="number" 
                            placeholder="0"
                            value={taxSettings.corporateDeductions[item.key]} 
                            onChange={e => setTaxSettings(prev => ({ ...prev, corporateDeductions: { ...prev.corporateDeductions, [item.key]: e.target.value } }))} 
                            style={{ ...inputStyle, width: 100, padding: '4px 8px', fontSize: 11, fontFamily: 'monospace', textAlign: 'right' }} 
                          />
                        </div>
                      ))}
                    </>
                  )}
                  
                  {(() => {
                    const taxDetail = calculateTaxDetailed(res.is.pbt, res.is.dep || 0, res.is.oi || 0);
                    
                    return (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', fontSize: 12, borderTop: '1px solid rgba(75,85,99,0.2)', marginTop: 8 }}>
                          <span>Total Deductions</span>
                          <span style={{ fontFamily: 'monospace', color: '#34d399' }}>
                            ({fmt(taxDetail.totalDeductions)})
                          </span>
                        </div>
                        
                        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 12px', background: 'rgba(251,191,36,0.1)', borderRadius: 6, marginTop: 8, fontSize: 12, fontWeight: 600 }}>
                          <span>Chargeable Income</span>
                          <span style={{ fontFamily: 'monospace' }}>
                            {fmt(taxDetail.taxableIncome)}
                          </span>
                        </div>
                        
                        {/* Tax Bracket Breakdown - show even if taxableIncome > 0 */}
                        {taxDetail.taxableIncome > 0 ? (
                          <div style={{ marginTop: 12, padding: 8, background: 'rgba(99,102,241,0.05)', borderRadius: 6, border: '1px solid rgba(99,102,241,0.2)' }}>
                            <div style={{ fontSize: 10, fontWeight: 600, color: '#a5b4fc', marginBottom: 8 }}>📊 Tax Calculation Breakdown</div>
                            {taxDetail.brackets.length > 0 ? taxDetail.brackets.map((bracket, i) => (
                              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 8px', fontSize: 10, borderBottom: i < taxDetail.brackets.length - 1 ? '1px solid rgba(75,85,99,0.2)' : 'none' }}>
                                <span>{bracket.range}</span>
                                <span style={{ color: '#9ca3af' }}>
                                  {fmt(bracket.amount)} × {bracket.rate}% = <span style={{ color: '#fbbf24', fontWeight: 600 }}>{fmt(bracket.tax)}</span>
                                </span>
                              </div>
                            )) : (
                              <div style={{ fontSize: 10, color: '#9ca3af', padding: 8 }}>No tax brackets calculated</div>
                            )}
                            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 8px 4px', fontSize: 11, fontWeight: 600, borderTop: '1px solid rgba(75,85,99,0.3)', marginTop: 4 }}>
                              <span>Gross Tax</span>
                              <span style={{ fontFamily: 'monospace' }}>{fmt(taxDetail.grossTax)}</span>
                            </div>
                          </div>
                        ) : (
                          <div style={{ marginTop: 12, padding: 12, background: 'rgba(52,211,153,0.1)', borderRadius: 6, border: '1px solid rgba(52,211,153,0.2)', fontSize: 11, color: '#34d399' }}>
                            {taxDetail.estimateAvailable ? 'No tax calculated after deductions. Verify all business sources and reliefs.' : 'Personal tax is not calculated for this entity type or unverified assessment year.'}
                          </div>
                        )}
                        
                        {taxDetail.unabsorbedCA > 0 && <div style={{ fontSize: 11, padding: 8 }}>Unabsorbed CA for review: {fmt(taxDetail.unabsorbedCA)} (check carry-forward by source)</div>}
                        {taxDetail.individualRebate > 0 && <div style={{ fontSize: 11, padding: 8 }}>Less: resident individual rebate ({fmt(taxDetail.individualRebate)})</div>}
                        {/* Zakat Rebate Section - mainly for Enterprise/Individual */}
                        {companyType === 'ENTERPRISE' && taxDetail.grossTax > 0 && (
                          <div style={{ marginTop: 12 }}>
                            <div style={{ ...sectionTitle, color: '#34d399' }}>🕌 Tax Rebates</div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', fontSize: 11, background: 'rgba(52,211,153,0.05)', borderRadius: 6 }}>
                              <div>
                                <span style={{ fontWeight: 600 }}>Zakat Paid</span>
                                <div style={{ fontSize: 9, color: '#6b7280', marginTop: 2 }}>Rebate limited to tax payable amount</div>
                              </div>
                              <input 
                                type="number" 
                                placeholder="0"
                                value={(taxSettings.taxRebates && taxSettings.taxRebates.zakat) || ''} 
                                onChange={e => setTaxSettings(prev => ({ 
                                  ...prev, 
                                  taxRebates: { ...(prev.taxRebates || {}), zakat: e.target.value } 
                                }))} 
                                style={{ ...inputStyle, width: 100, padding: '4px 8px', fontSize: 11, fontFamily: 'monospace', textAlign: 'right' }} 
                              />
                            </div>
                            {taxDetail.zakat > 0 && (
                              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 12px', fontSize: 11, color: '#34d399' }}>
                                <span>Less: Zakat Rebate</span>
                                <span style={{ fontFamily: 'monospace' }}>({fmt(taxDetail.zakat)})</span>
                              </div>
                            )}
                          </div>
                        )}
                        
                        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px', background: 'linear-gradient(135deg, rgba(251,191,36,0.2), rgba(245,158,11,0.2))', borderRadius: 6, marginTop: 12, fontSize: 14, fontWeight: 700 }}>
                          <span>{companyType === 'ENTERPRISE' ? 'Personal tax estimate (not booked)' : 'Estimated Tax Payable'}</span>
                          <span style={{ fontFamily: 'monospace', color: '#fbbf24' }}>{taxDetail.estimateAvailable ? fmt(taxDetail.netTax) : 'Not calculated'}</span>
                        </div>
                      </>
                    );
                  })()}
                  
                  {/* Update button to regenerate FS with new tax */}
                  {!reportsCurrent && (
                    <div style={{ marginTop: 12, padding: 12, background: 'rgba(251,191,36,0.1)', borderRadius: 8, border: '1px solid rgba(251,191,36,0.3)' }}>
                      <div style={{ fontSize: 11, color: '#fbbf24', marginBottom: 8 }}>
                        Inputs have changed. Regenerate the financial statements before exporting.
                      </div>
                      <button 
                        onClick={run} 
                        style={{ 
                          width: '100%', 
                          padding: '10px 16px', 
                          background: 'linear-gradient(135deg, #fbbf24, #f59e0b)', 
                          border: 'none', 
                          borderRadius: 8, 
                          color: '#1f2937', 
                          fontWeight: 700, 
                          fontSize: 12, 
                          cursor: 'pointer' 
                        }}
                      >
                        🔄 Update Financial Statements
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Tax Rate Settings */}
              <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 10, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'linear-gradient(135deg, rgba(99,102,241,0.1), rgba(139,92,246,0.1))' }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>⚙️ Tax Rate Settings</div>
                  <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 2 }}>Adjust rates if different from default</div>
                </div>
                <div style={{ padding: 16 }}>
                  {companyType === 'SDN_BHD' && (
                    <>
                      <div style={sectionTitle}>V10: SME Tax Rates (YA2023 onwards)</div>
                      
                      {/* SME Qualification Status */}
                      <div style={{ 
                        padding: 12, 
                        background: smeQualified ? 'rgba(52,211,153,0.1)' : 'rgba(248,113,113,0.1)', 
                        borderRadius: 8, 
                        marginBottom: 16,
                        border: `1px solid ${smeQualified ? 'rgba(52,211,153,0.3)' : 'rgba(248,113,113,0.3)'}`
                      }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: smeQualified ? '#34d399' : '#f87171', marginBottom: 8 }}>
                          {smeQualified ? '✓ SME Qualified - 3-Tier Rates Apply' : '✗ Non-SME - Flat Rate Applies'}
                        </div>
                        <div style={{ fontSize: 10, color: '#9ca3af' }}>
                          Criteria: Paid-up ≤ RM2.5M ({fmt(paidUpCapital)}) AND Income ≤ RM50M ({fmt(grossBusinessIncome)})
                        </div>
                      </div>
                      
                      {smeQualified ? (
                        <>
                          {/* 3-Tier SME Rates */}
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, marginBottom: 12 }}>
                            <div>
                              <div style={{ fontSize: 10, color: '#9ca3af', marginBottom: 4 }}>Tier 1: First (RM)</div>
                              <input 
                                type="number" 
                                value={taxSettings.sdnBhd.tier1Limit} 
                                onChange={e => setTaxSettings(prev => ({ ...prev, sdnBhd: { ...prev.sdnBhd, tier1Limit: parseInt(e.target.value) || 0 } }))} 
                                style={{ ...inputStyle, fontFamily: 'monospace', width: '100%' }} 
                              />
                              <div style={{ fontSize: 9, color: '#6b7280', marginTop: 2 }}>Default: 150,000</div>
                            </div>
                            <div>
                              <div style={{ fontSize: 10, color: '#9ca3af', marginBottom: 4 }}>Tier 2: Next (RM)</div>
                              <input 
                                type="number" 
                                value={taxSettings.sdnBhd.tier2Limit} 
                                onChange={e => setTaxSettings(prev => ({ ...prev, sdnBhd: { ...prev.sdnBhd, tier2Limit: parseInt(e.target.value) || 0 } }))} 
                                style={{ ...inputStyle, fontFamily: 'monospace', width: '100%' }} 
                              />
                              <div style={{ fontSize: 9, color: '#6b7280', marginTop: 2 }}>Default: 450,000</div>
                            </div>
                            <div>
                              <div style={{ fontSize: 10, color: '#9ca3af', marginBottom: 4 }}>Tier 3: Balance</div>
                              <div style={{ padding: '8px 12px', background: 'rgba(17,24,39,0.3)', borderRadius: 4, fontSize: 11, color: '#9ca3af' }}>
                                Above RM{(taxSettings.sdnBhd.tier1Limit + taxSettings.sdnBhd.tier2Limit).toLocaleString()}
                              </div>
                            </div>
                          </div>
                          
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
                            <div>
                              <div style={{ fontSize: 10, color: '#9ca3af', marginBottom: 4 }}>Tier 1 Rate (%)</div>
                              <input 
                                type="number" 
                                value={taxSettings.sdnBhd.tier1Rate} 
                                onChange={e => setTaxSettings(prev => ({ ...prev, sdnBhd: { ...prev.sdnBhd, tier1Rate: parseFloat(e.target.value) || 0 } }))} 
                                style={{ ...inputStyle, fontFamily: 'monospace', width: '100%' }} 
                              />
                            </div>
                            <div>
                              <div style={{ fontSize: 10, color: '#9ca3af', marginBottom: 4 }}>Tier 2 Rate (%)</div>
                              <input 
                                type="number" 
                                value={taxSettings.sdnBhd.tier2Rate} 
                                onChange={e => setTaxSettings(prev => ({ ...prev, sdnBhd: { ...prev.sdnBhd, tier2Rate: parseFloat(e.target.value) || 0 } }))} 
                                style={{ ...inputStyle, fontFamily: 'monospace', width: '100%' }} 
                              />
                            </div>
                            <div>
                              <div style={{ fontSize: 10, color: '#9ca3af', marginBottom: 4 }}>Tier 3 Rate (%)</div>
                              <input 
                                type="number" 
                                value={taxSettings.sdnBhd.tier3Rate} 
                                onChange={e => setTaxSettings(prev => ({ ...prev, sdnBhd: { ...prev.sdnBhd, tier3Rate: parseFloat(e.target.value) || 0 } }))} 
                                style={{ ...inputStyle, fontFamily: 'monospace', width: '100%' }} 
                              />
                            </div>
                          </div>
                          
                          <div style={{ padding: 12, background: 'rgba(52,211,153,0.1)', borderRadius: 8, marginTop: 12, fontSize: 11 }}>
                            <div style={{ fontWeight: 600, marginBottom: 6, color: '#34d399' }}>Current SME Tax Structure:</div>
                            <div style={{ color: '#e5e7eb' }}>• First RM{taxSettings.sdnBhd.tier1Limit.toLocaleString()}: <span style={{ color: '#34d399' }}>{taxSettings.sdnBhd.tier1Rate}%</span></div>
                            <div style={{ color: '#e5e7eb' }}>• Next RM{taxSettings.sdnBhd.tier2Limit.toLocaleString()}: <span style={{ color: '#34d399' }}>{taxSettings.sdnBhd.tier2Rate}%</span></div>
                            <div style={{ color: '#e5e7eb' }}>• Above RM{(taxSettings.sdnBhd.tier1Limit + taxSettings.sdnBhd.tier2Limit).toLocaleString()}: <span style={{ color: '#fbbf24' }}>{taxSettings.sdnBhd.tier3Rate}%</span></div>
                          </div>
                        </>
                      ) : (
                        <>
                          {/* Non-SME Flat Rate */}
                          <div style={{ marginBottom: 12 }}>
                            <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 4 }}>Flat Tax Rate (%)</div>
                            <input 
                              type="number" 
                              value={taxSettings.nonSmeRate} 
                              onChange={e => setTaxSettings(prev => ({ ...prev, nonSmeRate: parseFloat(e.target.value) || 0 }))} 
                              style={{ ...inputStyle, fontFamily: 'monospace', width: 120 }} 
                            />
                          </div>
                          <div style={{ padding: 12, background: 'rgba(248,113,113,0.1)', borderRadius: 8, fontSize: 11 }}>
                            <div style={{ fontWeight: 600, marginBottom: 4, color: '#f87171' }}>Non-SME Tax Structure:</div>
                            <div style={{ color: '#e5e7eb' }}>• All chargeable income: <span style={{ color: '#f87171' }}>{taxSettings.nonSmeRate}%</span></div>
                          </div>
                        </>
                      )}
                      
                      {/* Reset to defaults button */}
                      <button 
                        onClick={() => setTaxSettings(prev => ({
                          ...prev,
                          sdnBhd: { tier1Limit: 150000, tier1Rate: 15, tier2Limit: 450000, tier2Rate: 17, tier3Rate: 24 },
                          nonSmeRate: 24
                        }))}
                        style={{ marginTop: 12, padding: '6px 12px', background: 'rgba(99,102,241,0.2)', border: 'none', borderRadius: 4, color: '#a5b4fc', fontSize: 10, cursor: 'pointer' }}
                      >
                        Reset to YA2023 Defaults
                      </button>
                    </>
                  )}
                  
                  {companyType === 'ENTERPRISE' && (
                    <>
                      <div style={sectionTitle}>Resident Personal Tax Brackets (verified YA 2023-2025)</div>
                      <div style={{ maxHeight: 300, overflowY: 'auto' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px', gap: 4, marginBottom: 4, fontSize: 9, color: '#6b7280' }}>
                          <span>Bracket Amount (RM)</span><span>Rate</span>
                        </div>
                        {taxSettings.enterprise.brackets.map((bracket, i) => (
                          <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 80px', gap: 8, marginBottom: 6 }}>
                            <input 
                              type="number" 
                              value={bracket.limit ?? ''}
                              placeholder="∞"
                              onChange={e => {
                                const newBrackets = [...taxSettings.enterprise.brackets];
                                newBrackets[i] = { ...newBrackets[i], limit: e.target.value === '' ? 0 : parseInt(e.target.value) || 0 };
                                setTaxSettings(prev => ({ ...prev, enterprise: { brackets: newBrackets } }));
                              }} 
                              style={{ ...inputStyle, fontFamily: 'monospace', fontSize: 11, padding: '4px 8px' }} 
                              disabled={i === taxSettings.enterprise.brackets.length - 1}
                            />
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                              <input 
                                type="number" 
                                value={bracket.rate}
                                onChange={e => {
                                  const newBrackets = [...taxSettings.enterprise.brackets];
                                  newBrackets[i] = { ...newBrackets[i], rate: parseFloat(e.target.value) || 0 };
                                  setTaxSettings(prev => ({ ...prev, enterprise: { brackets: newBrackets } }));
                                }} 
                                style={{ ...inputStyle, fontFamily: 'monospace', fontSize: 11, width: 50, padding: '4px 8px' }} 
                              />
                              <span style={{ fontSize: 11, color: '#9ca3af' }}>%</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                  
                  {companyType === 'BERHAD' && (
                    <>
                      <div style={sectionTitle}>Corporate Tax Rate</div>
                      <div style={{ marginBottom: 12 }}>
                        <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 4 }}>Flat Tax Rate (%)</div>
                        <input 
                          type="number" 
                          value={taxSettings.berhad.rate} 
                          onChange={e => setTaxSettings(prev => ({ ...prev, berhad: { rate: parseFloat(e.target.value) || 0 } }))} 
                          style={{ ...inputStyle, fontFamily: 'monospace' }} 
                        />
                      </div>
                      <div style={{ padding: 12, background: 'rgba(99,102,241,0.1)', borderRadius: 8, fontSize: 11 }}>
                        <div style={{ fontWeight: 600 }}>All chargeable income taxed at {taxSettings.berhad.rate}%</div>
                      </div>
                    </>
                  )}
                  
                  {/* Effective Rate Summary */}
                  <div style={{ padding: 12, background: 'rgba(52,211,153,0.1)', borderRadius: 8, marginTop: 16 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 8 }}>Effective Tax Rate</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 20, fontWeight: 700 }}>
                      <span style={{ color: '#9ca3af' }}>ETR:</span>
                      <span style={{ color: '#34d399' }}>
                        {res.is.pbt > 0 ? ((calculateTaxDetailed(res.is.pbt).netTax / res.is.pbt) * 100).toFixed(2) : 0}%
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            
            {/* Capital allowance working paper */}
            {(() => {
              const period = getCaPeriod();
              const ca = getCapitalAllowanceSummary();
              const field = { ...inputStyle, width: '100%', boxSizing: 'border-box', padding: '4px', fontSize: 10 };
              return <section aria-label="Capital Allowance Schedule" style={{ marginTop: 16, padding: 14, border: '1px solid rgba(75,85,99,0.4)', borderRadius: 10 }}>
                <h3 style={{ margin: '0 0 6px', fontSize: 15 }}>Capital Allowance Schedule</h3>
                <p style={{ color: '#9ca3af', fontSize: 11, margin: '0 0 12px' }}>
                  YA {currentYear} · {period ? `${period.start} to ${period.end}` : 'Basis period unresolved'} · Ordinary qualifying assets only.
                  Opening tax residual is residual expenditure before this period, not book net value or unabsorbed CA.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 12, marginBottom: 12 }}>
                  <strong style={{ fontSize: 12 }}>Schedule: {fmt(ca.computedCA)}</strong>
                  <strong style={{ color: '#34d399', fontSize: 12 }}>Used before absorption: {fmt(ca.appliedCA)}</strong>
                  <label style={{ fontSize: 11 }}>Manual CA override (RM; clear to use schedule)
                    <input type="number" min="0" step="0.01" style={field}
                      value={taxSettings.corporateDeductions?.capitalAllowanceManual ?? ''}
                      onChange={e => setTaxSettings(prev => ({ ...prev, corporateDeductions: {
                        ...prev.corporateDeductions, capitalAllowanceManual: e.target.value
                      } }))} />
                  </label>
                </div>
                {ca.issueCount > 0 && <p role="status" style={{ color: '#fbbf24', fontSize: 11 }}>Review needed: {ca.issueCount} {ca.issueCount === 1 ? 'issue' : 'issues'}. Unresolved rows are excluded from the automatic claim.{!period && ' Confirm the tax basis period before using this estimate.'}</p>}
                {ca.overrideActive && <p style={{ color: '#fbbf24', fontSize: 11 }}>Manual override replaces the scheduled total. Retain the supporting working paper; it does not resolve asset-level warnings.</p>}
                {!ca.rows.length && <p style={{ color: '#9ca3af', fontSize: 11 }}>No assets included. Enable CA in the PPE register or add a manual row.</p>}
                {ca.rows.map(({ item, calculation: calc }) => {
                  const isPpe = item.sourceType === 'PPE' && !item.isOverride;
                  const update = (key, value) => isPpe
                    ? updatePPE(item.ppeId, key === 'cost' ? 'qualifyingCost' : key === 'category' ? 'taxCategory' : key, value)
                    : updateCAScheduleItem(item.id, key, value);
                  const label = item.description || item.assetId || 'New asset';
                  return <div key={item.id} style={{ padding: 10, margin: '8px 0', borderRadius: 6, background: 'rgba(17,24,39,0.4)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                      <strong style={{ fontSize: 12 }}>{isPpe ? 'PPE' : item.isOverride ? 'PPE override' : 'Manual'} · {label}</strong>
                      {!isPpe && <button type="button" onClick={() => removeCAScheduleItem(item.id)}>Remove CA row</button>}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(144px, 1fr))', gap: 8, fontSize: 10 }}>
                      {!isPpe && <label>Description<input style={field} value={item.description ?? ''} onChange={e => update('description', e.target.value)} /></label>}
                      <label>Tax category<select style={field} value={item.category ?? ''} onChange={e => update('category', e.target.value)}>
                        <option value="">Choose tax category</option>
                        {item.category && !Object.hasOwn(DEFAULT_CA_RATES, item.category) && <option value={item.category}>{item.category} (review)</option>}
                        {Object.entries(DEFAULT_CA_RATES).map(([key, val]) => <option key={key} value={key}>{val.label}</option>)}
                      </select></label>
                      <label>Qualifying cost (RM)<input type="number" min="0" step="0.01" style={field} value={item.cost ?? ''} onChange={e => update('cost', e.target.value)} /></label>
                      <label>Acquisition date{isPpe
                        ? <div style={field}>{item.acquisitionDate || 'Enter in PPE register'}</div>
                        : <input type="date" style={field} value={item.acquisitionDate ?? ''} onChange={e => update('acquisitionDate', e.target.value)} />}</label>
                      <label>First qualifying business use<input type="date" style={field} value={item.firstUseDate ?? ''} onChange={e => update('firstUseDate', e.target.value)} /></label>
                      <label>Opening tax residual (RM)<input type="number" min="0" step="0.01" style={field} value={item.openingTaxResidual ?? ''} onChange={e => update('openingTaxResidual', e.target.value)} /></label>
                      {!isPpe && !item.isOverride && <label>Disposal date, if applicable<input type="date" style={field} value={item.disposalDate ?? ''} onChange={e => update('disposalDate', e.target.value)} /></label>}
                      {item.category === 'COMPUTER_EQUIPMENT' && <>
                        <label>Verified ICT IA %<input type="number" min="0" max="100" style={field} value={item.reviewedIaRate ?? ''} onChange={e => update('reviewedIaRate', e.target.value)} /></label>
                        <label>Verified ICT AA %<input type="number" min="0" max="100" style={field} value={item.reviewedAaRate ?? ''} onChange={e => update('reviewedAaRate', e.target.value)} /></label>
                      </>}
                    </div>
                    <label style={{ display: 'block', margin: '6px 0', fontSize: 10 }}>
                      <input type="checkbox" disabled={!period} checked={Boolean(period && item.confirmedBasisEnd === period.end)}
                        onChange={e => update('confirmedBasisEnd', e.target.checked ? period.end : '')} /> Owned and in qualifying business use at period end
                    </label>
                    {item.category === 'MOTOR_VEHICLES' && <label style={{ display: 'block', margin: '6px 0', fontSize: 10 }}>
                      <input type="checkbox" checked={item.qualifyingCostConfirmed === true}
                        onChange={e => update('qualifyingCostConfirmed', e.target.checked)} /> Vehicle qualifying cost verified against the applicable limits
                    </label>}
                    {calc.warning && <div style={{ color: '#fbbf24', margin: '6px 0', fontSize: 11 }}>{calc.warning}</div>}
                    <div style={{ color: '#34d399', fontSize: 11 }}>IA {fmt(calc.ia)} · AA {fmt(calc.aa)} · CA {fmt(calc.totalCA)} · Closing tax residual {calc.closingResidual == null ? 'not determined' : fmt(calc.closingResidual)}</div>
                  </div>;
                })}
                <button type="button" onClick={addCAScheduleItem} style={{ ...inputStyle, marginTop: 8 }}>+ Add manual CA asset</button>
              </section>;
            })()}
          </div>
        )}

        {/* ============================================ */}
        {/* SNAPSHOTS TAB */}
        {/* ============================================ */}
        {tab === 'snapshots' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <button onClick={goBack} style={backBtnStyle}>← Tax</button>
              <button onClick={goNext} style={nextBtnStyle}>Dashboard →</button>
            </div>
            
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              {/* Snapshots Section */}
              <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 12, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <div style={{ padding: '16px 20px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'linear-gradient(135deg, rgba(99,102,241,0.1), rgba(139,92,246,0.1))' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 16 }}>📦 FS Snapshots</div>
                      <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>Delivered financial statement packs</div>
                    </div>
                    {res && (
                      <button 
                        onClick={() => {
                          setSnapshotForm({
                            periodType: 'Monthly',
                            periodLabel: `${currentYear}-${String(new Date().getMonth() + 1).padStart(2, '0')}`,
                            note: '',
                            createdBy: 'Accountant'
                          });
                          setShowSnapshotModal(true);
                        }}
                        style={{ padding: '8px 16px', background: 'linear-gradient(135deg, #10b981, #059669)', border: 'none', borderRadius: 6, color: '#fff', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                      >✅ Save Snapshot</button>
                    )}
                  </div>
                </div>
                <div style={{ padding: 16, maxHeight: 400, overflowY: 'auto' }}>
                  {fsSnapshots.length > 0 ? fsSnapshots.map((snap) => (
                    <div key={snap.id} style={{ background: 'rgba(17,24,39,0.4)', borderRadius: 8, border: '1px solid rgba(75,85,99,0.3)', marginBottom: 8, padding: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ background: snap.periodType === 'Yearly' ? 'rgba(251,191,36,0.2)' : 'rgba(99,102,241,0.2)', color: snap.periodType === 'Yearly' ? '#fbbf24' : '#a5b4fc', padding: '2px 6px', borderRadius: 4, fontSize: 9 }}>{snap.periodType}</span>
                          <span style={{ fontWeight: 700, fontSize: 13 }}>{snap.periodLabel}</span>
                          <span style={{ background: 'rgba(52,211,153,0.2)', color: '#34d399', padding: '2px 6px', borderRadius: 4, fontSize: 9 }}>v{snap.version}</span>
                        </div>
                        <span style={{ fontSize: 9, color: '#6b7280' }}>{new Date(snap.createdAt).toLocaleDateString()}</span>
                      </div>
                      {snap.note && <div style={{ fontSize: 10, color: '#9ca3af', marginBottom: 8, fontStyle: 'italic' }}>"{snap.note}"</div>}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div style={{ fontSize: 9, color: '#6b7280' }}>Txs: {(snap.snapshotMeta?.counts?.bankTxs || 0) + (snap.snapshotMeta?.counts?.cashTxs || 0)} | JEs: {snap.snapshotMeta?.counts?.jes || 0}</div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button onClick={() => loadSnapshot(snap)} style={{ padding: '4px 8px', background: 'rgba(99,102,241,0.2)', border: 'none', borderRadius: 4, color: '#a5b4fc', fontSize: 9, cursor: 'pointer' }}>View</button>
                          <button onClick={() => deleteSnapshot(snap.id)} style={{ padding: '4px 8px', background: 'rgba(239,68,68,0.15)', border: 'none', borderRadius: 4, color: '#fca5a5', fontSize: 9, cursor: 'pointer' }}>Delete</button>
                        </div>
                      </div>
                    </div>
                  )) : (
                    <div style={{ textAlign: 'center', padding: 30, color: '#6b7280' }}>
                      <div style={{ fontSize: 32, marginBottom: 8 }}>📦</div>
                      <div style={{ fontSize: 12 }}>No snapshots yet</div>
                      <div style={{ fontSize: 10 }}>Generate FS and save a snapshot</div>
                    </div>
                  )}
                </div>
              </div>
              
              {/* Adjustment Log Section */}
              <div style={{ background: 'rgba(31,41,55,0.6)', borderRadius: 12, border: '1px solid rgba(75,85,99,0.3)', overflow: 'hidden' }}>
                <div style={{ padding: '16px 20px', borderBottom: '1px solid rgba(75,85,99,0.2)', background: 'linear-gradient(135deg, rgba(251,191,36,0.1), rgba(245,158,11,0.1))', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>Review notes</div>
                    <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>Notes only. Enter postings in Subledger → Adjustments.</div>
                  </div>
                  {adjustmentLog.length > 0 && (
                    <span style={{ background: 'rgba(251,191,36,0.2)', color: '#fbbf24', padding: '4px 10px', borderRadius: 8, fontSize: 11, fontWeight: 600 }}>
                      {adjustmentLog.length} entries
                    </span>
                  )}
                </div>
                <div style={{ padding: 16 }}>
                  {/* Add Adjustment Form */}
                  <div style={{ background: 'rgba(17,24,39,0.4)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
                    <div style={{ fontSize: 10, color: '#9ca3af', marginBottom: 8 }}>➕ Add Manual Adjustment</div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
                      <input type="text" value={adjustmentForm.periodLabel} onChange={e => setAdjustmentForm(p => ({...p, periodLabel: e.target.value}))} placeholder="Period (e.g. 2025-01)" style={{ padding: '6px 8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 4, color: '#e5e7eb', fontSize: 11 }} />
                      <select value={adjustmentForm.type} onChange={e => setAdjustmentForm(p => ({...p, type: e.target.value}))} style={{ padding: '6px 8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 4, color: '#e5e7eb', fontSize: 11 }}>
                        <option value="Correction">Correction</option>
                        <option value="Reclass">Reclass</option>
                        <option value="Accrual">Accrual</option>
                        <option value="TaxAdj">Tax Adjustment</option>
                        <option value="Depreciation">Depreciation</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr auto', gap: 8 }}>
                      <input type="number" value={adjustmentForm.amount} onChange={e => setAdjustmentForm(p => ({...p, amount: e.target.value}))} placeholder="Amount" style={{ padding: '6px 8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 4, color: '#e5e7eb', fontSize: 11, textAlign: 'right' }} />
                      <input type="text" value={adjustmentForm.description} onChange={e => setAdjustmentForm(p => ({...p, description: e.target.value}))} placeholder="Description" style={{ padding: '6px 8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 4, color: '#e5e7eb', fontSize: 11 }} />
                      <button onClick={addAdjustment} style={{ padding: '6px 12px', background: 'linear-gradient(135deg, #fbbf24, #f59e0b)', border: 'none', borderRadius: 4, color: '#1f2937', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>+</button>
                    </div>
                  </div>
                  
                  {/* Adjustment List */}
                  <div style={{ maxHeight: 350, overflowY: 'auto' }}>
                    {adjustmentLog.length > 0 ? adjustmentLog.map((adj) => (
                      <div key={adj.id} style={{ 
                        padding: '10px 12px', 
                        borderBottom: '1px solid rgba(75,85,99,0.2)', 
                        fontSize: 10,
                        background: adj.isAuto ? 'rgba(99,102,241,0.05)' : 'transparent'
                      }}>
                        {/* Top row: Period, Category, Type, Auto badge */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                          <span style={{ color: '#a5b4fc', fontWeight: 700, fontSize: 11 }}>{adj.periodLabel}</span>
                          {adj.category && (
                            <span style={{ 
                              background: adj.category.startsWith('IS') ? 'rgba(52,211,153,0.15)' : 
                                         adj.category.startsWith('BS') ? 'rgba(59,130,246,0.15)' : 'rgba(107,114,128,0.15)',
                              color: adj.category.startsWith('IS') ? '#34d399' : 
                                     adj.category.startsWith('BS') ? '#60a5fa' : '#9ca3af',
                              padding: '1px 5px', 
                              borderRadius: 3, 
                              fontSize: 8,
                              fontWeight: 600
                            }}>{adj.category}</span>
                          )}
                          <span style={{ 
                            background: adj.type === 'TaxAdj' ? 'rgba(251,191,36,0.2)' : 
                                       adj.type === 'Depreciation' ? 'rgba(139,92,246,0.2)' :
                                       adj.type === 'Reclass' ? 'rgba(236,72,153,0.2)' :
                                       adj.type === 'Other' ? 'rgba(107,114,128,0.2)' : 'rgba(99,102,241,0.2)', 
                            color: adj.type === 'TaxAdj' ? '#fbbf24' : 
                                   adj.type === 'Depreciation' ? '#c4b5fd' :
                                   adj.type === 'Reclass' ? '#f472b6' :
                                   adj.type === 'Other' ? '#9ca3af' : '#a5b4fc',
                            padding: '1px 5px', 
                            borderRadius: 3, 
                            fontSize: 8,
                            fontWeight: 600
                          }}>{adj.type}</span>
                          {adj.isAuto && (
                            <span style={{ background: 'rgba(52,211,153,0.2)', color: '#34d399', padding: '1px 5px', borderRadius: 3, fontSize: 8, fontWeight: 600 }}>AUTO</span>
                          )}
                          <span style={{ marginLeft: 'auto', color: '#6b7280', fontSize: 8 }}>{adj.date}</span>
                        </div>
                        
                        {/* Middle row: Field name (if available) */}
                        {adj.field && (
                          <div style={{ color: '#e5e7eb', fontWeight: 600, fontSize: 11, marginBottom: 2 }}>
                            {adj.field}
                            {adj.glCode && <span style={{ color: '#6b7280', fontWeight: 400, marginLeft: 4 }}>({adj.glCode})</span>}
                          </div>
                        )}
                        
                        {/* Bottom row: Values and amount change */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <div style={{ color: '#9ca3af', fontSize: 10 }}>
                            {adj.oldValue !== undefined && adj.newValue !== undefined ? (
                              <span>
                                <span style={{ color: '#f87171' }}>{fmt(adj.oldValue)}</span>
                                <span style={{ margin: '0 4px' }}>→</span>
                                <span style={{ color: '#34d399' }}>{fmt(adj.newValue)}</span>
                              </span>
                            ) : (
                              adj.description
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            {adj.amount !== 0 && (
                              <span style={{ 
                                fontFamily: 'monospace', 
                                fontSize: 11,
                                padding: '2px 6px',
                                borderRadius: 4,
                                background: adj.amount > 0 ? 'rgba(52,211,153,0.15)' : 'rgba(248,113,113,0.15)',
                                color: adj.amount > 0 ? '#34d399' : '#f87171',
                                fontWeight: 700
                              }}>
                                {adj.amount > 0 ? '+' : ''}{fmt(adj.amount)}
                              </span>
                            )}
                            <button onClick={() => deleteAdjustment(adj.id)} style={{ padding: '2px 5px', background: 'rgba(239,68,68,0.15)', border: 'none', borderRadius: 3, color: '#fca5a5', fontSize: 9, cursor: 'pointer' }}>×</button>
                          </div>
                        </div>
                      </div>
                    )) : (
                      <div style={{ textAlign: 'center', padding: 20, color: '#6b7280', fontSize: 11 }}>No adjustments recorded</div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
        
        {/* Snapshot Modal */}
        {showSnapshotModal && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
            <div style={{ background: '#1f2937', borderRadius: 12, padding: 20, maxWidth: 400, width: '90%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>📦 Save Snapshot</h3>
                <button onClick={() => setShowSnapshotModal(false)} style={{ background: 'none', border: 'none', color: '#9ca3af', fontSize: 18, cursor: 'pointer' }}>×</button>
              </div>
              <div style={{ display: 'grid', gap: 12 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div>
                    <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Period Type</label>
                    <select value={snapshotForm.periodType} onChange={e => setSnapshotForm(p => ({...p, periodType: e.target.value}))} style={{ width: '100%', padding: '8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 6, color: '#e5e7eb', fontSize: 12 }}>
                      <option value="Monthly">Monthly</option>
                      <option value="Yearly">Yearly</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Period Label</label>
                    <input type="text" value={snapshotForm.periodLabel} onChange={e => setSnapshotForm(p => ({...p, periodLabel: e.target.value}))} placeholder="2025-01" style={{ width: '100%', padding: '8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 6, color: '#e5e7eb', fontSize: 12, boxSizing: 'border-box' }} />
                  </div>
                </div>
                <div>
                  <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Created By</label>
                  <input type="text" value={snapshotForm.createdBy} onChange={e => setSnapshotForm(p => ({...p, createdBy: e.target.value}))} style={{ width: '100%', padding: '8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 6, color: '#e5e7eb', fontSize: 12, boxSizing: 'border-box' }} />
                </div>
                <div>
                  <label style={{ fontSize: 10, color: '#9ca3af', display: 'block', marginBottom: 4 }}>Note</label>
                  <textarea value={snapshotForm.note} onChange={e => setSnapshotForm(p => ({...p, note: e.target.value}))} rows={2} placeholder="Optional note..." style={{ width: '100%', padding: '8px', background: 'rgba(17,24,39,0.6)', border: '1px solid rgba(75,85,99,0.3)', borderRadius: 6, color: '#e5e7eb', fontSize: 12, resize: 'none', boxSizing: 'border-box' }} />
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button onClick={() => setShowSnapshotModal(false)} style={{ padding: '8px 16px', background: 'rgba(75,85,99,0.3)', border: 'none', borderRadius: 6, color: '#9ca3af', fontSize: 12, cursor: 'pointer' }}>Cancel</button>
                  <button onClick={createSnapshot} style={{ padding: '8px 16px', background: 'linear-gradient(135deg, #10b981, #059669)', border: 'none', borderRadius: 6, color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>Save</button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ============================================ */}
        {/* DASHBOARD TAB */}
        {/* ============================================ */}
        {tab === 'dashboard' && res && (
          <FinancialDashboard {...dashboardOptions()} onDashboardPdf={exportDashboardPdf} navigate={setTab}>
            <ManagementPlanning months={reportingPeriodMonths(bankReportingPeriod)} plan={managementPlan}
              setPlan={setManagementPlan} annualRevenue={res.is.rev} annualPbt={res.is.pbt} />
          </FinancialDashboard>
        )}
      </main>

      <footer style={{ padding: '12px 20px', borderTop: '1px solid rgba(75,85,99,0.2)', textAlign: 'center', color: '#6b7280', fontSize: 10 }}>
        Financial Statements Automation • Multi-Bank • 12-Month • MFRS / IFRS / MPERS
      </footer>
    </div>
  );
}
