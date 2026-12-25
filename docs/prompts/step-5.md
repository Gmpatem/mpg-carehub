STAGE 5: PHARMACY AND STOCK
Branch stage-5-pharmacy-stock, made from stage-4-cashier.
Read docs/prompts/README.md first. Its rules hold here.

READ
In the spec: Prices and stock, Calculated values, List of ops, Special cases, Pharmacy, Inventory, Barcode scanner, Entering services, drugs and stock by hand. In the design: sections 3, 5, 7, 8 and 9. Then every picture in docs/design/step-5.

BUILD, IN THIS ORDER, with a commit after each step

1. The tables, as new migrations. Never change a migration of an earlier stage.
- batches: the batch number and the expiry may be empty. Each product can have one "Not known" batch, without number and expiry, marked with its own column. A batch from a first count has an expiry, and its number may be empty. The same product, number and expiry is one batch, also when the number is empty.
- The cost is kept as typed, with the name and size of the unit it was for, on the delivery movement and, as the latest cost, on the batch. Never round it to one tablet.
- The id of a batch is a UUID version 5 made from the hospital, the product, the number (trimmed, capital letters) and the expiry, or from the hospital, the product and "not-known". So two offline computers that type the same batch make one record. If the same batch already exists with another id, use the existing one.
- stock_documents and stock_movements get the kinds given and removed. A document of kind given has a department: ward, laboratory, theatre, emergency or other. A document of kind removed has a reason: expired, damaged, lost or other.
- bill_items: a column takes_back_item_id. Only a row with this link may have a quantity and an amount below zero.
- dispenses.quantity counts in the smallest unit, like every quantity in stock. The screens show it in the unit of the bill item when it is a whole number of them.
- Permissions on both sides: stock.give and stock.remove for the Storekeeper, bill.take_off_return for the Cashier. Add all three to the list of ops in push_ops that need the pharmacy module.
- dispense.record lets a Pharmacist add drugs only to an admitted or emergency visit. Use _insert_bill_items for them.
- A Pharmacist may not send patient.create, but must be able to open an emergency for an unknown patient. So visit.open can also carry the placeholder patient, with its reserved number, and the server creates both in one step. This is allowed only for an emergency and an unknown patient. The cashier's "Emergency, open bill now" can stay as it is.

2. The ops, each with one database function, its Zod file and its local change: dispense.record, dispense.return, bill.take_off_return, stock.receive, stock.transfer, stock.give, stock.remove, stock.count, stock.opening.
- The Zod files, reason codes and their texts, localApply.ts and pullApply.ts follow the way of Stage 4. Put the new local changes in a file of their own, src/sync/stockApply.ts, because localApply.ts is long already.
- The op says which batches were chosen. The server checks that they belong to the product and hospital, writes the movements, and changes stock_levels in the same transaction. Only the server changes stock_levels. Every screen shows stock_levels plus the movements of this computer that still wait.
- Drugs given and stock moved are never refused because of the count. If a level goes below zero, save it and add a stock_below_zero issue. If more was given than was left on the bill, or the item was cancelled meanwhile, save it and add a dispensed_twice issue.
- One function in src/rules chooses the batches: earliest expiry first, never an expired one, several batches if one is not enough. If the count is too low, the rest comes from the newest batch in date. If none is in date, from the "Not known" batch. Dispense, Send to pharmacy and Give to department use it for their place.
- dispense.record can carry new items for the bill, with the price copied as always, or no price. They are written in the same transaction.
- dispense.return puts the quantity back into the batch it came from. With "Can it be used again?" No, the same op also writes a removal with the reason damaged.
- bill.cancel_item stays refused while more was given out than came back. It is also refused for an item that already has a line with a minus, and for the line itself.
- bill.take_off_return adds a line with a minus, linked to the first line, at the same price, in the unit it was sold in, and at most what is left to dispense. Its given_at is the time of the first line, so the day of that item becomes right. When the whole item comes off, the button cancels it with bill.cancel_item instead.
- stock.count sends the number shown and the number typed. The server adds the difference. It needs the internet and no waiting changes.
- stock.opening is one finished row of Prices and stock. A second first count of the same batch in the same place is refused with a clear message.

3. Pharmacy waiting list, as in pictures 01, 02 and 10
- visit_totals also gets the number of drugs still to give, in the same transaction, so the list never counts all bills. Use recomputeVisitTotalsInTx, also when a dispense or return is saved or received, and count these in last_activity_at. This is version 7 of the local database. Fill older data with backfillVisitTotalsIfPending.
- A walk-in sale appears only when it is paid. An emergency stays 24 hours. New bills appear by themselves without moving the row being used.
- Emergency opens the visit for a patient or as unknown.
- Print blank forms, as on Cashier home.

4. Dispense, as in pictures 03 to 08 and 10
- Batch and expiry for each drug, quantity lowered, Dispense all, "The count is lower" and "None in date".
- Unpaid bills: warning or block, by the hospital's setting. Never block an emergency or an admitted patient.
- Emergency and admitted: "Given at", Add a drug, "Given out", "Save and give out".
- Take back, with the question "Can it be used again?".
- Scans as in the spec, with "Which product is this?" for an unknown barcode.

5. The cashier side
- The bill search shows the pharmacy stock with the movements of this computer that still wait. The same function gives the number on every screen.
- "Dispense now" after a payment, for someone who is also a Pharmacist.
- "2 returned" with Take off bill, as in picture 09. An item that was given out cannot be cancelled before the return.

6. Stock list, product page and first counts, as in pictures 11 to 16
- Filters with counts, "Stopped", batches, movements in pages of 50, Remove from stock.
- Prices and stock gets the columns In store, In pharmacy, Expiry and Batch, for an Admin in Settings and for a Storekeeper under Stock with the price as text. A saved count is then fixed text: a mistake is put right with Count stock.

7. Receive stock, as in picture 17.
8. Send out stock, as in pictures 18 to 20: to the pharmacy, to a department, or back to the main store.
9. Count stock, as in pictures 21 and 22.
- An unfinished delivery, send-out or count is a draft of the person who typed it, with the notice on the Stock page.

10. A small filled test hospital, to show the cashier and the pharmacy working together
- "pnpm try --new" makes it. "pnpm try" without --new keeps the hospital that is there.
- Today this hospital has no services and no products, and only an admin and two cashiers. It must have everything that is needed to work at once, without typing anything first.
- About 30 patients, 40 visits over the last 7 days up to today, 15 services with prices, among them two rooms with a price per night, and 25 drugs and supplies with prices and batches in both places. Payments with all three methods, some part-paid and unpaid bills, one walk-in sale, one emergency, three paid bills waiting at the pharmacy, some drugs already given out, and one low, one expiring and one expired product.
- All names are invented and look like names from Cameroon. Add logins for pharmacist1, store1, viewer1 and both1, who is Cashier and Pharmacist, beside the admin and the two cashiers.
- Make it by sending the normal ops with their times in the past, so every total and stock level is true. The script logs in as the right person for each op, registers sample computers such as Cashier 1, Pharmacy 1 and Store 1, and uses their own receipt numbers.
- Every payment of the sample is in a closing at the end, so the cashier who tries the app starts with nothing left open.
- The printed passwords of this local test hospital can be used at once, without choosing a new one. Real hospitals and all other ways of making staff do not change. Never write these passwords to a file.
- Add a script only for what an op cannot do. It is for the test hospital only and refuses to run on any other. Keep it in small parts, because Stage 7 makes it larger.

DO NOT BUILD YET
The admission screens (Stage 6), reports and the issues screen (Stage 7), scanning with a phone, batch and expiry from a square code, orders to suppliers, or anything on the later list.

DONE WHEN, each proven by a test
Stock
- Rules in src/rules with unit tests: choosing batches, left to dispense, and packs to smallest units.
- After a mixed run of delivery, send to pharmacy, dispense, return, damaged return, give, remove and count, each stock level equals the sum of its movements, on the server and in the local data. The number shown is the same while a change waits, after it is sent, and after it comes back.
- An expired batch is never chosen. With one batch too small, two are used.
- Two offline computers give out the same drug of the same bill: both are saved, and there is one dispensed_twice issue. Two offline computers receive the same batch: it is one batch with both quantities.
- A double press gives out, receives and sends once.
Money
- 2 of 4 come back and are taken off the bill: total, balance and "To give back" are right, and nobody can take off more than is left.
- An emergency drug without a price is given out, and the total is right after an Admin sets the price.
Permissions, by calling the server directly
- A Cashier cannot dispense or change stock. A Pharmacist cannot receive, count, send or remove stock, or add drugs to an ordinary bill. A Storekeeper cannot dispense. One hospital can never touch the stock of another.
- The setting "block" stops an unpaid ordinary bill, never an emergency.
Saved work
- Close the browser in the moment of pressing Save delivery and of pressing Dispense all: it is saved once, or the draft is there again.
Main path, one browser test each
- The cashier bills two drugs and takes the payment, the bill appears on the pharmacist's computer by itself, Dispense all, and the row is gone.
- An emergency opened by the pharmacy for an unknown patient, with a drug given out.
- A delivery, then a send-out to the pharmacy, then a count.
Test hospital
- After "pnpm try --new", each stock level equals the sum of its movements, each total equals its items and payments, no change was refused, and a bill can be made, paid and dispensed at once.

TRY IT
Put these steps in docs/build-progress.md, corrected if anything differs:
1. Open Docker Desktop and wait until it is running.
2. In the project folder, run: pnpm try --new
   This makes a new, filled test hospital. What you typed in the old one is gone.
3. Open http://localhost:4173/h/palm-valley/ in Chrome and log in as store1 with the password from the terminal.
4. Stock, Receive stock: add two drugs with batch and expiry, and save the delivery.
5. Send out stock: send some of both to the pharmacy.
6. Lock, unlock as the cashier, make a bill with both drugs and take the payment.
7. Lock, unlock as the pharmacist, open the bill and press Dispense all.
8. Open the same bill with the search box and take one drug back.
9. Lock, unlock as the storekeeper and look at the product page: every step is in the list of movements.
