STAGE 7: REPORTS, AND THE LARGER TEST HOSPITAL
Branch stage-7-reports, made from stage-6-admission. For Excel, use write-excel-file, which is already there, and load it only when Export is pressed.
Read docs/prompts/README.md first. Its rules hold here.

READ
In the spec: Calculated values, Reports, Close the day, Roles and access. In the design: "Reading the reports" in section 7, and sections 4, 8 and 9. Then every picture in docs/design/step-7. The Money report is in the picture called 02-DailyReport.

BUILD, IN THIS ORDER, with a commit after each step

1. The figures, as functions in src/rules with unit tests. Screens only show them.
- Which day a thing counts on, in the time zone of the hospital: a payment, deposit and correction on taken_at, a refund when it was given back, a bill item on given_at or else when it was typed, a room charge on the day of leaving. A cancelled item does not count. A line with a minus counts on the day of the item it takes back.
- Billed is the sum of the items. Received is payments, deposits and corrections. Refunds stand apart. "Received less refunds" is the difference. A month is always the sum of its days, made by the same function.
- Received by cashier: a payment counts for the person who took it. A correction counts for the person who took the first payment.
- Debts: each visit with a balance above zero, with the room so far for admitted patients. The age is counted from the oldest unpaid visit. A visit with a credit does not lower the debt of another visit.
- Not closed yet: the same rule for which closing a row belongs to as Close the day. Never write that rule twice.
- Stock value: quantity times the cost as typed, divided by the size of its unit, added up first and rounded once at the end. A batch without a cost is not in the value and is counted under "Without a known cost".
- Read by index over the chosen days. Never load all payments or all items.

2. Reports, the frame
- One address for each report, such as /h/<code>/reports/money, loaded only when opened. Only for a Viewer and an Admin. A Viewer sees Reports and nothing else.
- On a phone, as in the table of widths in the design.
- "The numbers are from 10:42" when offline.

3. Overview, as in picture 01. Every figure and row opens the report behind it, with the filter set.
4. Money, for a day and for a month, as in pictures 02 and 03.
5. Debts, as in pictures 04 and 05.
6. Closings, as in pictures 06 and 07, with Print again as COPY. Show the line for corrections of earlier closings when there is one.
7. Stock report, as in picture 08.

8. Activity log, as in picture 09
- It needs the internet. As a new migration: a column on ops with the ids of all records an op touched, with an index, filled by push_ops and once for the older ops, and one read function with date, person, record and pages of 50. It gives answers only to people with ops.read, and only for their own hospital.
- The day and time of an op are the time it was made on the computer (device_time), not the time it arrived.
- "About" is searched in the local data first. For a patient, show also what was done on their visits. For a receipt, show the payment and what changed it.
- Each op is shown as a sentence, from one list of texts in both languages. Never show passwords, codes of the program or raw content.

9. Issues, as in picture 10
- The op issue.resolve, for an Admin: checked, or open again. For every kind of issue, a sentence for what happened and one for what to do, also for payment_changed_twice: "Two computers changed the same payment. A Cashier compares the bill with the receipts and corrects it."

10. Export to Excel for every report except the activity log and issues: what is on the screen, with real numbers and dates, and the name of the hospital and the days at the top.

11. The filled test hospital, with six weeks of work
- Make the small one from Stage 5 larger. "pnpm try --new" now makes a hospital that looks as if it has worked for six weeks up to today: about 150 patients, 400 visits, 60 drugs with batches in both places, deliveries, send-outs, dispensing, payments with all three methods, some debts, one emergency, four admitted patients, daily closings, two with a small difference, some low, expiring and expired stock, and two issues. All names are invented and look like names from Cameroon.
- Make it by sending the normal ops, with their times in the past, so every total, stock level and report is true. Add a script only for what an op cannot do. It is for the test hospital only and refuses to run on any other.
- It has one login for each role. "pnpm try" without --new keeps the hospital that is there.

DO NOT BUILD YET
Charts, reports sent by mail, profit, salaries, printing of reports other than a closing, or anything on the later list.

DONE WHEN, each proven by a test
Figures
- For the filled test hospital, every figure of Overview, Money, Debts, Closings and Stock equals the same figure counted by a separate, simple SQL query on the server.
- A month equals the sum of its days, also over the end of the month in the time zone of Cameroon.
- A late item and a payment taken earlier on paper change the day they happened. A correction changes the day of the first payment. The old closing does not change.
Permissions
- A Cashier, Pharmacist and Storekeeper cannot open a report by its address and cannot read the activity log from the server. A Viewer cannot resolve an issue or change anything, by calling the server directly. One hospital never sees the log of another.
Main path, one browser test
- Through the whole app with the roles in turn: receive stock, send to the pharmacy, new patient, bill, payment, dispense, admit, deposit, discharge, close the day, and then the Money report and the closing show it.

TRY IT
Put these steps in docs/build-progress.md, corrected if anything differs:
1. Open Docker Desktop and wait until it is running.
2. In the project folder, run: pnpm try --new
   This makes a new, filled test hospital. What you typed in the old one is gone.
3. Open http://localhost:4173/h/palm-valley/ in Chrome and log in as admin.
4. Reports: look at Overview, press a figure, and go through the reports.
5. Lock, log in as the cashier, make a bill and take the payment.
6. Lock, unlock as admin: the payment is in Money, for today.
