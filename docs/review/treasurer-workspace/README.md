# Treasurer workspace V1 — remaining screens

Stage branch: `stage-10-treasurer-workspace`, based on the approved Home commit `b800f85` (already on local `main`). The 27 visual references are in [the approved design map](../../design/approved-treasurer/README.md).

This stage completes the remaining 23 operational/administration references. Home and proposed-price approval remain as approved in stage 9. The two planned schedule references are deferred by the user's explicit instruction; no scheduling controls or persistence are claimed.

## Implemented

- Live: registered operational computer cards, stale-sync badges, per-computer recent activity, enabled-module filtering and a separate list for historical records without an originating computer.
- Cash: physical cash receiving, automatic difference calculation, required discrepancy/correction reason, duplicate-submit protection, append-only correction history and the existing printable receipt/report templates. Patient payments remain with the cashier; mobile money is informational in handover reports.
- Reports: grouping by hospital closing date; individual cashier and read-only pharmacy reports; day/month financial reports grouped by payment date; configured payment methods, billed categories, refunds and Excel export.
- Debts, issue review and missing prices: read-only patient debt details, Director-only issue resolution, and bill price changes through the existing operation without recording a payment.
- Administration: searchable staff directory and role filters, preserved Director approval/reset/deactivation/one-time-password flows; computer search, last sync, unique names, department editing, sound preference, copy address and scanner diagnostics. Existing Prices, Services, Drugs and Hospital editors use the office frame/presentation while retaining their existing operations.

## Validation

- Full unit suite: **64 files / 356 tests pass**, using two workers. Focused final checks of catalogue editing, computer settings, scanner diagnostics, translations and new report rules also pass. Existing computer tests were updated to operate the approved toggle button and department dropdown; their persistence, duplicate-name and synchronization assertions remain.
- All pgTAP database tests: **7 files / 130 assertions pass**, including ten new origin-attribution/access-control checks. The migration was applied to the local development stack without a reset.
- Browser regression run: **9 workflows pass** across the new Treasurer workspace, approved Home, Pharmacy and Store. The existing Accountant cash-receipt regression also passes. Final Treasurer coverage includes EN/FR screens, 1366/1600/1920 desktop widths, 390 px Live overflow, offline reads, receipt printing, Excel download, actual staff approval requests and computer rename persistence.
- TypeScript, design boundaries, formatting, lint and production build checked. Production initial JavaScript: **297.46 KB gzip**, within the existing 300 KB limit. Lint retains existing warnings.

## Review images

The adjacent PNGs show the actual implementation with a temporary synthetic hospital. Desktop pages and dialogs include cash matched/difference/receipt/correction, grouped reports and both shift details, day/month reports, debts/detail, issues/review, missing prices, staff/add/edit, computers/change/scanner, and shared administration. French screens and Live desktop/mobile/offline variants are included. Other stages' regenerated evidence images were restored to avoid unrelated changes.

## Limits

- Historical dispensing/stock activity without a saved origin cannot be assigned reliably to a computer. Migration `20261227000700_treasurer_device_origin.sql` records origins on new successful operations and deliberately leaves historical rows null.
- The migration is applied locally; remote environments need the normal reviewed migration deployment. No remote database, remote `main` or production deployment was changed.
- Reports continue to use the existing local reporting engine. Full benchmark-hospital/4× CPU measurements and CI-only screenshot baseline comparisons were not rerun. These results cover synthetic workflow correctness and visual review, not a new performance benchmark.
- Actual closures/reports remain separate from planned schedules. The proposed schedule model in the design map remains deferred.

## Reproduce

With the existing local Supabase and test environment configured:

```powershell
pnpm test --maxWorkers=2
pnpm exec supabase test db
pnpm build
pnpm exec vite build --mode test
$env:PICTURES = '1'
pnpm exec playwright test treasurer-workspace.spec.ts treasurer-home.spec.ts pharmacy-look.spec.ts stage5-pharmacy-stock.spec.ts
```
