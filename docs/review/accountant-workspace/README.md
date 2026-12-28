# Accountant workspace review

Branch: `stage-11-accountant-workspace`, based on Treasurer commit `cc0734f`. The reference map is in [approved-accountant](../../design/approved-accountant/README.md).

## Implemented modules

- Accountant Home: gross/net collections, patient balances, inventory estimate, seven-day chart, eligible cash handovers, closing differences, missing prices, price approvals, issues, inventory alerts and attributable recent activity. Cards open the relevant existing route/filter. Disabled inventory modules do not appear.
- Stock: Overview, Monthly changes and Department issues tabs. Counts show recorded expected/counted quantities alongside existing differences and review status. Removals show reason, value/unknown cost, recorder and applicable verification status. Department issues show current/previous quantities and the staff who recorded the issue, rather than the recipient's name. Search opens existing product history; authorized counting opens the existing Store interface.
- Product stock history: Accountant presentation of the existing batches, expiry, location balances, movement filters and Excel export. Store keeps its default layout. Product configuration remains in Settings; the history edit link now targets that real route.
- Stock checks: operation review popup, recorded quantities/value, own-work restriction, optional correct-verdict remark, required problem remark, duplicate-submit lock, and read-only history with checker/date/verdict/remark. A problem does not alter stock levels.
- Activity: date/staff/subject filters, local suggestions, related patient/bill/receipt history, workstation and translated descriptions, and existing pagination. Superseded asynchronous responses are ignored. Filter updates show progress while preserving the existing table; selected-subject history is verified to exclude unrelated operations. The audit API remains read-only and online-only.
- Catalogue: existing Prices inline editing, approval states and pack configuration; focused product editor and authorized barcode dialog; new Add service modal using the existing service operation; compact Add drug dialog. Services/Drugs retain their combined module, internal tabs, autosave and stocked-drug restriction.
- Hospital: Name and look / Rules tabs, global Save, live preview, per-person drafts and leave guard, branding controls and MPG-managed read-only settings. Operational settings use existing validation and save consequences.

Live, receiving cash, shift/day reports, debts, operational issues, missing prices/price approvals, staff and computer administration reuse the approved Treasurer screens. The Accountant does not receive patient payments.

## Shared parts and modified files

`OfficeLinks` is the only new presentation component. The implementation reuses `OfficeDashboard`, `OfficeFigures`, `OfficeSection`, `DataTable.office`, `EntryTable.office`, `Popup`, `DialogContent.office`, `Segment`, `Choice`, `SearchBox`, `Field`, `WorkPage` and existing report/print/export infrastructure. The gallery demonstrates the new alert list and radio appearance. The two-value figure layout and null-panel workspace layout are corrected generically.

Feature changes are in `src/features/reports/{AccountantHomeView,OfficeHomeView,StockReportSection,StockChecksSection,ActivityLogSection}.tsx`, `src/features/inventory/ProductStockView.tsx`, and Settings' Prices, Services, ProductDetail, Hospital and AddDrug files. Read helpers are in `src/db/{reports,dashboardActivity,authStore}.ts`; pure count/value presentation helpers and tests are in `src/rules/reports.*`. English/French changes are in the home, reports and settings dictionaries. No schema, API, permission-table, authentication, sync-engine or package changes are included.

## Validation

The automated browser test is [accountant-workspace.spec.ts](../../../tests/e2e/accountant-workspace.spec.ts). It uses a temporary synthetic hospital and actual operations, validates persisted stock checks and Hospital rules, checks unchanged stock after a problem verdict and unchanged historical bill prices, tests stocked-drug restrictions, authorized scanner/barcode persistence, French screens, offline reads and every shared office route. The adjacent images are actual 1366 × 768 application captures, not mockups.

Results: **359 unit/component tests in 64 files pass**, **130 pgTAP assertions in seven files pass**, and **11 distinct browser workflows pass** across Accountant, Treasurer, Pharmacy, Store, Cashier and multi-role financial reporting. After the final Staff loading adjustment, the four relevant Settings test files also pass all ten tests. TypeScript, design boundaries, lint, formatting and the production static build pass; lint retains existing warnings.

The production entry is **297.69 KB gzip** against the 300 KB limit. The [navigation measurements](navigation-timings.json) observe the browser from menu click until the expected heading and completed local data render, excluding Playwright polling overhead. On this small synthetic hospital: Staff **20 ms**, Computers **27 ms** (non-report target 300 ms), Day reports **29 ms** (daily-report target 1,000 ms); other shared reports **25–39 ms**. Staff is loaded with the already-lazy Settings area to avoid a second cold Suspense delay. These measurements do not certify the full benchmark-hospital limits.

The existing multi-role report test's Day reports heading and grouped shift drilldown selectors are updated for the approved interface; its financial and named-staff assertions remain intact. No test is skipped, deleted or weakened.

## Review images

- [Home](home.png), [Home in French](home-fr.png), [stock overview](stock-overview.png), [monthly changes](stock-monthly.png), [department issues](stock-departments.png), [product stock history](product-stock-history.png).
- [Pending checks](stock-checks-pending.png), [review popup](stock-check-review.png), [verification history](stock-checks-history.png).
- [Activity search](activity-search.png), [selected history](activity-history.png), [Prices](prices.png), [product detail](product-detail.png), [product editor](product-edit.png), [authorized barcode dialog](barcode-add-authorized.png).
- [Services](services.png), [Add service](service-add.png), [Drugs](drugs.png), [Add drug](drug-add.png), [Hospital identity](hospital-name.png), [Rules](hospital-rules.png), [Rules in French](hospital-rules-fr.png), [offline stock](offline-stock.png).
- Shared-route captures include Live, shift/day reports, debts, issues, staff and computers.

## Differences and limits

- Only 13 of the brief's stated 22 PNGs were present in the supplied attachments and Downloads. The remaining surfaces follow the requested content and approved shared office patterns.
- The existing Accountant/Treasurer permission table excludes `barcode.link` and `stock.opening`. Barcode add/remove and opening-count actions are therefore hidden for those roles. The barcode dialog is implemented and tested with an authorized Director/Admin; no new permission is granted to match a mockup. Accountant stock counting remains available through `stock.count`.
- Existing operation eligibility governs stock checks: not every normal transfer or expired/supplier-return removal requires verification. Such removals are not falsely labeled pending.
- Planned staff scheduling remains deferred under the user's earlier instruction. Actual closures and reports are unchanged.
- Windows reserved the normal local Supabase ports during verification. Tests used temporary ports 64321–64324 with the preserved local database and process-level API overrides. Saved environment files were not changed; the original Supabase configuration is restored after testing. No hosted database or production deployment is changed.
- Full benchmark-hospital/4× CPU measurements, long-session memory tests and CI-only screenshot baseline comparisons are not claimed. Desktop captures, synthetic workflows and automated correctness checks provide the evidence for this review.
