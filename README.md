# Ashcore

Ashcore is a browser-based workspace for preparing Malaysian financial statement drafts, management reports and tax working papers. Open [Ashcore](https://app.ashcore.my/) using your authorised account, or run the app locally. Use **Sample → Opening → Generate FS** to try the workflow without client data.

## 1. Set up the company and reporting period

- In **Setup**, enter the legal entity name, registration number and company type. Set the financial year and year-end month. For a new company with a non-standard first reporting period, enter the actual **Reporting Period Start** and **Reporting Period End**.
- Select the applicable accounting basis. **MFRS** is Malaysia’s full IFRS Accounting Standards equivalent. **MPERS** is a separate framework for qualifying private entities. Selecting a basis does not convert the ledger or verify compliance. The Enterprise workflow produces business accounts rather than company statutory accounts.
- Use **Save** to download a session JSON and **Load** to reopen it. Keep a separate, securely stored file per company and reporting period. Save before switching workspaces or clearing the current one. Session files can contain confidential transaction, counterparty and tax information; they are not report exports.

## 2. Enter the opening position and import statements

1. For an existing company, open **Prior FS**. Use **Manual Entry** or **Upload Prior FS**. Review each imported line after **Auto-Map** and compare the totals to the source statements. Apply the prior balances to **Opening** only after verifying the mapping and the balance sheet. In **Opening**, check that the opening trial balance agrees to the final prior-year balances. If the business is new, enter any actual opening amounts rather than fabricating a comparator.
   Under **Prior FS**, copy the optional start and end dates from the prior accounts. PDF, Word and HTML use actual date ranges for period activity and stack the year and RM for point-in-time amounts. If prior dates are unknown, leave them blank; the export shows the prior year without guessing dates.
2. Optionally enter the **prior cash-flow comparative** in **Prior FS**: opening cash, signed operating, investing and financing totals, closing cash and a source reference. Confirm only after reviewing the source. Opening cash plus the three flows must equal closing cash, which must also agree to the prior balance sheet. Missing comparative detail is not treated as zero.
3. In **Banks**, add the entity's bank accounts. In **Upload**, select the bank and the correct statement month before importing the file. Prefer CSV or Excel where available. For a PDF with selectable text, **Parse PDF Text** is an alternative if direct import does not work. In **Review**, check dates, debit/credit direction, duplicate lines and completeness against the source; don't assume a successful import means the statement reconciles.
4. In **Classify**, review the proposed categories and correct exceptions. Classify receipts from debtors and payments to suppliers as settlements where appropriate rather than booking the sale or expense a second time. Use **Transfer (Internal)** only for matching movements between the entity’s own accounts; review both sides. Use **Cash** for petty-cash vouchers and distinguish bank-to-cash transfers from income or expenses.

## 3. Post and reconcile before exporting

- Use **Subledger** for trade receivables and payables, other debtors and creditors, inventory, fixed assets, cash and bank, and borrowing schedules. Enter actual document and due dates on invoice rows. For a new accrual posting, choose the correct AR/AP posting account; **Schedule only (no posting)** supports reconciliation without posting the invoice again. Record payments separately and check their allocation against the invoices.
- Use the manual journal section in **Subledger** for supported dated accruals, prepayments, deferrals, corrections or reversals. A supporting schedule or a narrative note is not a substitute for a journal. Enter the closing physical stock count and cost in the inventory schedule. Check PPE movement and depreciation against the asset register.
- In **Opening**, click **Generate FS**. Trace postings in **JE**, check **TB** and inspect **P&L**, **BS** and **CF**. In **Subledger → Subledger roll-forward**, compare **GL closing** with **Schedule closing**, investigate **Difference**, and resolve unmatched or unsupported postings. Reconcile bank and petty cash to the records and explain any cash-flow difference. Do not plug a difference to make the export pass.
- In **Tax**, review the year of assessment, eligibility, add-backs and **Capital Allowance Schedule**. Use supported qualifying cost, first qualifying business use, opening tax residual and period-end status. Capital allowance is not accounting depreciation. Check reviewed rates, any overrides and unresolved assets before relying on the estimate.
- After changing accounting inputs, return to **Opening → Generate FS** before exporting. **Dashboard** is a review view; management budgets and forecasts are not ledger postings.

## 4. Export the report you need

Click **Export** to open the **Export centre**, then choose **English** or **Bahasa Malaysia** and a format:

| Report | Formats | Use |
| --- | --- | --- |
| Management accounts | Print / PDF, PowerPoint | Internal financial reporting, ageing and management commentary |
| Statutory accounts (or Business accounts for Enterprise) | Print / PDF, Excel, Word (.docx), HTML | Review draft of the primary statements and notes for the selected basis |
| KPI | Print / PDF, Excel | Metric schedule and profit and cash-flow comparisons |
| Dashboard | Print / PDF | Printable snapshot of the dashboard cards, charts and ratios; not the management planning schedule |
| Tax computation | Print / PDF, Excel | Malaysian tax calculation and capital-allowance working paper |

**Print / PDF** opens a preview. Use its print option, then choose **Save as PDF** in the browser print dialog. **Word (.docx)** downloads an editable draft; changes made in Word do not update the Ashcore ledger.

### Prepare the statutory draft

1. Open **Setup → Statutory disclosure notes**, or choose **Review disclosure notes** in the statutory export group. Enter factual wording with a short supporting reference for the current entity, reporting period and framework. Add Bahasa Malaysia wording where available. Use **Explicitly assessed: none identified** only for topics actually reviewed and supported; leave unreviewed matters pending. Preparer wording and comments are not independently verified.
2. The formal draft includes a cover, contents, four primary statements and numbered notes with line-by-line financial schedules, aligned comparative amounts where available, and separate explanatory wording. Ledger amounts remain authoritative: the note breakdown uses supporting schedule detail only where it is classified and reconciles to the posted balances. For example:
   - **Trade and other receivables**: trade and other receivables, including deposits, prepayments, advances or related-party amounts where explicitly classified.
   - **Payables and borrowings**: trade and other payables broken down by supported classes.
   - **Cash and cash equivalents**: cash and bank components and their reconciliation to closing cash flow. Review restrictions and the cash-equivalents policy.
   - **Excel → Working Papers** retains posted account detail, invoice ageing, debtor/creditor movements, bank-by-bank listings and the tax estimator. These are supporting schedules, not substitutes for the statutory disclosures. For MFRS, confirm the reconciled revenue categories and review contract balances, expected credit losses, contractual maturities and tax reconciliation separately.
   - Reviewed revenue streams, material expense information and reconciled inventory classes are shown where supported. Current-period categories are not copied to the comparative year.
3. Review unresolved disclosure topics in Setup before circulation. Pending or unsupported wording is omitted from the export, not reported as nil. A dash marks an unavailable figure. Add sourced comments for accounting policies, going concern, commitments, contingencies, loans, related parties and other relevant disclosures. Review comparative statements, class-level asset movements, tax-rate reconciliation, deferred tax and any OCI or other requirements that the workspace does not establish.

A statutory export is a **draft for review**, not an audited, approved or filing-ready statement. Ashcore does not establish MFRS/IFRS or MPERS compliance or submit SSM MBRS/XBRL. Its tax working paper is an estimate for review; the app does not submit e-C or MITRS. Keep source records and obtain the appropriate accounting, tax and statutory review before issue or submission.

## Run or test locally

Use Node.js 22.12 or later and npm.

```sh
npm ci
npm run dev
npm test
```

Open the local URL printed by Vite. To build without overwriting the checked-in GitHub Pages output, run:

```sh
npm run build -- --outDir /tmp/ashcore-build
```

The default `npm run build` replaces the generated site in `docs/`. See [release checks](RELEASE-CHECKLIST.md) and the [Year 4 regression scenarios](YEAR4-RETEST.md) for verification guidance.
