# Rules for the office: notifications, end of shift, workspaces, who decides

What the app does. docs/DESIGN.md decides how it looks. "New" marks what the app did not have on 26 December 2026. Where docs/SPEC.md differs on these subjects, this file counts.

## 1. Notifications

### Three kinds, never mixed

1. **Toast**: the answer to what I just did. Saved, or failed with the reason and one button. Goes away by itself after 4 seconds. A failure stays until closed.
2. **Bell**: something another person did that matters for my work.
3. **Count in the menu**: work that still waits, such as "To receive 2". It goes away when the work is done, not when it is read.

One event can give a bell line and a count. The wide yellow boxes go away: "From the store" becomes a bell line plus one short line or chip "From the store 2" on the Pharmacy page, "Request closed" is a bell line only.

### Who gets what

| Event | Who | A click opens | Data today |
|---|---|---|---|
| Stock sent by the store | Pharmacist | Confirm what arrived | yes, stock_documents |
| Request to the store closed, with the reason | the pharmacist who asked | the request | yes, stock_requests |
| Pharmacy asks for stock | Storekeeper | Send out, filled in | yes, stock_requests |
| Pharmacy confirmed fewer or more than sent | Storekeeper who sent it, Accountant | the send-out; Stock checks | yes, transfer_confirm_diff |
| New list from the pharmacy, to be paid | Cashier | the bill | yes, visits and bill_items |
| Patient with drugs to give (this is "patient arrival" for the pharmacy) | Pharmacist | Dispense | yes, visits and bill_items |
| Emergency | Pharmacist, marked red | Dispense | yes, visits.is_emergency |
| Patient admitted, with room and bed | Pharmacist | the patient in Admitted | yes, visits.admitted_at, bed_stays |
| Payment received for a bill with drugs to give | Pharmacist | Dispense | yes, payments |
| Phone payment paid, refused or no answer | the cashier who asked | the bill | yes, payment_requests |
| Shift closed, cash to receive | everybody who may receive cash (part 2) | the shift report with Receive cash | yes, cash_closings |
| Cash received, with any difference | the cashier of that shift | own last closings | yes, cash_handovers |
| Cash received by the Director or an Admin | Accountant, Treasurer | the shift report | yes, cash_handovers |
| Pharmacist closed a shift | Accountant | the pharmacist's report | record yes, page to open: new |
| Day report ready | Accountant, Treasurer, Director | that day in Money | made on the computer: new |
| Something to check (stock below zero, paid too much and so on) | Director | To check | yes, issues |
| Price missing on a bill | Director, Accountant, Treasurer | Missing prices | yes, bill_items |
| New prices wait for a second yes | the two others of Director, Accountant, Treasurer | the list, old and new price | new |
| New prices count now, or were refused | the person who entered them; Cashier and Pharmacist when they count | the list | new |
| A staff request waits | Director | the request, Yes or No | new |
| Staff approved while the director was away | Director | the person, Keep or Undo | new |
| Director answered a staff request, or undid one | the person who asked | the person in Staff | new |
| My work was refused by the server, with the reason | the person who did it | Needs attention | yes, on the computer where it was done |

- The cashier creates patients, so the cashier gets no notice about own patients. Accountant, Treasurer and Director get no notice for each patient or payment: with 80 patients a day the bell would be useless. They have Live.
- Never a notice about my own action, except when it failed.
- A person with two roles gets one line for each event.
- A line appears only if the person may open the page behind it.
- Storekeeper lines and the phone for the store never contain a patient's name.

### A line in the bell

What happened, who did it, when: "59 products from the store. Grace Ndi, 09:12". Name, amount or reason where it helps. The time is when it happened, not when this computer heard of it. Newest first, grouped Today and Earlier, last 7 days, at most 50. Several of the same kind within 10 minutes become one line: "Paid: 4 patients with drugs to give".

### Read

- New ones are bold and counted on the bell. Opening the panel does not mark them as read. A click on a line does, and "Mark all as read".
- When the work behind a line is done, by anybody, the line turns quiet by itself: "Received by Paul Mba, 18:20".
- Read is kept for each person on each computer, only on that computer (new, small local table). Not sent to the server: each click would wake every computer in the hospital. So on another computer a line can be bold again.
- First sign-in on a computer: older lines are shown as read. No flood.

### Offline

- The bell works from what the computer already has. Without internet nothing new comes from other computers, and the panel says "No internet since 10:40. New notifications come when it is back."
- When the internet returns: one toast "6 new notifications", never six.
- My own work saved offline is a normal success: "Saved. It is sent when the internet is back." It becomes a failure only if the server refuses it later. Then the bell shows it with the reason, in words, to the person who did it, on the computer where it was done.
- The app must be open. When it is closed, nothing pops up; the lines are there at the next sign-in. Nothing is shown on the names page.

### No refresh loops

- Notifications are worked out from the records that arrive anyway through the live connection. No new server table, no extra request, no timer that asks again.
- Only the changed line and the number on the bell are drawn again. The page, the search text and the place in the list stay as they are.
- Read by date with an index, not whole tables. Reading or clicking a notification sends nothing.
- Texts and code of the panel load after the page. The first download limit of 300 KB stays (276.75 now).
- Toasts: today there is one at a time, without colour or reason (FeedbackHost, Toast). New: up to 3 stacked, success and failure, reason, one button. Improve our own part.

## 2. End of a shift: only the difference

**Already there, keep:** Close shift with the shift report; To receive with the waiting reports, Receive cash, count, difference with reason, remark, slip; nobody receives their own cash; Waiting or Received for the cashier; the setting Accountant, Treasurer or both, Admin always; an issue when two people confirm the same cash; the pharmacist's Close shift, without anything to hand over; a line for each finished day, with a warning when a computer was not connected. All of it goes through the normal sync, nothing is sent by hand.

**Repaired in last-round:** the server checks who may receive; the cashier sees the last closings after closing; the pharmacist's shift covers the right time.

**New:**
1. Close shift gives a bell line to every person who may receive, on every computer where they are signed in. The app does not know who is really at the desk, so all get it. The first who confirms finishes it for all: "Received by ...".
2. After Done the cashier sees: "Report sent. Take the cash to the accountant", with the role from the setting. Offline: "The report goes when the internet is back. You can take the cash now."
3. The accountant is the first choice for who receives, because the cashier brings the money there every day. New hospitals start with Accountant (today: both). The setting stays. If nobody with the chosen role is active, the other of Accountant and Treasurer may receive. If nobody received it after 2 hours, the Director gets a line too. Worked out on the Director's own computer. 
4. The cashier gets a line when the cash is confirmed, with the difference if there is one.
5. The pharmacist's report has a page. Today the receiver sees only name, time and note. Show what was given out, what came back, what is still waiting. All from the dispenses that are already synced.
6. The pharmacist's report gives a line to the Accountant, or to the Director if there is no Accountant.
7. "Day report ready" after midnight of the hospital's time zone, at the first moment the computer is open. If a computer was not connected, the line says so: "Not complete yet: Pharmacy 1 was last connected at 16:05". The numbers correct themselves when it returns.
8. No email, SMS or WhatsApp.

## 3. Workspaces

The menu on the left has groups; the row of ten buttons goes away. The pages, numbers and addresses under /reports stay as they are, so old links work. Each workspace starts with an own home page: first what waits for me, then today's numbers.

| Group | Accountant | Treasurer | Director |
|---|---|---|---|
| Home | what to check, new reports | cash to receive, received today | today's money, who is working, what waits |
| Live | yes | yes | yes |
| Cash | To receive*, Shift reports, Day reports | To receive*, Shift reports, Day reports, first in the menu | Shift reports, Day reports, To receive |
| Money | Money, Debts | Money, Debts | Money, Debts |
| Stock | Stock, Stock checks | no | Stock, Stock checks |
| Control | Activity log, To check | To check | Activity log, To check |
| Administration | Prices, Staff, Services, Drugs, Computers, Hospital | the same | the same, below the simple home page |

\* only if the hospital's setting lets this role receive the cash. It is the Accountant at first.

In Administration all three see the same pages; Missing prices is a part of Prices. What each may do is in part 4.

From the drawings ("New layout"; pictures in docs/design/new-layout). Where this differs from the table, this counts:
- The menu groups are "Cash and money", "Stock and control" (Treasurer: "Control") and "Administration". Groups fold; the count of waiting work stays on the folded heading. Administration is open for the Director, folded for the other two.
- Services and Drugs are one menu line with two tabs.
- "Waiting for your yes" is on the home page of all three.
- The Director's menu shows To receive only while no active Accountant or Treasurer can receive. Otherwise the Director reaches it from the bell line. The setting itself has no choice "Director".
- Toasts sit at the bottom right, above the action bar.
- A first or new password is shown in a window until Done, never in a toast or in the bell.

- Cashier, Pharmacist and Storekeeper keep their own menus. They get the bell, not the pages of the office.
- If one person does both jobs, give both roles in Staff; the menus join. If there is no Accountant, the Treasurer gets that role too, otherwise nobody looks at the stock checks.
- The Treasurer keeps the right to see stock on the server; only the menu is shorter.
- **The director's home page is very simple**, because many directors rarely use a computer: today's money, who is working, and "Waiting for your yes" with large Yes and No buttons. It must work on a phone. Everything else is in the menu, nothing there is needed for the daily work.
- **Director** is the role Admin of today, shown as "Director", with this workspace. No new role in the database. Somebody who should only look keeps Viewer: the same pages without Administration and without buttons.
- Staff has the button Add a person at the top: name, username, roles, first password. The person chooses password and PIN at the first sign-in, as today.

## 4. Prices, staff and settings: who decides

Prices are agreed in a meeting, not by the director alone. For staff the director has the final say; accountant or treasurer may approve when the director is not there. Cash belongs to the accountant or treasurer. The director is often not used to computers.

### Prices: one enters, a second one confirms

1. Director, Accountant or Treasurer enters the prices agreed in the meeting: one list with many prices, old price beside new price, and an optional note "Agreed in the meeting of ...".
2. A different one of the three opens the list and presses Confirm or Refuse with a reason. From Confirm on, all prices of the list count together. Until then the old prices count everywhere. Bills already made keep their prices.
3. The second person can confirm at the same computer: choose the name, type own PIN or password. Useful right after the meeting.
4. A first price for something that never had one counts at once, and the two others get a line. So setting up a hospital and a new drug never wait. A price missing on one bill can be set for that bill by any of the three.
5. The person who entered a list can take it back until it is confirmed. Two lists with the same drug: the page says so, the later confirmed one counts.

### Staff: the director decides, others can help

1. The Director adds, changes, switches off and resets passwords directly.
2. Accountant and Treasurer fill in the same form, with two buttons: "Ask the director" and "Director not here, approve now". The app cannot know whether the director is there, so the person says it.
3. "Approve now" works at once. The Director sees it until pressing Keep or Undo. Undo switches the login off; the work already done stays.
4. This way only Cashier, Pharmacist, Storekeeper and Viewer can be given. Accountant, Treasurer and Director are given by the Director only. Nobody changes their own roles, also not the Director. One exception: a Director who is the only active one of the three may, so that a small clinic with one person can work.
5. Password reset by Accountant or Treasurer: the Director and the person concerned both get a line, "Your password was changed by ...". Not possible for the password of a Director, Accountant or Treasurer.

### Settings

- Services, drugs, computers, and the hospital's name, phone and receipt text: each of the three, at once.
- Who receives the cash, and turning the receiving on or off: a second one confirms, as with prices.

### Nobody gets stuck

"Active" means: the login is switched on and the person has signed in at least once. The server counts people, not roles. One person with two roles is one person.

| Who is active | Prices | Staff | Cash |
|---|---|---|---|
| All three | a second one confirms | Director, or "not here" | Accountant (setting) |
| Director and Accountant | the other confirms | Director, or "not here" | Accountant |
| Director and Treasurer | the other confirms | Director, or "not here" | Treasurer, also when the setting says Accountant |
| Accountant and Treasurer, director never signs in | the other confirms | "not here", waits for the director without blocking | Accountant (setting) |
| Only one of them | counts at once, marked "One person" | alone; "not here" if this is not the director | that person |

- A second person is active but does not answer: after 3 days the one who entered the prices can press "Let them count". It is marked "Not confirmed" and all three get a line.
- One person who is also the cashier cannot receive own cash. If nobody else can, the shift says "Closed, nobody to receive", and nothing blocks the next shift.
- Offline: entering and confirming are saved and sent later. New prices count on a computer once they arrive there. Two answers to one list: the first at the server counts, the other person is told. Adding staff needs internet, as today.
- The last active Director cannot be removed (exists, the database refuses it). A lost password of the only Director is reset by MPG (exists).

### What this protects, and what not

- Whoever receives cash could reset a cashier's password, sign in as that cashier, save a false refund and keep the money. Points 4 and 5 make this visible, they do not make it impossible. Two people who agree can also pass wrong prices.
- Admin may still receive cash when nobody else can. The Accountant and Treasurer then get a line.
- Prices, roles, passwords, both names and both times stand in the Activity log.

### What is new for the build

- Price lists and staff requests are new synced records with their own actions (enter, confirm, refuse, take back; ask, approve, undo). The server checks every rule above, the screen only shows it.
- Today service.save and product.save change a price at once, by Admin only. They must no longer change an existing price. A change made offline by an older version becomes a price list that waits, it is not lost.
- The rights of Accountant and Treasurer grow on the server: prices, services, drugs, computers, hospital, staff requests. Direct calls of each role belong in the tests.

## 5. Small, from the same message

- **Lock becomes Sign out.** Same behaviour: back to the names page, the PIN opens it again, unsent work stays safe. A full sign-out would need internet to come back in, so we do not offer it here.
- **TEST DATA and Online** move into the top bar as two small marks. TEST DATA must stay visible on every page. Online is quiet; only no internet or refused work gets a colour.
