# MPG Care Hub

Hospital web application built as a static offline-capable PWA.

## Prerequisites (Windows)

- Git
- Node.js 24 or 26 LTS (`.nvmrc` is set to `24`; with `fnm`, run `fnm use 24`)
- pnpm 12 (`npm install -g pnpm@12`)

## Install

```powershell
fnm use 24
pnpm install
```

Copy `.env.example` to `.env.local` when configuring Supabase keys later.

## Run

```powershell
pnpm dev
```

Open `http://localhost:5173/h/palm-valley/` or `http://localhost:5173/h/hill-clinic/` for the sample hospitals, or `http://localhost:5173/gallery` for the component gallery (dev/test builds only).

## Test & Check

Run formatting check, linter, type check, design-system check, unit tests, and production build:

```powershell
pnpm check
```

Run the design-system and boundary check on its own:

```powershell
pnpm check:design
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
