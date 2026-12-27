# Treasurer Home V1: review evidence

This review stage implements **Home-V1** and **Price-Approval-Modal**. The complete 27-picture [route map and schedule proposal](../../design/approved-treasurer/README.md) tracks the later stages.

## Screenshots

| State | Evidence |
| --- | --- |
| English desktop | [1600 × 900](home-en-1600.png), [1366 × 768](home-en-1366.png), [1920 × 1080](home-en-1920.png) |
| French desktop | [1600 × 900](home-fr-1600.png), [1366 × 768](home-fr-1366.png), [1920 × 1080](home-fr-1920.png) |
| Mobile | [English 390](home-en-390.png), [French 390](home-fr-390.png) |
| Proposed prices | [English](price-approval-en.png), [French](price-approval-fr.png) |
| Other states | [Offline](home-offline.png), [Empty, pharmacy and stock disabled](home-empty.png) |

All records are invented and seeded by the browser test. Figures are deliberately similar to the approved references to support comparison; no screen hardcodes those values. Screenshot motion is disabled. The browser test deletes its temporary hospitals afterwards.

## Validation

- `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm check:design`: pass. Lint retains the repository's existing warnings; the new dashboard, popup, activity query and pending-cash rule produce no warnings.
- Full unit suite: **63 files, 346 tests pass**. `--maxWorkers=2` keeps all original tests and assertions. The first unrestricted `pnpm check` run hit startup timeouts in Patients, Staff, Hospital and SetupCatalog; all four passed when the complete unchanged suite ran with two workers. No test or timeout was changed.
- Production build: passes; initial app JavaScript is approximately **297.43 KB gzip**, within the **300 KB** production limit. The mode-test build contains extra test/gallery support and is approximately 306.5 KB gzip.
- 	reasurer-home.spec.ts: 2 browser workflows pass. Checks actual gross/net/refund values, eligible physical cash, attributable computer/staff, report/debt/handover links, proposed-price review, required refusal reason, double confirmation, persisted server price, all desktop sizes in both languages, mobile overflow, offline reads and empty/disabled-module states.
- `pharmacy-look.spec.ts` and `stage5-pharmacy-stock.spec.ts`: all 6 existing regression workflows pass. These cover dispensing/returns, unpaid/emergency rules, new lists, cashier F4 payment, admitted patients, responsive EN/FR pages, joint cashier/pharmacy closing, stock delivery, send-out and stock count. Regenerated Stage 5 screenshots were restored to their original committed contents.
- Failure test: a failed price-decision save keeps the review open and offers retry. Synchronous duplicate confirmation calls are blocked. Refusal requires a reason and goes through the existing op.
- Query tests verify computer attribution, hospital/day isolation, office-computer use by a cashier and the real sync-engine timestamp. Authorization tests cover own closings, active chosen receivers, unavailable receiver fallback and viewers.

## Limits and visual differences

- The other 25 designs have not been claimed as implemented. Their existing screens remain reachable, with later layout stages listed in the route map. Planned schedule persistence needs the proposal reviewed before schema and ops are added.
- The Home preview shows only attributable saved payments and closed pharmacy shifts. It omits per-device dispensing/store activity where no reliable device id exists. It never calls a recent sync a live connection.
- Existing shared typography, table, popup and navigation dimensions are preserved. The dashboard chart palette follows teal/amber/orange; the amber and orange are slightly darker than the PNG so their contrast stays at least 3:1. The design check now covers these additional tokens. Accountant and Director keep their original chart colors.
- Daily chart axes scale to the actual maximum, and focus/hover exposes exact currency amounts. Low values and empty days remain readable without fixed sample axes.
- The report overview query is reused rather than replacing the reporting engine. Full benchmark-hospital timing, 4× CPU timing, the full end-to-end suite and CI-only screenshot baselines were not rerun for this stage. Do not infer those limits from the small test hospital.
- No package, migration, new network timer or network subscription was added. No deployment or merge is authorized by this delivery.

## Run

With the local Supabase stack and the repository's existing test environment configured:

```powershell
pnpm test --maxWorkers=2
pnpm build
pnpm exec vite build --mode test
$env:PICTURES = '1'
pnpm exec playwright test treasurer-home.spec.ts
```
