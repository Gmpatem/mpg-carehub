# Next build: close shift, camera scanning, stock control, Live and payment requests

Start only when the 32 numbers of docs/prompts/fixes-and-pharmacy.md are finished and pushed. This builds on them.

Read docs/SPEC.md again: Close shift, The shift report, Cash handover, Close shift for the pharmacist, Inventory, Stock control, Barcode scanner, Scanning with a camera, Reports, Live, Payment request to a phone and the list of ops. Read docs/DESIGN.md again too: it is version 1.15 now and has all screens of this build with their words in English and French. Pictures of each step are in docs/design/new-flows, with a README. Read it first: the dark bar at the bottom is not part of the app. Where docs/DESIGN.md, a picture or the 32 numbers say something else, this file wins, then DESIGN.md. Use the existing components and look. Do the numbers in order.

# PART A. CLOSE SHIFT

What stays as it is: the money rules. A closing already takes all open payments of that person on that computer, at any hour. Do not change the operation cash.close, older closings or the page address.

## 1. New words

- "Close the day" becomes "Close shift". French: "Clôturer la caisse".
- "The day is closed" becomes "Your shift is closed". French: "Votre caisse est clôturée".
- "Take a payment first, then come back to close your shift." French: "Encaissez d'abord un paiement, puis revenez clôturer la caisse."
- Refund notice: "The refund counts in your current shift." French: "Le remboursement compte dans votre caisse en cours."
- Any text that says a payment is in a day already closed: "This payment is in a shift that is already closed." French: "Ce paiement est dans une caisse déjà clôturée."
- Help under corrections: "Not part of the cash expected now." French: "Ne fait pas partie des espèces attendues."
- Activity log: "Closed a shift, cash counted 85,000 XAF". French: "A clôturé la caisse, espèces comptées 85 000 XAF".
- Search both languages for any other text that says a cashier closes a day, and change it the same way.

## 2. The period

On the Close shift page, the printed summary and the shift report: "From 25/12/2026 18:02 to 26/12/2026 07:10". From is the time the first payment, refund or correction in that closing was entered. To is the time of closing, or now while it is open. Work it out from the payments, with no new field. In Reports, Closings, add the column "From" before "Closed", also in the Excel file. "Since" under Not closed yet uses the same time.

## 3. The shift report

- One shared view, worked out from the closing and its payments: cashier, computer, period; for each payment method the number of payments and refunds and their totals; corrections of earlier closings; cash expected, counted and difference; the cashier's note; and the list of the transactions with time, receipt number, method and amount.
- The numbers of payments and refunds also stand on the Close shift page before closing and on the printed summary. The list is not printed.
- It is sent by the normal sync. There is no email or SMS. After closing, the dialog says "Your report is sent to the accountant or treasurer. Take the cash to them." With no internet: "Your shift is saved. The report is sent when the internet is back. Take the cash and the printed summary with you."

## 4. Two states, and a remark

- "Waiting for the cash" / "En attente des espèces", then "Received" / "Reçu". They replace "Waiting to be handed over". The state is worked out from cash_handovers, never stored in the closing.
- After closing, the cashier can lock, leave or start a new shift. Waiting never blocks a new payment or a new closing.
- With no cash expected and none counted, the state is "No cash to bring" / "Pas d'espèces à remettre". Nobody confirms it, and the report still reaches the receiver.
- The Receive cash dialog gets "Remark (optional)" / "Remarque (facultatif)", at most 300 characters, saved in cash_handovers and shown to the cashier and in Closings and its Excel file. The reason stays required only when the amount received differs from the cash counted.

## 5. Who receives

- New role treasurer, "Treasurer" / "Trésorier", with exactly the rights of the Accountant. Keep one shared list of rights for both. Find every place that names the roles, as in number 19 of the 32.
- Settings, Hospital, under Cash handover: "Who receives the cash and the reports?" with Accountant, Treasurer or Both. It is Both at first. Under it, a warn notice when no active person has the chosen role: "No active person has this role. An Admin can confirm the cash." The choice is hidden while Cash handover is off.
- The choice decides who sees the page of number 6, its count in the menu and the button Receive cash. An Admin always sees them. The server accepts cash.receive from an Accountant, a Treasurer or an Admin whatever the choice is, so that work saved offline before a change is not lost. All other checks of number 19 of the 32 stay.
- Texts name the chosen receiver: "the accountant", "the treasurer" or "the accountant or treasurer".

## 6. The page of the receiver

- Reports gets the section "To receive" / "À recevoir". For a person who receives, Reports opens on it, and the menu shows the number of shifts that wait. Move "Cash to receive" from Closings to this section, so that it is in one place. Closings keeps the full list with its state.
- First part, "Waiting for the cash": cashier, period, cash counted, Receive cash. A press on the row opens the shift report. New rows appear by themselves without moving the row in use.
- Second part, "Day reports": the last 14 finished hospital days, newest first, with received for each method, the total, and the number of people with money not closed from that day. A press opens Reports, Money, for that day. Nothing is stored or sent, and it works from the synced data on that computer. Use the calculation that Reports, Money already has, so the numbers are always equal.
- When a computer in use on that day has not synced since the day ended, say it: "May be incomplete: Cashier 2 last synced 14:10."
- Help line: "Each payment counts on its own date, so a night shift shows on two days. A day can still change when something is typed late." French: "Chaque paiement compte à sa propre date. Un service de nuit apparaît donc sur deux jours. Une journée peut encore changer si une saisie est tardive."
- When Cash handover is off, the first part is hidden, and Accountant, Treasurer and Admin see the Day reports.

## 7. Close shift for the pharmacist

Build it in its own commits.

- The menu item Close shift also shows for the Pharmacist, with only the pharmacy part: period, then each product with the quantity given out, taken back and removed from the pharmacy by this person on this computer since their last pharmacy shift. Removed shows its reason. No prices and no money.
- In French, "Clôturer la caisse" speaks of cash. So for a person who is only Pharmacist, the menu item, title and button say "Terminer mon service". English stays "Close shift".
- "Note for the next pharmacist (optional)", at most 500 characters, then the button Close shift. A summary can be printed.
- New synced table pharmacy_shifts: pharmacist, device, from, closed at, note. Rows are never changed or deleted. New op pharmacy.close_shift, for the Pharmacist only and for their own shift. It changes no stock.
- The last note shows on the Pharmacy page for the next pharmacist, with name and time, for 24 hours or until they close it on that computer.
- The receiver sees it in To receive as a third part, "Pharmacy shifts", for reading only. Nobody confirms it.
- A person who is Cashier and Pharmacist sees both parts on one page, with one button that saves both in one step.
- With nothing given out, taken back or removed, the pharmacy part says "Nothing to close".

# PART B. SCANNING STOCK WITH A CAMERA

Read Scanning with a camera and Barcode scanner in docs/SPEC.md.

## 8. The reader

- One package: barcode-detector 3.2.6, imported from "barcode-detector/ponyfill" (MIT, it brings zxing-wasm 3.1.9). Pin the version. Use it in every browser, also where the browser has its own reader, so that results are the same.
- By default this package loads its .wasm file from an outside address. Do not let it. Put zxing_reader.wasm from the installed zxing-wasm in our own build and point prepareZXingModule at it with locateFile. A test proves that no request goes to another address.
- Load the package and the .wasm file only when the camera opens for the first time. The first file of the app stays under its limit of 300 KB. Keep the .wasm file for offline use: it is not in globPatterns of the service worker now, so add a rule that saves it at first use. On a phone set up for the store (number 11), fetch it in the background after setup.
- Formats: ean_13, ean_8, upc_a, upc_e, code_128, itf, data_matrix, qr_code. Accept an ordinary barcode only after the same result in two pictures. Accept itf only with 14 digits and a correct check digit. A upc_e code becomes its 12 digit form first.
- The camera gives its text to the same code as the USB scanner: the same parsing in src/lib/gs1.ts and the same claims in src/lib/scanner.ts, through one new function there. No second set of rules. The mark between two parts (character 29) must reach the parser.

## 9. The camera panel, one shared component

- Button "Scan with camera" / "Scanner avec la caméra" on Receive stock, Send out stock, Count stock and the first counts. It is shown on every screen size, if the browser has a camera interface.
- Phone: the camera is at the top, the result under it. Computer: a panel in the page with the webcam. The back camera is asked first. A light button where the camera has a light. "Change camera" if there is more than one.
- One box at a time. After a reading: a short vibration where possible, the camera stops reading, and the result shows the product with its boxes to fill in. Next box / "Boîte suivante" saves the row in the draft and starts the camera again. Done / "Terminé" ends the camera and goes back to the list of rows. Batch and expiry can be typed later in the list, but Save needs them. Nothing typed is lost when the phone locks or the page closes.
- Receive stock: unit, quantity, batch, expiry, cost. The cursor is in the first empty box. A square code fills batch and expiry, with "From the scan. Compare it with the box." The same product and batch again opens its row with one more, by the rule of the USB scanner. Another batch makes a new row.
- An expired box is refused, with a red result, in Receive stock and Send out stock. When another batch in the store expires earlier, Send out stock says it, such as "AX6012 expires earlier. Send that one first." The person can go on.
- Send out stock: unit and quantity. Count stock and first counts: the batches of the product, then boxes and pieces. A scan never changes a count.
- An unknown code: link it to a product, or Add a new product, as they work with the USB scanner.
- Refused: "The camera is blocked. Allow it in the settings of the browser, or search by name." No camera and a page without https have their own short text. Search is always there.
- Stop the camera, and its light, when the panel closes, the page changes, the app goes to the background or the screen locks. Reading counts as using the app, so the automatic lock waits. Never save or send a picture.
- The USB scanner works while the panel is open, and gives the same result.

## 10. The stock pages on a phone

- Stock, Receive stock, Send out stock, Count stock, first counts, Requests and Deliveries must be easy at 360 x 740: no sideways scrolling, one row as a card, buttons at least 44 px high, input text at least 16 px, the main button always visible. A number box opens the number keys.
- Do not change how these pages look on a computer.

## 11. A phone for the store

- Setup asks what the device is for. Add "Phone for the store" / "Téléphone du magasin". Save it as a kind on devices, so that Settings, Computers shows it.
- Such a phone receives only: clinics, staff, devices, products, product_units, product_barcodes, batches, stock_documents, stock_movements, stock_levels, stock_requests and the new stock tables of part C. pull_changes gets one optional parameter for this, and the server leaves the other tables out. Old versions without the parameter work as before. No patient, visit, bill, payment or issue is ever in its local database.
- The menu shows only Stock, for people whose roles allow it. Another person sees "This phone is for the store. Use a computer for your work." Receipt numbers are not reserved for it.
- Changing the kind later means setting up the device again, with an empty local database, after everything waiting is sent.

## 12. Trying it

- In "pnpm try", http://localhost works with a webcam at once.
- Write docs/try-on-a-phone.md, at most one page: an Android phone on a USB cable, Chrome on the PC, chrome://inspect, Port forwarding, for the port of the app (4173) and of the local Supabase (54321), then open the same localhost address on the phone. Test the steps as far as you can and say what you could not test.

# PART C. CLOSING THE LOOPHOLES IN THE STOCK

Read Stock control in docs/SPEC.md. No step here blocks a delivery, a send-out or giving drugs to a patient. All new records can be made offline, except a count, which keeps its present rule.

## 13. Three faults in Count stock

- Saving more than 100 rows at once is refused, because op, form and server allow 100. A full count is bigger. Allow 1,000 rows for stock.count, stock.receive, stock.transfer and stock.give, in the Zod files and the database, and test a count of 400 rows.
- The page says "Type a name or scan a box", but no scan arrives there. Let a scan jump to the row of the product, and on Stock list open the product. The first counts take a scan too.
- Counting is in single pieces only, which is slow and gives mistakes. Give each row two boxes, boxes and pieces, when the product has a pack. The app adds them up.

## 14. A count that is not copied

- Hide "App says" and "Difference" until Compare / "Comparer" is pressed. Rows that are right say so. Each row that differs shows expected and difference, and asks: "Count it again, then choose a reason." Reasons: Found after counting again, Given without a record, Broken or expired, Not known.
- Save works only after Compare, when each row that still differs has a reason. The first number typed is kept in the draft at the first Compare and cannot be changed after it.
- New synced table stock_count_lines: document, product, batch, location, expected, first counted, counted, reason. One line for every row that was counted, also when it is right. Movements stay for differences only. An op from an older version without the new fields still works.
- stock.count also for Admin, Accountant and Treasurer. They reach the page from Reports, Stock. If the person is Storekeeper and counts the main store, or is Pharmacist and counts the pharmacy, the record is marked "Counted by the person who keeps this stock".
- "Count this week", at the top of Count stock, for each place: 10 products not counted in the last 7 days. Six by value moved in the last 30 days, or with a difference in the last 90 days, then four not counted for the longest time. One tested function.

## 15. What left the store and what arrived

- After a send-out to the pharmacy, stock moves at once, as now. The Pharmacy page shows "From the store, 3 products" with Open. The pharmacist presses All arrived, or types what arrived in a row.
- New op stock.confirm_transfer for the Pharmacist, once for each send-out. A difference is written as new transfer movements that put the missing pieces back in the count of the main store, or take the extra ones from it. So a real loss is found at the next count there. Earlier movements do not change. Two confirmations from offline computers: the first on the server counts, the second is kept and flagged, and changes no stock.
- The sender cannot confirm. If one person is alone in both roles, no confirmation is asked, and the send-out says "Sent and received by the same person".

## 16. Who took it

- Send out stock to a department asks "Who takes it?" / "Qui le prend ?", a name of at most 80 characters, needed. It offers the names used before for that department. New field on stock_documents. Ops from older versions without it are accepted.
- Reports, Stock gets "Given to departments": a month, by department, product, quantity and person, beside the month before, with Excel. A quantity of more than 1.5 times the month before is marked "Much more" / "Beaucoup plus". Nothing is marked when the month before has no gifts.

## 17. Losses

- Remove from stock: Lost, Damaged and Other need a note. After saving, for Damaged and Expired: "Keep the boxes until someone has checked them."
- The value of a loss uses the cost. When the cost is not known, it uses the selling price, marked "at selling price". The same for count differences, which now have no value.

## 18. Stock checks

- New section in Reports for Admin, Accountant and Treasurer: Stock checks / "Contrôles du stock", To check and Checked, with the count in Overview, Needs a look. A Viewer can read it.
- It holds: each delivery, "Compare with the supplier's paper", with all its rows; corrected deliveries, with before and after; send-outs that differ, or that nobody confirmed for 24 hours; counts with a difference, one entry for each count; stock removed as lost, damaged or other; returns that could not be used again. Each shows who, when, what, quantity, value and reason.
- Two buttons: It is right / "C'est exact", and Something is wrong / "Il y a un problème", which needs a remark. New op stock.check and new synced table stock_checks. It changes no stock. A second check of the same thing is a new row, and the newest counts.
- Nobody checks their own work. The server refuses it. If a hospital has only one person who could check, the entry stays and says "Another person must check this."
- Only work saved after this version is on the list. Old records do not appear.

## 19. Everybody can see what happened

- Now only the Storekeeper can open a product and its movements. In Reports, Stock, every product can be searched and opened by Viewer, Accountant, Treasurer and Admin, for reading only.
- Product history gets the column "Left after", for the store and the pharmacy, a filter by kind and by person, the bill or delivery number, the reason, and Excel. No patient name. The headers "Date", "What" and "Who" in ProductStockView.tsx are fixed English words: put them in both language files.
- When the day typed is more than one day before the day it was saved, show "Typed on 24/12/2026".
- Activity log: say what and how many, not only a number of products. "Counted 12 products in the main store, 2 differ". "Removed 20 Amoxicillin 500 mg from the pharmacy, lost". For product.save, when the price changes: "Changed the price of Paracetamol 500 mg, 50 to 40 XAF".
- Count differences in Reports, Stock can be opened for any month, not only this one.

## 20. Two jobs in one hand

- In Settings, Staff, when one person gets Storekeeper together with Pharmacist or Cashier, an info notice: "This person can receive, give out and count alone. Let another person do the counts." It never blocks.
- An issue that a person caused themselves and marks as checked says "Checked by the same person".

# PART D. LIVE

## 21. See the cashier, the pharmacy and the store from another computer

Read Live in docs/SPEC.md. Build it only from what is saved already: no new table, no new op, no copy of a screen, no attendance.

- New section in Reports, after Overview: "Live" / "En direct", for everyone with reports.view, on a computer and on a phone. Reading only: no button that changes anything.
- One shared list of actions, made from the local records: payments, refunds, corrections, cancelled items, closings, cash received; given out, taken back, pharmacy shifts; deliveries, corrected deliveries, send-outs and what arrived, gifts to departments, removals, counts, requests. One line each: time, person, what, and the amount or quantity. Use the sentences of the activity log where they fit. A payment and the items of one bill saved in one step are one line each, not one for every row.
- Cashier card: received and refunded today for each method, bills waiting for payment, open shifts with "since". Pharmacy card: bills given out today, bills waiting, requests to the store without an answer. Store card: deliveries and send-outs today, requests without an answer, send-outs not confirmed. Use the calculations that Reports and the lists already have, so that numbers are equal everywhere.
- Each card: the people, with "Working" / "Au travail" when they saved something in the last 30 minutes, otherwise "Last action 09:10" / "Dernière action 09:10". Then the last 5 actions, and Open.
- The page of a place: a day, today at first, a filter by person, and all actions, 50 at a time. The page of a person: the same for that person, with their numbers of the day and their open or last shift report. A line opens the bill, product history, delivery or shift report that already exist for reading. Someone with two jobs shows in both places.
- A place without work today says "Nothing yet today". A module that is switched off has no card.
- Connection: last_seen makes no change number, so the local copy can be old. While this page is open and visible, read last_seen of the devices from the server once a minute, one small request. After 15 minutes without contact, show "Not connected since 14:10. Work done there appears later." When the computer of the viewer is offline, say when the data was last updated, as in the other reports.
- New actions come through the sync that exists. Only the new line appears and only its number changes: no loading, no jump of the row being read, no request for the whole list. Actions that arrive late go to the place of their own time.
- Speed: do not read whole tables on each change. Use an index, also for a hospital with 20,000 patients and a year of payments. When the page is closed, its listeners and timer are gone.

# PART E. PAYMENT REQUEST TO A PHONE

Read Payment request to a phone in docs/SPEC.md. The real MTN and Orange connections are not part of this build. Do not write calls to them, and do not ask for their keys.

## 22. The server side

- New table payment_requests: hospital, visit, method, amount, full phone, state (waiting, paid, refused, no_answer, not_possible), reason, asked by, device, asked at, answered at, last checked at, provider, provider's reference, payment. Only the server writes it. pull_changes sends it without the full phone, only "6 77 .. .. 12". Not sent to a phone for the store.
- New synced field on clinics: payment_request_methods, a list, empty at first. Only an MPG script can change it. clinic.save and Settings cannot.
- One new Edge Function, mobile-money, with two actions for a person with payment.record: start and check. It is not an op and never enters the queue of waiting work, so that a request is never sent hours later.
- start: the browser makes the id. The same id again gives the same answer and never a second request. The server checks the hospital, the role, the visit, that the method is in payment_request_methods, that no other request for this visit is waiting, and that the amount is not above the balance that the server works out. An admitted patient can pay more, as a deposit. It saves the row before it calls the provider.
- One small interface for a provider, in its own folder: start(request) and state(reference). A provider answers waiting, paid, refused, no_answer, not_possible with a reason, or unknown. Unknown never becomes "failed": the request stays waiting and is asked again. MTN and Orange will be two more files here later. Write a short README there with this rule: a message from a provider only starts a check. The answer of state() decides, and its amount must be the amount asked.
- When the answer is paid: in one database transaction, lock the request, write the payment once, mark the request paid. The payment has the asked amount, the method, the provider's reference, the person and computer that asked, the time of the answer, and the next number of the hospital's own row M-00001. A unique link from payment to request makes a second payment impossible. All rules after a payment stay, also the flag for paid too much. The database refuses payment.correct for such a payment, with a clear text: "This payment was confirmed by the provider. Use Refund."
- A payment from a request counts in the next closing of the person who asked, also when that person had closed the shift before the answer. A request that waits never blocks Close shift. The page says "1 payment request still waits. If it is paid, it counts in your next shift."
- check: asks the provider again for one request, at most every 3 seconds, and saves a changed state. Any computer of a cashier with waiting requests calls it, so an answer is not lost when the first computer is closed. A request without a final answer is asked for 24 hours, less and less often.
- The pretend provider: it works only when clinics.is_sample is true AND the server has the setting MOBILE_MONEY_TEST=on, which only "pnpm try" and the tests give. A rule in the database also refuses a request or payment with provider "test" in a hospital that is not a sample, and refuses to turn such a hospital from sample to real.

## 23. The screens for the cashier

- Take payment, MTN MoMo or Orange Money, when the hospital has the method in its list and there is internet: "Phone that pays" / "Téléphone qui paie", filled in from the patient and changeable. Changing it does not change the patient. The main button becomes Send request / "Envoyer la demande". A quiet button "Paid already, type it by hand" / "Déjà payé, saisir à la main" opens the form of today.
- With no internet: "No internet. The request cannot be sent." and the form of today. In a hospital with an empty list, nothing changes from today.
- The bill must be saved and sent to the server first. If work of this bill still waits to be sent, say "Sending the bill first" and go on by itself.
- Waiting: amount, method, the short phone, the time since sending, and "The patient confirms with their own PIN on their phone." Close / "Fermer" lets the cashier work on. The bill and Cashier home show "Waiting for the phone, 5,000 XAF", which opens this again.
- Paid: the row changes by itself, everywhere. If the dialog is open, it shows the same saved dialog as other payments and prints. If not, a short message says "Florence Mokube paid 5,000 XAF" with Print receipt, and nothing prints by itself.
- In the first 10 minutes, a new Send request on the same bill is replaced by: "A request for 5,000 XAF still waits. Another one is possible after its answer, or 10 minutes after it was sent. Cash is possible now." with the button Open the request.
- If the dialog is closed when the answer is not Paid, the bill and Cashier home show a red line, "Refused on the phone", or the matching words for no money, no account and no answer. It opens Try again and Pay another way. It goes away when the person presses Close on it, or when the bill is paid.
- Not enough money says: "Take a smaller amount, or pay another way." A walk-in sale is only paid in full, so it says "Pay another way."
- Refused, no answer, not possible: one clear line with the reason and what to do, such as "This number has no MTN MoMo account. Choose Orange Money or another number." Buttons: Try again, Pay another way.
- After 5 minutes without an answer: "No answer yet. The patient can still confirm." Check again and Stop waiting. After Stop waiting, the line stays on the bill until the final answer. A new request for this bill is possible only after a final answer, or after 10 minutes with one question: "The first request can still be paid. Send another one?" For that case the server accepts a second request with this confirmation.
- Cash while a request waits: "A request for 5,000 XAF still waits. If it is paid too, the bill is paid too much." The person can go on.
- A bill can be paid with several methods, one after the other. After each part payment, the saved dialog has Take the rest / "Encaisser le reste", which opens Take payment with the new balance.
- A walk-in sale: the phone is typed, the amount is the full amount. When the request is sent, the sale is saved with the state Waiting for payment, with the same rules as a list from the pharmacy. The pharmacy can give out the drugs when it is paid.
- Receipt: method, "Confirmed by the provider", its reference and the number M-00042. In Reports, Money, in the shift report (not on the Close shift page) and on the Cashier card of Live: mobile money confirmed, and mobile money typed by hand, for each method. Live shows requests sent and their result.

## 24. The test phone, only for the sample hospital

- A page /h/{code}/test-phone, for a person with the Cashier or Admin role, only when the pretend provider is on. In every other hospital the address does not exist. Settings of the sample hospital has a link to it. It can be open in a second window or on a phone.
- It shows the newest waiting requests as a plain phone message: "Palm Valley Hospital asks for 5,000 XAF. Bill V-01873." Buttons: Confirm, Refuse, Not enough money, and nothing pressed means no answer. Confirm says "On a real phone, the patient types their PIN here." There is no PIN box. A test number ending in 000 has no account.
- It always says "TEST. No real money moves. Not a page of MTN or Orange." Use no logo and no look of theirs. The cashier's dialog and the receipt also say TEST.

# PART F. FINISHING

## 25. Two rules for prices

- A box without its own price costs the price of its pieces: one box of 10 gloves at 100 is 1,000. This holds when a person chooses the box on New list, Bill or Dispense. Now such a row says Price needed. "Price needed" stays only when the piece has no price either. One tested function gives this price everywhere, and Prices and stock shows it in grey with "from the piece". After a scan, a box without its own price still adds one piece.
- Set price on a given item starts with the price that the product has today, if it has one. The Admin can change it. It changes this bill only. The app never does it by itself.

## 26. Sample hospital

Add treasurer1, one closing of a night shift (payments from 19:00 to 06:30, closed at 07:00) that still waits, one received with a remark, and one pharmacy shift with a note. Also: one send-out where 2 boxes less arrived, one count with a difference, one delivery to check, one lost item, one supply given to the ward with a name, and three products with real check digits for their barcodes. Write a printable page docs/test-barcodes.html with an ordinary barcode for each of the three and one square code with batch and expiry.

## 27. Tests, with a fixed clock

For part A:
- Payments at 22:00 and 02:00, closed at 07:00: one closing with both, the right period and counts, and each payment on its own date in the day report.
- The same cashier closes twice in one day: the second has only the newer payments. The first may still wait.
- A correction after the closing goes to the next closing, under Corrections of earlier closings.
- Two cashiers on one computer: closing one leaves the other's money open.
- In the browser: cashier1 closes on one computer; treasurer1 on another sees the report without a reload, receives the cash with a remark; cashier1 sees "Received" and the remark. The same with cashier1 offline, sent later.
- The setting on Treasurer: accountant1 sees no Receive cash, treasurer1 and admin do. A confirmation made offline by accountant1 before the change is accepted.
- In the database: treasurer allowed; cashier, pharmacist, storekeeper and viewer refused; own closing refused; another hospital refused; a difference without a reason refused.
- A shift with only mobile money never waits.
- The Day report equals Reports, Money, for the same day.
- Pharmacist: the summary has only their own movements on that computer since the last shift, stock does not change, and another role is refused.

For part B:
- A fake camera in Chromium (its options for a fake video file) shows an ordinary barcode, then a square code: both give the same row as the USB scanner with the same code. A box held in view for 5 seconds gives one row, once.
- Camera refused, and no camera: the text appears and search works. After the panel closes, every camera track has stopped.
- Offline after first use, the camera still reads. No request goes to an outside address.
- A phone for the store, after a full sync, has no patient, visit, bill or payment in its local database. The server test proves the same for the answer of pull_changes.
- Receive stock at 360 x 740 from scan to saved delivery, with real key events for the typed boxes.

For part C:
- A count: nothing shows the expected number before Compare; the first number typed is kept; a right row leaves a line; 400 rows are saved; an op of the old form still works.
- A send-out of 100 of which 80 arrive: store and pharmacy are right, also when some were already given to a patient before the confirmation. The sender is refused. Two offline confirmations change stock once.
- stock.check: each role allowed or refused, own work refused, another hospital refused, stock unchanged, rows cannot be changed.
- A Viewer opens a product history and sees "Left after" equal to the stock level at the end, and no patient name.

For part D:
- viewer1 has Live open. cashier1 takes a payment on another computer: the line and the total appear without a reload, and the rest of the page does not move. The same for a send-out and for drugs given out.
- A computer that worked offline and connects later: its actions stand at their own time.
- With last_seen 20 minutes ago the notice shows. It is read once a minute at most, and not after leaving the page.
- Totals on the Cashier card equal Reports, Money, for that day.
- A cashier, pharmacist or storekeeper without a reports role cannot open it, also by typing the address.

For part E:
- The whole way in two browsers: cashier1 sends a request, the test phone confirms, the bill is paid on both computers without a reload, one payment, one receipt number, right amount.
- 3,000 cash, then 2,000 MTN, then the rest Orange, on one bill. The totals for each method are right in the shift report and in Money.
- Double press, the same start twice, and two checks at the same moment: one request and one payment.
- Closed page while waiting; confirmed after Stop waiting; confirmed after the shift was closed; confirmed after the bill was paid by cash: the payment is saved once, and the last case is flagged as paid too much.
- Refused, not enough money, no account, no answer, provider answers unknown: no payment.
- No internet: nothing is sent, then or later. Typing by hand works.
- In the database: the test provider is refused in a hospital that is not a sample; a person without the Cashier role is refused; another hospital is refused; an amount above the balance is refused; payment.correct is refused; the full phone is not in the answer of pull_changes.
- Prices: a glove box without its own price, chosen by hand, costs 10 pieces on the bill, the receipt and in the report, and takes 10 from the stock. A box with its own price keeps it. Set price starts with the price of the product.

For all parts:
- Change old tests only where they look for old words, moved lists or the count page before Compare. Say which ones.

## At the end

Run pnpm check, pnpm test:db and pnpm test:e2e once in full, then only what failed. Commit and push after each number. Open a pull request from next-build into fixes-before-trial, and do not merge it. Never commit secrets or real patient data. Report in a few lines: each number done or not, the test results, and anything you decided yourself.
