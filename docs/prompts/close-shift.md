# Close shift, the shift report and who receives it

Start only when the 32 numbers of docs/prompts/fixes-and-pharmacy.md are finished and pushed. This builds on its number 19. Read Close shift, The shift report, Cash handover and Close shift for the pharmacist in docs/SPEC.md. Where docs/DESIGN.md or number 19 says something else, this file wins. Use the existing components and look.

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

- New role treasurer, "Treasurer" / "Trésorier", with exactly the rights of the Accountant. Keep one shared list of rights for both. Find every place that names the roles, as in number 19.
- Settings, Hospital, under Cash handover: "Who receives the cash and the reports?" with Accountant, Treasurer or Both. It is Both at first. Under it, a warn notice when no active person has the chosen role: "No active person has this role. An Admin can confirm the cash." The choice is hidden while Cash handover is off.
- The choice decides who sees the page of number 6, its count in the menu and the button Receive cash. An Admin always sees them. The server accepts cash.receive from an Accountant, a Treasurer or an Admin whatever the choice is, so that work saved offline before a change is not lost. All other checks of number 19 stay.
- Texts name the chosen receiver: "the accountant", "the treasurer" or "the accountant or treasurer".

## 6. The page of the receiver

- Reports gets the section "To receive" / "À recevoir". For a person who receives, Reports opens on it, and the menu shows the number of shifts that wait. Move "Cash to receive" from Closings to this section, so that it is in one place. Closings keeps the full list with its state.
- First part, "Waiting for the cash": cashier, period, cash counted, Receive cash. A press on the row opens the shift report. New rows appear by themselves without moving the row in use.
- Second part, "Day reports": the last 14 finished hospital days, newest first, with received for each method, the total, and the number of people with money not closed from that day. A press opens Reports, Money, for that day. Nothing is stored or sent, and it works from the synced data on that computer. Use the calculation that Reports, Money already has, so the numbers are always equal.
- When a computer in use on that day has not synced since the day ended, say it: "May be incomplete: Cashier 2 last synced 14:10."
- Help line: "Each payment counts on its own date, so a night shift shows on two days. A day can still change when something is typed late." French: "Chaque paiement compte à sa propre date. Un service de nuit apparaît donc sur deux jours. Une journée peut encore changer si une saisie est tardive."
- When Cash handover is off, the first part is hidden, and Accountant, Treasurer and Admin see the Day reports.

## 7. Close shift for the pharmacist

This number stands alone. Build it in its own commits, after the numbers before it.

- The menu item Close shift also shows for the Pharmacist, with only the pharmacy part: period, then each product with the quantity given out, taken back and removed from the pharmacy by this person on this computer since their last pharmacy shift. Removed shows its reason. No prices and no money.
- In French, "Clôturer la caisse" speaks of cash. So for a person who is only Pharmacist, the menu item, title and button say "Terminer mon service". English stays "Close shift".
- "Note for the next pharmacist (optional)", at most 500 characters, then the button Close shift. A summary can be printed.
- New synced table pharmacy_shifts: pharmacist, device, from, closed at, note. Rows are never changed or deleted. New op pharmacy.close_shift, for the Pharmacist only and for their own shift. It changes no stock.
- The last note shows on the Pharmacy page for the next pharmacist, with name and time, for 24 hours or until they close it on that computer.
- The receiver sees it in To receive as a third part, "Pharmacy shifts", for reading only. Nobody confirms it.
- A person who is Cashier and Pharmacist sees both parts on one page, with one button that saves both in one step.
- With nothing given out, taken back or removed, the pharmacy part says "Nothing to close".

## 8. Sample hospital

Add treasurer1, one closing of a night shift (payments from 19:00 to 06:30, closed at 07:00) that still waits, one received with a remark, and one pharmacy shift with a note.

## 9. Tests, with a fixed clock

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
- Change old tests only where they look for old words or the moved list.

## At the end

Run pnpm check, pnpm test:db and pnpm test:e2e once in full, then only what failed. Commit and push after each number. Open a pull request from close-shift into fixes-before-trial, and do not merge it. Never commit secrets or real patient data. Report in a few lines: each number done or not, the test results, and anything you decided yourself.
