# Ashcore accrual release candidate

**Draft financial statements only. Do not deploy as a statutory reporting system.**

- The trial balance now receives bank/cash, explicitly posted credit invoices and credit notes, dated non-cash adjustment journals, a periodic inventory journal, calculated book depreciation, and estimated corporate current tax. Reports no longer overwrite GL values with subledger balances.
- On older sessions, AR/AP rows start **Schedule only** to avoid double-posting. Select the credit sale or purchase/expense account only on a current-period document that has not already posted. Use a distinct document number for every credit note. Put payments through bank/cash as a debtor or creditor settlement, and reconcile and update invoice payments separately. Historical numbers are not silently migrated. Never classify the same receipt as sales and post its invoice as another sale.
- Enter the physical count at cost at the reporting date. If stocks are fully depleted, include a zero-quantity count. Opening stock and purchases with no closing count block export.
- Record accruals, prepayments, deferrals and reversals using Subledger → Non-cash adjustment journals. Old snapshot notes never post. Review the signed Journal control differences before exporting. PPE depreciation uses a straight-line monthly convention including the first month in use; verify appropriateness for the entity. Corporate tax is an estimate, not a filing. Sole-proprietor personal tax paid from the business bank is treated as drawings.
- Bank inputs must have a valid posted date inside the chosen period; an invalid row rejects the affected import, not just the bad line. Reopening a saved session requires regeneration. The financial statement templates are unapproved drafts.
- Open items remain for production rollout: no automatic transaction-to-invoice settlement allocation or dated invoice payment audit trail, no automatic year-end roll-forward or locked accounting periods, and no statutory approval workflow. Dedicated payroll, SST, deferred tax, lease, impairment and disposal routines are not provided; complex cases (such as consolidation or foreign currency) have not been approved or retested. Legacy lint findings are not a release sign-off.

## Reproduce
1. Run `npm ci`, `npm test`, `npm run build`, and `npm run preview -- --host 127.0.0.1`.
2. Install a Playwright browser in an isolated directory with `npm i playwright-core` and `npx playwright-core install chromium`. Set `PLAYWRIGHT_DEPS_DIR` to that directory. For serverless Chromium, install `@sparticuz/chromium` there and set `ASHCORE_SERVERLESS_CHROMIUM=1`.
3. Run `node scripts/retest-accounting.mjs`. It imports six synthetic sessions through the app, generates and saves results, compares the independent controls in `tests/fixtures/accrual/expected.csv`, checks Year 1-to-Year 2 opening values, and confirms export/date blocking. No production endpoints or real client data are used.
