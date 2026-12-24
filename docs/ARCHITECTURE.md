# Architecture

Where code lives, what each part may use, and where to go to change something. `docs/SPEC.md` decides what the app does. `docs/DESIGN.md` decides how it looks. This file decides how the code is organised. Read all three before writing code.

The aim: every change has one obvious place, and a change in one place does not break another.

## Stack

- React 19, TypeScript 7 in strict mode, Vite 8, React Router 8 in library mode
- vite-plugin-pwa 2, Tailwind CSS 4, shadcn/ui, lucide-react icons, and the Public Sans font from `@fontsource-variable/public-sans`
- Dexie 4 with dexie-react-hooks, React Hook Form, Zod 4
- i18next with react-i18next
- read-excel-file and write-excel-file, never the npm `xlsx` package
- Supabase: Postgres, Auth, Edge Functions and Realtime Broadcast, with the Supabase CLI for migrations
- Vitest, Playwright and pgTAP database tests, oxlint, Prettier, pnpm with the lockfile committed

Ask in the pull request before adding any other package.

## Folders

| Folder | Holds | May import from |
| --- | --- | --- |
| `src/app` | Routes, app shell, the one menu list | Everything except Supabase and Dexie packages |
| `src/features/<area>` | Screens of one area, and parts only that area uses | components, db, sync, rules, i18n, config, lib |
| `src/components/shared` | Our own components, such as Money and Status. They get their words as props | components/ui, config, lib |
| `src/components/ui` | Basic shadcn/ui parts | lib |
| `src/styles` | `tokens.css` and the files that load it | Nothing |
| `src/rules` | Calculations and permissions, as plain functions | lib |
| `src/db` | Dexie tables and every local query, given to screens as hooks | rules, config, lib |
| `src/sync` | Ops, sending, receiving, and every call to Supabase | db, rules, config, lib |
| `src/i18n` | `en` and `fr`, one JSON file per area | config |
| `src/config` | Product name, environment, server address | Nothing |
| `src/lib` | Small helpers with no knowledge of hospitals | Nothing |
| `supabase` | Migrations, Edge Functions, database tests | Separate from `src` |

The areas are `auth`, `cashier`, `patients`, `pharmacy`, `inventory`, `reports` and `settings`.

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

| To change | Go to |
| --- | --- |
| Anything about the look | The table in `docs/DESIGN.md`, section 13 |
| Any visible word | `src/i18n/en` and `src/i18n/fr` |
| The product name | `src/config/brand.ts` |
| A hospital's name, logo, colour or installed icon | Settings in the app. No code. One server function writes the public brand files |
| The server address | The `.env` file, read only in `src/config` |
| A setting a hospital chooses, such as room charges, unpaid dispensing or expiry warnings. Also its currency, time zone, payment methods and modules | The `clinics` table, read only through `src/db/hospital.ts` |
| How a total, balance, room charge or stock figure is worked out | `src/rules`, and the matching database function if there is one |
| Who may do what | `src/rules/permissions.ts` and its matching database table |
| What happens when something is saved | The op's one file in `src/sync/ops`, and its one database function |
| How a barcode scan is recognised | `src/lib/scanner.ts`, the only key listener for scans. Each screen says what a scan does there |
| How open, checked or selected states are recognised in shadcn/ui parts | `src/styles/states.css` |
| A menu entry | The menu list in `src/app` |
| A screen | Its area in `src/features` |

## One source for rules that matter

- **Hospital settings:** never write a hospital's choice into a screen. No code may test for a hospital, country or currency by name.
- **Hospital address:** every route sits under `/h/<code>/`. The code is read from the address in one file in `src/config`, and routes, the local database name and the login all use it from there. Never build an address by hand.
- **The person at work:** one place in `src/sync` knows who is unlocked and holds one login per person. Every op, draft and menu takes the person from there. Nothing about access is tied to the computer.
- **Modules:** each area is one module with a code. The menu, the routes and `push_ops` all check the business's list of modules. The codes are `cashier`, `patients`, `pharmacy`, `inventory`, `reports` and `settings`. A module can have several menu entries: Close the day belongs to `cashier`, and Admitted belongs to `patients`. Only `pharmacy` and `inventory` can be off, and they are switched together.
- **Money:** one function in `src/lib` formats amounts from a currency and a language, and one function in `src/rules` works out bill totals. Never write `XAF` in a screen or component.
- **Permissions:** one table of role and action in `src/rules/permissions.ts`, and one in the database. The database decides. A test fails if the two differ.
- **Ops:** one file per op, holding its Zod shape and its local change. On the server, `push_ops` checks access and then calls one database function per op.
- **Repeated calculations:** where the server also calculates, such as room nights at discharge, both sides are tested with the same list of examples.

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

## Adding a new area

1. Create `src/features/<area>`.
2. Add its route and menu entry in `src/app`.
3. Add its permissions, on both sides.
4. Add its words in English and French.
5. Add its ops, tables and tests.

No existing area should need a change.

## Checks that protect this

`pnpm check` and GitHub Actions fail when a boundary is broken.

- **Folder boundaries, design and words:** `scripts/check-design.mjs`, run by `pnpm check:design`. It is already in the repository. Do not write a second check for the same thing.
- **Packages, circular imports and refreshing:** oxlint, with these rules. Tested with oxlint 1.98 on this repository. Tests are exempt, because a test may reload the page to prove something.

  ```json
  {
    "plugins": ["react", "typescript", "oxc", "import"],
    "rules": {
      "import/no-cycle": "error",
      "no-restricted-globals": ["error",
        { "name": "fetch", "message": "Only src/sync uses the network" },
        { "name": "setInterval", "message": "Only src/sync has a repeating timer" }
      ],
      "no-restricted-properties": ["error",
        { "property": "reload", "message": "Never reload the page: fix the query" },
        { "object": "window", "property": "fetch" },
        { "object": "window", "property": "setInterval" }
      ],
      "no-restricted-imports": ["error", { "patterns": [
        { "regex": "^@supabase/", "message": "Only src/sync calls Supabase" },
        { "regex": "^dexie", "message": "Read through src/db" }
      ] }]
    },
    "overrides": [
      { "files": ["src/sync/**"], "rules": {
        "no-restricted-globals": "off", "no-restricted-properties": "off", "no-restricted-imports": "off"
      } },
      { "files": ["src/db/**"], "rules": {
        "no-restricted-imports": ["error", { "patterns": [
          { "regex": "^@supabase/", "message": "Only src/sync calls Supabase" }
        ] }]
      } },
      { "files": ["tests/**", "src/**/*.test.{ts,tsx}"], "rules": {
        "no-restricted-globals": "off", "no-restricted-properties": "off", "no-restricted-imports": "off"
      } }
    ]
  }
  ```

  Keep the React rules the setup already has. Code that applies an app update or signs out may reload, and lives in `src/sync`.
- **Behaviour and speed:** the tests and limits in `docs/SPEC.md`, for every screen that exists. They run against the built app.
- **Pictures:** Playwright compares the gallery and main screens with saved pictures, as `docs/DESIGN.md` section 13 describes.

Never switch off a check for one line or file to make it pass. If a boundary gets in the way, write why in the pull request.

## Rules for every stage

1. The app is static files only. No Next.js, server rendering, or Vercel or Cloudflare functions. It must deploy unchanged to either host.
2. Every change goes through an op and `push_ops`. The app never writes to a Supabase table directly.
3. Turn on Row Level Security for every table. Give `authenticated` only the read access it needs, and give `anon` nothing. Write every grant in a migration.
4. Database functions that run with raised rights set an empty `search_path`, check the caller first, and have execute permission removed from `public` and `anon`.
5. Use Supabase publishable and secret keys, not the old `anon` and `service_role` keys. The secret key lives only in Edge Functions and local scripts. Never commit a secret.
6. Money is an integer in the currency's smallest unit, and quantities are integers. Never use floating-point numbers for them.
7. Never edit or delete a payment or stock movement. The one exception is stated in the spec's Ground rules.
8. All visible text comes from the English and French files. List French text you are unsure of in the pull request.
9. Use invented data only. Never include real patient or staff names.
10. Prefer simple, readable code. Do not build anything the spec lists as not in the test version.
11. Do not skip, weaken or delete a test to make checks pass.
12. Do not invent or change the design. If `docs/DESIGN.md` lacks something a screen needs, use the closest existing component and say so in the pull request.
13. If something is unclear, or two documents conflict, do not guess. Write the question in the pull request and continue with the parts that are clear.

## Delivering a stage

- Work on a branch named `stage-N-short-name`, with small, clear commits.
- Open one pull request per stage, then stop and wait for review. Do not start the next stage.
- A stage that breaks a behaviour rule or speed limit from `docs/SPEC.md` fails its review, even if everything else works.
- In the pull request, write what you built, how to run it, the measured speed figures beside their limits, screenshots of each new screen at 1366 × 768, which "Done when" points pass, anything unfinished, and your questions.
