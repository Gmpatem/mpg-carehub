# MPG Care Hub

Hospital web application built as a static offline-capable PWA with a Supabase backend.

## Prerequisites (Windows)

- Git
- Node.js 24 or 26 LTS (`.nvmrc` is set to `24`; with `fnm`, run `fnm use 24`)
- pnpm 12 (`npm install -g pnpm@12`)
- Docker Desktop (for running Supabase locally)

## Install

```powershell
fnm use 24
pnpm install
```

Copy `.env.example` to `.env.local` and `.env.scripts.example` to `.env.scripts.local`, then fill in the local addresses and publishable/secret keys from `pnpm supabase:status` (never commit `.env.local` or `.env.scripts.local`).

## Local Supabase commands

Start Docker Desktop first, then:

```powershell
pnpm supabase:start      # Start local Supabase (excludes unused imgproxy, logflare, vector, supavisor)
pnpm supabase:status     # Show local API URL, Studio URL, and publishable/secret keys
pnpm supabase:reset      # Recreate local database and apply all migrations from scratch
pnpm supabase:functions  # Serve Edge Functions locally using .env.scripts.local
pnpm supabase:stop       # Stop local Supabase containers (keeps database backup)
```

Local services use API port **64321**, database **64322**, Studio **64323**, and test mail **64324**. These avoid the 5432x range reserved by Windows on the development computer. If existing ignored `.env.local` or `.env.scripts.local` files still point to `127.0.0.1:54321`, update only their local Supabase URL to `http://127.0.0.1:64321`; update a local database connection URL from port 54322 to 64322. Keep the keys and other settings unchanged. Android USB forwarding uses 4173 and 64321.

### After the computer restarts

1. Start **Docker Desktop** and wait until the Engine is running.
2. Run `fnm use 24`, then `pnpm supabase:start` to bring the local database and containers back up.
3. In a second terminal (if calling Edge Functions or MPG operator scripts), run `pnpm supabase:functions`.

## MPG operator scripts

Scripts refuse any non-local `SUPABASE_URL` unless `ALLOW_REMOTE_SUPABASE=true` is set intentionally. Always check the printed `Target Supabase:` URL before proceeding.

```powershell
# Create a new hospital and its first Admin (prints username and one-time password once)
node scripts/create-hospital.mjs --code palm-valley --name "Palm Valley Hospital" --colour blue

# Reset the password of the only active Admin (recorded in ops activity log)
node scripts/reset-only-admin.mjs --code palm-valley

# Mark a hospital (or --all) as restored by bumping data_version
node scripts/mark-restored.mjs --code palm-valley

# Create or remove an invented sample hospital (--mode small | full | remove)
node scripts/sample-hospital.mjs --mode small --code sample-small
node scripts/sample-hospital.mjs --mode full --code sample-full
node scripts/sample-hospital.mjs --mode remove --code sample-small
```

## Run the web app

```powershell
pnpm try        # Start Supabase + Edge Functions if needed, ensure palm-valley sample hospital, build, and serve at http://localhost:4173
pnpm try --new  # Recreate the palm-valley sample hospital with fresh one-time passwords
```

Or run the frontend dev server alone:

```powershell
pnpm dev
```

Open `http://localhost:4173/h/palm-valley/` for the sample hospital (after `pnpm try`), or `http://localhost:5173/gallery` for the component gallery (dev/test builds only).

## Test & Check

Run formatting check, linter, type check, design-system check, unit tests, and production build:

```powershell
pnpm check
```

Run database pgTAP tests and live server/Edge Function tests (requires `pnpm supabase:start` and `pnpm supabase:functions`):

```powershell
pnpm test:db
```

Run the Playwright end-to-end tests (builds the app first; install Chromium once with `pnpm exec playwright install chromium`):

```powershell
pnpm test:e2e
```

## Build

```powershell
pnpm build
pnpm preview
```
