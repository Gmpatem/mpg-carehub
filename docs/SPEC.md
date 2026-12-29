# MPG Care Hub engineering spec

> **Newer rules, 26 December 2026:** `docs/rules-office.md` decides about notifications, the end of a shift, the workspaces of accountant, treasurer and director, and who changes prices and staff. Where this file differs, that one counts.

> **Approved cashier corrections, 29 December 2026:** Receipts and refund/correction slips download automatically as PDFs after the financial entry is saved. A local computer setting can also request printing to its configured receipt printer. The normal payment confirmation has no reprint step; receipt history provides recovery and copies. Silent physical printing needs browser/printer configuration; the app cannot infer printer connection or paper output from the browser print API. A walk-in sale on which a positive payment has been recorded stays closed to new items, including after refunds or corrections. Identifying its buyer converts it to an ordinary patient bill when further care is needed.


This defines what the coding agent must build for the test version. Every rule in it is decided, and changes wait on a list until the current build stage is merged. “MPG Care Hub” is a working name.

## Decisions

Rows marked “Settled” are decided. The others are working defaults, and the agent builds them as written.

| Question | Rule |
| --- | --- |
| Can the pharmacy give out drugs on an unpaid outpatient bill? | Settled by Malcom: payment must never hold up care. The pharmacy sees a warning and continues. A hospital can choose “block” for ordinary outpatients, but never for emergencies or admitted patients. |
| How are room nights charged? | Settled by Malcom: each hospital chooses in Settings. It can charge per night, with the discharge day free, or per day, including the discharge day. New hospitals start with per night. The least is always one charge. |
| Can the pharmacist add drugs to a bill? | Asked for by Malcom on December 26, 2026: yes, for everyone. The pharmacist can start a list from a paper prescription, for a patient or a walk-in buyer, by scanning or searching what was taken from the shelf. The list goes on the bill at the fixed prices, and the cashier takes the payment. The cashier can still add drugs too. |
| Can the cashier change a price on a bill? | Settled by Malcom: no. Prices are fixed, and what the patient cannot pay stays as a debt. |
| Does a payment cover certain items or the whole bill? | Settled by Malcom: the whole bill. A bill is unpaid, part-paid or paid. |
| Is mobile money connected to MTN or Orange? | Asked for by Malcom on December 26, 2026: the app sends the payment request to the patient’s phone, see Payment request to a phone. The real connections to MTN and Orange come after the first trial, in the hospital’s own name. Until then, the cashier records mobile money by hand and may type its reference. |
| Do the theatre and wards keep their own drugs? | Settled by Malcom: no. They collect from the pharmacy each time, so the main store and the pharmacy are the only stock places. The pharmacist dispenses to the patient’s visit, and unused items come back as a return. |
| Who records what was used in an emergency? | Settled by Malcom: the pharmacy records the drugs from the nurse’s paper, and they go on the patient’s bill. By default, the pharmacy also records dressings, gloves and anything else kept in stock, and the cashier adds procedures and other services. |
| Who can give money back? | Settled by Malcom: the cashier alone, always with a reason. Every refund shows in the daily report. |
| Can someone buy drugs without being a patient? | Settled by Malcom: yes. They pay the cashier first, on a quick bill with no name needed, and the pharmacy then gives out the drugs. |

## Ground rules

1. **Money** is stored as integers in the currency’s smallest unit. For XAF that is 1 franc, so nothing shows decimals. The currency comes from the hospital’s record.
2. **Quantities** are whole numbers in the product’s smallest unit, such as a tablet. Packs are multiples of it: 1 box = 100 tablets.
3. **Payments and stock movements are never edited or deleted.** A mistake is corrected by a new entry with the opposite amount and a reason. The one field set later is a payment’s cash closing.
4. **Bill items are cancelled, never deleted.** A cancelled item keeps its name, amount, person, time and reason.
5. **Names and prices are copied onto the bill** when an item is added, so later price changes never alter old bills.
6. **Totals are always calculated** from items and payments, never typed or stored by a screen. To keep lists fast, the local database keeps a ready-made total for each visit, updated in the same step as its items and payments. It is never synced, can be rebuilt at any time, and a test proves it matches.
7. **Every record** has a UUID made on the device, a `clinic_id`, who created it and when.
8. **The hospital day** follows the time zone in the hospital’s record, Africa/Douala in the test version, whatever the computer is set to.
9. **One visit has one bill.** The visit is the bill, so there is no separate bill table.
10. **Something that already happened is never refused by the server.** Money taken or drugs given are saved, and any problem is flagged for a person to check.

**Payment and paperwork never hold up care.** Drugs and items can be given first. The patient’s details, the bill and the payment can follow later.

## Data model

The same tables exist in Supabase and, apart from `ops`, in the computer’s local database. All synced tables also carry `clinic_id`, `created_by`, `created_at` and `seq`, the change number used for sync.

### Hospital and people

| Table | Fields |
| --- | --- |
| `clinics` | name, code, logo (a small image stored in the record), main colour (a code from the set in docs/DESIGN.md), phone, address, receipt footer, paper width (58, 80 or A4), default language, unpaid dispensing (`warn` or `block`), room charge rule (per night or per day), expiry warning days (default 90), country, currency, time zone, payment methods (list), modules switched on (list), short name, payment status (always active for now), data version, last change number |
| `staff` | login user id, full name, username, roles (list), active, must change password |
| `devices` | number, label, department, last seen. The number is never reused. Last seen is updated by syncing, at most once in 5 minutes. It makes no new change number, so it wakes no other computer. |

### Patients and bills

| Table | Fields |
| --- | --- |
| `patients` | patient number, full name, phone (optional), sex, birth date, birth date is estimated, is unknown patient, address, next of kin |
| `visits` | patient (empty for a walk-in sale), visit number, opened at, is walk-in, buyer name (optional), is emergency, admitted at, room charge rule (copied from the hospital at admission), discharged at |
| `bed_stays` | visit, room service, bed label, price per night, from, to |
| `bill_items` | visit, kind (`service`, `product` or `room`), service or product id, name, unit name, unit size, quantity, unit price, amount, given at (when it was used, if earlier than when it was typed), cancelled at, cancelled by, cancel reason. Stage 5 adds a link to the item a minus line takes back |
| `payments` | visit, receipt number, kind (`payment`, `deposit`, `refund` or `correction`), method (`cash`, `mtn_momo` or `orange_money`), amount, reference, corrects payment, reason, taken at (if earlier than typed), device, closing |
| `cash_closings` | cashier, device, closed at, expected amount for each payment method, corrections of earlier closings for each payment method, counted cash, difference, note |
| `cash_handovers` | closing, amount received, difference, reason, remark, received by, received at, corrects handover. Never edited or deleted. |
| `payment_requests` | visit, method, amount, phone (only its first and last digits are synced), state, reason, asked by, device, asked at, answered at, provider, provider’s reference, payment. Written only by the server |
| `pharmacy_shifts` | pharmacist, device, from, closed at, note. Never edited or deleted. |

`amount` is negative for refunds and for corrections. A refund gives money back. A correction undoes a typing mistake. A payment method is a code checked against the hospital’s own list, not a fixed list in the database.

### Prices and stock

| Table | Fields |
| --- | --- |
| `services` | name, category (`consultation`, `lab`, `procedure`, `room` or `other`), price (empty until an Admin sets it), active |
| `products` | name, strength, form, category, smallest unit name, low-stock level, active |
| `product_units` | product, name (such as box), size in smallest units, selling price (empty if not sold this way), active |
| `product_barcodes` | product, unit (such as box), code (text), active. A product can have several, and a code belongs to one active product in a hospital. |
| `batches` | product, batch number, expiry date, unit cost (optional). Stage 5 keeps the cost as typed with the size of the pack it was for, so 1,500 for a box of 100 is never rounded, and adds one “Not known” batch per product, with no number or expiry |
| `stock_documents` | kind (`delivery`, `transfer`, `count` or `opening`), date, supplier, supplier invoice, location, note. Stage 5 adds the kinds “given”, with an optional department, and “removed”, with a reason. |
| `stock_movements` | product, batch, location (`store` or `pharmacy`), quantity (plus or minus), kind (`delivery`, `transfer`, `dispense`, `return`, `count` or `opening`), document, dispense. Stage 5 adds the kinds “given” and “removed”. |
| `stock_requests` | asked by, asked at, lines (product, quantity in single pieces), note, status (`open`, `sent` or `closed`), closed by, closed at, reason, the stock document that answered it. A request never changes stock. |
| `stock_count_lines` | document, product, batch, expected, first counted, counted, reason. Also for rows that are right. Never edited or deleted |
| `stock_checks` | what was checked, result, remark, by, at. Never edited or deleted |
| `stock_levels` | product, batch, location, quantity. Only the server changes it, in the same step as the movement. |
| `dispenses` | visit, bill item, quantity, kind (`dispense` or `return`), given at, reason |

### System

| Table | Fields |
| --- | --- |
| `ops` | operation id, type, content, staff, device, time on device, time received, result. This is also the activity log. |
| `issues` | kind (`stock_below_zero`, `dispensed_twice`, `overpaid`, `payment_changed_twice` or `clock_wrong`), record, details, resolved at, resolved by |

### Calculated values

- **Bill total** = items that are not cancelled, plus room nights so far for a patient still admitted.
- **Balance** = bill total minus all payments, refunds and corrections.
- **Bill status** = `unpaid` when nothing is paid, `part-paid` when some is paid, `paid` when the balance is zero, `credit` when it is below zero.
- **Visit status** = `admitted` between admission and discharge. A new outpatient bill on a later day opens a new visit. Late items, payments and dispensing can still be added to any older visit, including after discharge.
- **Room nights** = hospital days between admission and discharge, plus one when the rule is per day. The result is at least one. Each night is charged at the price of the bed the patient was in at midnight, and the discharge day at the price of the last bed. Example: in on Monday, out on Wednesday is 2 charges per night or 3 per day.
- **Left to dispense** = quantity on the bill item, minus what was taken off the bill, minus quantity given, plus returns.

### Numbers people see

| Number | Example | How it stays unique offline |
| --- | --- | --- |
| Patient | P-0142 | Each computer reserves 200 numbers while online, and more when fewer than 100 are left. A saved number moves the hospital’s counter only when it has the app’s own form and is at most 100,000 ahead |
| Visit | V-01873 | Same as patients |
| Receipt | C1-00042 | Device number plus that device’s own counter, saved in the same step as the payment |
| Receipt of a confirmed payment request | M-00042 | Given by the server when the payment is confirmed |

A computer that loses its local data registers again and gets a new device number.

## Roles and access

The server checks every action. Hiding a button is only for tidiness.

| Action | Cashier | Pharmacist | Storekeeper | Viewer | Admin | Accountant, Treasurer |
| --- | --- | --- | --- | --- | --- | --- |
| Register and edit patients | Yes |  |  |  |  |  |
| Bill, take payment, refund, correct | Yes |  |  |  |  |  |
| Admit, change bed, discharge, undo a discharge | Yes |  |  |  |  |  |
| Close their own shift | Yes | Yes |  |  |  |  |
| Confirm the cash received from a cashier |  |  |  |  | Yes | Yes |
| Dispense and take returns |  | Yes |  |  |  |  |
| Start a list of drugs and supplies for a patient or a walk-in buyer, register that patient, and open an emergency visit |  | Yes |  |  |  |  |
| Ask the store for stock |  | Yes |  |  |  |  |
| Receive, transfer and remove stock, and give supplies to departments |  |  | Yes |  |  |  |
| Count stock |  |  | Yes |  | Yes | Yes |
| Confirm what arrived from the store |  | Yes |  |  |  |  |
| Check stock work of another person |  |  |  |  | Yes | Yes |
| Add a new product without a price while receiving a delivery |  |  | Yes |  |  |  |
| Open reports and the activity log |  |  |  | Yes | Yes | Yes |
| Resolve flagged issues |  |  |  |  | Yes |  |
| Manage staff, prices, products and hospital settings |  |  |  |  | Yes |  |

1. **Reading:** active staff can read their own hospital’s synced records, because the cashier and pharmacy need each other’s data. The `ops` log is only for Viewers, Accountants, Treasurers and Admins.
2. **Writing:** the app never writes to tables directly. It sends actions to one database function, `push_ops`, which checks the hospital, active status and role each time. The only other write functions are `register_device` and `reserve_numbers`, which make the same checks and need the internet.
3. **Hospital separation:** the server takes the hospital from the login, never from what the app sends.
4. **Deactivated staff** lose access at the next request, because status is read from the `staff` table, not stored in the login token.
5. **Staff accounts** are created, reset, deactivated and activated again by a Supabase Edge Function called `staff-admin`. It needs the internet.
6. **Username logins:** the app turns hospital code and username into a hidden email on a domain MPG controls. Public sign-up is off.
7. **At least one active Admin** must always remain in each hospital.
8. **New hospitals** are created by MPG with a script, not from the app.

### Any person, any computer

Access follows the person, never the computer. Any staff member can use any of the hospital’s computers and sees everything their roles allow. The computer’s department is only a name and a first screen.

1. **What each computer keeps:** every computer holds all of the hospital’s synced data, so anyone can work on it offline. The one exception is a phone for the store, see Scanning with a camera. The activity log, error reports and login details of others are never copied to it. A stolen computer therefore holds patient data, so each one needs a Windows password.
2. **First login on a computer:** username and password, with the internet. The person then chooses a 4-digit PIN for that computer.
3. **Changing person:** press **Lock**, tap a name, type the PIN. It takes under 3 seconds and works offline. The lock screen lists only people who have logged in on that computer.
4. **Unfinished work stays with its owner.** A bill draft or half-filled form is saved under that person’s name, and is there when they unlock. Nobody else sees it as their own.
5. **Every action carries the name of the person who is unlocked.**
6. **Automatic lock** after 10 minutes without use. Nothing is lost. The app also starts at the lock screen each time it is opened.
7. **Wrong PIN:** after 5 tries the app waits 1 minute, then longer each time, up to 15 minutes. The password always works with the internet. A forgotten PIN is replaced after a password login.
8. **The PIN is stored scrambled on that computer only.** It is a quick lock for a shared desk. The server still checks the person’s real login each time something is sent.
9. **Deactivated staff** disappear from the lock screen as soon as the computer syncs. After 30 days without use on a computer, a person needs their password there again.
10. **Roles are rows, not fixed in the database.** Adding a role, such as Nurse, means adding its row and its permissions on both sides, then its screens. No table changes. Nurse is on the later list.

## Sync rules

Every button that changes something creates one action, called an op. The app applies it locally at once, then sends it to the server in the background.

### Sending: `push_ops`

1. Saving an op and its local changes happens in one Dexie transaction. New local rows are marked `pending`.
2. Ops are sent in order, up to 50 at a time, whenever the app is online.
3. Each op has a UUID. If the server has already handled it, the server returns the first result and changes nothing.
4. The server handles each op in its own transaction: check access, check the content, write rows, update stock levels, save to `ops`.
5. Before writing, it locks the hospital’s row in `clinics` and adds one to the change number. Every row written or changed gets that number as `seq`. The lock stops two ops from finishing out of order.
6. The reply for each op is `ok` with its change number, or `rejected` with a reason.
7. An op is rejected only when the role, hospital or content is wrong. It then appears under **Needs attention** on that computer and is never thrown away silently. A server problem never rejects an op: the whole call fails and the app sends it again. If the record an op changes, or its computer, is not there yet, the answer is “later”, nothing is stored, and the app sends it again.
8. A rejected change is cleared in one of two ways. **Try again**, for the person who made it, sends the same content under a new op UUID, with the same record ids and the original time, after an Admin has fixed the cause, such as a missing role. Changes that depend on each other go again together, in their first order. **Set aside**, for an Admin with a reason, closes it when it should not be sent. Only then does the computer drop the local change and show the server’s version again. The server keeps the rejected change and the reason in the activity log. The set-aside op carries the change itself, so the log is complete even if the server no longer has it. Until one of the two happens, the record stays on that computer, marked as not saved.
9. Two stock or payment facts that disagree are both saved, and the server adds a row to `issues`.
10. Each op is uploaded under the login of the person who made it. Each person who uses a computer keeps their own login there, so their waiting ops are sent even while someone else is working. Signing out waits until that person’s changes are sent. Without internet, the app offers Lock instead. If a login ends for another reason, the ops wait until that person logs in again.

### Receiving: `pull_changes`

1. The app sends the last change number it holds.
2. The server returns changed rows from all synced tables in change-number order, up to 2,000 at a time. It never splits one change number across two pages.
3. The app saves the page and the new change number in one Dexie transaction. The first download on a computer shows its progress and continues where a cut connection stopped. Staff start work when it is complete, because half a history would show wrong debts.
4. A local `pending` mark is cleared only when the received change number has reached the number returned for that op. This prevents stock from being counted twice. A received row never overwrites a change that still waits: the computer keeps the server’s version beside it and shows the waiting change on top.
5. Stock shown on screen = `stock_levels` from the server plus this computer’s own pending movements.

### When to sync

- Right after an op, when the app opens, when the internet returns, and as a safety check every 5 minutes while visible. The check runs every 60 seconds only when the live channel is down.
- After each saved op, the server sends a Broadcast message with only the new change number on the private channel `clinic:{id}`. Other computers then call `pull_changes`.
- Only staff of that hospital may join its channel.
- Failed calls retry after 2, 5, 15 and then 60 seconds.

### List of ops

| Op | Role | What it does |
| --- | --- | --- |
| `patient.create`, `patient.update` | Cashier | Adds or edits a patient. A pharmacist can add one, but not edit |
| `visit.open` | Cashier | Opens a visit, with its first items if any. A pharmacist can also open one, as a list, a walk-in list or an emergency, with drugs and stock items only. For an unknown patient in an emergency, this op also creates the placeholder patient |
| `visit.move` | Cashier | Moves an unknown patient’s visit or a walk-in sale to a person’s record |
| `visit.admit` | Cashier | Sets the admission time and first bed. The time can be earlier than now, never later |
| `visit.change_bed` | Cashier | Ends one bed stay and starts another, now or earlier, but not before the current bed began. At exactly that time, it replaces the current bed |
| `visit.discharge` | Cashier | Ends the stay at the time the patient left and writes the room charges as bill items. A second op, visit.undo_discharge, takes a reason, cancels those room charges and opens the last bed again. It is refused if the patient has been admitted again on another visit. Both are built in Stage 6 |
| `bill.add_items`, `bill.cancel_item` | Cashier, Pharmacist | Adds items, or cancels one with a reason. A pharmacist adds only drugs and stock items, and cancels one only if it was not given out and nothing has been paid on that bill |
| `bill.take_off_return` | Cashier | Takes items that were returned or never given out off the bill with a minus line. Built in Stage 5 |
| `op.set_aside` | Admin | Closes a rejected change that will not be sent again, with a reason |
| `payment.record`, `payment.refund`, `payment.correct` | Cashier | Records money in, money back, or a corrected mistake |
| `cash.close` | Cashier | Closes that person’s payments and refunds on that device since their last closing, with corrections as described under Close shift. Any number of times a day, and across midnight |
| `cash.receive` | Accountant, Treasurer, Admin | Confirms the cash received for one closing of another person, with a reason if it differs and an optional remark. It can also correct an earlier confirmation, with a reason |
| `pharmacy.close_shift` | Pharmacist | Closes that person’s pharmacy shift on that device, with an optional note. It changes no stock |
| `dispense.record` | Pharmacist | Gives out items and lowers pharmacy stock. For admitted and emergency patients it can also add the items to the bill. |
| `dispense.return` | Pharmacist | Puts items back into the batch they came from, with a reason. Items that cannot be used again are taken out in the same op as removed, damaged |
| `stock.receive` | Storekeeper | Adds batches and quantities to the main store |
| `stock.fix_delivery` | Storekeeper | Puts a saved delivery right with a new entry that names the first one, with a reason. Only the differences change the stock |
| `product.add` | Storekeeper | Adds a new product with its pack and no price. It cannot change an existing product |
| `stock.transfer` | Storekeeper | Moves stock from the store to the pharmacy, or back. It can name the request it answers, and then closes it |
| `stock.request` | Pharmacist | Asks the store for products and quantities. Changes no stock |
| `stock.close_request` | Pharmacist, Storekeeper | Closes a request that will not be sent, with a reason |
| `stock.confirm_transfer` | Pharmacist | Confirms what arrived from the store. A difference goes back to the count of the main store |
| `stock.check` | Accountant, Treasurer, Admin | Marks stock work of another person as right or wrong, with a remark. It changes no stock |
| `stock.give` | Storekeeper | Gives supplies from the main store to a department. Built in Stage 5 |
| `stock.remove` | Storekeeper | Takes expired, damaged or lost stock out, with a reason. Built in Stage 5 |
| `stock.count` | Storekeeper, Accountant, Treasurer, Admin | Corrects stock to the counted quantity. It sends the count that was shown and the count typed, and the server adds the difference, so work saved meanwhile on another computer is not lost. Needs the internet and no waiting ops. |
| `stock.opening` | Admin | Loads opening stock, typed by hand. A Storekeeper can also send it |
| `barcode.link` | Pharmacist, Storekeeper, Admin | Links a barcode to a product and pack. Only an Admin can remove or move one |
| `service.save`, `product.save`, `clinic.save` | Admin | Adds or edits prices, products and settings |
| `issue.resolve` | Admin | Marks a flagged issue as checked, or opens it again |

### Special cases

- **Batches:** dispensing uses the earliest expiry first and skips expired batches. One dispense can use several batches.
- **Not enough stock:** the app warns, and the pharmacist can continue if the drug is really on the shelf, because the count may be wrong. The movement uses the newest unexpired batch. If no batch is in date, the app says “None in date” and never picks an expired one. The person can continue only for stock in their hand that is in date, and the movement then uses the “Not known” batch. Send out stock works the same way. A delivery or a count puts the batches right later. The server saves it and flags `stock_below_zero`.
- **Cancelling a dispensed item:** blocked until the pharmacy records the return.
- **Part of an item comes back (Stage 5):** the pharmacy records the return first, such as 2 of 4. The bill then shows “2 returned” on that item with a Take off bill button for the cashier. It adds a line with minus 2 at the same price, linked to the first line, which itself never changes. The cashier can take off only what the pharmacy recorded as returned and is not yet off the bill, and only in the unit it was sold in, so part of a box stays on the bill. If the patient has then paid too much, the cashier gives the money back as a normal refund. A whole item that comes back is cancelled as before. The same button takes off the part of a drug that was never given out, and never more than is left to dispense. If the pharmacy gave it out meanwhile on an offline computer, both are saved and flagged.
- **Discharge:** the server recalculates room nights and its result wins. A patient can leave with a balance, which stays as a debt. The server flags overpaid only when the patient is not admitted, because a deposit can be more than the bill so far.
- **Wrong computer clock:** the app warns when it differs from the server by more than five minutes. The computer sends its time with each call, so work done offline is not mistaken for a wrong clock. Once per computer, the server flags `clock_wrong`.
- **Large loads:** split into ops of up to 100 rows.

- **Bill drafts:** kept only on the computer that made them and never synced. Taking payment on a draft saves the items first, then the payment, in one local transaction.
- **Expiry dates:** entered as month and year, and stored as the last day of that month.

## Screens

Staff see only the sections their roles allow, with all their roles in one menu. After login, the computer’s department opens first if the person may use it. Otherwise their own main screen opens.

### On every screen

- Left menu with only the allowed sections, and the staff member’s name always visible.
- A status label: **Online**, **Offline** or **3 changes waiting**, with the last sync time. Clicking it opens details and Needs attention.
- English and French switch.
- One main button per screen, in the main colour.
- Clear empty, loading and error messages that say what to do next.
- A **TEST DATA** banner in the test version, and a note in Settings that the app is not the medical record.

### Login

| Screen | Behaviour |
| --- | --- |
| Login | Username and password. The hospital comes from the address, so nobody types a hospital code. See Hospital branding for what it shows. |
| First login | New staff must set their own password before anything else opens, and the server refuses everything else until then. Every password has at least 8 characters, and the server checks this too. Setting a new password ends that person’s logins on other computers. |
| Computer setup | The first login on a computer asks what it is mainly for, such as “Cashier 1”. The app offers Install, then downloads the hospital’s data with a progress bar. |

### Cashier

**Cashier home.** The search box is ready for typing at once. It finds patients by number, name or phone, and any bill by its bill or receipt number, also from an earlier day. Below it is today’s list: patient, total, paid, balance and status. The main button is **New bill**.

**New patient.** Four fields: name, phone, sex and age. Age accepts years or months. Phone can be empty. If the phone or a similar name exists, it shows “Is this the same person?” and lets the cashier choose. **Unknown patient** fills in a placeholder name.

**Emergency.** On the New patient page, the cashier can choose **Emergency**. It opens a bill at once for an existing or unknown patient and marks it Emergency. Details, items and payment are added when there is time.

**Settling an emergency.** The cashier adds procedures and other services to the same bill. If they pick a drug, the app says that the pharmacy records drugs for emergencies and shows those already on the bill, then lets them continue. Before payment or discharge, a reminder says to check that all services are on the bill.

**Identifying an unknown patient.** From the bill, the cashier fills in the real details or picks the person’s existing record. Picking a record moves the whole visit, with its items and payments, to that person.

**Late items.** The cashier can open any older or discharged visit and add items used earlier, with the time they were given. Any new balance becomes a debt.

**Walk-in sale.** On the New patient page, the cashier can choose **Walk-in sale**. It opens a bill with no patient record, for drugs and other stock items only, and the buyer’s name is optional. It must be paid in full, because a debt needs a name, so Pay later and Admit are not shown. If the person turns out to need care or credit, the cashier adds their details and it becomes a normal bill. The pharmacy sees it as “Walk-in” with its receipt number after it is paid. A walk-in list started in the pharmacy waits on Cashier home as “Waiting for payment”. The cashier opens it and takes the full payment. Walk-in sales never appear in the patient list.

**Bill.** The patient is at the top, with any older debt shown. One search box finds services and drugs, and shows price and pharmacy stock. Enter adds an item with quantity 1. The right side shows total, paid and balance in large numbers. Buttons: **Take payment**, **Admit**, **Print bill**. If the patient already has an open visit, New bill continues it. A long bill can be seen by item or day by day, and prints as it is shown. While the patient is admitted, the paper says that it is not the final bill.

**Pay later.** Every bill has this button. It saves the bill, asks for no reason and returns to Cashier home, where the balance shows as unpaid or part-paid. Removing an unsaved item offers Undo for a few seconds.

**Unsaved items.** New items stay as a draft until the cashier takes payment, prints, admits or leaves the bill. In a draft, quantities can be changed and items removed freely. Saving sends them in one op, and only then does the pharmacy see them. After that, the quantity is fixed and removing an item means cancelling it with a reason. The draft is kept in the local database, so a power cut does not lose it: the next time the app opens, Cashier home offers to reopen it. Leaving a draft with no items saves nothing.

**Take payment.** The amount starts as the full balance and can be lowered. Methods are Cash, MTN MoMo and Orange Money. For cash, typing the amount given shows the change due. Saving prints the receipt, then offers Print again, New bill and Back to Cashier. If the person is also a pharmacist, **Dispense now** appears.

**Refund and correct.** Both start from a payment on the bill and need a reason. They print a slip. Correct saves two entries in one step: one that takes back the whole first payment, and, unless the right amount is 0, a new payment with the right amount and method and its own receipt number, linked to the first and with its time. Correct accepts 0, for money that was never taken or belongs to another patient. A payment that was partly refunded cannot be corrected, only refunded further. Both also work on a payment from a closed day. If two computers offline change the same payment, both entries are saved and flagged.

**Payment request to a phone.** Asked for by Malcom on December 26, 2026. The app asks for the money, the patient confirms on their own phone, and the payment records itself. The flow is in the next build with a pretend provider for the sample hospital. The real connections to MTN and Orange come later.

1. In Take payment, the cashier chooses MTN MoMo or Orange Money. The patient’s phone number is filled in and can be changed, because a relative may pay. The amount is the balance and can be lowered. One bill can be paid partly by cash, partly by MTN and partly by Orange.
2. **Send request** needs the internet and is never kept for later. The patient sees the request on their phone and types their own PIN there. Nobody types a patient’s PIN into this app, and the app never asks for one.
3. The states are Waiting, Paid, Refused, No answer and Not possible, with the reason: not enough money, no account for this number, or a limit reached. The cashier can go on with other bills while a request waits.
4. **Only the provider’s own answer makes a payment.** The server asks the provider for the state. A message that arrives, or a browser, never decides. The server then writes the payment once, with the exact amount and the provider’s reference, and the receipt can be printed at any computer.
5. **A late answer always counts.** A sent request cannot be called back, so the button says Stop waiting and not Cancel. If the patient confirms after that, or after a page was closed, the payment is still recorded. If the bill was paid by cash meanwhile, it is flagged as paid too much and the cashier gives the money back.
6. One request at a time for a bill, and never more than the balance, except a deposit for an admitted patient. While one is not finished, a second one is refused, so that nobody pays twice. After 10 minutes, the cashier can send another one after a clear warning.
7. Without internet, or in a hospital with no connection, the cashier records mobile money by hand, as before.
8. Reports and the shift report show how much mobile money was confirmed by the provider and how much was typed by hand.
9. A confirmed payment cannot be changed with Correct, because the money really moved. It is given back with Refund. The app does not send money back to a phone.
10. The pretend provider works only in a sample hospital, and says on each screen and receipt that it is a test. The database refuses it for any other hospital.

**Close shift.** Each cashier closes their own money when their work ends, at any hour. A closing covers everything since that person’s last closing on that computer, so a shift from evening to morning is one closing, and two shifts in one day are two. The page and the printed summary show the period, from the first payment to the closing. Nobody closes the day: the daily report makes itself for each date, from all cashiers. A night shift therefore shows on two dates in the daily report, and as one closing in Closings. It shows expected cash, MTN and Orange for this cashier since the last closing. The cashier types the counted cash, sees the difference, adds a note and prints the summary. If the same person took money on another computer and has not closed it, the screen says so. Counted cash leaves out the change the cashier started with. A refund counts in the closing of the person who gives the money back. A correction moves no money today, so it follows the payment it corrects: in that cashier’s closing if the payment is not closed yet, otherwise on a separate line, “Corrections of earlier closings”, in the next closing of the person who makes it, outside the expected amounts.

**The shift report.** Close shift sends it at once to the person who receives the cash. It holds the number of payments, refunds and corrections and their totals for each payment method, the cash expected and counted, the note, and the list behind them. Sent means that it appears in that person’s own login. There is no email or SMS. Without internet it is sent at the next sync.

**Cash handover.** Asked for by Malcom on December 26, 2026. It replaces the book in which the cashier writes the money before handing it over.

1. After Close shift, the closing says “Waiting for the cash”, and the cashier takes the cash and the printed summary to the accountant or treasurer. The cashier’s part is done, and they can leave or start a new shift without waiting.
2. That person opens the closing under their own login, counts the money, types the amount received and confirms. The amount the cashier counted is shown beside it. If the two differ, a reason is needed, and the difference stays on record. A difference never stops the confirmation. A remark is always possible and never required. The shift then says “Received” and is complete. A shift with no cash expected and none counted is complete when it is closed.
3. The app keeps both names, the amount and the time. The cashier sees “Received by” with the name. A slip can be printed for both to sign.
4. The Accountant and Treasurer roles have the same rights: they see the reports like a Viewer and can also confirm cash. Settings says who receives the cash and the reports: the accountant, the treasurer, or both. It is both at first. An Admin can always confirm. Nobody can confirm their own closing.
5. Only cash is handed over. Mobile money is shown for information, because it is already in the hospital’s account.
6. A confirmation is never edited. A mistake is corrected with a new entry and a reason. If two people confirm the same closing on offline computers, both are saved and flagged.
7. Each hospital can switch Cash handover off in Settings. It is on at first. Closings from before it was switched on never wait.

**Close shift for the pharmacist.** Agreed by Malcom on December 26, 2026. The pharmacist handles no cash, so it is only a summary of what they gave out, took back and removed since their last one, with an optional note for the next pharmacist. Nobody confirms it. The person who receives the shift reports can read it. A person who is cashier and pharmacist closes both with one button.

### Patients

- **Patient list:** search and open a patient.
- **Patient page:** details, visits, payments and total debt.
- **Admitted patients:** bed, days in, total, paid and balance. From here the cashier can take a payment, change bed or discharge.
- **Admit:** choose room type, type the bed label, and take a deposit now or later. The admission time is now unless changed to an earlier one. The first night is on the bill from that moment.
- **Discharge:** shows items, room nights, total, paid, balance and last sync time. It warns if the computer is offline or drugs are still to be given, then prints the final bill. “Left at” is now unless changed to an earlier time, but not before the last bed began. If the deposit was more than the bill, the bill then shows “To give back” with Refund. Undo discharge is on the closed bill and needs a reason. For a patient admitted by mistake, the cashier discharges and then cancels the room charge.

### Pharmacy

- **New list:** see “A list started in the pharmacy” below.
- **Waiting list:** bills with drugs left to give, newest activity first, marked Paid, Part-paid or Unpaid. It updates by itself. Search also finds a receipt, bill or patient number, and bills with everything given, also from months ago. A bill that nobody came for leaves the list after 7 days and is found by search. An emergency stays in the list for 24 hours after it was opened, also with nothing left to give, so the nurse’s paper can be entered later.
- **Dispense:** shows each drug, quantity left, and the batch and expiry the system chose. If the pharmacist took another box, they pick its batch in that row, and the stock of that batch goes down. An expired batch cannot be picked. The main button is **Dispense all**, and quantities can be lowered.
- **Unpaid outpatient bills:** warned or blocked, following the hospital’s setting. Block applies while the bill has any balance left.
- **Admitted patients:** the list shows room, bed and drugs to give, without money. The pharmacist can search a drug, add it to the bill and dispense it in one step. A cashier who adds a drug for an admitted patient sees the same notice as for an emergency, and can continue.
- **Return:** choose a past dispense, a quantity and a reason, and answer “Can it be used again?”. With No, it comes off the patient as usual but does not go back into stock. The screen shows how many already came back, and no more than the rest can be taken back. If two offline computers together take back too many, both are saved and flagged.
- **Ask the store:** the pharmacist picks products and quantities, with an optional note, and sends the request. The page first offers products that are finished in the pharmacy but still in the main store. The Pharmacy page shows the open requests, and the pharmacist can take one back.

**A list started in the pharmacy.** For a patient or buyer who comes with a paper prescription.

1. The pharmacist takes the items from the shelf, presses **New list** on the Pharmacy page, or simply scans the first item there, and scans or searches each item. This covers drugs and supplies such as syringes and gloves.
2. Each row shows the item, the unit, the quantity, the price, what the pharmacy has, and which batch to take first.
3. The pharmacist chooses who it is for: a patient, found or newly registered with the same four fields as at the cashier, or a walk-in buyer with an optional name. A patient’s list goes on the open bill, as New bill does. For an admitted or emergency patient, the Dispense page opens with the items, and they are given now.
4. **Send to cashier** saves the list. The prices are the fixed ones. The bill appears on Cashier home, and in the pharmacy’s waiting list as Unpaid, or Waiting for payment for a walk-in buyer.
5. After the payment, the pharmacist opens it and gives the items out. Stock goes down then, and never when the list is made.
6. A patient’s unpaid list follows the hospital’s setting: warn, or block. A walk-in list is given out only when it is paid in full. If the pharmacy computer is offline, it cannot see the payment, so it asks the pharmacist to look at the receipt and lets them continue.
7. If the pharmacy computer is offline when the list is made, the cashier cannot see it. For a walk-in buyer, the page says so and does not send it: the pharmacist writes the items on the paper, and the cashier makes the bill. A patient’s list can be saved and is sent later.
8. Someone who is both Pharmacist and Cashier sees **Take payment** on the same page, then Dispense now.
9. A walk-in list counts in no debt, billed amount or report until it is paid. If it is not paid by the end of the next day, it leaves both lists. A pharmacist can remove a wrong item while nothing is paid.

**Selling part of a box.**

1. Stock is always counted in single pieces, such as one glove or one capsule. A box is only a pack size, such as 10. One glove from a box of 10 takes 1 off, and the count then reads “3 boxes + 9”.
2. Each row on New list, Bill and Dispense lets the person choose the unit: the piece or the box. After a scan of a box, it is the box if the box has its own price, otherwise one piece. The scan result says which. A box without its own price, chosen by hand, costs the price of its pieces.
3. The app knows the batch and expiry the pieces came from, for every sale. It does not give each single box its own number, because boxes of the same batch are the same.

**Emergency.** The pharmacist can open an emergency visit without waiting for the cashier, add the drugs and dispense them. The visit then appears on Cashier home, marked Emergency, for the details and payment.

**After the emergency.** The pharmacist opens the visit, enters the drugs and stock items from the nurse’s paper with the time they were given, and saves. Each one goes on the bill and lowers pharmacy stock in one step. Items already recorded for that visit stay in view, so nothing is entered twice.

### Inventory

- **Stock list:** product, store quantity, pharmacy quantity, nearest expiry and warnings. Filters: Low, Expiring, Expired and Out of stock. Low compares the store and pharmacy together with the product’s level.
- **Product page:** batches, movements, pack sizes and barcodes.
- **Receive stock:** supplier and invoice once, then rows of product, unit, quantity, batch and expiry. Two choices at the top say how to add products: **Scan boxes** or **Type by hand**. Both fill the same rows, and a person can change between them at any time. When the box has a square code with batch and expiry, the scan fills them in. With an ordinary barcode, they are typed. For many equal boxes, the person scans one and types the quantity. Batch and expiry are required, and the cost of that unit is optional. The delivery date is today unless changed to an earlier day. The same supplier and invoice number again gives a warning, not a block.
- **Putting a delivery right:** the Stock page opens the last deliveries. In one of them, the Storekeeper types the quantity that is right for a row, 0 when it never came, or adds a row that was forgotten or typed with a wrong batch, and gives a reason. The first delivery stays as it was typed, and the difference is a new entry. Stock below zero is saved and flagged.
- **Sent back to the supplier:** a reason in Remove from stock, with the supplier in the note. The Stock report shows it on its own line, not as a loss.
- **A product that is not in the list:** the Storekeeper adds it from Receive stock, from the ready drug list or by name, with its smallest unit and pack, and the delivery goes on. It has no price until an Admin sets one. Until then it cannot go on an ordinary bill, but admitted and emergency patients can get it, with the price added later.
- **Send out stock:** one button and one page for the next two actions. The first choice is where the stock goes: the pharmacy, a department, or back to the main store from the pharmacy. Nothing is chosen at first. If the main store shows less than the quantity typed, the app warns and the Storekeeper can continue, because the count may be wrong. The server saves it and flags it, as it does for the pharmacy.
- **Send to pharmacy:** choose products and quantities. Pharmacy stock rises at once, so nothing waits. The pharmacist then confirms what arrived, see Stock control.
- **Requests from the pharmacy:** the Stock page shows each open request with its products. Open fills Send out stock with them, and the Storekeeper can change the quantities before sending. Sending closes the request in the same step, also when less was sent. A request that cannot be met is closed with a reason, and the pharmacy sees it. Two computers answering the same request offline are both saved, because the goods have moved.
- **Give to department (Stage 5):** choose the department (Ward, Laboratory, Theatre, Emergency or Other), then products and quantities, the name of the person who takes them, and an optional note. It is for supplies the staff use up, such as gloves and syringes. Drugs for a patient still come from the pharmacy. The main store count falls at once, earliest expiry first, and nothing goes on a bill. The department does not become a stock place: the product page keeps the date, department, quantity and who gave it. A mistake is put right with Count stock.
- **Count stock:** choose a location, type counted quantities in boxes and pieces, press Compare to see the differences, give each one a reason, then save. How it stays honest is under Stock control. A batch on the shelf that the app does not list can be added with its number and expiry. If a count changes elsewhere after it was typed, that row asks to count it again.
- **Remove from stock (Stage 5):** opened from a batch on the product page. The Storekeeper types the quantity and chooses a reason: Expired, Damaged, Lost, Sent back to the supplier or Other. Lost, Damaged and Other need a short note. It works for the store and the pharmacy, and without internet. The count falls at once, and the loss shows in the Stock report. If the count is lower than the quantity typed, the app warns as in Send out stock, with its own last line from docs/DESIGN.md, and the Storekeeper can continue. A mistake is put right with Count stock.
- **Unfinished delivery, send-out or count:** kept on that computer under the name of the person who started it, and never synced. Only that person sees the notice on the Stock page, with Open and Discard.
- **First counts:** while a chosen drug still needs its first count, the Stock page says how many and opens Prices and stock.

### Stock control

Asked for by Malcom on December 26, 2026: fast work, no differences, no theft, and everyone can see what happened. Nothing here makes care or a delivery wait. Checks come after the work.

1. **A count is not copied from the screen.** The count page does not show what the app expects. After Compare, only the rows that differ show it. The person counts those again and chooses a reason: found after counting again, given without a record, broken or expired, or not known. The first number typed is kept beside the last one.
2. **Every count stays on record,** also when it is right: who, when, where, expected and counted. A count of up to 1,000 rows can be saved.
3. **Another person can count.** An Admin, Accountant or Treasurer can count both places. The Storekeeper can count both too, because a small hospital may have one. A count by the person who keeps that stock says so: a Storekeeper in the main store, or someone who is also Pharmacist in the pharmacy.
4. **A short count each week.** The Stock page offers 10 products for each place: those that moved the most value, those that differed before, and some not counted for the longest time.
5. **From the store to the pharmacy.** Stock moves at once. The pharmacist then presses All arrived, or types what arrived for a product. The difference goes back to the count of the main store as its own entry, with both names. A send-out that nobody confirmed for 24 hours appears in Stock checks. The sender cannot confirm it. Someone who is alone in both roles needs no confirmation, and the record says so.
6. **Stock checks.** One list in Reports for an Admin, Accountant or Treasurer: deliveries to compare with the supplier’s paper, corrected deliveries, send-outs that differ or were not confirmed, count differences, stock removed as lost, damaged or other, and returns that could not be used again. Each has who, when, how much and its value. They press It is right, or Something is wrong with a remark. A check changes no stock, is never edited, and nobody checks their own work.
7. **Everyone who reads the reports can follow a product:** every movement of it, with the quantity left after it, the person and the bill or delivery number. No patient name is shown there. A day typed much later than it happened says so.
8. **Losses have a value,** at cost, or at the selling price when the cost is not known, and the report says which.

**What software cannot prevent:** an item handed out or sold without any record, two people who agree to hide something, a supplier and a storekeeper who agree on a wrong delivery, or a PIN given to someone else. A surprise count by another person, locked rooms and own PINs are the answer to these.

### Barcode scanner

A USB scanner works like a keyboard: plug it in and scan. The browser cannot tell whether one is connected, so there is nothing to detect or switch on. Everything a scan does can also be done by searching for the name, so a hospital without a scanner loses nothing.

| Where | What a scan does |
| --- | --- |
| Bill, Walk-in sale and New list | Adds the product, as a box or a piece, as described under Selling part of a box. Scanning it again raises the quantity of the same unsaved row by one. The unit and the quantity can be changed. |
| Pharmacy waiting list | Starts a new list with that product |
| Dispense | Marks the matching drug as checked, such as “1 of 2”. The quantity stays what the bill says, so for loose tablets one scan of the box is enough. |
| Dispense, emergency or admitted patient | Marks the drug, or adds it as a new row if it is not on the bill |
| Receive stock | Picks the product and pack, then moves to quantity, batch and expiry. Scanning it again adds one pack to the same unsaved row. A square code with another batch makes a new row. |
| Count stock | Jumps to the product’s row. It never changes the count. |
| Send out stock | Adds the product. Scanning it again adds one of the same unit |
| Stock list | Opens the product |
| Cashier home | Offers to start a walk-in sale with that product |
| Any other page or dialog | Does nothing, and says where scanning works |

**Giving out drugs**

1. A scan never lowers stock by itself. Stock falls when the pharmacist presses the button to give the drugs out.
2. A drug that is not on an ordinary bill shows a clear warning and changes nothing.
3. A scan beyond the quantity on the bill says “Already complete” and changes nothing.
4. Scanning is never required. If some drugs were scanned and others not, the app names the others once and lets the pharmacist continue.

**Unknown barcode.** The app asks which product and pack it belongs to. A Pharmacist, Storekeeper or Admin links it once, and every computer remembers it. A cashier can search by name instead.

**Telling a scan from typing**

1. One listener for the whole app reads keys wherever the cursor is. Six or more characters, each within 50 milliseconds of the last by the browser’s own event time, ending with Enter or Tab, are a scan. Without an ending key, 8 or more fast digits followed by a 100 millisecond pause are also a scan. A held key never counts.
2. A scan leaves the field, cursor and open dialog exactly as they were. Characters that reached a field are taken out again, and the scanner’s Enter never presses a button.
3. The same code read twice within half a second counts once. A later scan counts again.
4. Nothing is read on the login and lock screens.

**Codes**

1. **French keyboards:** digits are read from the key’s position, not from the character it types, so they are right on AZERTY and QWERTY, with or without Shift.
2. **Product numbers** of 8, 12, 13 or 14 digits with a correct check digit are stored as 14 digits with zeros in front, so the same product matches whichever way it is printed.
3. **Square codes with batch data (GS1 DataMatrix or QR):** the product number is used everywhere. In Receive stock, the batch and expiry are filled in too, and on Dispense the batch is picked. Expiry is kept as the last day of its month, as when typed. If the scanner leaves out the mark between two parts, so the end of the batch is not certain, the batch stays empty to be typed. The app asks the person to compare the filled batch with the box.
4. **Other codes** of 6 to 48 characters are stored as read. Longer ones, such as web links, are refused. A typed number of 8, 12, 13 or 14 digits with a wrong check digit is refused as a typing mistake, but the same code can be scanned.

**Test scanner,** in Settings under Computers, shows what was read and says whether it works. It also says what to change when a scanner sends wrong characters or no Enter.

The same page shows short steps as plain text for a scanner that does not work: check that its light is on, unplug it and use another USB port, then scan into Notepad. If digits appear in Notepad, the scanner works and MPG should be told. If not, the scanner or its cable is faulty. Until then, search by name.

A scan shows its result within 100 milliseconds, offline too.

### Scanning with a camera

Asked for by Malcom on December 26, 2026, for stock work: Receive stock, Send out stock, Count stock and the first counts. A USB scanner, the camera and typing all fill the same rows and follow the same rules, and a person can mix them.

1. **On a phone,** the person logs in as on a computer and opens the page. It is not linked to a computer. **Scan with camera** also works with a webcam on a computer.
2. **One box at a time.** The camera reads, stops, and shows the product with the boxes to fill in. **Next** starts it again. A box that stays in front of the camera is therefore never counted twice.
3. An ordinary barcode gives only the product, so batch and expiry are typed. A square code fills them in, and the person compares them with the box.
4. Pictures are never saved or sent. The camera is off as soon as the page, the app or the screen is left.
5. It works without internet after the first use. The app must be opened over https, or on the computer itself.
6. If the camera is refused or missing, the page says how to allow it, and search and the USB scanner go on working.

**A stock phone.** When a phone is set up as **Phone for the store**, it receives only stock data: products, batches, movements, deliveries, requests and staff names. It never receives patients, bills or payments, so a lost phone holds no patient data. It shows only the Stock pages, for a person whose roles allow them. It is the one exception to “every computer holds all data”.

### Reports

All reports use the synced local data, state when it was last updated, and export to Excel.

**Prices that are missing.** Overview says how many given items and how many products have no price. An Admin opens the list and sets each price there, without opening a bill as a cashier. A Viewer, Accountant or Treasurer sees the list only.

| Report | Shows |
| --- | --- |
| Overview | Money received today and this month, debts, admitted patients, stock warnings. Each opens the report behind it |
| Live | What happens now at the cashier, in the pharmacy and in the store, see Live |
| Money | For any day or month: billed, received by method, money by cashier, income by service category, and a list of every refund with patient, amount, cashier and reason. A month also has one row for each day, and equals the sum of its days |
| Debts | Patients who owe, amount and age of debt, counted from the oldest unpaid visit. Opens their unpaid visits, for reading only |
| Closings | Money not closed yet, for each person and computer, then every cash closing with its period and its difference, and whether its cash was received, by whom and how much |
| To receive | For the accountant or treasurer, and an Admin: the shifts whose cash still waits, each with its shift report, and the report of each finished day. The day report makes itself, and nobody sends or closes it |
| Stock | Stock value where cost is known, low, expiring, count differences, and stock removed this month for each reason, with its value where cost is known |
| Stock checks | Stock work that waits for the look of another person, see Stock control |
| Product history | Every movement of one product, with what was left after it |
| Given to departments | For a month, by department, product and person who took it, beside the month before |
| Activity log | Who did what and when, by date, person, patient, receipt or bill. Needs the internet. |
| Issues | Flagged problems, which an Admin can mark as checked, or open again |

**Which day something counts on:** a payment on the day it was taken, a refund on the day the money was given back, and a bill item on the day it was given, or typed if no other day was entered. Room charges count on the day the patient left. A correction counts on the day of the payment it corrects, so that day becomes right. Cancelled items do not count. A past day can therefore still change, while a cash closing never does.

### Live

Asked for by Malcom on December 26, 2026: the treasurer, the accountant or the director sees what happens at the cashier, in the pharmacy and in the store from their own computer. It is a page in Reports, for everyone who can open reports, and it is for reading only. A director gets the Viewer or Admin role.

1. **Three cards:** Cashier, Pharmacy and Store. Each shows who is working, the main numbers of today, what waits, and the last 5 actions. New actions appear by themselves.
2. **A card opens the place,** with all its actions for today or another day. **A name opens the person,** with the numbers and actions of that person, and their open shift. An action opens its bill, product, delivery or shift report, for reading only.
3. **Working means their work, not their presence.** A person shows as working when they saved something in the last 30 minutes. Otherwise the card says when their last action was. An open shift shows since when. This is not an attendance record.
4. **Silence is explained.** Each computer that was used that day shows when it was last connected. After 15 minutes without contact, the card says “Not connected since 14:10. Work done there appears later.” Work that arrives late takes its place at the time it was done.
5. It shows saved work, never the screen of another person or something half typed. It uses the data that already comes to every computer, so it costs nothing more and slows nobody down.

### Settings (Admin)

- **Hospital:** name, short name, logo, main colour, contacts, receipt footer, paper width, language, the unpaid dispensing rule and the room charge rule.
- **Staff:** add, correct a name, change roles, reset password, deactivate and activate again. Activating again gives a new one-time password in the same step, so the old password never works again.
- **Services and prices**, and **Products and units.**
- **Setup data:** typed by hand, see Entering services, drugs and stock by hand. There is no import screen. If a hospital agrees and its old system can export its list, MPG loads that file once with a script, and an Admin checks the prices before work starts.
- **Computers:** list of devices, their labels and when they last synced. An Admin can change the name and department of any of them. The computer itself follows at its next sync.
- **What’s next:** one page describing departments that can be added later.
- **Stop using and Use again:** a service or drug is never deleted, only stopped with its “active” field. It then no longer appears when adding to a bill, and old bills do not change. The app does not let an Admin stop a drug that still has stock. The server does not check this, because stock from another computer can arrive later. So a stopped drug with stock stays in the stock list, marked as stopped, and can still be counted, removed, sent out, or given if it is already on a bill.

### Hospital branding

Each hospital can make the app look like its own. An Admin sets the name, logo, address, phone, receipt message and one main colour in Settings, sees a preview, then saves. Saving needs no new version of the app.

- **Main colour:** picked from the tested set in `docs/DESIGN.md`, never typed. The record stores its code. An unknown code falls back to the standard colour. Warning, error and success colours never change.
- **Logo:** a PNG or JPG file. The app shrinks it on the computer to at most 400 pixels wide and 50 KB, then stores it in the hospital’s record. It reaches every computer through the normal sync, so it works offline, with no file to download. Papers print the hospital’s name, address and phone, not the logo. SVG files are refused, because they can carry code.
- **Without a logo:** screens show the hospital’s name.
- **Before the first login on a computer:** the login screen shows the name, logo and colour from the hospital’s brand files, described below.
- **After the first login:** the computer remembers that hospital’s name, logo and colour, and shows them on the login screen and while the app opens, also offline. They are in place before the first picture appears, so the standard colour never flashes first.
- **Change of hospital or lost local data:** the login screen uses the brand files again until the next login.
- **Always MPG Care Hub:** a small “MPG Care Hub” line on the login screen.

### Installed app for each hospital

Each hospital installs the app under its own name and icon, from its own address: `/h/palm-valley/` for a hospital with the code `palm-valley`. All hospitals use the same build and the same static hosting.

1. **Brand files:** each hospital has a public place in Supabase Storage, `brand/<code>/`. It holds the web app manifest, icons at 192 and 512 px, one maskable icon, and `brand.json` with the name, short name, colour code and logo. It holds nothing private. A server function writes these files each time an Admin saves the hospital’s profile, so a new hospital needs no new release.
2. **Manifest:** `id`, `start_url` and `scope` are the full address of `/h/<code>/`, because the file is served from another address. Icon addresses are full too. The page picks the manifest from its own address before anything else loads. The `id` never changes.
3. **Every page of the app sits under `/h/<code>/`.** The plain address `/` only asks for the hospital code and opens its address. It cannot be installed, so nobody installs an app without a hospital.
4. **Unknown code:** the app says that the address is not correct, and does not offer to install.
5. **One service worker** at `/sw.js` serves all hospitals. It saves the opened hospital’s brand files for offline use.
6. **Local data is separate:** the local database and the login are named with the hospital code, so two hospitals on one computer never mix. Clearing the browser’s data for the site clears both.
7. **The login must match the address.** The server refuses a login whose hospital differs from the code in the address.
8. **A changed icon or name** gets new file names. New computers show it at once. On computers that already have the app, Chrome waits for someone to accept it in the app’s menu, under Review app update. The logo inside the app changes at once.
9. **The web address is permanent.** A computer’s saved data belongs to the address. Moving to another domain after installation means installing again, and changes not yet sent would be lost. MPG’s own domain must be in place before the first real hospital installs the app.

### Setting up a new hospital

MPG creates each hospital with a script, and the hospital does the rest on the normal Settings pages. A local support person may help, but never needs a password or sees patient data. Setup needs the internet.

1. **MPG runs the script** with the hospital’s code, name, time zone, currency, payment methods, whether it has a pharmacy, and the first Admin’s name. It prints a username and a one-time password. There is no public sign-up. The code is part of the web address, so it is fixed from then on.
2. **The first Admin logs in,** sets their own password, and fills in Settings: hospital profile, staff, services, drugs and stock.
3. **Work can start** as soon as the profile and a few prices are in. The rest can be added any day.

**Departments.** Cashier, Patients, Reports and Settings are always on. Without a pharmacy, Pharmacy and Inventory are off, and only MPG can switch them on later. The department sets a computer’s name and the screen it opens first. What a person may do still depends only on their roles.

**Each other computer.** With internet, open the hospital’s address in Chrome, log in, choose what the computer is mainly for, and press **Install**. The choices are Cashier, Pharmacy, Store and Office, with a name such as “Cashier 1”. There is no code to type. Any staff login works, and an Admin can change the choice later.

### Entering services, drugs and stock by hand

Most hospitals start from paper, so typing is the normal way. The first hospital has its drug list on paper, and staff tick and type from it.

1. **Services:** one table with name, category and price. Enter moves to the next row.
2. **Drugs:** a ready list of common drugs, with strength and form. The person searches, ticks what the hospital has, and adds missing ones by name. Ticked drugs are copied into the hospital’s own list, where everything can be changed. The same drug ticked on two computers offline becomes one record.
3. **Prices, packs and stock:** the ticked drugs become rows with selling price, pack size, quantity in store, quantity in pharmacy and expiry. The batch number is optional for opening stock. Several expiry dates mean several rows.
4. **Each finished row is saved at once.** Closing the page loses nothing, and the page shows how many drugs still need a price or a count.
5. **A service or drug without a price** cannot be added to an ordinary bill, and the message says who can set it. For an emergency or admitted patient a drug is given out all the same, and goes on the bill as “Price needed” until an Admin sets the price there once (op `bill.set_price`). A drug without a count can be sold and given out, with the normal low-stock warning.
6. **Who may do it:** an Admin sets names and prices. A Storekeeper can also enter quantities and expiry dates.

**Source of the drug list:** the electronic WHO Model List of Essential Medicines, whose licence (CC BY 3.0 IGO) allows commercial use with credit. The app credits it on the About line in Settings, without the WHO logo and without suggesting that WHO supports the product. It is never used in advertising. Names are generic drug names, which are public property. A pharmacist must check the list before live use. Cameroon’s national list is not copied, because no licence for reusing it was found.

### Printed papers

Receipt, bill, refund or correction slip, final bill and closing summary. The first version has one size only, the one the first hospital’s printer uses. The size is a setting, so the others can be added later without changing the content. Each shows hospital details, patient name and number, date and time, staff name, and document number. Receipts also show total paid so far and balance. Reprints say **COPY**.

## Safety and continuity

Each part says when it is needed. The test version uses invented data only, so items marked “before live use” wait until then.

### Backups and restore

- **Before live use:** the database is on a Supabase plan with daily backups kept for 7 days. MPG also saves one encrypted copy a week outside Supabase. The Free plan has no automatic backups.
- **Before live use, then every three months:** MPG restores a backup into a separate project, checks that patients, bills, payments and stock match, and notes how long it took.
- **In the test version (Stage 2):** computers survive a restore. The hospital’s record holds a data version, which changes after every restore. Each computer keeps the ops it has sent for 14 days. When it sees a new data version, it sends again what the server no longer has, then downloads the data afresh. The op IDs prevent doubles. Number counters jump ahead after a restore, so no number is given out twice, and a computer the backup does not know registers again under its old number.

### Work not yet sent

- Ops leave the computer as soon as there is internet, so only work done since the last connection is at risk.
- The app asks the browser to keep its data permanently, and shows a clear warning when changes have waited more than 4 hours.
- If a computer dies before sending, that work is lost from the app. The printed receipts and paper forms are used to enter it again, with the real date and time.

### Paper form

When the power or every computer is down, staff write on a printed form and enter it later.

- An A4 form in English and French, printed blank from Cashier home and Pharmacy. It follows the order of the screens: patient, items with quantity and time given, payment with method and amount, staff name and signature.
- Entering it uses the normal screens for late items. A payment also has a **taken at** time, so daily reports show the right day. Cash closing still counts it when it is entered.

### Errors reported to MPG

- When something fails, the app saves an error code, the screen, the app version, the computer number, the hospital code and the time. It never includes names, phone numbers, amounts, typed text or the content of a record. Reports wait offline and go to a table called `app_errors`, which only MPG can read.
- **Before live use:** MPG gets an email when a new kind of error appears, when a hospital has sent nothing for 24 hours, and when a backup is missing.

### Lost access

- **Staff:** an Admin resets the password, and the person sets a new one at the next login. They keep any waiting changes on that computer.
- **The only Admin:** the app advises having two Admins. If the only one is locked out, MPG resets the password with a script, after calling the hospital on the number in its contract, not a number given by the caller. The reset shows in the activity log.

### Before the first real hospital

- [ ] MPG’s own web address is in place.
- [ ] Hosting and the database are on plans that allow business use, with backups and one tested restore.
- [ ] A Cameroonian lawyer has confirmed what Law No. 2024/017 on personal data requires. It applies since 23 June 2026, and published summaries say that hosting data abroad needs prior authorisation. Supabase would hold the data outside Cameroon.
- [ ] A contract covers who owns the data, who may see it, payment, pausing and how the hospital gets its data back.
- [ ] The hospital’s Windows version, printers and paper sizes are tested on site.
- [ ] A French-speaking hospital worker has checked the wording.
- [ ] Error emails work, and staff have practised with the paper form.

## Look, speed and quality

### Look

The design is locked: “Clear desk”, in white and teal (#0B6E6E). `docs/DESIGN.md` is the only source for colours, type, layout, components and wording. This spec only decides what the app does.

### Keyboard

A full bill can be made without a mouse. F2 opens New bill, F4 opens Take payment, Enter adds or confirms, and Escape goes back.

### How the app behaves

One action changes only the part of the screen it affects. Everything else stays still. Each rule has a test, and a stage that breaks one fails its review.

| Rule | How it is proved |
| --- | --- |
| **No page reloads.** Only signing out or pressing Update now may reload the app. | A full patient journey runs with one page load. |
| **Only the change moves.** Saving, or receiving a change from another computer, redraws only the affected rows and totals. | In a list of 50 rows, changing one redraws that row and the totals, and no other row. |
| **Local first.** A saved change shows at once from local data. No screen waits for the server, and nothing is fetched again after saving. | With the server answering after 10 seconds, a payment still shows within the limit. |
| **Only changes travel.** After the first download, sync asks only for what is newer than its last change number. | After one payment, the reply contains only the rows that payment changed. |
| **No refresh loops.** Receiving a change never sends one, and there is one sync running at a time. Signals that arrive together are answered by one request. | 100 signals in one second cause at most 2 requests. An idle hour with the live channel open causes at most 12. |
| **Nothing piles up.** Every listener and timer is removed when its screen closes, and lists never grow in memory. | After opening and closing each screen 50 times, the number of listeners and timers is unchanged. |
| **Never load a whole table.** Lists read one page of 50 by index, and searches return at most 20 results. | No query used by a screen, except a report, reads more than 200 rows. |
| **Never save twice.** The button locks on the first press, and the op’s ID protects the server. | A double click and a repeated send create one payment. |
| **Never lose typing.** Incoming changes never clear a field, move the cursor, close a dialog or jump the scroll. | Changes arrive while a form is half filled, and the form, cursor and scroll stay the same. |
| **Never move what someone is reaching for.** New rows on a live list appear without shifting the row being used. | The selected row stays in the same place when 10 new rows arrive. |
| **Loading never flashes.** Data already on the computer shows with no spinner. | Moving between screens already downloaded shows no loading state. |
| **One failure stays small.** An error in one part shows a message there, and the rest keeps working. | A forced error in one panel leaves the menu and the other panels usable. |

### Targets

All are measured on the built app with Chrome slowed down 4 times and the full sample hospital: 20,000 patients, 60,000 visits, 200,000 bill items, 80,000 payments and 2,000 products, all invented.

| Measure | Limit |
| --- | --- |
| A button or key shows a reaction | 100 milliseconds |
| Search results after the last key | 100 milliseconds |
| Saving a bill or payment, until the change shows, with or without internet | 200 milliseconds |
| Opening any screen from the menu, except reports | 300 milliseconds |
| Opening a daily report | 1 second |
| Longest freeze while 1,000 changes arrive from other computers | 100 milliseconds |
| Opening the installed app | 3 seconds |
| First download of the app | 300 KB of compressed JavaScript, with reports and Excel loaded only when opened |
| Memory added between the 20th and the 200th bill in one sitting | 30 MB |
| Normal bill, new patient to receipt | 60 seconds for a trained user |

Chrome 111 or newer is required. Older versions see a clear message instead of a broken screen.

### Not in the test version

QR receipts, the local server and the real connections to MTN and Orange. Automatic receipt PDFs and optional printer requests are included by the approved 29 December 2026 cashier correction above. A person’s first login on each computer needs the internet. After that, their PIN works offline.

### Room to grow

The test version is for one hospital in Cameroon. These choices are made now because they would be painful to add later, and they must not add any screen or question for staff:

1. **Modules** are switched on for each business. A module that is off has no menu entry, no route and no accepted ops. The test version has all of them on.
2. **Country, currency, time zone and payment methods** are set by MPG’s script, and Settings only shows them. So is whether the hospital has a pharmacy, which switches Pharmacy and Inventory on or off.
3. **One place for bill amounts.** Every total goes through one calculation, so tax or a legal discount can be added there later.
4. **No code tests for a country, currency or business by name.** Phone numbers and addresses are not forced into a Cameroon format.

**Later list, not to be built:** a Nurse role, a label that shows when the last scan worked, a true connected or disconnected label for scanners set to a serial or non-keyboard USB mode that Chrome can open after someone allows it, filling in a delivery from a photo of a printed or handwritten receipt with a person confirming before it saves, Inventory as a separate product, a pharmacy-only or dentist version, tax, discounts required by law, receipts approved by a tax office, card and other mobile payments, more languages, switching modules from the app, and businesses outside Cameroon.

**Two ideas for the later list from Malcom, December 25, 2026.** They wait for what the hospital says about scanners, and about phones or computers for nurses and doctors.

1. **A phone linked to a pharmacy computer as its scanner.** For stock, the camera is in the next build, see Scanning with a camera. This idea is only for the pharmacy’s own computer.
2. **Doctors and nurses send items to the bill.** They pick drugs and services for a patient, with no diagnosis or notes. The list waits for the cashier to check before it goes on the bill, and the waiting never holds up care. It could use the Nurse role on the later list, and a Doctor role added the same way.

### To confirm with the hospital, do not build yet

These are not decided and belong to no stage. Each one notes the usual way in other systems, as a starting point for the talk with the hospital.

1. **Cash handover:** the first form is decided, see Cash handover under Cashier. To ask: who receives the money, the accountant or the treasurer, how often, for one cashier or several together, and do they sign for it today?
2. **Writing off a debt:** today a debt stays until it is paid. The usual way is that someone other than the person who takes the money approves it, as in the rules of the [US Indian Health Service](https://www.ihs.gov/ihm/pc/part-5/chapter-1-third-party-revenue-accounts-management-and-internal-controls) and [Duke University](https://finance.duke.edu/accounting/gap/m200-035/). For us: only an Admin who did not take payments on that bill, with a reason, as its own entry that never counts as a payment. Reports show it apart, and the debt stays on record. To ask: who may decide this, and for which reasons?

**Mobile money connections, to ask before they are built.** Does the hospital have a merchant account at MTN and at Orange, in its own name? Who pays the fee of each payment? From MTN: production access to the Collections API for Cameroon, which needs its own forms and company papers. Its public guide says that a patient has 5 minutes to approve, that the state can be asked at any time, and names no way to call a request back. From Orange Cameroon: written confirmation that a merchant can send a request to a customer’s phone, with its documents, time limit and test access. Orange’s public page describes only a payment page on the web. Code from others shows the request to a phone, but Orange does not publish it.

### After the first trial, do not build yet

These were moved out of the first version on December 24, 2026. They come first after the trial.

1. **Setup guide for new hospitals:** a private link from MPG that works once and ends after 7 days, then six saved steps: first Admin, profile, departments and number of computers, staff, services with drugs and stock, computers. A checklist shows each computer as Waiting, Installed or Ready, and MPG sees the progress without any patient data.
2. **Extra paper sizes:** 58 mm, 80 mm and A4, apart from the one already built.
3. **When a hospital stops paying:** a notice to Admins for 30 days, then a pause. A pause turns off new ordinary bills, walk-in sales and deliveries. Open visits can be finished, Emergency still works, and viewing, printing and export always work. The pause is in the app only, and the server still accepts what already happened.
4. **The hospital’s logo on papers,** in black and white, with a setting to turn it off.
5. **Excel import screens** for services, products and opening stock: a template to download, then every row shown with its errors before anything is saved.
6. **Joining two records of the same patient:** an Admin joins two patient records made by mistake, with their visits, payments and debts. Until then, the warning about similar names helps to prevent it.
