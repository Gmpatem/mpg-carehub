# Director workspace review

Branch: `stage-13-director-workspace`, based on local startup commit `b1e953b` (`stage-12-local-supabase-ports`). The [reference map](../../design/approved-director/README.md) records the available designs and their implementation.

## Implemented modules and flows

- Director Home uses real received-today totals, yesterday comparison, configured payment methods and the seven-day report series. It opens shared day reports, groups outstanding price/settings/staff decisions into a compact queue, shows staff with recent synced operational work, and links to issues, stock verification, missing prices and pending cash closings. Disabled stock/pharmacy modules stay hidden.
- Prices has Catalogue / Price lists tabs and Waiting / History office tables. Entry supports multiple different services or drug units, current/proposed values, whole-price validation, an optional note and existing first-price/single-person behavior. Review supports confirmation, required refusal reason, take-back, authoritative three-day fallback, another authorized person's local PIN and recorded decisions/reasons. Current and proposed cash-handover settings are translated side by side. Admin cannot confirm an own list without the established second-person mechanism.
- Staff has Members / Requests tabs, name/username search, role/status filters, online-only creation and account changes, compact roles, reset/deactivate/reactivate confirmations, the last-active-Director guard and generated credentials shown only while the password dialog is open. Clipboard failures give a message without exposing credentials. The review screenshot masks the password; no generated credentials are saved in the repository.
- Staff requests use the same `OfficeDecisionPopup`, text helpers, database records and `useStaffDecision` handler from Home and Staff. Waiting requests retain the existing approval/provisioning process. Approved-away decisions support Keep / Undo with action-specific consequences and preserved history.
- Issue review uses recorded subject/staff/time and stock facts, corrective guidance, supported record links and explicit Mark checked. Checked history includes the checker and time; Open again retains existing behavior. Resolving or reopening never changes a bill, payment or stock balance.
- Director reuses Live computer monitoring/activity, shift/day reports, debts, receiving cash, stock, stock checks, product movement history, activity log, catalogue, computers and Hospital. Product stock history uses the same office presentation as Accountant. Without Pharmacy, service-price lists are available in Services while drug choices and the product Prices route remain hidden.

## Shared parts and files changed

New presentation components are `src/components/shared/{OfficeExecutive,OfficeQueue,OfficeDecisionPopup}.tsx`. They receive only values, words and handlers. `OfficeLinks.horizontal`, `MoneyBar.variant="executive"` and `DayColumns.shortPlot` are opt-in arrangements demonstrated in `src/app/GalleryPage.tsx`. Existing `OfficeSection`, `OfficeFigures`, `DataTable.office`, `Popup`, `DialogContent.office`, `Segment`, native/shared fields and submission locks are reused.

The main screen changes are `src/features/reports/{DirectorHomeView,OfficeHomeView,PriceApprovalPopup,IssuesSection}.tsx`, `src/features/inventory/ProductStockView.tsx`, `src/features/settings/components/{PriceListsPanel,StaffRequestsPanel}.tsx` and `src/features/settings/sections/{PricesSection,ServicesSection,StaffSection}.tsx`.

Shared read eligibility is in `src/db/officeDecisions.ts`; the decision handler is in `src/sync/useStaffDecision.ts`; formatting is in `src/lib/{cashReceiverText,staffRequestText}.ts`; pure derived values/validation and their tests are in `src/rules/{directorHome,officePrices,officeStaff}.ts`. English/French changes are in the home, settings and reports dictionaries. Documentation, gallery examples, the existing Staff test fixture and `tests/e2e/director-workspace.spec.ts` complete the stage.

No schema, API, role/permission table, authentication protocol, sync engine, network timer or package changes are included. The Staff test fixture now mounts the real header-action provider so its Add action remains testable after the compact one-Director badge replaced the old large notice; its account and guard assertions are retained.

## Verification

- **364 unit/component tests in 66 files pass.** New rule cases cover signed/fractional/malformed prices, grouping formats, limits, authoritative three-day ownership/status checks, financial comparison and independent staff status/role/search filters.
- **130 pgTAP assertions in seven database files pass.** These retain the permission, second-person, first-price, single-person, three-day and account safeguards.
- **14 distinct browser workflows pass:** three new Director workflows plus existing Accountant, Treasurer, Pharmacy, Store, Cashier and multi-role financial-report regressions. The Director workflows use temporary synthetic hospitals and actual saved operations. They verify price confirmation/refusal/PIN and wrong-PIN feedback, take-back/fallback, unchanged historical bill prices, staff CRUD/reset/reactivation, last Director, approve/refuse/keep/undo, persisted receiver settings, issue resolution/reopening without stock/payment changes, conditional cash navigation, disabled modules, French and offline reads.
- Formatting, lint, TypeScript, design boundaries and the production static build pass. Lint retains existing repository warnings. No tests are skipped, deleted or weakened.

| Measurement | Result | Limit |
| --- | --- | --- |
| Production entry JavaScript, gzip | 297.70 KB | 300 KB |
| Staff navigation, menu click to header and completed local query | See [navigation-timings.json](navigation-timings.json) | 300 ms |

Navigation is measured inside the browser with a mutation observer, excluding Playwright polling overhead. This is a small synthetic hospital, not certification of the full benchmark-hospital or throttled-CPU/memory limits. The complete benchmark was not run in this stage.

The resumed local run encountered a stale Docker Desktop mount for the E: drive. Browser checks used an unchanged temporary C: copy of the local function sources against the same local database; application schemas, functions and authorization code were not changed to work around it. The user's sample hospital was not reset.

## Review captures

Actual application captures at 1366 × 768, using synthetic records:

- [Home](home-en.png), [Home in French](home-fr.png), [offline Home](home-fr-offline.png).
- [Waiting price lists](price-lists-waiting.png), [history](price-history.png), [entry](enter-price-list.png), [review](price-review.png), [refusal](price-refusal.png), [own list](own-price-list.png), [three-day fallback](own-list-three-days.png), [second-person PIN](second-person-pin.png), [single-person entry](solo-price-list.png), [cash-receiver review](cash-receiver-review.png), [French price lists](price-lists-fr.png).
- [Staff members](staff-members.png), [add](add-staff.png), [edit](edit-staff.png), [reset](reset-password.png), [deactivate](deactivate-staff.png), [reactivate](reactivate-staff.png), [last Director guard](last-director-guard.png), [masked password display](one-time-password-masked.png), [requests](staff-requests.png), [request review](staff-request-review.png), [keep/undo](staff-keep-undo.png), [offline French Staff](staff-fr-offline.png).
- [Stock issue review](stock-issue-review.png), [checked history](issues-history.png), [shared Accountant price panel](shared-accountant-prices.png).

## Remaining scope and reference differences

Staff scheduling remains deferred by the user's earlier instruction; there is no existing scheduling schema or shared implementation to reuse. Downloads contained 18 Director PNGs with two duplicate pairs, rather than the 25 distinct designs mentioned in the brief. Missing views follow the approved shared office components and existing behavior. Password reference PNGs remain outside Git because they contain illustrative credentials.

The existing report definition of received-today collections, historical bill pricing, staff provisioning, per-action undo behavior and cash receiver fallback take precedence over illustrative names, dates, amounts and generic warnings in the mockups. The Director remains the `admin` role internally and does not gain patient payment actions. No production deployment or main-branch merge is part of this review stage.
