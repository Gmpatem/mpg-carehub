# The Cashier workspace from the approved designs

Pages: Cashier, Patients, Admitted, Close shift. Nothing else gets a new page layout now. Pharmacy, Stock, Reports and Settings come later; they only get the new letters, colours, menu and header, because these are shared.

The pictures in docs/design/approved-cashier are the target. Build an exact copy: same places, same sizes, same words, same order. Do not improve, simplify or add. File names start with "MPG-CareHub-" and the area; below only the last part is written, for example Operational-States in Part D means MPG-CareHub-Admitted-Operational-States.png. Read its README first, then docs/ARCHITECTURE.md and docs/SPEC.md. Where docs/DESIGN.md says something else about these four pages, the pictures and this text win. Do not edit DESIGN.md.

This is a new face on the same work. Payments, permissions, stock, sync, printing and room charges stay as they are. This task needs no database change and no new op. If you think it needs one, do not make it: write it in the report.

## How to work

- Do the numbers in order. Commit and push after each one. Go on by yourself.
- For each number open the picture beside the app at 1600 x 900 and compare. Save your own screenshot in docs/review/cashier-look with the name of the picture. Correct what differs, then go on. Write what still differs, and why, in docs/build-progress.md.
- Done means: you did it on the screen in "pnpm try" as the cashier, it looks like the picture, and a test proves it works.
- Keep the calculation and saving code that exists (BillView, TakePaymentDialog, AdmitView, DischargeView, ChangeBedDialog, PatientNewView, CloseDayPage). Take the look off, put it into hooks and rules, and use it from the new parts. Do not write a payment, draft or room calculation twice.
- When a new part works, remove the old page it replaces. No dead code, no second version of the same thing.
- BillView has about 3,000 lines. The new workspace must not become one file like that. One file for each panel and each pop-up.
- No new package. English and French for every text. All text sizes, colours and lengths in tokens.css.
- A test that looks for a button that moved may get the new place. What it proves stays. Never skip, weaken or delete one. List each changed test.
- The first download stays under 300 KB. Pop-ups load when first opened, and are ready offline.

## What the pictures do not say. These rules decide.

1. **Time** is always 24 hours, "10:42", in both languages. The pictures mix 10:42 AM and 10:42.
2. **Examples are not defaults.** In New patient nothing is chosen under Sex and Age is empty. Cash received starts empty.
3. **Nothing saves money by accident.** Take payment works only when Cash received is filled and is not less than the amount. "Use exact amount" fills it. One held or doubled Enter never saves twice, and never also presses "Next bill".
4. **The payment is the amount due, not the cash received.** 12,000 given for 10,000 saves 10,000. The change is only shown.
5. **Walk-in sale:** paid in full only. No Partial payment and no Pay later. It is saved together with its payment, as today. Until then it is an unfinished bill.
6. **A sent mobile money request cannot be called back.** The button of the picture "Cancel request" is called "Stop waiting" and does what it does today. If the patient pays later, it is still saved. The warnings of today for a second request and for cash while a request waits stay.
7. **A browser does not tell the app if the paper came out.** So the app never says "Receipt was not printed" as a fact. After each payment the panel shows "Print receipt again" and "Receipt print can be retried without paying again." The picture "printer needs attention" is used only when the app itself could not open the print window.
8. **A used bed is a warning, not a stop.** Beside "Choose another bed" stands "Use this bed anyway". Another computer can be offline, and care does not wait.
9. **Emergency:** the cashier can save it with no name and no items. When a drug is added, the notice of today stays: the pharmacy records drugs for emergencies.
10. **Rooms** are the rooms of the hospital, in its order, with its own names. As many room tabs as fit in one line, the rest in a last tab "More rooms".
11. **Nights or days**, as the hospital has chosen.
12. **Payment methods** are the ones the hospital has switched on. If requests to the phone are off, MTN MoMo and Orange Money show the field Transaction reference at once.
13. **Rights** stay. A button that a person may not use is not shown. Accountant, Treasurer, Director and Viewer who open a bill from a report see only the middle part, wide, read only, with a way back. The pharmacist's Admitted list keeps its columns (Drugs to give, no money) and opens Dispense.
14. **More than the picture shows.** The labels Emergency, Walk-in, Price needed, Waiting, Not saved, Late, Returned, Cancelled, Waiting for the phone stay, in the style of the status labels. The TEST notice for test payments stays.
15. **Small letters:** the smallest text is 12 px, also where a picture has 11.

# PART A. SHARED PARTS

## 1. Letters and colours

Typeface Inter. Copy inter-latin-400-700.woff2 to public/fonts, with its licence, change the one @font-face (weight 400 700) and --font. Remove the Public Sans file and package. Numbers stay equally wide.

| What | Size, weight |
| --- | --- |
| Page title, name of the patient | 24, 700 |
| Title of a pop-up | 20, 700 |
| Title of a panel ("Billing queue") | 18, 700 |
| Name in a list, buttons | 14, 600 |
| Table text, field labels (600) | 13, 400 |
| Table headings (600), small grey text | 12, 400 |
| Amount due | 40, 700 |
| Cash received, Change to give | 28, 700 |

Colours, measured in the pictures for teal:

| Token | Value | Where |
| --- | --- | --- |
| ink | #172b32 | text |
| ink-quiet | #586c72 | grey text (the picture is a little lighter, this one stays readable on tinted areas) |
| line | #e9efef | edges of cards, panels, buttons |
| line-soft | #f1f5f5 | lines between rows, background of table headings |
| edge of a field to type in | #c9d5d6, in use: main | a little darker than the picture, for old screens |
| ok | #e6f2e8 with #2f5f43 | Paid, Admitted, Received, Open, Closed |
| ok, large area | #eaf4eb, edge #e2efe3, number #235f40 | Change to give, Payment saved |
| warn | #fdf0d9 with #825014 | Part-paid, Awaiting handover, TEST DATA |
| warn, large area | #fff4df, edge #f8eacd | short of cash, warnings |
| debt area | #fcf8ed, edge #f5edda, number #825014 | Total outstanding |
| unpaid | #f4ece6 with #96522f | Unpaid |
| bad | #f9eeeb, edge #f2e1dd, text #a5483e | errors |
| danger | #a5483e | Confirm refund, Cancel item, Undo discharge |
| info label | #e7eef5 with #456479 | Discharged |
| button that cannot be pressed | #e1e8e7 with #829390 | |

The teal areas follow the hospital's own colour, so make them from --main, for example color-mix(in srgb, var(--main) 8%, white): Amount due (#edf6f4), chosen row and chosen method (#e9f4f2, edge about 15%). Try all six hospital colours. Corners: 12 px for the large card and pop-ups, 8 for buttons, fields and areas, 5 for labels. No shadows except under pop-ups. Extend scripts/check-design.mjs with the new pairs; do not lower a limit.

## 2. Menu and header, for every page

As in every picture: hospital mark and name, menu entries 45 high with an icon, the chosen one white with a small bar in the main colour at its left, the number of waiting bills. At the bottom: dot, Online, Last sync, then initials, name, "Cashier · Cashier 1" (role and computer), Sign out with an icon. Office menus with many groups keep their smaller height. The connection line keeps all states of today: waiting changes, No internet, Log in again.
Header 64 high: title, TEST DATA, buttons at the right, bell 40 x 40 with a dot when something is new. The bell opens a small box under it, 380 wide and at most 480 high, scrolling inside, not a full-height panel. The lines themselves stay.
On Cashier the header has Print blank forms, Emergency, New bill F2.

## 3. The large card, panels, pop-ups

Build in src/components/shared, with all states in the gallery:
- **Workspace:** one white card, 18 px from the edges, with panels side by side, divided by one thin line. Each panel has a head, a body that scrolls alone, and a foot that is always visible.
- **Pop-up:** white, 12 px corners, title 20, one grey line under it, cross at the top right, foot with the buttons at the right. Sizes from the pictures: 1124 x 672 (New bill, Emergency), 1084 x 698 (Discharge), 964 x 626 (Admit), 660 to 720 wide (the others). Never larger than the window minus 24 px.
- **Tone area** (Amount due, Change, warnings), **Segment** (Find, New patient, Walk-in), **Method tiles**, **Status label**, **Row list**, **Steps**, **Fold** (Payment history), **Pager**.

Pop-up behaviour: a click outside does nothing. Escape and the cross close it and keep what was typed, for this person on this computer. Focus stays inside and goes back to the button that opened it. A scan goes only to the pop-up on top. The page behind stays as it was and goes on updating. After Sign out and PIN the same person finds the work again, another person never sees it.

## 4. Addresses

Every address of today still opens the same work, also from the bell, reports, Live and Pharmacy.

| Address | Opens |
| --- | --- |
| cashier | the workspace |
| cashier/bill/:id | the workspace with this bill chosen, also an old or paid one that is not in the list |
| cashier/new, and patients/new?mode=bill | New bill over the workspace |
| cashier/emergency | Emergency bill |
| cashier/bill/:id/admit, /discharge | the pop-up over this bill |
| patients/new | New patient over Patients |
| patients/:id | Patients with this record open |
| admitted/:visitId | Admitted with this record open |

Back closes a pop-up or a record. Coming back from a bill to Patients or Admitted, the search, filter, chosen row and scroll place are as before.
Areas must not import each other. Move AdmittedPage and its parts into src/features/cashier (route and rights stay). Shared forms go to src/components/shared and get their values and words as props.

# PART B. CASHIER

## 5. The workspace
Picture: Cashier-Workspace-V7. Widths at 1600: queue 350, bill 588, payment 402.

**Billing queue.** Search, tabs "To pay" with its number and "Recent", order (Most recent first, Oldest first), rows, "6 of 18 bills" with two arrows. The number of rows follows the height, so the list does not scroll. The page opens on To pay. To pay holds the same bills as today. Recent holds every bill with activity today, paid or not; the time is the last activity. The number counts all, not only the loaded ones. If a new bill arrives, the chosen bill and the page of the list do not move.
**Search:** while something is typed, the queue shows Bills, Patients, Receipts instead of the tabs (Bill-Interactions, "Find older bills"). It finds bills of any age. Choosing a bill or receipt opens it at once. Choosing a patient opens the open bill, or New bill with this patient. Escape clears it.
**Unfinished bills** stand at the top of To pay with the label "Not finished". Pressing one opens it in New bill.

**Bill details.** Print bill; three dots; name, status; number, sex, age, Outpatient; bill number; Patient details. "Add service or scan" adds to this bill; new rows have minus, plus and a cross until they are saved. They are saved with payment, Pay later, Print bill, or when another bill is opened, and stay as a draft if the app closes. A saved row shows a small three-dot button when the pointer or the keyboard is on it, and always on a touch screen: Cancel item, Set price, Take off bill, whatever is possible today. Bill total and Already paid. Payment history and Earlier visits open in place. The foot shows Older debt only if there is one; "View debt" opens the oldest unpaid bill.
Three dots of the bill: Admit, Add patient details, Payment taken earlier, and for discharged patients Undo discharge. Nothing that exists today may get lost: go through BillView button by button and write the list with the new place of each one in build-progress.md.

**Scanning:** with the cursor in "Add service or scan" the item goes on this bill. Anywhere else on the page the app asks "Start walk-in sale" (Bill-Interactions).

## 6. Receive payment
Pictures: Workspace-V7, Payment-Flow, Payment-Saved, and Cash is short and Mobile payment unavailable in Operational-States. All in the right panel, no payment pop-up any more.
- F4 puts the cursor into Cash received. Enter saves and prints.
- Partial payment opens Amount to pay now, with Remaining balance after payment. Return to full payment closes it.
- Too little cash: Still short, button off.
- Mobile money: phone that pays, Send request, "Already paid? Record reference". The reference stays optional. Waiting: Check status, Stop waiting, Back to queue. Without internet: No active payment request, reference field, Switch to cash.
- The receipt for mobile money is offered only after the provider confirmed or the cashier recorded it by hand.
- After saving, the panel shows Payment saved, receipt number, Change to give, Print receipt again, Next bill with the name of the next bill in To pay, Back to queue. If something is left to pay: "Take the rest". If the person is also a pharmacist and drugs wait: "Dispense now". The change stays visible until the cashier goes on.
- If the bill changes on another computer while an amount is typed: show the new balance, keep what was typed, and switch the button off until the cashier presses "Use new balance".
- Pay later leaves the bill in To pay and opens the next one.
- An emergency bill keeps the reminder to check that all services are on it.
- A paid bill shows its payments; a bill with a missing price says so and blocks payment, as today.

## 7. New bill and Emergency
Pictures: New-Bill, Emergency-Bill, Bill-Interactions, and Find patient, Possible duplicate and Unfinished bill in Operational-States.
- New bill starts with Find at the left (Find, New patient, Walk-in). After choosing, the left side shows the patient card with older balance and Change patient. The right side is there from the start, but items need a patient or Walk-in.
- If the patient already has an open bill, it is used and its saved rows are shown first, grey. Never a second open bill, as today.
- F2 with an unfinished bill shows Unfinished bill: Continue bill, Start another bill. The first one is kept.
- Quick add: up to 5 services this hospital used most in the last 30 days (Emergency: 4 items). Work it out once a day from an indexed read of at most the last 500 bill lines and keep it in local settings. A new hospital: the first 5 services with a price.
- Take payment F4 saves, closes, chooses the bill and puts the cursor into Cash received. Pay later saves and closes. Discard draft asks once.
- Emergency: Unknown, Find patient, New. Items given: Now, or date and time. "Save emergency · pay later" works with no name and no items. "Add patient details" later uses Identify patient.
- Insufficient stock (Exception-Dialogs) appears as today, with Add anyway.

## 8. The small pop-ups
Picture: Exception-Dialogs, and Payment taken earlier in Bill-Interactions. Refund, Correct payment, Cancel item, Set missing price, Insufficient stock, Identify patient. The same checks, limits and reasons as today, only the new look. Refund and correction still print their slip.

# PART C. PATIENTS

## 9. The list
Picture: Patients-Workspace-V1. Rows 51 high. Balance in amber when something is owed, 0 in grey. 50 patients load first, "Show more" at the end of the list brings the next 50; the foot says how many are loaded. No match: Register with the typed name (Operational-States). Enter opens the only match.

## 10. The record
Pictures: Patient-Record, Payment-History, Billing-Flow. One press opens it at the right, the list becomes narrow (558 wide). Total outstanding, tabs Visits and Payments. The foot has Open bill if there is an open bill, otherwise New bill, with this patient already chosen. Each visit row opens its bill in Cashier.
The states are in Patients-Record-States: newly registered (0 in green, No visits yet, New bill), admitted (label with room and bed, Total outstanding, the current visit), unknown patient (Identity not confirmed, Edit details, the line about Identify patient, Open bill), and records that arrive from another computer ("2 new patients. Show"; the list does not move until Show is pressed).

## 11. New and Edit
Pictures: New-Patient, Duplicate-Patient, Edit-Patient, Operational-States. After saving, the pop-up closes and the new record is open, with its number large enough to copy into the hospital book. A possible duplicate appears inside the same pop-up. A shared phone number is only a remark. No numbers left: Registration blocked, everything typed stays. Changed on another computer: as in the picture, own typing is never overwritten.
Cancel throws the draft away, as today. The cross and Escape keep it.

# PART D. ADMITTED

## 12. The list and the record
Pictures: Admitted-Workspace-V1, Inpatient-Record, Day-by-Day, Discharged-Today. Search and room tabs in one line. "3,000 credit" in green for money left from a deposit. The record shows room, since when, price, Current balance, Charges to date, Deposits paid, Bill items and Day by day, and Open bill, Discharge, Receive deposit. Discharged today: Final bill, Print final bill, Undo discharge.

## 13. Admit, change bed, deposit
Pictures: Admission-Patient-Selection, Admit-Patient, Change-Bed, Receive-Deposit, Timing-and-Balance-States, Bed already in use and Room has no price in Operational-States.
- Admit patient starts with the search. Only patients with an open bill can go on. Otherwise "Open Patients". From a bill, Admit starts at room and bed.
- Admit & take deposit opens Cashier with this bill and the panel Receive deposit. Deposit amount starts with the balance, selected, so typing replaces it. A deposit may be higher than the balance; then Deposit credit after payment is shown. "Return to admitted list" goes back to the same record.
- Change bed has the three times of today and shows the difference before saving.

## 14. Discharge
Pictures: Discharge-Patient, Undo-Discharge, Timing-and-Balance-States, Operational-States. A pop-up, no second question after it, because it already shows everything. Drugs that were not given: each one with its own Take off bill. Without internet: the warning of today. A patient can leave with a balance. Money left is shown as To give back; the refund is a separate step, never automatic.

# PART E. CLOSE SHIFT

## 15. The page
Pictures: Close-Shift-Workspace-V1, Cash-Discrepancy, Awaiting-Handover, Handover-Initiated, Handover-Received, Operational-States, Handover-Flow.
- Left Collections by payment method, right Count cash, below Recent closings with the last closings of this person on any computer, newest first, with the arrows of the queue.
- The figures come from the calculation of today. Net is received minus refunds.
- Actual cash counted starts empty. The button is off until it is filled; 0 is possible. The difference shows while typing: Cash matches, Cash shortage, Cash surplus (warn colour).
- "Cash handover to Treasurer" is the receiver chosen in Settings: Accountant, Treasurer, or both ("Accountant or Treasurer").
- One button closes, saves, prints and starts the handover. After it: the pop-up Shift closed, then the page Awaiting handover. When the receiver confirms, the page changes by itself.
- The moment a new payment is taken, the page shows the new open shift. The closed one stays in Recent closings.
- The button and text change as in Operational-States: only mobile money, nothing to close, another computer has payments, unfinished bills or waiting requests, saved without internet. If handover is switched off in Settings: Close shift & print, without steps.
- The pharmacist's Close shift stays as it is and moves to its own file. A person who is both sees the two one below the other.

## 16. Shift record and the receiver
Pictures: Shift-Record, Receiver-Interaction, Print-Records.
- A press on a closing opens Shift record. For a difference also the reason and remark, and the cashier's note.
- **One addition that is not in the picture, asked for by the owner:** in Shift record, under Handover receipt, a fold "Payments in this shift" with time, receipt, patient, method and amount, refunds and corrections with their reason; and beside Print shift record a button "Excel" with the sheets Summary and Payments. Use exportReportToExcel. It works without internet. The cashier gets only own shifts.
- Receive cash is the pop-up in To receive for Accountant and Treasurer. The page To receive itself does not change. Nobody receives own cash. A difference needs a reason.
- Paper: the two slips as in Print-Records, in the paper width of today, black only.

# PART F. SMALL SCREENS, SPEED, END

## 17. Other window sizes
The pictures are 1600 x 900. Many hospital computers are 1366 x 768, where the browser leaves about 1366 x 650.
- 1200 to 1599 wide: the three panels share the space 27, 43, 30 percent. At least 290 for the queue and 320 for payment.
- 900 to 1199: the menu becomes a strip of 72 with icon and small word. Three panels down to 1100, below that the payment panel takes the place of the queue when a bill is chosen, with "Back to queue".
- Below 760 high: smaller heads (52), areas (64) and rows, so that amount, method, cash, change and the main button are all visible at 1366 x 650 without scrolling.
- Below 900 (phone, tablet standing): one panel at a time, list then bill then payment. Pop-ups fill the screen. Buttons at least 44 high.
- Never a sideways scrollbar, never a covered button. Test 1600 x 900, 1366 x 650, 1280 x 720, 1024 x 700 and 390 x 844, English and French, with a long name, a bill with 40 rows and an amount of 12,345,678.

## 18. Speed
On the large sample hospital, with the slowed processor of the present tests: choosing a bill and opening a pop-up under 100 ms after its first load, typing in Cash received without delay, search as today. Choosing a bill reads this bill only. The queue reads only the rows it shows and the numbers. No new timer, no new request to the server. Measure before and after.

## 19. Walk through as a new cashier
With "pnpm try --new", without the mouse where possible:
1. F2, new patient, two services, F4, cash 10,000, Enter, Next bill.
2. Part payment in cash, the rest by MTN with the test phone.
3. Emergency without a name, later identified, then paid.
4. Walk-in by barcode, exact amount.
5. A patient with older debt: pay the old bill.
6. Refund, correction, cancelled item.
7. Admit with deposit, change bed, discharge with credit, undo, discharge again.
8. New bill half done, Sign out, another person works, the first one comes back and continues.
9. The same without internet, then online: nothing lost, nothing double.
10. Close shift with a difference, received by the accountant, Excel opened.
Check at the end that the sums in Reports, Close shift and the bills are equal.
Run all tests and report by name what fails.

## Report
In a few lines: each number done or not done; what differs from a picture and why; changed old tests; size of the first download; speed before and after; what you could not try.
