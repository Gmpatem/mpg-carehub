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
- [ ] Parts 1–11 + verification + PR into `stage-6-admission`

## Final Round (`stage-7-reports`)
- [x] `pnpm check` passed (Prettier, oxlint 0 errors, tsc, check:design 228 files, Vitest 40/40 files 152/152 tests, Vite build; lazy Excel chunk `browser-*.js` 20.7 kB gzip)
- [x] `pnpm test:db`: pgTAP 64/64 (`01_security_and_isolation.sql`, `02_ops_sync_and_rules.sql`), `server.test.ts` 15/15 (incl. 364,011-row benchmark in 16.2s), `stage5-stock.test.ts` 2/2, `stage6-admission.test.ts` 2/2, `stage7-reports.test.ts` 3/3
- [x] Stage 4–7 Playwright E2E: 9/9 passed (`stage4-cashier`, `stage4-money-safety`, `stage5-pharmacy-stock`, `stage6-admission`, `stage7-reports`) after updating Pharmacist/Viewer landing headings in `stage4-money-safety.spec.ts`
- [ ] `pnpm try --new` interactive walkthrough: left ready to run via `pnpm try --new` (note: an external editor/sync process on the PC reverted 7 files during the run; close stale editor buffers before running `pnpm try --new` on `stage-7-reports`)

## Choices & Notes
- `stage2b-perf.spec.ts` baseline failure logged above, deferred to the final round as instructed.

## Faults Seen / Not Fixed
- None yet beyond `stage2b-perf.spec.ts` above.

## Fixes & Missing Flows (`fixes-before-trial`)
- 1. done (op_stock_opening refuses existing product+location movements even on different batch, allows multiple batches sharing document_id; OpeningCountsView shows plain text, filters, count line, Add expiry)
- 2. done (shared computeBillTotalsWithRoom in src/rules/admission.ts used by BillView, useAdmittedList, and readBillSnapshotForPrint; deposit receipt, Not final bill, and final bill include room so far and match screen totals)
- 3. done (refused visit.admit, visit.change_bed, visit.discharge, visit.undo_discharge revert affected rows from server_shadows, clear pending_marks, and recompute visit_totals on reject; db.bed_stays added to setAsideRejectedOpChain)
- 4. done (SearchBox waits for resultsQuery to match value before Enter chooses the first fresh result, adds nothing if empty, and ignores stationary mouseEnter/same-coord mouseMove; BillView passes resolvedQuery from useCatalogSearchForBill)
- 5. done (AppShell isScannerActive uses activeComputer and syncSnap.initialDownloadDone so scanner works right after computer setup without reload; BillView registers scanner claim for unsaved visits and walk-in bills too)
- 6. done (BillView hides Print bill on unpaid walk-in sales so an unpaid walk-in bill cannot be saved without payment; server stays permissive)
- 7. done (admitted bill with deposit shows Left from the deposit instead of To give back, hides refund notice, and keeps Take payment and F4 shortcut)
- 8. done (DispenseView, BillView, ChangeBedDialog, and TakePaymentDialog derive date/time defaults from hospital time zone via override state so Asia/Manila browsers save Africa/Douala time)
- 9. done (removed Cancel button from room lines in BillView)
- 10. done (pharmacist granted patient.create, bill.add_items, bill.cancel_item in role_permissions and permissions.ts; migration 20261226000500 enforces product-only and unpaid/undispensed cancel for non-cashier; EN/FR reasons added; PatientListView checks patient.update so Patients/Cashier UI unchanged)
- 11. done (NewListView at /pharmacy/new with F2 and scan-to-open from PharmacyWaitingView; product-only SearchBox with visible label, unit Select, batch hint via selectBatchesForOutflow, boxes+pieces pharmacy stock warning, Patient/Walk-in choice with none pre-selected, inline New patient dialog with duplicate check, open visit reuse and admitted/emergency forward to Dispense, draft persistence, offline rules, dual-role Take payment, EN/FR strings)
- 12. done (shared isUnpaidWalkIn/isWalkInVisibleInLists/shouldCountVisitInReports in src/rules/cashier.ts used across Cashier home, Pharmacy waiting list, Money, Debts, and Overview; Waiting for payment labels; walk-in Dispense blocks online / warns offline; Pharmacist Remove item with reason dialog on unpaid undispensed rows; visibleLabel on BillView and DispenseView SearchBox)
- 13. done (shared formatBoxesAndPieces, pickScannedProductUnit, mergeProductDraftRow in src/rules/stock.ts with unit tests; findProductOptionByBarcode picks scanned pack only when priced else piece; StockListView and CountStockView display boxes + pieces)
- 14. done (batch Select picker on DispenseView with expired batches disabled and fallback to earliest expiry for shortfall; dispensed batch shown on BillView and ProductStockView movements)
- 15. done (GS1 DataMatrix/QR parsing moved to src/lib/gs1.ts with tests covering AI 10/17, day 00, GS char 29, and ambiguous-batch refusal; scanner.ts handles Ctrl+]/char 29; ReceiveStockView adds remembered Scan boxes / Type by hand toggle, merges matching scans, shows scan result and From the scan hint, focuses qty or batch, fits 1366x768; DispenseView selects scanned GS1 batch and refuses expired batch)
- 16. done (stock_requests table + stock.request/stock.close_request + optional request_id on stock.transfer in migration 20261226000600; AskStoreView at /pharmacy/ask-store with draft persistence, out-in-pharmacy-first sorting, open/1-day-answered notices and Take back on PharmacyWaitingView; open request notices on StockListView prefill SendOutStockView with Close request reason dialog; server test green)
- 17. done (stock.fix_delivery + fixes_document_id + sent_back_to_supplier reason in migration 20261226000600; DeliveriesView at /stock/deliveries and /stock/deliveries/:documentId with Put it right diff view and correction history; ProductStockView adds Sent back to supplier with required supplier; Stock report keeps Sent back to supplier on its own line outside losses; server test green)
- 18. done (product.add op for Storekeeper without price and never edits existing product; moved common-drugs.json to src/lib; AddNewProductDialog inside ReceiveStockView and UnknownBarcodeDialog with common drug list search, duplicate check, auto-add to delivery, and barcode link; server test green)
- 19. done (accountant role in permissions/roles/menus/StaffSection; immutable cash_handovers table + cash.receive op + cash_confirmed_twice issue + cash_handover_enabled/cash_handover_from on clinics; CloseDayPage handover message, signature lines on ReceiptPaper, recent closings list; ClosingsSection Cash to receive, empty Amount received dialog with live diff and printable slip, own-closing guard, Received column, Correct flow, Excel export; Overview Cash to receive row; Settings Hospital Cash handover On/Off; server test green)
- 20. done (usePharmacyWaitingList reads by drugs_to_give > 0 index, drops unclaimed bills after 7 days, and searches all bills via patient/receipt/visit/walk-in indexes; useCashierSearch returns unpaid bills matching visit number)
- 21. done (Overview Needs a look lists given items with no price and products with no price; MissingPricesSection at /reports/missing-prices lets Admin call bill.set_price while Viewer/Accountant view read-only; PricesSection honors ?filter=price_needed)
- 22. done (sample hospital timestamps clamped <= now; yesterday populated; 6 paid bills waiting today + 1 walk-in waiting + 1 patient unpaid list; 5 barcodes printed in terminal incl. Gloves box of 10 w/o box price and Amoxicillin capsule box of 100 w/ box price, 2 batches each; 1 open stock request; accountant1 with confirmed old closings incl. 1 diff and 2 yesterday closings waiting; 1 fixed delivery; 1 unpriced given item; 1 unpriced product; exact stock/movement invariants verified by stage5-stock.test.ts)
- 23. done (Overview KPI cards use full-height unclipped layout outside fixed-height ghost button; computeDebtsReport counts all admitted patients in admittedCount while admittedOwed sums owed > 0)
- 24. done (IssuesSection shows product/location/count, patient/visit/amount, and cash_confirmed_twice names/amounts with direct link buttons to the bill, dispense, product, or closings page)
- 25. done (BillView Day by day groups rows by hospital day with date headings and times on each row)
- 26. done (Room lines show nights/days label and date range on bill and paper without x N; Late badge shows only when non-room non-return item given_at day is strictly earlier than created_at day)
- 27. done (DispenseView empty emergency shows No drugs yet. Add the first one above. with no payment badge; payment badge follows live total + unsaved added drugs)
- 28. done (BillView SearchBox emptyText says no service or drug matches)
- 29. done (BillView and DispenseView show visible search labels and patient sex and age beside the name)
- 30. done (ProductStockView adds Low below, Packs and barcodes with Add barcode dialog, Edit product for Admin, combines transfer out/in into one row, and avoids repeating unit size numbers like Box of 10 10)
- 31. done (ReportsPage subtitle always shows Updated HH:MM. All amounts in currency; MoneySection hides future days in month view and Excel; StockReportSection exports human-readable warning labels)
- 32. done (stage5-stock.test.ts formatted and updated to 150/404/15/60; behaviour.spec.ts, offline.spec.ts, and pwa-update.spec.ts updated to expect heading Waiting for drugs; stage4-fixes.spec.ts and stage2b-perf timings verified in final check)

## Next Build (`next-build`)
- 1. done (renamed Close the day -> Close shift / Clôturer la caisse and matching shift wording in EN/FR i18n)
- 2. done (computed shift period from first payment/refund/correction created_at; shown on Close shift, printed summary, Reports Closings From column and Excel, and Not closed yet Since)
- 3. done (shared ShiftReportCard, payment/refund counts on Close shift & printed summary, online/offline post-close handover messages)
- 4. done (Waiting for the cash / Received / No cash to bring states derived from cash_handovers; optional 300-char remark in migration 20261226000700, CloseDayPage, ClosingsSection, and Excel)
- 5. done (treasurer role sharing accountant rights in migration 20261226000800 & permissions.ts; cash_handover_receiver setting in HospitalSection with missing-role warning; canReceiveCashForClinic guard in UI while server accepts all three roles)
- 6. done (To receive section in Reports with Waiting for the cash moved out of Closings, ShiftReportCard preview, last 14 finished Day reports reusing computeDayMoneyReport with incomplete-sync warnings, default landing & menu count for receivers)
- 7. done (pharmacy_shifts immutable table + pharmacy.close_shift op in migration 20261226000900 & Dexie v10; Close shift / Terminer mon service for Pharmacist and combined Cashier+Pharmacist; 24h dismissible note on Pharmacy page; read-only Pharmacy shifts list in To receive)
- 8. done (pinned barcode-detector@3.2.6 with local public/wasm/zxing_reader.wasm, prepareZXingModule locateFile, Workbox CacheFirst runtime caching, lazy loader & TwoFrameConfirmer in src/lib/cameraScanner.ts, UPC-E to UPC-A expansion, 14-digit ITF check digit validation, shared submitExternalScan in src/lib/scanner.ts preserving char 29)
- 9. done (shared CameraScannerPanel & CameraScanButton in src/components/shared/CameraScannerPanel.tsx with back camera, torch, switch camera, 1-box-at-a-time pause, vibration, visibility/unmount cleanup, mpg-activity auto-lock reset; wired into Receive stock, Send out stock, Count stock, and Opening counts via shared submitExternalScan)
- 10. done (single-DOM mobileCards layout below 640px in DataTable, sticky bottom main button on phone in SidePanel, 44px tap targets and 16px inputs on phone in InlineControls and Quantity; enabled across Stock, Receive, Send out, Count, Opening counts, Deliveries, Product, and Ask store with desktop unchanged)
- 11. done (device_kind='store_phone' migration 20261226001000 with filtered pull_changes excluding patient/visit/bill/payment/dispense/issue tables; skip reserve_numbers and background prefetch zxing_reader.wasm; setup choice, Computers column, Stock-only menu and wrong-role message in AppShell)
- 12. done (wrote docs/try-on-a-phone.md covering Android USB debugging, chrome://inspect port forwarding for 4173 and 54321, store phone setup, camera verification steps, and verified vs. untested items)
- 13. done (raised stock.count/receive/transfer/give limit from 100 to 1,000 rows in Zod and migration 20261226001100; added scan-to-open-product on StockListView and scan on Count/Opening; added boxes + pieces inputs on CountStockView when packSize > 1)
- 14. done (blind count hiding expected/difference until Compare, locking first_counted in draft, 4 diff reasons, immutable stock_count_lines table & self_counted flag in migration 20261226001200 + Dexie v11, stock.count for admin/accountant/treasurer, tested pickProductsToCountThisWeek showing 10 products at top of CountStockView)
- 15. done (stock.confirm_transfer op and confirmStockTransferOp writing compensating transfer movements without editing old ones, flagging duplicate offline confirmations as transfer_confirmed_twice, refusing sender, solo dual-role notice; From the store notice & confirmation dialog on PharmacyWaitingView)
- 16. done (required Who takes it? field with previous-name quick picks for departments in SendOutStockView, saved as taken_by on stock_documents; Given to departments report section in StockReportSection with month picker, previous month comparison, Much more warning >1.5x, and Excel export)
- 17. done (Lost/Damaged/Other require note on Remove from stock; Damaged/Expired show Keep the boxes notice; losses and count differences fall back to selling price marked 'at selling price' when cost is unknown)
- 18. done (Stock checks section in Reports with To check / Checked tabs, It is right / Something is wrong remark dialog, recordStockCheckOp writing immutable stock_checks, own-work refusal, Viewer read-only)
- 19. done (read-only product history accessible from Reports Stock with i18n headers, running Left after balance, kind/person filters, Typed on late notice, Excel export; Count stock link and count-diff month picker; enriched activity log sentences)
- 20. done (info notice in Settings Staff when Storekeeper is paired with Pharmacist or Cashier; Checked by the same person label on self-resolved issues)
- 21. done (Reports Live section right after Overview built from local indexed records, Cashier/Pharmacy/Store cards, Working/Last action status, place drill-down with day & person filters and links, 1-min visible last_seen polling with cleanup)
- 22. done (payment_requests table, masked phone in pull_changes excluded on store_phone, clinics.payment_request_methods, M-00001 sequence, test-provider sample-only DB guards, atomic start/complete_payment_request RPCs, op_payment_correct refusal, mobile-money Edge Function + provider interface/README/testProvider, Dexie v12, src/sync/mobileMoney.ts)
- 23. done (TakePaymentDialog mobile money request flow with Phone that pays, Send request, Paid already type it by hand, offline fallback, cash-while-waiting warning, 10-min guard, TEST notice; Take the rest on PaymentSavedDialog; waiting request notice on Close shift)
- 24. done (sample-only /h/{code}/test-phone page for Cashier/Admin with Confirm/Refuse/Not enough money, TEST banner, no MTN/Orange branding, and no PIN box)
- 25. done (shared tested resolveUnitSellingPrice in src/rules/stock.ts wired into NewListView, DispenseView, and BillView; MissingPricesSection Set price pre-fills current product price)
- 26. done (added treasurer1, handover remark, pharmacy shift note, and taken_by on ward/lab supplies to seed-sample-hospital.mjs; added printable offline docs/test-barcodes.html with 3 real-check-digit ITF-14 barcodes and GS1 square code reference)
- 27. done (locked down _mask_phone_number and direct payment_requests reads in migration 001500, registered new reason codes in push_ops in migration 001600, updated pgTAP 01_security_and_isolation.sql, added tests/server/next-build.test.ts covering Parts A/B/C/E invariants; pnpm check 0 errors / 169/169 unit tests / 276.75 KB gzip initial bundle, pgTAP 64/64, server tests 8/8 files 29/29 passed)

## Last Round (`last-round`)
- 1. done (migration `20261226001700_last_round_remove_sample_clinic.sql` allows `app.allow_clinic_purge = 'on'` in `enforce_pharmacy_shift_immutability`, `enforce_stock_count_line_immutability`, `enforce_stock_check_immutability`, hardens `mpg_cleanup_failed_hospital_setup`, breaks `payment_requests`<->`payments` mutual FK, and empties all 26 `clinic_id` tables; `try.mjs`, `sample-hospital.mjs`, and `supabaseE2e.ts` delete DB rows before brand files and print `code/message/details/hint`; pgTAP `supabase/tests/03_last_round.sql` 3/3 passed; full `pnpm try --new` x2 scheduled after #4)
- 2. done (fixed `authenticateStaffAction`/`jsonResponse` args + `X-Hospital-Code` header + `verify_jwt: false` in `config.jsonc` + `check` provider/24h timeout + `MOBILE_MONEY_TEST=on` via `.env.try.local` & restart in `try.mjs` + sample `payment_request_methods`; migration `20261226001800` accepts late `paid` after `no_answer`/`not_possible` and sets truthful `overpaid` `cause`; `BillView` saves/syncs unsaved bill first, maps error codes, shows waiting/answer notices with Check again/Stop waiting/Try again/Pay another way, auto-opens `PaymentSavedDialog` on `paid`; `CashierHomeView` shows waiting badge; `AppShell` mounts adaptive `startWaitingRequestsPoller`; `canCorrect=false` & manual-refund note on provider payments; `TestPhonePage` shows `MTN MoMo`/`Orange Money`; unit test 10/10 + real Edge Function E2E `last-round-mobile-money.spec.ts` passed in 18.1s)
- 3. done (Dexie v13 adds compound `clinic_id`+date indexes; `src/db/live.ts` filters strictly to hospital day in clinic timezone with indexed queries only, includes `payment_requests`, adds `deviceLabel` on open shifts, emits structured `LiveActionKind`; `LiveSection.tsx` renders translated EN/FR sentences using `paymentMethodLabel` with zero raw code words; `modules.ts` allows `reports.view` on detail links for Live; `tsc -b` + `check:design` 252 files passed)
- 4. done (updated `scripts/lib/seed-sample-hospital.mjs`: `cash_handover_from` set 60d ago + `payment_request_methods` enabled; night shift waiting handover, handover with -500 diff + reason, handover with remark; older transfers confirmed (`43d` diff 0, `8d` diff -2) + today unconfirmed transfer; `countOp` with `given_without_record` + `stock_count_lines`; `lostOp` removed with note; 2 `stock.check` rows (`ok` + `problem` with remark); 1 `waiting` + 1 `refused` `payment_requests`; verified 0 future payments/docs and `PURGE OK` via `mpg_remove_sample_clinic`; note port 4173 held by PID 36284 outside this session so full `pnpm try --new` should be run after closing that preview)
- 5. done (`CountStockView.tsx` hides `App says` and `Difference` for uncounted rows after Compare, gives rows first typed after Compare their own Compare button before revealing expected qty, widens box/piece inputs to `sm` with visible labels, and updates EN/FR `summaryHint`)
- 6. done (`App.tsx` `HospitalModuleRoute` now honors `isSubPathAllowedForMenu` so Viewer/Accountant/Treasurer can open `stock/product/:id` and read-only Live links by click or typed URL; `ProductStockView.tsx` translates movement kind filter labels instead of showing raw codes)
- 7. done (migration `20261226001900_last_round_part_b_store_phone.sql` makes `pull_changes` always read `devices.device_kind` so a request can only narrow to `store_phone`, never widen; `receiver.ts` defers full download until `computer` config is saved; `device.ts` wipes local clinical tables and resets `sync` meta when `device_kind` changes; `tsc -b` + `check:design` passed)
- 8. done (migration `20261226002000_last_round_confirm_transfer.sql`: `op_stock_confirm_transfer` computes sent qty from `stock_movements`, refuses unknown/duplicate lines, ignores client `sent_quantity`, and treats omitted lines as arrived in full; dialog asks `"More than was sent. Is this right?"` before saving when `arrived > sent`)
- 9. done (`PharmacyWaitingView.tsx` hides `"All arrived"` once any arrived quantity is changed, showing only `"Save arrived quantities"`)
- 10. done (migration `20261226002100_last_round_cash_receive_and_stock_check.sql` enforces `cash_handover_receiver = 'treasurer_only'` in `op_cash_receive`, refusing `accountant` with `forbidden_role` while keeping `treasurer`/`admin` allowed and own closing forbidden)
- 11. done (`usePharmacyShiftData` in `src/db/stock.ts` uses the pharmacist's latest closed shift across any computer, or falls back to 24 hours ago if none exists)
- 12. done (`CloseDayPage.tsx` always renders `Your last closings` even on `Nothing to close`, clears counted cash/note after closing; renamed duplicate `Refunds` count column to `Number of refunds` / `Nombre de remb.`; `ReceiptPaper.tsx` writes payment/refund counts in words instead of `(1/0)`)
- 13. done (`useStockChecksData` shows `Sent X, arrived Y, missing Z` on transfers, signed count diff with translated `stock_count_lines.reason`, includes older transfers confirmed after cutoff, and `OverviewSection.tsx` adds open stock checks under Needs a look; `op_stock_check` enforces matching document kind in migration `002100`)
- 14. done (added EN/FR `issues.kinds.transfer_confirmed_twice_title` & `_body` and subject formatting in `IssuesSection.tsx`; added `src/i18n/dbKeysCoverage.test.ts` 4/4 passing covering all issue kinds, movement kinds, count reasons, and `OP_REASONS`)
- 15. done (`useI18nNamespaces` in `src/i18n/index.ts` retries 3 times via `loadWithRetry`, throws into `PanelErrorBoundary` on failure, and retries automatically on `'online'`)
- 16. done (added `matchesAllWords` in `src/rules/patients.ts` and used it across `src/db/cashier.ts`, `src/db/stock.ts`, and `StockListView.tsx`; `PharmacyWaitingView.tsx` shows `Nothing matches your search.` instead of `No bills waiting for drugs.` twice)
- 17. done (`DispenseView.tsx`: repeat scan on a new draft row adds 1 and keeps checked count synced; admitted total includes room via `computeRoomCharges` + `computeBillTotalsWithRoom`; batch override on new draft rows updates Expiry column; scan-added items stay checked)
- 18. done (`SearchBox.tsx` stacks `meta` number/phone under the full `name` instead of truncating)
- 19. done (discharged room lines keep dates on screen and final paper via `bed_stays` + `isRoom: true`; `ReceiptPaper.tsx` prints product unit when not one piece; `Not final` admitted bill shows `Left from the deposit` / `Reste de la caution`)
- 20. done (`ProductStockView` shows boxes/pieces; `stock_below_zero` resolves given/had/now from matching negative movement; Cashier visit-number search computes missing totals, uses `total` not `balance`, and hides duplicate dropdown; `NewListView` offline toast says saved on this computer; `PharmacyPage` loads `cashier` namespace; consistent `Waiting for payment` label on Bill & Dispense; singular `_one`/`_other` inventory/ask-store toasts; `ComputerSetupPage` uses "this phone" wording; `Receive stock` moved first in `StockListView`; `docs/test-barcodes.html` regenerated with real `zxing-wasm` ITF-14 + DataMatrix SVGs verified by `tests/e2e/test-barcodes-decode.spec.ts` 1/1 pass)
- 23. done (`tests/e2e/offline.spec.ts` checks heading `To receive` for admin/receiver role on Reports; `stage2b-sync.spec.ts:17` left untouched)
- 21. measured & improved (`AppShell.tsx` / `modules.ts`: route preloader now pauses for full `IDLE_QUIET_MS = 2500 ms` on typing/interaction; `src/lib/money.ts`: cached `getCurrencyDecimals` & `Intl.NumberFormat`. Measured `Daniel E` internals on 20k patients: `pair=10–14 ms`, `resolve=3–13 ms`, `totalBeforeSet=15–28 ms`; Playwright's `expect(getByText('8 patients'))` ARIA walk adds ~160 ms on 4x CPU throttling — test & 100 ms limit kept untouched)
- 22. done (`src/sync/pullApply.ts`: full `bulkPut(rowsToPut)` during initial download instead of 50-row slices; `src/sync/receiver.ts`: throttled `notifyHospitalDbChanged` to every 10th page during initial download; `supabase/migrations/20261226002200_last_round_remove_sample_perf.sql`: added partial/leading FK indexes + `statement_timeout = '120s'` and avoided rewriting unrelated rows in `mpg_remove_sample_clinic`. Full 364k-row `stage2b-perf.spec.ts` initial download completed within 120s; lock-screen bundle = `269.51 KB` gzipped; `open=990.9ms`, `unlock=377.7ms`, `save=153.4ms`, `search=52.1ms`, `nav=500.0ms`, `maxFrame1k=66.7ms`; purge of 364k-row hospital finished in `33.5s` without `57014`)

---

# New layout, notifications and workspaces (branch `new-layout`)

Started from `last-round` (`d1204cc`) with `origin/docs/new-layout` merged.

- **1. Style files** — Copied `tokens.css`, `theme.css`, `motion.css`, and `scripts/check-design.mjs` from `docs/design/kit-1.16` (no changes since `2eaee39`). Removed the only three uses of `h-strip`, `min-h-strip`, and `w-menu-sm` in `src/app/AppShell.tsx` (replaced temporarily with `min-h-8` and `md:w-menu` until #3 replaces the frame). `pnpm check:design` passed on 252 files; `vite build --mode test` succeeded.
- **2. Shared parts** — Built `SideMenu`, `PageHeader`, `Tabs`, `QueueList`, `ActionBar`, `Rail` (`RailSection`, `RailCard`), `QueuePage`, `HomePage`, `ShiftSteps`, `YesCard`, `MoneyBar`, `DayColumns`, `NotificationBell`, and `NotificationPanel` in `src/components/shared/`. Added dark-menu `variant="side"` to `HospitalMark`. Showcased all new parts in `src/app/GalleryPage.tsx` (EN/FR keys in `gallery.json`). `check:design` passed (266 files), `tsc -b` passed, and Vitest passed 45/45 files (177/177 tests).
- **3. Menu and header** — Replaced the old light menu and both wide yellow strips with the dark `SideMenu` (`HospitalMark variant="side"`, connection dot/line, person initials button, **Sign out**), white `PageHeader` (page title, small `TEST DATA` label on every page of a sample hospital, `No internet since HH:mm` label only while offline, actions, `NotificationBell`), mobile 270px dark drawer, and lazy-loaded `NotificationPanel`. Added `src/app/appHeaderContext.tsx` so screens can set header title/detail/actions without duplicating titles. Renamed `Lock` → `Sign out` (`Se déconnecter`) and `Admin` role display → `Director` (`Directeur`), keeping DB role code `admin` unchanged. Renamed `signOutComputer` → `Remove me from this computer`. `pnpm check` passed (45/45 Vitest files, 177/177 tests, `check:design` 267 files, `index` 279.88 KB gzip).
- **4. Short messages** — Upgraded `Toast` and `FeedbackHost` to white cards (`w-toast`), up to 3 stacked at bottom right above the action bar, round coloured tone icons, optional `detail` and single `actionLabel`/`onAction` (keeping legacy `undoLabel`/`onUndo`), close button, pause on hover/focus, and persistent `tone="bad"` alerts (`role="alert"`). Cleared all toasts and closed the bell panel on Sign out (`lockNow`). Verified no OTP is ever passed to `showToast`. **Changed old test:** updated `src/components/shared/shared.test.tsx` (`FeedbackViewport` now stacks up to 3 toasts and renders `ScanResult` independently at bottom-left per DESIGN.md 1.16). Vitest passed.
- **5. Pharmacy Queue page** — Converted `PharmacyWaitingView` to `QueuePage` + `QueueList` + `Tabs` (`Patients` and `From the store` with waiting badge so open deliveries never push search or list down). Groups: `Ready to give` (emergencies first) and `Not paid yet`. Clicking a row navigates to `/pharmacy/dispense/:visitId`, embedding `DispenseView` on the right pane without remounting the list. Removed `Back to list` when embedded and removed the old shift-note banner (becomes a notification in #8). `From the store` holds transfers to confirm (inline `ActionBar`) and store requests. `check:design` (267 files), `tsc -b`, and `vite build --mode test` passed. Note: `stage5-pharmacy-stock.spec.ts` currently hits a duplicate `<h1>Stock</h1>` strict-mode check because legacy `ListPage` still renders an `<h1>` alongside the new `PageHeader` until #7 migrates `ListPage` screens to `useAppHeader`.
- **6. Cashier Queue page** — Converted `CashierHomeView` to `QueuePage` + `QueueList` + `Tabs` (`To pay` with waiting badge and `Paid today`) + `SearchBox` (keeps single `"No patients or receipts match"` message rule from Step 1b). Right pane previews the selected bill (`BillDetail` lines, `Still to pay` at 36px, `Paid with` method choices, unfinished draft notices, `ActionBar` with **Open bill** and **Take payment `F4`**). `BillView` honors `location.state.openTakePayment` so `F4` opens the payment dialog straight away without duplicating payment logic. `check:design` (267 files) and `tsc -b` passed.
