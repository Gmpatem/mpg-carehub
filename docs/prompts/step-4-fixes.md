STAGE 4: LAST FIVE CASHIER FIXES
Branch stage-4-cashier, pull request 5. Read docs/prompts/README.md first. Its rules hold here.
These were found by running commit a02f90f. Some may be done already: check each one, and do only what is missing. For points 1 to 4, first write a test that fails, then fix it. Do not add other changes.

1. The receipt printed after "Correct" often has wrong totals.
Seen: a bill of 5,000 with 3,000 paid, corrected to 500. In 3 of 8 tries the paper said Paid before 3,000, Total paid 3,500, Balance 1,500. The screen was right: Paid 500, Balance 4,500.
Cause: the take-back and the new payment have the same created_at. readBillSnapshotForPrint sorts by created_at only, so their order is chance, and BillView.tsx adds up the payments by their place in that list.
Fix: give payments one fixed order, in one place: created_at, then the take-back before the payment that replaces it. Use it for the paper and for the list on the screen. The first print and a later copy must both be right.
Test: correct 10 payments in a row, and read the paper inside window.print each time.

2. "Correct" accepts any amount.
Seen: 90,000 was saved as the right amount on a bill of 6,500, and the paper said "Credit to give back".
Fix: the right amount can be at most the old amount plus the balance that is left. If the bill already has a credit, it can be at most the old amount. Above that, save nothing and show the same kind of message as in Take payment, with the highest amount allowed. The server stays as it is.

3. Typing an amount adds to the number that is already there.
Seen: press F4 on a bill of 5,000 and type 3000. The field shows 50003000. The same happens after coming back to the field with Tab, and in the refund amount. The cashier must first clear the field for every part-payment.
Fix, in Field.tsx for "number-formatted": when the field gets the focus, by opening the dialog, by Tab or by a click, the whole number is selected, so typing replaces it. Select after the thousands separators are removed, because that change loses the selection. A second click in the field places the cursor as usual.
Test with real key presses, not with fill().

4. The first download of a big hospital is too slow. This is why GitHub is red.
Seen: stage2b-perf.spec.ts failed in all 3 tries, because the app did not open within 120 seconds after "Continue without installing". Measured with the full sample hospital on one machine: main opens in 51 seconds, this branch in 76. The extra 25 seconds come after the last page, in backfillVisitTotalsIfPending.
Cause: recomputeVisitTotalsInTx looks up the items and payments of 1,000 visits at a time with anyOf, 80 times.
Fix: for a full rebuild, read bill_items and payments in large pieces in the order of their table, add them up per visit in memory, and write the totals in large pieces. It should add no more than about 5 seconds. A download or rebuild that is cut must still end with right totals, as it does now, and a payment saved during the rebuild must be in them. Do not raise the 120 seconds.

5. Two tests pass only after a retry, because of their helper.
Seen on GitHub: stage4-money-safety.spec.ts, "double press" and "Pharmacist, Storekeeper, and Viewer". The app is right: people without the Cashier role never see cashier data.
Cause: gotoAndUnlock asks once if the lock screen is there. If it is not drawn yet, the helper answers "open" and never types the PIN, so the test waits in front of the lock screen.
Fix: after every page.goto, wait for the staff button, then type the PIN. Look for the same helper in the other test files. Do not make any time limit longer.

Not to change now: the page change of 522 ms on your computer. It was measured on another machine with the full sample hospital, with the processor slowed 4 times: 44 to 78 ms, and 137 ms right after unlocking, the same as main.

DONE WHEN
- Points 1 to 4 have their tests, and these and the other Stage 4 browser tests pass.
- For point 4, run stage2b-perf.spec.ts once, alone. If only a speed limit fails, write it down and go on.
