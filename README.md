# MPG Care Hub

Hospital web application built as a static offline-capable PWA.

## Prerequisites (Windows)

- Git
- Node.js 24 or 26 LTS (`.nvmrc` is set to `24`)
- pnpm 12 (`npm install -g pnpm@12`)

## Install

```powershell
pnpm install
```

Copy `.env.example` to `.env.local` when configuring Supabase keys later.

## Run

```powershell
pnpm dev
```

## Test

Run formatting check, linter, type check, unit tests, and production build:

```powershell
pnpm check
```

Run the Playwright offline E2E test (install Chromium once with `pnpm exec playwright install chromium`):

```powershell
pnpm test:e2e
```

## Build

```powershell
pnpm build
pnpm preview
```
