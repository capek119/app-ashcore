# Ashcore V1.1 release candidate

## Before merging

- Run `npm ci`, `npm test`, and `npm run build` on the candidate. Check that GitHub serves `docs/` from `main`, that the tracked assets match the build, and that `docs/CNAME` stays `app.ashcore.my`.
- Under an authorised Cloudflare Access session, use only the built-in sample or synthetic records. Use a new tab or clean browser profile; do not clear customer work.
- Open **Sample → Opening → Generate FS → Tax**. Expected: PBT RM110,150; depreciation add-back RM18,850; three qualifying rows with CA RM12,500; provisional tax RM17,475 under the sample's confirmed eligibility. In the **CF** tab, expected closing cash is RM334,000, equal to the balance sheet; prior BS balances at RM284,000.
- Enter a RM7,000 CA override and regenerate. Display should label the override, retain the RM12,500 schedule total, and save RM7,000 as absorbed CA. Test a zero override and clear it. Test a fully written-down prior asset, an unsupported disposal and an unconfirmed historic asset.
- Import one synthetic two-row CSV twice for the same bank/month. The second upload must add no rows. Verify a save/reopen preserves the deduplication guard. Existing duplicate records are not deleted by migration.
- Generate and open the English Excel workbook and both Management Pack PowerPoint languages. With stale inputs, incomplete reconciliation or suspense, verify the main report-export menu blocks instead of exporting old figures.
- Confirm the actual app's version/hashed script and the GitHub Pages deployment SHA. Repeat these checks on production after release approval. Roll back by reverting the release commit on `main` (do not force-push) and verifying the replacement deployment.

## Known boundaries

This remains a draft tax estimate. Have a Malaysian tax practitioner review client cases, pool/source allocation, saved-session tax inputs, unabsorbed losses/allowances and incentives before filing. A prior asset without evidence is flagged rather than guessed; special or disposed assets require manual review. Personal rates in the app are verified for YA 2023–2025 only. The app does not produce partnership or non-resident personal estimates. No automatic corporate zakat claim is made. Existing legacy reports must be regenerated. Workbook/PowerPoint dependency advisories and the broader lint backlog are outside this release candidate. Treat user-uploaded data as sensitive.
