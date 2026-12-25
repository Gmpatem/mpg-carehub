BUILD RUN: STAGES 5 TO 7 IN ONE GO
MPG Care Hub is a hospital management app for small hospitals and clinics in Cameroon. The owner wants a complete, working app to show, soon. The details are checked in one round after Stage 7.

ORDER
1. docs/prompts/step-4-fixes.md, on stage-4-cashier
2. docs/prompts/step-5.md, on stage-5-pharmacy-stock, made from stage-4-cashier
3. docs/prompts/step-6.md, on stage-6-admission, made from stage-5-pharmacy-stock
4. docs/prompts/step-7.md, on stage-7-reports, made from stage-6-admission
5. The final round, at the end of this file

GO ON BY YOURSELF
- For this run, this file replaces rule 6 in AGENTS.md ("one stage at a time, then stop and wait for review"). After each stage, push, open its pull request into the branch of the stage before (Stage 5 into stage-4-cashier, and so on), and start the next stage at once. Do not merge anything into main. Do not wait for GitHub Actions or for an answer.
- If something is unclear, choose the simplest way that fits docs/SPEC.md and docs/DESIGN.md, build it, and write the choice in docs/build-progress.md.
- Stop only if going on would lose data or make money or stock wrong, or if you truly cannot continue. A question, a slow test or a small fault is no reason to stop.
- If a later stage needs a fix in an earlier one, make the fix on the present branch.

KEEP YOUR PLACE
- docs/build-progress.md is your notebook: which numbered part of which stage is done, the choices made, what was left out, and faults seen but not fixed. Update and commit it after each numbered part.
- If you start in a new chat, read it first and go on from there.

WHAT MATTERS
- Build the full normal work of each stage with the right screens, as in the pictures. No rare cases, no extra polish, no new speed tests.
- Money, stock, permissions and saved work must be right now, and have the tests listed in each step.
- docs/SPEC.md, docs/ARCHITECTURE.md and docs/DESIGN.md decide every rule. If a picture and DESIGN.md differ, DESIGN.md wins. Read all three once at the start of the run, then for each stage only the parts named under READ. Do not edit SPEC.md, DESIGN.md, docs/design or docs/prompts.
- The way of working in the code stays as it is in Stage 4: one file for each op, one database function, one local change, texts in both languages, forms saved with their draft in one transaction.

TESTS DURING A STAGE
- While you work: only the tests of what you change.
- At the end of a stage, once: pnpm check, the database and server tests without the big benchmark, and the browser tests of this stage only, such as "playwright test tests/e2e/stage5-". Add a script "test:db:quick" that is test:db without the test "seeds full benchmark hospital". Do not change or remove that test.
- Do not run the whole browser suite or the big benchmark before the final round.
- After a failure, run only the tests that failed.
- A speed limit that fails is written in docs/build-progress.md and does not stop you. Do not change a limit. Never skip, weaken or delete a test.
- Do not run "pnpm try --new" before Stage 5 part 10. It replaces the local test hospital, and that is allowed from then on.

ALWAYS
- Everything stays on this computer. Never run "supabase login", "supabase link", "supabase functions deploy", "supabase config push", or any command with --remote or --linked.
- Never commit secrets, passwords or real patient data. All sample names are invented.
- Do not add a package.
- Each pull request: what was built in a few lines, and a picture of each new screen in English. No long tables.

FINAL ROUND, after Stage 7, on stage-7-reports
1. Run pnpm check, pnpm test:db and pnpm test:e2e in full, once.
2. Fix what fails, running only the tests that failed. A speed limit is only written down.
3. Run "pnpm try --new" and go through the steps under TRY IT of Stages 5, 6 and 7 in the browser. Repair what does not work.
4. Push. Then report to the owner in at most 15 lines, in simple words: what works, what does not, the links of the pull requests, and the steps to open the app and show it. Do not merge.
