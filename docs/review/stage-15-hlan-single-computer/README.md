# Single-computer HLAN acceptance — 29 December 2026 UTC

The actual Windows Service and standard-user PWA integration passed the single-computer operational checks. **The overall acceptance gate remains open:** the complete working-tree unit suite has six failures, and physical multicomputer LAN testing is outstanding. This is evidence for review, not production approval.

## Environment and scope

- Windows 10 build 26300; PowerShell 7.7.0; Node 24.24.0; pnpm 12.30.1; Go 1.27.5 windows/amd64.
- Workspace: `E:\projects\MPG  Carehub`; branch: `stage-15-hlan-single-computer-acceptance`; starting HEAD: `1c5170b`.
- Actual synthetic hospital `palm-valley`, UUID `e4024502-24e5-4ef2-9b1e-f82ca532d3c3`; `clinics.is_sample = true` checked before fixture creation.
- Registered computer **HLAN-Single-01**, UUID `3fa58bba-40fa-47c8-b849-94456a7be77d`, department `cashier`, preferred coordinator enabled. Registration used the application login/PIN/computer-setup flow. A local sample-only administrative fixture update set coordinator and public-key metadata.
- A separate synthetic cashier account and persistent browser profile were created. No existing staff password or browser profile was replaced. Passwords, PINs, browser profile contents, tokens, and private keys are excluded from this report and its committed evidence.
- Local preview `http://localhost:4173/h/palm-valley/`; Supabase gateway `64321`, database `64322`; companion loopback `127.0.0.1:47821`, encrypted peer listener `47822`.
- Docker and local Supabase were already present. Required preview/companion ports were initially free. No installed Local Connect service existed. The launching Windows principal was **not** an administrator.
- No database reset, `pnpm try --new`, production access, firewall disablement, network-profile change, virtualization installation, or Windows reboot occurred.

The previously named `verify-hlan-live.mjs`, `verify-hlan-e2e.mjs`, and a checksum-bearing built package were not found in the searched workspace/Downloads/temporary evidence locations. Existing companion source and package-builder scripts were found. A new package was built from that source, checked against its generated manifest, and exercised. Equivalent actual-browser and multi-process harnesses are retained in the local evidence directory.

## Capability assessment

| Capability | Classification | Actual evidence / limit |
| --- | --- | --- |
| Windows service installation and automatic startup configuration | IMPLEMENTED AND VERIFIED | SCM reports Running / Auto / `NT SERVICE\CareHubLocalConnect`; real UAC approval used |
| Protected token and service signing/TLS keys | IMPLEMENTED AND VERIFIED | Restricted directory ACL; standard-user reads denied for all three credential files |
| PWA-to-companion authentication | IMPLEMENTED AND VERIFIED | Fresh browser public key enrolled at installation; non-exportable private CryptoKey stays in that browser's IndexedDB; authenticated `/peers` succeeds |
| Approved localhost origin and unauthorized-request rejection | IMPLEMENTED AND VERIFIED | Installed service returns 401 without proof/token and 403 for an unapproved origin; functional proof/replay tests pass |
| Accurate local service versus remote LAN availability | IMPLEMENTED AND VERIFIED | Service available true, authorized remote peers **0**, LAN available false; no fictitious remote coordinator |
| Online cashier work and authorized patient editing | IMPLEMENTED AND VERIFIED | Real UI patient, bill, cash payment, receipt PDF; offline patient edit subsequently confirmed by server |
| Independent offline work and offline PIN reopening | IMPLEMENTED AND VERIFIED | Actual gateway stopped; HTTP connection refused; local operations retained after closing/reopening the PWA |
| Cloud recovery and reconciliation | IMPLEMENTED AND VERIFIED | Four pending operations became authoritative `ok`; ledger marked cloud-confirmed only after server outcomes |
| Service stop/restart fallback and redetection | IMPLEMENTED AND VERIFIED | Cash payment synchronized while actual service stopped; same open page detected restarted service without reload |
| Device identity across controlled service restarts | IMPLEMENTED AND VERIFIED | Device UUID, Ed25519 public key and TLS certificate fingerprint match before/after |
| Encrypted, authenticated, pinned peer communication | IMPLEMENTED AND VERIFIED | Go functional tests and three real companion processes, on loopback only; wrong certificate pin rejected |
| Coordinator onward relay, direct fallback and duplicate handling | IMPLEMENTED AND VERIFIED | Multi-process lab, stable operation IDs, duplicate effect count one |
| Durable bounded peer backlog recovery | IMPLEMENTED AND VERIFIED | 32 operations recovered after sender and receiver restart; per-target cursors and retained identity |
| Physical cross-computer communication and firewall traversal | IMPLEMENTED BUT UNVERIFIED | One physical PC; no claim of Ethernet/Wi-Fi traversal |
| Automatic mDNS/DNS-SD discovery | NOT IMPLEMENTED | Source has discovery metadata and enrolled-endpoint probes, but no multicast discovery/advertisement implementation |
| Real physical coordinator failure and independent network fallback | IMPLEMENTED BUT UNVERIFIED | Process failure/fallback tested locally; separate machines/networks unavailable |
| Full Windows reboot persistence | IMPLEMENTED BUT UNVERIFIED | Startup and durable identity configured; reboot intentionally not authorized or performed |
| Production deployment readiness | PARTIALLY IMPLEMENTED | Test service installed; code signing, production HTTPS-origin/browser policy, and physical deployment remain unverified |
| Full workspace regression gate | PARTIALLY IMPLEMENTED | HLAN, database and selected browser checks pass; six complete-suite unit failures remain |
| Hospital onboarding wizard | NOT IMPLEMENTED in this stage | Explicitly outside this task; no wizard work started |

No second Windows test workstation was identified. If one becomes available, an isolated pair of Windows VMs would be a useful intermediate test before physical PCs. No virtualization platform was installed or configured.

## Actual Windows installation

The verified executable SHA-256 is:

`D0933D0F24E329DC7BB57AE4254128808C92CCE8EF8E9F00D291C6AF1E03417A`

It was checked against `SHA256SUMS.txt` before installation. The executable runs from `C:\Program Files\MPG CareHub\Local Connect`; persistent service state lives under `C:\ProgramData\MPG CareHub\Local Connect`.

The installer was invoked through `Start-Process ... -Verb RunAs -WindowStyle Hidden`, using genuine Windows UAC. Installation used the actual hospital/computer UUIDs above, `-Department cashier -Coordinator -ApprovedOrigins http://localhost:4173`, and the test browser's public key through `-BrowserPublicKeyHex`. No service token was handed to the browser.

SCM configuration and the supplied `deploy/verify-service.ps1` were checked after installation and restart. Crash recovery restarts after 5, 15 and 60 seconds. Data directory grants are limited to SYSTEM and Administrators (Full Control), and the named service account (Modify). Ordinary staff cannot read `local-token`, `device-identity.json`, or `tls-key.pem`.

The inbound rule permits only the installed program, TCP 47822, **Private** profile and **LocalSubnet** remote addresses. There is no rule opening loopback 47821 to the LAN. The existing network profiles remained Public. Real network traversal on those Public profiles is therefore not claimed.

See [installation verification](service-installation-verification.txt), [restart verification](service-restart-verification.txt), [firewall scope](firewall-scope.json), [credential access checks](standard-user-credential-access.json), and [installed request rejection checks](installed-service-rejections.jsonl).

## Real operational evidence

Three completed UI scenarios produced **three patients, three visits/bills, and three payments**, each for 2,000 XAF: online, gateway-offline, and companion-stopped. One synthetic patient's occupation was also edited through the UI. The final authoritative query found exactly **10 operations, all `ok`, and zero pending local operations**. IDs and counts were checked against the expected records, rather than merely observing a success toast.

The offline chain retained these exact operation IDs across close/reopen and synchronization:

| Operation | Stable ID | Authoritative sequence |
| --- | --- | --- |
| Patient creation | `5180059d-6d8d-4588-8502-ac0652689d8d` | 1626 |
| Visit/bill creation | `6b2b5d9b-1070-478c-a264-a3724c58a98e` | 1627 |
| Payment | `cf8c9cda-4026-40e0-995e-245be0184ac1` | 1628 |
| Patient update | `b4eec0d5-b331-43d5-891f-26d499ac98ed` | 1629 |

While offline, their ledger state was saved-locally/cloud-pending; it was not cloud-confirmed by a local service ACK. After authoritative `push_ops` results, all four ledger entries had cloud-confirmed state, matching server sequences and original staff identity. The expected patient, visit and payment IDs appeared once each. The patient update's final occupation value was checked on Supabase.

`off` was sent to the already-running `pnpm try` process. This stopped the gateway container, and an actual request to `http://127.0.0.1:64321/auth/v1/health` failed with connection refused. Local Connect stayed running with zero peers. The PWA saved a patient, bill and payment, downloaded its receipt PDF, reopened with the existing offline PIN, and displayed saved records. `on` restored the gateway; pending count fell from four to zero. Sync timestamps advanced following actual successful exchanges, not health probes. Connectivity mode changes use the existing hysteresis; snapshots taken immediately during a transition can retain the previous mode while the selected route has already changed.

The actual Windows service was then stopped using `Stop-Service CareHubLocalConnect`. A third patient/bill/payment was saved and synchronized over Supabase while the companion was unavailable. `Start-Service CareHubLocalConnect` restored it; the **same open page** detected it without a browser reload or ordinary-user elevation. Identity before and after matches in [before](service-identity-before.json) and [after](service-identity-after.json).

Screenshots: [authenticated companion, zero peers](02-service-authenticated.png), [online payment](03-online-payment-complete.png), [offline payment](05-offline-payment-complete.png), [offline PIN reopening](06-offline-reopened-pin.png), [offline patient edit](07-offline-patient-update.png), [cloud recovery](08-recovered.png), [payment with service stopped](04-service-down-payment-complete.png), and [redetection without reload](05-service-restarted-without-page-reload.png).

Sanitized state, ledger and final authoritative counts are in [browser evidence](browser-evidence.jsonl).

## Multi-process loopback lab

Three compiled companion processes used synthetic lab identities and separate loopback HTTP/TLS port pairs: 47831/47832, 47841/47842, and 47851/47852. Each had separate temporary durable state. Enrollment used their actual generated Ed25519 public keys and TLS fingerprints. The real installed service on 47821/47822 was not reused as a fake remote peer.

Checks passed for cashier → coordinator → pharmacy relay, duplicate effect count one, conflicting operation content rejection, missing local authentication, unapproved origin, altered payload rejection, coordinator process shutdown/direct fallback, and 32 queued operations recovered after sender and receiver restart. Go tests additionally cover unsigned/revoked/wrong-hospital messages, browser-proof replay rejection, a wrong TLS certificate pin, store-phone restrictions, and bounded relay pages. This is functional interoperability testing with established cryptographic APIs.

The lab cleanup initially waited a second time for an already-exited process. The harness was corrected, only its identified temporary children were stopped, and the entire lab reran successfully with exit code 0. All six temporary lab ports were then checked for cleanup. See [loopback evidence](loopback-evidence.jsonl) and [Go tests](go-tests.txt).

These are **three processes on one PC**, not three computers. Genuine physical discovery, two separate Windows PCs, Ethernet/Wi-Fi firewall traversal, physical remote coordinator failure and independent internet fallback across disconnected networks remain unverified.

## Defects corrected during testing

1. **Windows Edge Functions startup:** the CLI/Docker E-drive copy failed. `scripts/try.mjs` now prepares a C-drive temporary functions/config workspace and launches the installed CLI directly through Node with structured arguments. Database files and environment files are not mirrored. The original ignored environment file is passed directly. No reset was needed.
2. **Browser authentication gap:** the protected service required a token that the PWA could not obtain. A non-exportable browser-owned P-256 key now signs bounded, timestamped, nonce-protected requests; installation trusts its public key. The browser capability cannot enroll peers. The service root token and LAN private keys stay protected.
3. **Coordinator onward relay:** accepted peer envelopes previously stopped at the coordinator inbox. They now enter its durable onward relay queue.
4. **Backlog recovery:** bounded per-target delivery cursors now retry after peer recovery, advancing only after accepted peer ACKs. Fresh transport message IDs preserve stable business operation IDs. The lab verifies restart recovery and duplicate suppression.
5. **Windows installer account quoting:** the first genuine install returned error 1057 because the virtual-account argument contained embedded quote characters. Correcting the argument allowed installation. Upgrade ordering now stops an existing service before replacing its executable; JSON is written without a UTF-8 BOM.
6. **Reconciliation on browser restart:** pending ledger entries are restored even when there are no remote peers. A regression test covers restore and authoritative confirmation.

The working tree already contained substantial uncommitted HLAN, authentication, patient-record and notification implementations at task entry. Those unrelated changes were preserved. This review commit contains the isolated startup repair and acceptance evidence; the companion/PWA corrective edits remain in the existing local implementation tree for its own source review. The report's runtime results refer to that tested working tree, not a claim that starting HEAD already contained HLAN.

## Regression results and remaining gate

| Check | Result |
| --- | --- |
| Go `go test -count=1 -v ./...` | PASS, 14 top-level tests |
| Go `go vet ./...`, `go build` | PASS |
| Final focused HLAN/startup/lan-provisional unit run | PASS, 22 tests in 6 files |
| Receipt PDF unit run with focused checks | PASS in the focused run; long receipt times out under the full-suite load |
| Local pgTAP | PASS, 179 assertions in 11 suites |
| Cashier receipt + office navigation browser regressions | PASS, 5 tests |
| TypeScript / production build | PASS; final main entry 306.80 kB gzip in the combined working tree |
| Lint | PASS exit code, with existing warnings |
| Architecture/design check | PASS, 452 files |
| Complete unit suite, two-worker rerun | **FAIL: 459 passed, 6 failed, 465 total** |

The six remaining full-suite failures are listed in [unit regression summary](unit-regression-summary.txt):

- `src/db/cashier.test.ts`: the migration test expects Dexie version 16; existing staff-session work introduces version 17.
- `src/i18n/keysExist.test.ts`: existing notification event code refers to three missing `common:toast` keys.
- `src/lib/cn.test.ts`: existing styling changes removed recognition of `toast-min`.
- Two `src/components/shared/shared.test.tsx` cases fail on existing toast timer/stack behavior.
- `src/lib/paperPdf.test.ts`: the 120-line receipt pagination test exceeds its existing 5-second limit under the full-suite load. It passed in a focused run. Its timeout was not increased or suppressed.

No failing assertion was skipped, deleted, weakened or marked as passed. These failures prevent declaring the full workspace accepted. They were preserved for review rather than overwriting the concurrent patient/notification implementation.

The normal `supabase test db` command also encountered Docker's E-drive test-volume mount error. The existing `pg_prove:3.36` image was run with a C-drive copy on the existing isolated Docker network; the existing local container password was passed in memory, never printed or committed. All tests used their existing rollback transactions. The temporary test container was removed.

A production rebuild during one preliminary browser attempt removed old dynamic asset filenames and caused a chunk-load error in that old page. That attempt was not counted as a service-failure result. The browser was reopened after the build, and the complete stop/payment/start sequence was repeated successfully without a reload during the counted sequence. A later final-health poll met the application's normal inactivity lock, not a service failure; the earlier successful lifecycle evidence and authoritative database counts are retained.

## Executed command record

All commands targeted the local sample environment. Paths with identities are given above; no credential values are included below.

```powershell
Set-Location -LiteralPath 'E:\projects\MPG  Carehub'
fnm env --shell powershell | Out-String | Invoke-Expression
fnm use 24
pnpm try
# Existing process input: off; later on

$env:Path = 'C:\Program Files\Go\bin;' + $env:Path
Set-Location -LiteralPath '.\companion\local-connect'
go test -count=1 -v ./...
go vet ./...
go build -o '..\..\.tmp-hlan-final.exe' .
.\test-package\build-test-package.ps1 -OutDir $package
Get-FileHash (Join-Path $package 'carehub-local-connect.exe') -Algorithm SHA256
# Compare against package/SHA256SUMS.txt; abort on mismatch.

# Genuine UAC, then install-and-control.ps1 invokes:
Start-Process (Get-Command pwsh).Source -Verb RunAs -WindowStyle Hidden -ArgumentList $helperArguments
& (Join-Path $package 'deploy/install-service.ps1') -HospitalId $reg.hospitalId -DeviceId $reg.deviceId -Department cashier -Coordinator -BrowserPublicKeyHex $reg.publicKeyHex -ApprovedOrigins 'http://localhost:4173'
& (Join-Path $package 'deploy/verify-service.ps1')
Stop-Service CareHubLocalConnect
Start-Service CareHubLocalConnect

# Standard-user Node/Playwright harnesses in the local evidence directory:
node $acceptanceRunner
node $loopbackRunner

Set-Location -LiteralPath 'E:\projects\MPG  Carehub'
pnpm --config.verify-deps-before-run=false exec vitest run
pnpm --config.verify-deps-before-run=false exec vitest run --maxWorkers=2
pnpm --config.verify-deps-before-run=false exec vitest run src/sync/hybrid tests/unit/local-functions-workspace.test.ts tests/unit/edge-functions-start.test.ts src/db/lanProvisional.test.ts
pnpm --config.verify-deps-before-run=false exec vitest run src/sync/hybrid src/db/lanProvisional.test.ts tests/unit/local-functions-workspace.test.ts tests/unit/edge-functions-start.test.ts src/lib/paperPdf.test.ts
pnpm --config.verify-deps-before-run=false exec supabase test db
# Mount failure: copy existing tests through a C-drive temporary directory,
# run existing pg_prove image on supabase_network_MPG_Carehub, then remove it.
docker exec -e "PGPASSWORD=$pgPassword" $runnerName sh -c 'pg_prove -h db -U postgres -d postgres /tmp/tests/*.sql'
pnpm --config.verify-deps-before-run=false exec playwright test tests/e2e/cashier-receipts.spec.ts tests/e2e/office-navigation.spec.ts
pnpm --config.verify-deps-before-run=false lint
pnpm --config.verify-deps-before-run=false typecheck
pnpm --config.verify-deps-before-run=false check:design
pnpm --config.verify-deps-before-run=false build
```

Local diagnostic artifacts, the package/manifest, complete harness scripts, fresh profile and additional uncommitted raw logs are retained under:

`C:\Users\eleur\.codex\visualizations\2026\12\27\01a2b5f1-6069-7713-a04b-d6fcce9dec62\hlan-single-computer`

This directory contains test-profile credentials and protected test-instance state; **do not upload the whole directory**. Only the sanitized evidence linked from this report is intended for the review commit.

The Supabase gateway is back online. Local Connect remains installed and running for continued testing. Its temporary elevated control helper finished. The remaining acceptance decision requires review of the six unit failures and later multicomputer deployment evidence.
