# Year 4 controls and acceptance tests

Release candidate only. Production is deployed from main; do not merge or deploy as part of testing. Use only synthetic data for this workbook. The app's external-report templates are unapproved drafts, not MBRS/XBRL output or statutory sign-off.

## Workflow changes
- Opening a JSON replaces a complete client/year workspace from validated defaults; it does not merge into the previous client. Legacy files retain their own values and default missing fields. Reopen and regenerate before use. Older browser-wide CA rate overrides are not imported; reviewed asset-level inputs stay with the session.
- For bank/petty cash, import the bank statement row and classify it as Cash Transfer (Bank↔Cash). Select the actual named bank on the voucher, and explicitly confirm the eligible bank statement row. It posts one journal with both references. Check unmatched rows individually; offsetting amounts are not clearance. If multiple identical rows cannot be identified safely, resolve their source identity first.
- In Opening, split prior-year cash across the actual bank accounts and petty cash, then apply Prior FS. The split is kept only if it agrees with the prior cash total. PPE uses separate gross and accumulated figures. The posted subledger roll-forward shows signed opening, net movement and closing against the schedule.
- Chart export lists reference categories and active mappings; TB export includes the ledger key, GL, opening Dr/Cr, movement Dr/Cr and closing Dr/Cr. Client chart display labels save with the file. Posting mappings remain controlled, not a user-defined account engine. Suggested settlement classes for clear descriptions still require review of every import.
- EN/BM formal draft PDF, Word-compatible DOC, HTML and XLSX use one ledger presentation. Missing FY comparative or disclosure evidence is labelled as not provided. The PDF option produces browser print; the Word download is HTML-compatible DOC. Formal approval, full evidence-led disclosures, reporting framework judgment, audit/exemption and filing remain separate.
- Management planning accepts dated reviewer inputs rather than assuming raw net bank flows are monthly accrual results. Treat external budget/forecasts and monthly actuals as reviewed inputs until month-close ownership and comparisons have been approved.

## Regression expectations
Meranti FY2025: 12 raw imported bank transactions, two ordinary cash vouchers, dated noncash accrual; FY2024 total assets RM160,000 entered manually. FY2025: revenue RM124,000; PBT RM30,000; CA RM12,000; current tax RM3,900; closing cash RM78,000. Signed CF buckets +RM28,000 / −RM20,000 / −RM10,000. Once the RM2,000 float is matched: named bank RM73,000, petty cash RM5,000, same total cash and one transfer journal. Both opening cash and all six existing synthetic financial control cases must continue to reconcile. A/B/legacy file switches and equal opposite cash transfers are explicit negative controls.

Run `npm ci`, `npm test`, `npm run build`, and use `node scripts/retest-year4.mjs` and the browser setup from `ACCRUAL-RETEST.md`. The browser evidence pack includes the raw Year 4 scenario, screenshots and generated exports.

Open items before a supervised pilot: validate a sample of anonymised client data on staging, check cutoff and track user sign-off, and scope client-specific posting charts, invoice payment matching, period locks, complex accounting (leases/deferred tax, etc.) and regulatory filing separately. No blanket readiness or tax compliance conclusion follows from this test.
