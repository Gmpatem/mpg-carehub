# Agent Rules for MPG Care Hub

1. Never commit secrets, passwords or real patient data.
2. The app is static files only. No Next.js, server rendering or hosting-provider functions.
3. Ask before adding a package.
4. Never skip, weaken or delete a test to make checks pass.
5. Before writing app code, read `docs/SPEC.md` and `docs/DESIGN.md`. If they are missing, stop and ask for them.
6. Work on one stage at a time, on its own branch, and open a pull request. Then stop and wait for review.

Every session must read `docs/SPEC.md`, `docs/DESIGN.md`, and `docs/ARCHITECTURE.md` in full first, and follow `docs/ARCHITECTURE.md`.

## Boundaries

1. **Areas never import each other.** To send someone from one area to another, link to its route. Code that two areas need moves to `components/shared`, `rules`, `db` or `sync`.
2. **Components know nothing about patients, bills or the database.** They receive values and report clicks.
3. **Rules know nothing about React, Dexie or Supabase.** Settings are passed in as arguments, and every rule has unit tests.
4. **Screens do not calculate** money, stock or room charges. They call `src/rules`.
5. **Screens read through functions in `src/db`** and change data only by sending an op through `src/sync`.
6. **Only `src/sync` uses the Supabase package,** including for login, staff accounts, the activity log and imports.
7. **Imports between folders use `@/`.**
8. **No circular imports.**

## To change this, go here

| To change                                                                                                                                           | Go to                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Anything about the look                                                                                                                             | The table in `docs/DESIGN.md`, section 13                                                      |
| Any visible word                                                                                                                                    | `src/i18n/en` and `src/i18n/fr`                                                                |
| The product name                                                                                                                                    | `src/config/brand.ts`                                                                          |
| A hospital's name, logo, colour or installed icon                                                                                                   | Settings in the app. No code. One server function writes the public brand files                |
| The server address                                                                                                                                  | The `.env` file, read only in `src/config`                                                     |
| A setting a hospital chooses, such as room charges, unpaid dispensing or expiry warnings. Also its currency, time zone, payment methods and modules | The `clinics` table, read only through `src/db/hospital.ts`                                    |
| How a total, balance, room charge or stock figure is worked out                                                                                     | `src/rules`, and the matching database function if there is one                                |
| Who may do what                                                                                                                                     | `src/rules/permissions.ts` and its matching database table                                     |
| What happens when something is saved                                                                                                                | The op's one file in `src/sync/ops`, and its one database function                             |
| How a barcode scan is recognised                                                                                                                    | `src/lib/scanner.ts`, the only key listener for scans. Each screen says what a scan does there |
| How open, checked or selected states are recognised in shadcn/ui parts                                                                              | `src/styles/states.css`                                                                        |
| A menu entry                                                                                                                                        | The menu list in `src/app`                                                                     |
| A screen                                                                                                                                            | Its area in `src/features`                                                                     |

## How data moves

This is what keeps the app fast. `docs/SPEC.md`, under "How the app behaves", lists the rules and the test for each.

1. **One loop, one direction.** A press creates an op. The op changes Dexie in one transaction. Only the parts of the screen that read those rows redraw. Sync then runs on its own in the background.
2. **Dexie is the only store of hospital data.** Never copy its rows into React state, context or a global variable. React state holds only what is being typed, opened or selected.
3. **Read small.** Each component reads just the rows it shows, by index, with a limit. A list reads its page of ids, and each row reads its own record. Never load a table and filter it in JavaScript.
4. **Redraw small.** Rows are keyed by their record id, never by position. No context value that changes often wraps a whole page.
5. **No refresh code.** `location.reload`, "refetch all" and a refresh button are not allowed. If a screen looks out of date, its query is wrong: fix the query.
6. **One sync engine.** `src/sync` has the only network timer and the only live channel. Screens never start their own. Signals that arrive within one second become one request, and applying received rows never creates an op.
7. **Write received changes together.** One page of changes is one Dexie transaction, and rows that did not change are not written. A list that has shown data never returns to a loading state.
8. **Say what changed.** `src/sync` tells the screen which record ids changed and whether this computer or another one changed them. The screen uses that to light up the right row or offer "3 new bills. Show", as `docs/DESIGN.md` section 5 describes.
9. **Clean up.** Every listener, timer and subscription is removed when its component closes. Prefer an event handler or a Dexie query to an effect. An effect must never set state that triggers itself.
10. **Heavy work waits its turn.** Reports, imports and Excel load only when opened, and work in pieces so typing never freezes.
11. **On the server,** every query a screen or sync uses has an index starting with `clinic_id`, and there is never one request per row.
