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
- [ ] Parts 1–8 + verification + PR into `stage-5-pharmacy-stock`

## Stage 7: Reports & Larger Test Hospital (`stage-7-reports`)
- [ ] Parts 1–11 + verification + PR into `stage-6-admission`

## Final Round (`stage-7-reports`)
- [ ] Full `pnpm check`, `pnpm test:db`, `pnpm test:e2e`, `pnpm try --new` walkthrough of TRY IT steps 5, 6, 7

## Choices & Notes
- `stage2b-perf.spec.ts` baseline failure logged above, deferred to the final round as instructed.

## Faults Seen / Not Fixed
- None yet beyond `stage2b-perf.spec.ts` above.
