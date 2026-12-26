# Last round before going online

This list comes from a check of branch next-build, commit 7146c02, by running it: `pnpm try --new`, nine logins, two and three browsers at once, a server that is switched off and on, a pretend camera, and direct calls with the login of each role. Everything here was seen, unless it says "read in the code".

How to work:
- Do the numbers in order. Part A first and completely: it is what a hospital sees in a showing.
- "Done" means: you did it on the screen in `pnpm try`, as the person who does this work, and a test proves it. In the last round the payment request was reported as done, but it could not work even once, because no test went through the function and nobody pressed the button. For every number, write in docs/build-progress.md what you pressed and what you saw.
- Test helpers may not go around a fault: no calls of a database function where a person presses a button, no longer waits, no raised limits.
- The look stays as it is in docs/DESIGN.md. English and French for every new text. Never show a word from the code on a page.
- New database changes are new migrations. A computer that was offline with the older version must still be able to send its work.

# PART A. NEEDED FOR A SHOWING

## 1. "pnpm try --new" fails from the second time on

It stops with "[object Object]". The real error: update or delete on table "stock_documents" violates foreign key constraint "stock_count_lines_document_id_fkey". The function mpg_remove_sample_clinic (last version in 20261226000600) does not know the new tables pharmacy_shifts, stock_count_lines, stock_checks and payment_requests. The sample hospital writes a pharmacy shift itself, so a second --new can never work.
- A new migration removes the rows of the new tables too, in the right order (payments and payment_requests point at each other). Their triggers against deleting allow it only while app.allow_clinic_purge is on, as cash_handovers already does. Look for every other place that removes a hospital: mpg_cleanup_failed_hospital_setup, sample-hospital.mjs, the test helpers.
- scripts/try.mjs and scripts/sample-hospital.mjs: print the message, details and hint of an error that is not an Error object.
- The brand files are deleted before the rows. When the rows then fail, a new browser says "This address is not correct" and the hospital cannot be opened. Remove the rows first, the files after.
- Test that keeps this from coming back: compare the list of tables that have clinic_id with the tables the function empties; fail when one is missing. And one test that fills every table with at least one row, removes the sample hospital and makes it again.

## 2. The payment request to a phone does not work

a. supabase/functions/mobile-money/index.ts calls authenticateStaffAction(req, hospitalCode) and jsonResponse(body, status). The shared functions are authenticateStaffAction(req, adminClient, requiredAction, options), which gives {ok, context} or {ok, response}, and jsonResponse(status, body). So every call crashes. The browser also sends the hospital code in the body, while the function waits for a header.
b. The sample hospital never gets payment_request_methods, so the server refuses with invalid_payment_method. The seeder sets MTN and Orange.
c. `pnpm try` never sets MOBILE_MONEY_TEST=on. Set it in the file that the local functions read. When functions already run from before, start them again, so that the new function and the setting are really there. Outside `pnpm try` it stays off.
d. A new bill that is not saved yet cannot be asked: "Edge Function returned a non-2xx status code". Pressing Send request saves the bill and sends the waiting work first, then asks. If that cannot be sent, say that the internet is needed. Never show the words of an Edge Function: each refusal has its own sentence.
e. The bill never shows the request. BillView does not pass waitingRequest and onOpenWaitingRequest. Build what docs/prompts/next-build.md 23 asks: the waiting line on the bill and on Cashier home, the answers Paid, Refused, Not enough money, No account, the 5 minutes text, Check again, Stop waiting, the 10 minutes question, Try again, Pay another way, and after Paid the usual saved message with the receipt.
f. checkMobileMoneyRequest is never called, and the action check never asks the provider. Any cashier's computer with a waiting request calls it, less and less often, for 24 hours; then the state becomes no_answer.
g. In the database a "paid" answer that comes after no_answer or not_possible is thrown away without a trace. If the provider says paid, the money is there: record the payment once, and flag it when it is too much.
h. The payment of a provider shows Correct, which the server refuses. Offer only Refund, with the text that the money must be given back by hand.
i. The issue "Paid too much" says "Two computers took payments for the same bill" also when a phone payment came after cash. Say what happened.
j. The Test phone page shows "mtn_momo". Show MTN MoMo and Orange Money.
k. Test the whole way in two browsers through the real function, as next-build.md asks in "For part E": confirm, refuse, not enough money, no account, double press, closed page, Stop waiting and paid later, paid after cash, paid after Close shift, cash plus MTN plus Orange on one bill.
Already right, do not rebuild: one waiting request for each bill, one payment for three answers at the same moment, no request above the balance, the pretend provider refused in a hospital that is not a sample.

## 3. Live shows words from the code and the wrong day

src/db/live.ts and LiveSection.tsx.
- Seen: "payment · mtn_momo · C1-00199", "cash.close", "stock.request · open", "dispense", "transfer", "count", "cash: 26 875". Use sentences in both languages, the ones of the activity log where they fit: who, what, which product, how many, how much.
- The day is a window of three days. "18 given out" was shown when 4 bills were given today, and actions of yesterday 19:30 stand under today without a date. Use the day of the hospital's time zone, and the same functions as Reports, so that numbers are equal everywhere.
- Open, pressed by a Viewer, goes to Overview. It must open the bill, the delivery, the product history or the shift report for reading, for every role that has Reports.
- "Grace Ndi, open since" stands there three or four times. Name the computer, and leave out a shift without a payment.
- Every change reads whole tables (visits, bill_items, dispenses). Read the day with an index. Measure with the big sample hospital.
- Payment requests are missing in Live: "Asked for 5,000 XAF by MTN MoMo", then the answer.

## 4. The sample hospital has nothing to show for the new pages

next-build.md 26 is mostly missing. After `pnpm try --new` each of these must be there, saved some hours before "now":
- To receive: one night shift that waits for its cash, one received with a difference and its reason, one with a remark. The older closings must not show only a dash: cash_handover_from lies before the first closing.
- Pharmacy: one send-out from today, not confirmed. The old ones from November and December are confirmed ("From the store, 59 products" makes no sense).
- Stock checks, To check: one delivery, one send-out with 2 boxes less, one count with a difference, one lost item with its note. Checked: two, one with "Something is wrong".
- One count of this week, one gift to the ward with the name of who took it, one waiting payment request and one refused.
- No time in the future at any hour of the day. A test opens each page and finds these rows.

## 5. The count is not hidden

After Compare with only a few rows counted, "App says" shows the expected number of ALL rows, also those not counted. A person can press Compare with one row and copy the rest. Show expected and difference only for rows that were counted, and keep them hidden for a row whose first number was typed after Compare: such a row gets its own comparison. Also: the help says "Count single pieces, not boxes" although there are fields for boxes and pieces, and their words are cut ("boxe", "piece").

## 6. A product history does not open for Viewer, Accountant and Treasurer

Reports, Stock, choose a product: viewer1 lands on Overview. The page guard refuses the address. Let these roles and Admin read it, without buttons that change anything (next-build.md 19). The filter there shows "dispense", "transfer", "fix_delivery": use the words of the rows. Test each role by click and by typed address.

# PART B. PRIVACY, STOCK AND CASH

## 7. A "Phone for the store" holds all patients

After setting up a phone for the store, its local database held 152 patients, 405 visits, 922 bill items, 403 payments and 522 dispenses. The first download starts at login, before the question what the device is for. Ask first, download after. Changing the kind empties the local database first. The server decides by the kind saved for the device; what the request says may only make the answer smaller, never bigger. Test by reading the tables of the local database, on a new phone and after a change of kind, not only the function.

## 8. Confirming a send-out: the server believes the browser

op_stock_confirm_transfer writes what is in the message. Proved with the login of pharmacist1: a line for a product that was not in the send-out moved 777 pieces from store to pharmacy, and a wrong "sent" number (1000 for 5) moved 995 back. The server takes the sent quantity from its own movements of this document, for each product and batch, refuses lines that are not in it and lines that come twice, and treats a missing line as arrived in full. In the dialog: when more arrived than was sent, such as 190 for 30, ask "More than was sent. Is this right?" before saving.

## 9. The dialog "Confirm transfer from the store"

After typing a smaller number, the button All arrived still saves the full quantity. Once a number was changed, show only "Save arrived quantities".

## 10. Who receives the cash

The setting "Treasurer only" is not checked by the server: accountant1 could still save cash.receive. Check it in op_cash_receive. Admin is always allowed, one's own closing never.

## 11. The pharmacist's Close shift covers too much

On a second computer it lists everything since 15 November, although a shift was closed yesterday on the first one. usePharmacyShiftData (src/db/stock.ts) filters the shifts by computer but the movements only by person. Save the computer with the movement or read it from the operation, and use the same rule for both. Without an earlier shift, start at the first work of the last 24 hours.

## 12. The cashier's page after closing

It says "Nothing to close" and hides "Your last closings", so the cashier does not see Waiting or Received. The box keeps the counted amount with "Over" and a difference. Always show the last closings, and empty the box after closing. The table has two columns called "Refunds": name the first "Number of refunds" or join them, and on paper replace "(1/0)" by words.

## 13. Stock checks

- A send-out of 300 with 200 missing shows the quantity 1,000, because all movements are added both ways. Show sent 300, arrived 100, missing 200. A count shows 200 without minus, and a dash as the reason although one was chosen.
- stock.check accepts a wrong kind: a count was checked as "delivery". The server compares the kind with the document.
- A send-out from before this version that is confirmed today with a difference must be on the list too.
- Overview, Needs a look, has no line for open stock checks.

## 14. Missing text

Issues shows "issues.kinds.transfer_confirmed_twice_title" and "..._body". Write both texts in both languages, with the product names, both people and both numbers. Add one test: every kind of issue, operation, movement and reason that the database allows has its text in both languages.

# PART C. EARLIER POINTS THAT ARE STILL OPEN

## 15. A page whose texts did not load stays grey for ever

useI18nNamespaces, src/i18n/index.ts, swallows the error, and only a reload helps. Same rule as src/lib/lazyWithRetry.ts: 3 tries, then "This page ran into a problem" with Try again, and a new try when the internet returns. Test: block the file, see the message, unblock, fire "online", the page opens. This is probably also the reason for "Patients did not open within 5 seconds" on GitHub (stage2b-people-app:401, and this time stage2b-sync:1281). Look whether they are gone afterwards.

## 16. Search needs every word, in any order

"amox 500", "gloves exam" and "malaria test" find nothing in New list, Bill, Dispense and Stock. Each typed word must be somewhere in the name, strength or form. On the Pharmacy page a search without a result says "No bills waiting for drugs" twice; say that nothing matches.

## 17. Dispense

- Scanning the same box again on a new row says "Already complete" and leaves 1. On a new row each scan adds one. On a row that was on the bill it stays a check.
- For an admitted patient the Total leaves out the room. Use the shared function of the bill.
- Another batch chosen: the column Expiry must show the date of that batch.
- A drug added by a scan is then called "Not scanned". The scan that adds it counts as its check.

## 18. New list, Patient

Names are cut to "Christin...", five of them alike. Put the number and phone under the full name.

## 19. Papers and room

- After discharge the room line loses its dates: "Shared ward, Bed 1" on the screen and "Shared ward, Bed 1 × 2 | 2" on the final paper. Keep "2 nights (24/12/2026 to 26/12/2026)".
- A receipt says "Paracetamol 500 mg | 1 | 2,500" for a box of 100. Print the unit when it is not one piece.
- The paper "Not final" of an admitted patient who paid ahead says "Credit to give back"; say "Left from the deposit", as on the screen.

## 20. Small

- The product page in Stock shows only pieces (1,800). Show boxes and pieces, as the list does.
- "Stock below zero: Quinine (-2)" does not say how many were given and how many there were.
- Typing a visit number in Cashier shows the bill twice, once with 0. Show it once with its amount.
- A list sent while offline says "Sent to the cashier". Say that it goes when the internet is back.
- Print blank forms in Pharmacy uses texts of the cashier that may not be loaded yet. Load both.
- A walk-in that waits is called Unpaid on the Bill and on Dispense, but Waiting for payment in the lists. One word.
- "Count saved. 1 differences." and "Sent to the pharmacy. 1 products.": use the singular.
- On a phone the setup speaks of "this computer", and in Stock the button Receive stock is out of sight to the right. Show it first.
- docs/test-barcodes.html: the square code cannot be read by any reader. Make it with a real encoder and prove it: decode all codes of the page in a test with the same reader as the app.

# PART D. TESTS AND SPEED

## 21. The first search is slower than before

stage3-fixes.spec.ts:12, "Daniel E" on 20,000 patients: 42 ms on GitHub before this build, now 183, 187 and 217 in three tries, and 154 on the PC. The later searches are as before, so something still runs when the first search starts, for example the loading of the other pages in the background. Find it by measuring and let it wait while somebody types. Do not raise the limit.

## 22. The first download of the very big hospital

stage2b-perf.spec.ts: "Lock" is not there after 120 seconds on GitHub, as in the rounds before. Measure how the time is divided between download, saving and the totals of the bills. Make the biggest part faster. If it still takes longer than 120 seconds there, report the numbers and leave the test red.

## 23. Tests to correct

- offline.spec.ts:305 looks for the heading "Reports", which is replaced by "Overview". Look for "Overview".
- stage2b-sync.spec.ts:17 is no offline fault. It passed on GitHub and twice in our check, with 20 patients saved offline and sent once each. Leave it as it is.

# AT THE END

Run pnpm check, pnpm test:db and pnpm test:e2e once in full, then only what failed. Run `pnpm try --new` twice, one after the other, with some work in between. Then do this walk in the browser and write down what you saw: cashier1 takes cash and a phone payment, pharmacist1 gives the drugs out, store1 sends boxes, pharmacist1 confirms fewer, accountant1 checks it, cashier1 closes the shift, treasurer1 receives the cash, viewer1 sees all of it in Live. No page may show a word from the code, in English and in French.

Commit and push after each number. Open a pull request into next-build and do not merge it. Never commit secrets or real patient data. Report in a few lines: each number done or not done, the test results, the size of the first download, and what you decided yourself.
