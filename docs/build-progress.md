# Build Progress — Stages 5 to 7

Running notebook for the combined Stage 5 (Pharmacy & Stock), Stage 6 (Admission), Stage 7 (Reports & larger test hospital), and Final Round run.

## Baseline (starting from `stage-4-cashier` @ `3f16a94` + `docs/mvp-documents`)
- Cashier fixes from `docs/prompts/step-4-fixes.md` are already complete at commit `3f16a94` (skipped as instructed).
- Known pre-existing failure left for the final round: `tests/e2e/stage2b-perf.spec.ts` (`nav` timing: 488.1 ms local Windows / 326.6 ms CI retry #2 vs `< 300 ms`; attempt 1 timed out waiting for `Lock`, retry #1 timed out waiting for `Incoming 1k #999`).
- Added `test:db:quick` script in `package.json`.

## Stage 5: Pharmacy and Stock (`stage-5-pharmacy-stock`)
- [x] Part 1: Server migrations (batches, stock_documents/movements kinds, bill_items.takes_back_item_id, dispenses, permissions, push_ops pharmacy gate, visit.open emergency unknown patient)
- [x] Part 2: Ops, Zod, reasons, localApply / `src/sync/stockApply.ts`, pullApply, batch-selection rule in `src/rules`
- [x] Part 3: Pharmacy waiting list & Dexie v7 `visit_totals` (drugs still to give)
- [x] Part 4: Dispense screen, unpaid rule, emergency/admitted, take back, scans
- [x] Part 5: Cashier side (live pharmacy stock, Dispense now, returned & Take off bill)
- [x] Part 6: Stock list, product page, first counts (Prices & stock)
- [x] Part 7: Receive stock
- [x] Part 8: Send out stock
- [x] Part 9: Count stock & drafts notice
- [x] Part 10: Filled test hospital (`pnpm try --new`)
- [x] Stage 5 verification (`pnpm check`, `stage5-stock.test.ts`, `stage5-pharmacy-stock.spec.ts`), screenshots, push & PR into `stage-4-cashier`

### Stage 5 TRY IT
1. Open Docker Desktop and wait until it is running.
2. In the project folder, run: `pnpm try --new`
   This makes a new, filled test hospital. What you typed in the old one is gone.
3. Open `http://localhost:4173/h/palm-valley/` in Chrome and log in as `store1` with the password from the terminal.
4. Stock, Receive stock: add two drugs with batch and expiry, and save the delivery.
5. Send out stock: send some of both to the pharmacy.
6. Lock, unlock as `cashier1`, make a bill with both drugs and take the payment.
7. Lock, unlock as `pharmacist1`, open the bill and press Dispense all.
8. Open the same bill with the search box and take one drug back.
9. Lock, unlock as `store1` and look at the product page: every step is in the list of movements.

## Stage 6: Admission (`stage-6-admission`)
- [x] Part 1: Room charge rule in `src/rules/admission.ts` + Postgres `_compute_room_charges` + shared fixture `roomChargeCases.json` (11/11 parity passed)
- [x] Part 2: Migration `20261226000200_stage6_admission.sql` (`visit.admit`, `visit.change_bed`, `visit.discharge`, `visit.undo_discharge`), Zod ops, `src/sync/admissionApply.ts`, `visit.undo_discharge` permission, rejected-op `seq = 0` fix
- [x] Part 3: Live room-so-far totals with `useHospitalDayTick` (auto-updates at hospital midnight, never stored)
- [x] Part 4–8: `AdmitView`, `AdmittedPage` (Cashier / Pharmacist / Both roles, room filters + Discharged today), `BillView` (`By item`/`Day by day`, deposit kind, live room line, `Change bed`, `Discharge`, `Undo discharge`)
- [x] Stage 6 verification (`pnpm check`, `admission.test.ts`, `stage6-admission.test.ts`, `stage6-admission.spec.ts`), screenshots in `docs/review/stage-6/`, push & PR into `stage-5-pharmacy-stock`

### Stage 6 TRY IT
1. Open Docker Desktop and wait until it is running.
2. In the project folder, run: `pnpm try`
3. Open `http://localhost:4173/h/palm-valley/` in Chrome and unlock as `cashier1`.
4. Make a bill for a patient and press Admit. Choose a room, type a bed, set the date to two days ago, and take a deposit.
5. Lock, unlock as `pharmacist1`. In Admitted, open the patient, add a drug and give it out.
6. Lock, unlock as `cashier1`. In Admitted, open the patient and look at By item and Day by day.
7. Change the bed, then press Discharge and print the final bill.

## Stage 7: Reports & Larger Test Hospital (`stage-7-reports`)
- [x] Part 1: Pure report rules in `src/rules/reports.ts` + `src/rules/reports.test.ts` (day/month TZ rules, month = sum of days across Cameroon month end, debts without cross-visit credit netting, reused closing ownership rule, stock value rounded once at end)
- [x] Part 2: Nested `ReportsPage` frame (`/overview`, `/money`, `/debts`, `/closings`, `/stock`, `/activity`, `/issues`), lazy-loaded subviews, Viewer sees Reports only, offline/stale-sync notices
- [x] Parts 3–7: `OverviewSection`, `MoneySection` (Day & Month), `DebtsSection` (+ single debtor dialog), `ClosingsSection` (+ COPY reprint & corrections line), `StockReportSection`
- [x] Part 8: Migration `20261226000300_stage7_reports.sql` (`ops.touched_record_ids` + GIN & `clinic_id` indexes + backfill + `read_activity_log` RPC with strictly sanitized summaries), `ActivityLogSection` (local `About` search before server query, plain EN/FR sentences)
- [x] Part 9: `issue.resolve` op (Admin only: Checked / Open again), `IssuesSection` with plain EN/FR explanations for every issue kind including `payment_changed_twice`
- [x] Part 10: Lazy Excel export (`src/lib/exportExcel.ts` dynamically importing `write-excel-file/browser` into its own chunk `browser-*.js`)
- [x] Part 11: Expanded `scripts/lib/seed-sample-hospital.mjs` to 6 weeks of real ops (150 patients, 404 visits, 60 drugs, deliveries, send-outs, dispensing, refunds, debts, 1 emergency, 4 admitted patients, daily closings with 2 differences, 2 real issues; sample-only guard)
- [x] Stage 7 verification (`pnpm check`, `stage7-reports.test.ts` 3/3, `stage7-reports.spec.ts` 1/1 in 15.3s), screenshots in `docs/review/stage-7/`, push & PR into `stage-6-admission`

### Stage 7 TRY IT
1. Open Docker Desktop and wait until it is running.
2. In the project folder, run: `pnpm try --new`
   This makes a new, filled test hospital with 6 weeks of work. What you typed in the old one is gone.
3. Open `http://localhost:4173/h/palm-valley/` in Chrome and log in as `admin`.
4. Reports: look at Overview, press a figure, and go through the reports.
5. Lock, log in as `cashier1`, make a bill and take the payment.
6. Lock, unlock as `admin`: the payment is in Money, for today.

## Final Round (`stage-7-reports`)
- [ ] Full `pnpm check`, `pnpm test:db`, `pnpm test:e2e`, `pnpm try --new` walkthrough of TRY IT steps 5, 6, 7

## Choices & Notes
- `stage2b-perf.spec.ts` baseline failure logged above, deferred to the final round as instructed.
- Excel export uses `write-excel-file/browser` `.toFile()` loaded dynamically only when `Export to Excel` is clicked.
- Extracted `paymentMethodLabel` to `src/lib/paymentMethod.ts` to keep `reports` isolated from `cashier` per area boundaries.
- Extracted `resolvePaymentClosingOwner` in `src/rules/cashier.ts` so `Close the day` and `Reports -> Closings -> Not closed yet` share one ownership rule.
- Added Dexie v8 date indexes on `bill_items` (`given_at`, `created_at`) for indexed report queries.

## Faults Seen / Not Fixed
- None yet beyond `stage2b-perf.spec.ts` above.
- Minor note: 7 tracked files (`scripts/lib/seed-sample-hospital.mjs`, `src/app/modules.ts`, `src/db/database.ts`, `src/rules/cashier.ts`, `src/sync/opReasonMessages.ts`, `src/sync/ops/index.ts`, `src/sync/ops/reasons.ts`) were unexpectedly reverted externally once during editing before being restored cleanly from commit `b913e23`. Check for open editor buffers or sync tools holding stale versions of those files.
