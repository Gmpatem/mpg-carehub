TASK: ONE ROUND OF FIXES, AND THE MISSING FLOWS
Everything that is open, in one round. We ran the app on stage-7-reports (commit 25fef08) and found faults, listed in parts A and C. And flows are missing, part B. The biggest: patients come to the pharmacy with a paper prescription, the pharmacist takes the items from the shelf and scans or searches each one, and the bill is made from that. Now the app expects the cashier to type the drugs first.

HOW TO WORK
- Fetch first. Make the branch fixes-before-trial from origin/stage-7-reports, and merge origin/docs/mvp-documents into it. Open one pull request into stage-7-reports. Do not merge the pull request.
- For part B, read in docs/SPEC.md: Decisions, Roles and access, the op table, Walk-in sale, Cash handover, Pharmacy, Inventory, Barcode scanner and Reports. Parts of them are new.
- AGENTS.md, docs/SPEC.md, docs/ARCHITECTURE.md and docs/DESIGN.md decide every rule. Do not edit them, docs/design or docs/prompts. Where docs/DESIGN.md or a picture still shows the old flow, this file wins.
- The look stays as it is. Use the page layouts and parts that exist. New list looks like the Bill page, with the same search box, table and side panel.
- Work in the order of the numbers, without stopping between them. Commit and push after each number. Write the number and "done" in docs/build-progress.md. In a new chat, read that file and go on from there.
- If something is unclear, choose the simplest way that fits docs/SPEC.md, build it, and write the choice in docs/build-progress.md. Stop only if going on would lose data or make money or stock wrong.
- For each number in part A, first write a test that fails, then fix it. The test uses the real screen, not only the function.
- Server changes go in new migrations. Do not change old ones. For a function that must change, copy its newest version.
- All new texts in English and French. No new package. Everything stays on this computer.
- Run only the tests of what you change. Never skip, weaken or delete a test, and never raise a limit.
- Before every commit run "git status" and "git diff --stat". If a file changed that you did not touch, restore it from the last commit and say so in the report.

PART A. FAULTS IN MONEY, STOCK AND SAVED WORK

1. Entering counts doubles the stock. Settings, Prices and stock, Enter counts shows empty boxes also for drugs that already have stock. Albendazole had 200 in the store and 60 in the pharmacy. Typing 200 and 60 again made it 400 and 120.
- A product that already has stock movements in a place shows its stock there as plain text, with no box to type in.
- The server refuses a first count (stock.opening) for a product and place that already has stock movements, with a clear reason, also when the batch is different. Several batches of one product in the same first count stay allowed.
- Follow the drawing in docs/design/step-5: the filters All and Count needed, the marks "Count needed" and "Saved", the line that says how many still need a count, and "Add expiry".

2. The papers of an admitted patient leave out the room. For a patient who had paid 30,000, the screen said Total 20,000 and 10,000 too much paid. The deposit receipt and "Print bill" said Total 5,000 and 25,000 to give back. readBillSnapshotForPrint in src/db/cashier.ts does not add the room so far. Screen and paper must take their totals from one shared function. Test the text on the paper against the screen for: deposit receipt, bill marked "Not final", and final bill.

3. A refused discharge stays in the bill. Two computers without internet discharged the same patient. The server was right: one room line of 75,000. On the refused computer the bill showed the room twice, 150,000, and offered to take payment for it. Rows of a refused change must not count in totals, balances, debts, lists or papers on that computer. Check a refused admission and a refused change of bed too.

4. Enter in the search box can add the wrong item. The results come a moment after the text. When text arrives quickly, Enter picks from the results of the text before. We typed a barcode and Enter on a bill, and "Shared ward", 5,000 XAF, was added. In src/components/shared/SearchBox.tsx, Enter may only choose a result that belongs to the text now in the box. If those results are not there yet, wait for them, then choose the first. If there are none, add nothing. Also, a mouse that rests over the list must not change the chosen row; only a moving mouse may.

5. The barcode scanner does not work in two cases.
- After a computer is set up, scans are ignored until the page is loaded again. setupOpen in src/app/AppShell.tsx stays true after "Continue without installing".
- On a new bill that is not saved yet, also a walk-in sale, a scan says "Scanning works on Bill, Dispense and Stock pages" and adds nothing. The scanner part of BillView.tsx waits for a saved visit.
- The unit that a scan adds is changed in number 13. Here, only make the scan arrive.
- Test both with real key events: a new computer with no reload, and a new patient's first bill.

6. An unpaid walk-in sale can be saved. "Print bill" on a new walk-in sale saves it with no payment, so a debt exists with no name. A walk-in sale made by the cashier is saved only by a full payment. The one exception is a walk-in list sent by the pharmacy, number 12. Do not show Print bill before that. Do not make the server refuse the visit itself, because it can arrive before its payment.

7. No further deposit can be taken. When an admitted patient has paid more than the bill so far, the screen says "To give back" and tells the cashier to press Refund, and Take payment is gone. While the patient is admitted, say "Left from the deposit" as in the drawing, and keep Take payment. "To give back" is only for after discharge.

8. "Given at" in the pharmacy uses the time of the computer, not of the hospital. On a computer 7 hours ahead, a drug given at 02:54 hospital time was saved as 09:54. In DispenseView.tsx the box is filled before the hospital's time zone is loaded and is never corrected. Wait for the time zone. Look for the same mistake in BillView.tsx and every other date and time box. Test with a browser set to Asia/Manila and a hospital in Africa/Douala.

9. The room line of an admitted patient has a Cancel button. Pressing it leaves the window open with no message and gives the error bill_item_not_found_local. Remove the button from that line, as in the drawing.

PART B. THE MISSING FLOWS

10. PERMISSIONS, in src/rules/permissions.ts and role_permissions
- Pharmacist gets patient.create, bill.add_items and bill.cancel_item. Not patient.update.
- op_visit_open: a pharmacist without the Cashier role may open an ordinary visit, a walk-in and an emergency, but every item must be a product.
- op_bill_add_items: the same, products only.
- op_bill_cancel_item: a pharmacist without the Cashier role may cancel only a product that was not given out, on a bill with no payments. Otherwise refuse with a clear reason in both languages.
- The menu and the Cashier pages do not change for a Pharmacist. Check every place that uses these three permissions to show a page or a button.

11. NEW LIST, a page in Pharmacy
- The main button on the Pharmacy page is New list, F2. Emergency stays beside it. Scanning a product on the Pharmacy page also opens New list, with that product added.
- Left: search box "Scan a box or type a name", only products. Then the rows: item, unit, quantity, price, amount, In pharmacy, remove. Under the item, one quiet line says which batch to take: "Take PC1103, 04/2027". Use selectBatchesForOutflow.
- In pharmacy shows boxes and pieces, such as "3 boxes + 4". If the quantity is more than the stock, the row warns, and the person can continue.
- A product without a price follows the rule of the Bill page.
- Right panel: "Who is it for?" with two choices, Patient and Walk-in, none chosen at first. Patient: search, or New patient with the same form and the same check "Is this the same person?" as at the cashier. Walk-in: Buyer's name (optional).
- If the patient has an open visit, the items go on it, by the same rule as New bill. If the patient is admitted or an emergency, open their Dispense page with these items as new rows, so they are given now.
- Total, then the main button Send to cashier. It saves in one step, returns to the Pharmacy page, and says "Sent to the cashier. Bill V-01873, 2,400 XAF." It never lowers stock.
- Someone who also has the Cashier role sees Take payment as the main button, and Send to cashier under it. After the payment, Dispense now works as it does today.
- Unsaved rows are kept as a draft for that person, as on the Bill page.
- When this computer is offline: for Walk-in, Send to cashier is not available, with the text "No internet. The cashier cannot see this list. Write the items on the paper, and the cashier makes the bill." A person with the Cashier role can still take the payment. For a patient, the list is saved, with the text "The cashier sees it when the internet is back."

12. FROM THE LIST TO THE PAYMENT TO THE DRUGS
- A list appears by itself in the lists of the cashier and the pharmacy, newest first. The cashier types nothing again.
- A walk-in list that is not paid has the label Waiting for payment in both lists. On its bill the cashier sees Take payment, for the full amount only. No Pay later, no Admit, no Print bill.
- On Dispense, a walk-in that is not fully paid cannot be given out: "Waiting for payment at the cashier." When the payment arrives, the page changes by itself. When this computer is offline, it is a warning and not a block: "This computer cannot see the payment. Look at the receipt first." The server never refuses items that were already given out.
- A patient's unpaid bill keeps the present rule: warn, or block if the hospital chose it. Emergencies and admitted patients are never blocked.
- On Dispense, a pharmacist can remove an item under the rule of number 10. Use the reason dialog of the cashier.
- A walk-in that has no payment counts in no debt, no Billed amount, no Owed by patients and no report. It leaves both lists at the end of the next day, and is still found by its number. Give this one shared function, used by the lists and the reports.

13. PIECE OR BOX, the same in New list, Bill and Dispense
- Each unsaved product row has a choice of unit, such as "Glove" and "Box of 10", each with its own price. Changing the unit changes the price. Now the search on Dispense adds only the smallest unit, and a scan adds only the scanned pack.
- After a scan: the scanned pack if it has its own price, otherwise one piece. The scan result says which: "Gloves, 1 piece added. Type the quantity for more." Scanning again adds 1 to the quantity of that row, in the unit it shows.
- Stock always falls in single pieces: 1 glove from 3 boxes of 10 leaves 2 boxes + 9, and the movement holds the batch it came from. Show boxes and pieces this way in the Stock list, the product page and Count stock too, from one shared function.
- Put the choice, the scan rule and the merging of rows in one shared place, not three copies.

14. WHICH BOX IT CAME FROM, on Dispense
- The batch the app chose stays as the first choice. The Batch cell can be opened to pick another batch in the pharmacy: number, expiry, pieces left. Expired batches are shown but cannot be picked.
- If the picked batch has too few, the rest comes from the others, earliest expiry first. dispense.record already takes the batches, so the server needs no change for this.
- The bill of the patient and the product page show the batch of what was given out.

15. RECEIVE STOCK, TWO CLEAR WAYS
- All columns must fit at 1366 x 768. Now the Cost column and the remove button are cut off.
- At the top, two choices: Scan boxes and Type by hand. Scan boxes shows, in the place of the search box and with the same height: "Scan a box. The same box again adds one more. For many equal boxes, scan one and type the quantity." Type by hand shows the search box. Both fill the same rows, changing between them loses nothing, and a scan works in both. Remember the last choice on that computer.
- Repair the scan here. ReceiveStockView.tsx now adds a new row for every scan, shows no answer and ignores a bad code. It must: add 1 to the same row for the same product and pack; show the scan result, also for a wrong code; move the cursor to the quantity of a new row, or to the batch if the square code did not fill it.
- Square codes with batch and expiry (GS1): src/lib/scanner.ts reads only the product number. Also give back the batch (10) and the expiry (17). Move the parsing to src/lib/gs1.ts, with tests. Expiry is stored as the last day of its month, as parseExpiryMonthYear does, so that a scanned and a typed batch are the same batch. A day of 00 is valid. A batch can have at most 20 characters.
- The mark between two parts (character 29) can reach the browser as Ctrl and ]. Do not let that stop the scan. If the mark is missing and it is not certain where the batch ends, leave the batch empty. Never guess.
- Filled boxes say "From the scan. Compare it with the box." The same product with another batch or expiry makes a new row.
- On Dispense, a scanned square code also picks its batch, if that batch is known in the pharmacy. An expired one gives a red scan result and changes nothing.
- An ordinary barcode has no batch or expiry. Then they are typed.

16. THE PHARMACY ASKS THE STORE FOR STOCK, in its simplest form
- A button Ask the store on the Pharmacy page opens a page like Send out stock: search or scan products, unit and quantity, an optional note, and the button Send request. It first offers the products that are finished in the pharmacy but still in the main store. Unsaved rows are kept as a draft.
- One new synced table, stock_requests, with the lines inside the row, and row security like the other stock tables. Two new ops: stock.request for the Pharmacist, and stock.close_request with a reason, for the Pharmacist and the Storekeeper. A request never changes stock.
- The Stock page shows a notice for each open request: "The pharmacy asks for 3 products", with the time and Open. Open fills Send out stock with these rows, Pharmacy chosen. The Storekeeper can change the quantities. Under the form is Close request, with a reason.
- stock.transfer gets an optional request_id. Sending closes the request in the same step, also when less was sent. If the request is closed already, the transfer is still saved. An op without request_id, made by an older version, still works.
- The Pharmacy page shows the open requests with "Waiting for the store" and Take back. After an answer it shows for one day "Sent by the store" or "Closed", with the reason.
- It works offline and arrives when the internet is back.

17. PUTTING A DELIVERY RIGHT, AND STOCK SENT BACK
- The Stock page gets a button Deliveries: the last ones first, with date, supplier, invoice, who typed it and the number of products. Search by supplier or invoice.
- A delivery opens with its rows and a button Put it right. In each row the Storekeeper types the quantity that is right, 0 when it never came. A row can be added, for a forgotten product or a wrong batch or expiry. A reason is needed. Before saving, show what changes: "Amoxicillin 500 mg, AX5520: 1,000 less in the main store".
- One new op, stock.fix_delivery, for the Storekeeper. It writes a new document that names the first one, and movements for the differences only. The first delivery is never changed. If two people put the same delivery right, each saves its own difference, worked out by the server from the quantity shown and the quantity typed, as in stock.count. Stock below zero is saved and flagged. The Stock report counts the delivery after the correction.
- Remove from stock gets the reason "Sent back to the supplier", with the supplier in the note. The Stock report shows it on its own line, not with the losses. Extend the checks on the reasons in the new migration.

18. A DELIVERY WITH A NEW PRODUCT
- When the search or the scan in Receive stock finds nothing, the Storekeeper sees Add a new product. It searches the ready drug list first, then takes the name, strength, form, smallest unit, pack name and pack size. It shows products with a similar name and asks "Is it one of these?". After saving, the product is a row of the delivery, and the barcode that was scanned is linked to it.
- One new op, product.add, for the Storekeeper. It never takes a price and never changes an existing product. product.save stays for the Admin alone.
- The product shows "Price needed" until an Admin sets the price.

19. CASH HANDOVER, FROM THE CASHIER TO THE ACCOUNTANT OR TREASURER
Today the cashier writes the money in a book after closing and hands it over. The app replaces that book. Read Cash handover in docs/SPEC.md.
The role:
- New role accountant, "Accountant" / "Comptable", with the help text "Sees the reports and confirms the cash received." It has every right of the Viewer, and the new right cash.receive. The Admin gets cash.receive too.
- An Admin can choose it for a person in Settings, Staff, also together with other roles. Find every place that lists the roles or gives something to the Viewer: menu, routes, staff form, Edge Functions, row security, sync, activity log.
The record:
- New synced table cash_handovers: closing, amount received, difference, reason, received by, received at, corrects handover. Rows are never changed or deleted, protected like payments. Do not change cash_closings rows.
- New op cash.receive. The server checks: the role, the same hospital, that the closing exists, and that it is not the person's own closing. The server works out the difference: amount received less the cash the cashier counted. A difference without a reason is refused with a clear text. If the closing has not arrived yet, the answer is "later", as for other ops.
- If two people confirmed the same closing on offline computers, both are saved, the first one on the server counts, and one issue "Cash confirmed twice" shows both names and amounts.
- Correct: a new entry with the right amount and a reason, that names the entry it corrects. Then the new one counts, and the old one stays visible.
The cashier:
- After Close the day: "Take the cash and the printed summary to the accountant." The printed summary gets two lines, "Handed over by" and "Received by", with space for a name and a signature.
- The Close the day page lists this cashier's last closings with "Waiting to be handed over", or "Received by Claudine Mba, 24/12/2026 17:40, 85,000 XAF", with the difference and its reason if there is one.
The accountant:
- Reports, Closings starts with "Cash to receive": cashier, closed at, cash counted, and the button Receive cash.
- The dialog shows the cashier, the time, expected, counted, and the mobile money as information only. One box, "Amount received", empty at first. The difference appears while typing. A reason is asked only if there is a difference. Buttons: Cancel and Confirm. After that, a slip can be printed, with both names, the amount and the time.
- For your own closing there is no button, but the text "Another person must confirm this."
- The list of closings below gets the column Received, and Correct in the dialog of a confirmed one. The Excel file has the same new columns.
- Overview, "Needs a look": "Cash to receive: 2 closings, 170,000 XAF", only when there is some. It opens this list.
The setting:
- Settings, Hospital: "Cash handover", On or Off, with "The accountant or treasurer confirms the cash after each closing." It is on at first.
- Keep the time from which it is on. A closing from before that time never waits, and shows a dash under Received.
- When it is off, the parts for the cashier and the accountant are hidden and Close the day works as before. Old confirmations stay visible in the closing. The server still accepts a confirmation made before it was switched off.

20. FINDING A BILL AGAIN
- The search in Pharmacy looks only among the 200 bills that changed last (usePharmacyWaitingList in src/db/stock.ts). In a busy hospital, a patient who comes back after some days is not found, and an older bill with drugs to give falls out of the list without a word. The search must find every bill, by receipt number, bill number, patient number, name or buyer's name, through indexes. The list must be read by "drugs left to give", not from the last 200. A bill that nobody came for leaves the list after 7 days and is still found by search.
- Cashier home does not show a bill by its number: useCashierSearch in src/db/cashier.ts reads the visits for "V-01873", but gives back only those with a payment. An unpaid bill must be found too, because the pharmacy tells the cashier this number.
- Keep the speed limits, with the big test hospital.

21. PRICES THAT ARE MISSING
- An item given without a price can only be priced on the bill, and a person who is only Admin cannot open a bill. So its price is never set. Overview, "Needs a look": "4 given items have no price" and "2 products have no price", only when there are some.
- The first opens a list: patient, bill, item, quantity, date, and Set price for an Admin, with the op bill.set_price that exists. The second opens Prices and stock in Settings with the filter Price needed. A Viewer or Accountant sees the numbers and the first list, without the button.

PART C. WHAT PEOPLE SEE FIRST

22. The sample hospital (pnpm try --new).
- Today's bills and payments are later than now, up to 17:15, so a new bill lands low in the Cashier and Pharmacy lists. No sample time may be later than the moment the sample is made. A new bill must be the first row.
- Yesterday has no data, so Overview says "Yesterday 0". Give every day data, also yesterday.
- About 160 old paid bills still wait for drugs. Leave about 6 waiting, all from today, and mark the drugs of the others as given.
- 9 issues are open, most of them made by accident. Leave exactly the 2 planned ones.
- Give 5 products a barcode, so that scanning can be shown, and print these barcodes in the terminal. Two of them are gloves in boxes of 10 and a capsule in boxes of 100. Each of these two has a price for one piece and two batches in the pharmacy. The capsule box also has its own price; the glove box has none.
- One walk-in list that waits for payment, and one patient list that is unpaid. They come on top of the 6.
- One open request from the pharmacy to the store.
- A login accountant1. Old closings are confirmed, one of them with a difference and a reason. Two closings of yesterday wait, one for each cashier.
- One delivery that was put right, one given item without a price and one product without a price.
- Stock levels must still equal the sum of their movements.

23. Overview. The figures are cut off at the top and bottom of their boxes. Use the one band with equal sizes from the drawing. "Admitted now" says 3 when 4 patients are admitted, because it counts only those who owe. Count all.

24. Issues do not say what they are about. "Stock below zero: pharmacy" and "Paid too much:" have no name or amount. Write them as in the drawing: product and strength, place, how many were given and how many there were; patient, visit number and amount. Each issue opens the bill or product.

25. Day by day on the bill looks the same as By item. Group it by day, with the day as a heading and the time on each row.

26. The room line on the bill and on the paper: show "3 nights" and the dates. Now the paper says "Shared ward, Bed 7 x 3 | 3". Show "Late" only on an item that was given on an earlier day than it was typed in, never on a room line or an item added now.

27. On Dispense, an empty emergency says "Paid" and "Everything is given out". Before the first drug, say "No drugs yet. Add the first one above." and show no payment label. The payment label must follow the balance, also while new rows are not saved.

28. A search on a bill with no result says "No patients or receipts match". Say that no service or drug matches.

29. Show the label above each search box on the bill, Dispense and New list pages, as in the drawings, and the patient's sex and age beside the name on both.

30. The product page in Stock lacks parts of its drawing: Low below, Packs and barcodes with Add barcode, and Edit product for people who may do it. Show a transfer as one row, not two. "Box of 10 10" shows the size twice.

31. Reports: replace the lone "XAF" beside the title with "Updated 10:42. All amounts in XAF". Do not list days that have not come yet in the month view. In the Excel files write reasons in words, not "out_of_stock".

PART D. TESTS THAT ARE RED ON GITHUB

32. GitHub is red, and because of that the browser tests did not run there for stage 7.
- tests/server/stage5-stock.test.ts expects 30 patients where the sample has 150, and it is not formatted. Commit 4b3c26a put an old version back.
- behaviour.spec.ts:8, offline.spec.ts:178 and :303, and pwa-update.spec.ts:239 look for the heading "Pharmacy". It is now "Waiting for drugs". With only that word changed, all four passed here.
- stage4-fixes.spec.ts:547 passed only after a second try in the run of stage 6. Find out why.
- stage2b-perf: write the measured times in the report. Do not change its limits.

TESTS FOR PART B
- Database tests: each rule of number 10, allowed and refused, and that stock does not change when a list is sent.
- Browser tests with real key events: (a) pharmacist1 scans gloves and a capsule, chooses Walk-in and sends; on a second computer cashier1 takes the payment without typing an item; the pharmacist gives them out; stock falls by exactly the pieces, from the right batch. (b) The same for a new patient, and for an admitted patient, who gets them at once. (c) An unpaid walk-in cannot be given out and is in no report. (d) 1 glove from a box of 10, with another batch picked. (e) Receive stock: the same box scanned three times gives one row with 3; a square code fills batch and expiry; the same batch typed by hand becomes the same batch.
- For number 16: the pharmacist asks for 2 products, the storekeeper opens the request on another computer, lowers one quantity and sends. Stock moves by what was sent, the request is closed, and both sides see it. The database test: wrong roles refused, a request changes no stock, two answers to one request are both saved.
- For numbers 17 and 18, in the database: only the difference moves, the first delivery is unchanged, a Storekeeper can add a product without a price and cannot change one. In the browser: a delivery typed with 100 instead of 10 is put right; a scanned box that nobody knows becomes a new product inside the delivery.
- For number 19, in the database: each role allowed or refused, own closing refused, another hospital refused, a difference without a reason refused, two confirmations saved with one issue, a correction, and a row that cannot be changed. In the browser: cashier1 closes; accountant1 on another computer receives less than counted, with a reason; cashier1 sees it; the report and the Excel file show it. The same work offline, sent later. The setting off.
- For numbers 20 and 21, in the browser: a bill from 6 days ago with more than 200 newer ones is still in the Pharmacy list, and one from 30 days ago is found by search; an unpaid bill is found by its number at the cashier; admin sets the price of a given item.

AT THE END
- Run pnpm check, pnpm test:db and pnpm test:e2e once in full, then only what failed.
- Run "pnpm try --new" and do this in the browser: new patient, bill, payment, the bill is first in Pharmacy, dispense, admit, deposit, print, discharge, and Overview shows it all. Then the flows of part B as pharmacist1, cashier1, store1, accountant1, admin and both1. Repair what does not work.

DONE WHEN
- Numbers 1 to 9 each have a test that failed before the fix, and the tests for part B pass.
- Everything is pushed, the pull request is open with a picture of New list, Dispense with the batch choice, Receive stock in both ways, Deliveries and Cash to receive, and GitHub is green except stage2b-perf, if only that fails.

REPORT TO THE OWNER, in at most 30 short lines: each number with done or not done, what is still open, the link of the pull request, and the newest commit.
