# New layout, notifications and workspaces

Work on branch new-layout, made from last-round. Read first, in this order:
- docs/rules-office.md: what the app does. Notifications, end of shift, workspaces, prices and staff. Where docs/SPEC.md says something else about these, rules-office.md counts.
- docs/DESIGN.md, version 1.16: how it looks. Sections 3, 4, 7, 8 and 9 are the ones that changed most. docs/design/new-layout has the pictures, its README says what each one shows. The dark bar at the bottom of the pictures belongs to the drawing, do not build it.
- docs/ARCHITECTURE.md as always.
If the rules and the design differ, the rules decide what happens and the design decides how it looks. Write it in your report.

How to work:
- Do the numbers in order. Commit and push after each one. Go on by yourself; do not wait for a review between numbers.
- "Done" means: you did it on the screen in "pnpm try", as the person who does this work, and a test proves it. Write in docs/build-progress.md for each number what you pressed and what you saw. Say what you could not try.
- This is a new face on the same work. Bills, payments, stock and permissions behave as before, unless a number here says otherwise. Every address that works today still opens the same thing.
- The first download stays under 300 KB. New pages, their texts and the notification panel load separately. Do not raise a limit.
- One action updates only what it changes. No page refresh, no new timer that asks the server.
- Do not add a package. No chart package, no toast package: improve our own parts.
- English and French for every text, the words from DESIGN.md section 9. Never a word from the code on a page.
- New database changes are new migrations. A computer that was offline with the older version must still be able to send its work.
- Tests: a test that looks for a button that moved may get the new place. What it proves, its numbers and its time limits stay. List every changed old test in the report. Never skip, weaken or delete one.
- Never commit secrets or real patient data. Everything stays on this computer: no command with --remote or --linked, no login to Supabase.

# PART A. THE FRAME

## 1. Style files
Take the files in docs/design/kit-1.16 as its README says. They were made from commit 2eaee39 of last-round; if one of these files changed since, join the changes. The classes h-strip, min-h-strip and w-menu-sm are gone, and Tailwind says nothing about a class that does not exist: search src and tests for them.

## 2. Shared parts
Build once in src/components/shared, with their states in the gallery: SideMenu, PageHeader, QueueList, ActionBar, Rail, Tabs, YesCard, ShiftSteps, MoneyBar, DayColumns, NotificationBell, NotificationPanel, and the layouts QueuePage, WorkPage, HomePage, ListPage. They know nothing about patients or the database.

## 3. Menu and header
The menu of each role, groups that fold, counts of waiting work, the connection line, the person, and Sign out. The header with title, the TEST DATA label, buttons and bell. The two wide strips are gone. TEST DATA stands on every page of a sample hospital.
Sign out is the lock of today with another word: names page, PIN, unsent work stays, also without internet. Admin is shown as Director; the saved role stays admin.

## 4. Short messages
Up to three, with a reason and one button, as in DESIGN.md. A failure stays until closed. Look for every place in the app that shows a result today, and use them there. A one-time password is only ever shown in a dialog, never in a short message and never in a notification.

# PART B. THE WORK PAGES

## 5. Pharmacy
A Queue page. Left: Patients and From the store, search, groups Ready to give and Not paid yet. Right: the open patient with the Dispense page of today, all its rules, scans and shortcuts. From the store holds what arrived and the requests; confirming is as before. The note of the last shift is a notification.
Check: 5 open deliveries from the store do not push the search or the list down. Scanning works at once after opening the page, and after each finished patient.

## 6. Cashier
A Queue page. Left: To pay and Paid today. Right: lines, Still to pay, Paid with, Take payment F4, and Open bill. The bill page, deposits, walk-ins, admitted patients, waiting phone payments and the unfinished bill keep working and stay easy to find.

## 7. All other pages
Bring every other page into the layout that DESIGN.md section 3 names for it: patients, admitted, new list, admit, discharge, stock pages, close shift, reports, settings. At most one Notice on a page, only for something to do here. Go through every Notice in src/features and decide: one line under the name, label, tab, notification, or stay. After this number no page has the old look. Check 1366 x 700, 1024 x 700, and 390 px for the pages that DESIGN.md names.

# PART C. NOTIFICATIONS AND THE END OF A SHIFT

## 8. The bell
rules-office.md part 1: the table of events, who gets each one, the page behind it, read, offline, grouping. One file with one entry for each event, so that adding one means changing one place. Worked out from the records on the computer, by date with an index, never from whole tables. Read marks in a small local table, for each person. When the work is done, the line turns quiet for everybody. A phone for the store shows only stock events.
Tests, with two browsers: the store sends; the pharmacist gets one line and one short message, confirms, and the line is quiet. No line for own work. A second person on the same computer has own read marks. Six events while offline: one short message when the internet is back. A new computer shows no old line as new. Refused work shows its reason in words. The number of requests to the server is the same with and without the panel open. With the big sample hospital the bell does not make a page slower: measure before and after.

## 9. The end of a shift
rules-office.md part 2, all points under New. Who may receive is checked on the server already; add only this: if nobody active has the chosen role, the other of accountant and treasurer may receive. New hospitals start with the accountant; saved settings do not change.
Test: the cashier closes, both receivers have the line, the first one confirms, the other sees who did it, the cashier gets the answer with the difference.

# PART D. WORKSPACES

## 10. Menus and pages of the office
Reports and Settings become single pages in the menu, each loaded by itself. The addresses stay. The Viewer has the Director's pages without Administration and without buttons that change something. A person with two roles gets each item once.
Test for each of the seven roles: every menu item opens, and every typed address that is not allowed is refused.

## 11. Home pages
Accountant, Treasurer and Director, as in DESIGN.md section 7. The numbers come from the same functions as the reports, so they are equal everywhere. The Director's page must be usable on a phone by somebody who rarely uses a computer.

# PART E. WHO DECIDES

## 12. New prices, with a second yes
rules-office.md part 4, Prices. New synced records and actions: enter, confirm, refuse, take back, let them count. The server refuses a yes from the person who entered the prices, and counts people, not roles.
- service.save and product.save no longer change a price that exists. If an older version sends such a change, it becomes a list that waits. It is not lost and not refused.
- All prices of one list count together. Bills already made keep theirs. A first price counts at once and fills the bills that wait for it.
- Confirm here with a PIN: the yes is saved as work of the second person and goes out with that person's own saved login, as unsent work of a signed-out person does today. A name in the message is never the proof.
- Let them count: after 3 days by the server's clock.
- Two answers to one list, from two computers offline: the first at the server counts, the other person is told.

## 13. Staff
rules-office.md part 4, Staff. Director: Add. Accountant and Treasurer: Ask the director, or Director not here, approve now. Then Yes and No, or Keep and Undo. Only the four simple roles, nobody changes own roles (one exception in the rules), no password reset of an office role. Check all of it in the function staff-admin and in the database.
A request never holds a password. After the director's Yes, the person who asked gets the line "Linda Kome can start". Its button makes a one-time password and shows it in a dialog. (DESIGN.md 1.16 says the password comes by notification; this here counts.)

## 14. Other settings
Services, drugs, computers and the hospital's details: Director, Accountant and Treasurer, at once. Who receives the cash: a change waits for a second yes, as with prices.

## 15. Nobody gets stuck
Test each row of the table "Nobody gets stuck" with a hospital that has only these people: enter prices, make them count, add a cashier, close the shift, receive the cash. The server decides who is active.

## 16. Permissions
Direct calls with the login of each of the seven roles, for every new and changed action: allowed and refused. The same from a second hospital. src/rules/permissions.ts and the database table say the same.

# AT THE END

- The sample hospital has examples: a line in the bell for each kind of person, a price list that waits, a missing price, a staff request, a person approved while the director was away. No time in the future. Run "pnpm try --new" twice.
- Run pnpm check, pnpm test:db and pnpm test:e2e once in full, then only what failed.
- Walk through it in the browser, in English and in French, and write down what you saw: store1 sends, pharmacist1 confirms and gives out, cashier1 takes a payment and closes, accountant1 receives the cash, accountant1 enters prices, treasurer1 confirms, accountant1 approves a new cashier, admin1 undoes it at phone width. Then the same start without internet for the cashier and the pharmacist.
- Open a pull request into last-round and do not merge it. Put pictures of the main pages in it.
- Report in a few lines: each number done or not done, the test results, the old tests you changed, the size of the first download, and what you decided yourself.
