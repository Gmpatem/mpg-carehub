STAGE 6: ADMISSION
Branch stage-6-admission, made from stage-5-pharmacy-stock.
Read docs/prompts/README.md first. Its rules hold here.

READ
In the spec: Calculated values, List of ops, Special cases, and Patients under Screens. In the design: sections 7, 8, 9 and 10. Then every picture in docs/design/step-6.

BUILD, IN THIS ORDER, with a commit after each step

1. The rule for room charges, in src/rules and as one database function with the same result.
- Input: admission time, leaving time or now, the bed stays, the rule (per_night or per_day) and the time zone of the hospital. Output: for each bed stay, how many nights or days at which price.
- Nights are the hospital days between admission and leaving, plus one when the rule is per_day, and at least one. A night costs the price of the bed at midnight. The charge for the day of leaving, with per_day, and the one charge of a stay without a midnight, cost the price of the last bed.
- A bed stay that starts and ends at the same moment was replaced. It never counts.
- One shared file of examples is run against both, so they can never differ. It has at least: same day, one night, three nights, both rules, a move between midnights, two moves on one day, a replaced bed, a time just before and just after midnight in Cameroon, and a month end.

2. The ops, as new migrations, each with one database function, its Zod file and its local change. Never change a migration of an earlier stage.
- visit.admit copies the room charge rule of the hospital to the visit and opens the first bed stay with the price copied from the room service. The time can be earlier than now, never later.
- visit.change_bed ends the present bed stay and opens the next. At exactly the start of the present bed, it replaces it.
- visit.discharge sets the leaving time, ends the bed stay and writes one bill item of kind room for each bed stay that has a charge. The quantity is the nights or days, the unit name is night or day, and given_at is the leaving time. The ids are UUIDs version 5 made from the op id and the bed stay, so the computer and the server write the same rows. The server counts again, and its result wins.
- visit.undo_discharge, new on both sides with a permission for the Cashier: needs a reason, cancels these room items, opens the last bed again, and is refused if the patient was admitted again on another visit.
- Admitting someone who is already admitted, or discharging someone who already left, is refused with a clear message, because another computer did it first.
- Payments taken while the patient is admitted have the kind deposit. They never make an overpaid issue.
- An admitted patient's visit stays the open visit on every later day, until discharge.

3. Totals
- The room so far is added by the rule in src/rules when a screen shows an admitted visit: bill, Admitted list, patient page, patient list, Cashier home, Pharmacy. It is never stored, and it changes by itself when a new hospital day starts while the page is open.

4. Admit, as in picture 01
- The Admit button on the bill. It saves the unsaved items first. The rooms are the active services of the category room. A room without a price cannot be chosen, and says who can set it.
- Beds in use are a warning only. "Admit" and "Admit and take a deposit".

5. The Admitted list, as in pictures 02 and 11
- With money for the Cashier. For a Pharmacist, "Drugs to give" instead, and a row opens Dispense. Someone with both roles gets the cashier's list, with a Drugs to give column.
- Filters for each room, and "Discharged today".

6. The bill of an admitted patient, as in pictures 03 to 05
- "Given at", By item and Day by day, the room line that is still counting, "Total so far", "Left from the deposit", and the notice when the cashier picks a drug.
- By item adds up rows with the same item, unit and price, and takes lines with a minus into account. Cancelled rows are shown only in Day by day.
- Print bill prints the view on the screen, with "Not the final bill".

7. Change bed, as in picture 06, with the sum before and after for "From the start of this bed".

8. Discharge, as in pictures 07 to 10 and 12
- Drugs not given, with Take off bill, then "Left at", then the whole bill. Nothing here blocks.
- "Discharge and print bill" asks once and prints the final bill with the paper layout from Stage 4.
- The closed bill, "To give back" with Refund, and Undo discharge.
- A patient admitted by mistake is discharged, and then the room line is cancelled with a reason.

DO NOT BUILD YET
A map or plan of beds, booking a bed, a nurse role, medical notes, reports and the issues screen (Stage 7), or anything on the later list.

DONE WHEN, each proven by a test
Money
- The shared examples give the same result in src/rules and in the database.
- Admit, change bed twice, add drugs and services, take two deposits, discharge: the final bill is right to the franc, on the server and in the local data. Total, paid and balance are the same on the bill, in the Admitted list and on the paper.
- A deposit larger than the bill shows "To give back" after discharge, and makes no overpaid issue.
- Discharge, undo, discharge again a day later: the old room lines are cancelled and the new ones are right.
- A patient keeps the rule, per night or per day, that was set at the admission.
- A double press admits, moves and discharges once. Two offline computers discharge the same patient: the room is charged once, and the other person sees a clear message under Needs attention.
Permissions, by calling the server directly
- Only a Cashier can admit, change a bed, discharge and undo. One hospital can never touch the admissions of another. A Pharmacist sees no money in the Admitted list.
Saved work
- Close the browser in the moment of pressing Discharge: it is saved once or not at all.
Main path, one browser test
- Bill, Admit and take a deposit, the pharmacist adds and gives out a drug, change bed, discharge, final bill.

TRY IT
Put these steps in docs/build-progress.md, corrected if anything differs:
1. Open Docker Desktop and wait until it is running.
2. In the project folder, run: pnpm try
3. Open http://localhost:4173/h/palm-valley/ in Chrome and unlock as the cashier.
4. Make a bill for a patient and press Admit. Choose a room, type a bed, set the date to two days ago, and take a deposit.
5. Lock, unlock as the pharmacist. In Admitted, open the patient, add a drug and give it out.
6. Lock, unlock as the cashier. In Admitted, open the patient and look at By item and Day by day.
7. Change the bed, then press Discharge and print the final bill.
