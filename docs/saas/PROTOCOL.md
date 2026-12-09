# Build protocol

Carried over and tightened from the retired Nov 12 phase protocol (still in git history before 2026-12-09). The addition: every step starts from an approved spec.

## The loop (one phase, one branch)

1. **Read.** The phase plan, the module spec (approved), `docs/STATUS.md`, `docs/known-issues.md`, and the `crm/` code the module touches. Check `origin/main` for newer work first.
2. **Branch.** One branch per module or small group of modules, off the latest `main`. Never rewrite history, never force-push, never commit to `main` directly.
3. **Tests first.** Each acceptance line has an id (`SPEC-<phase>-<nn>-A<k>`). Write or stub its test before or with the code (`TEST-STRATEGY.md`).
4. **Small commits.** One concern per commit. Author and committer `abdullah-kynetic <abdullah@kyneticai.com>`, no AI trailer, no `Co-authored-by` (`CLAUDE.md`). Check `git log -1 --format='%an <%ae> / %cn <%ce>'` before pushing.
5. **Verify.** `bun run verify` in `crm/` (`verify:quick` while iterating, `verify:e2e` when pages changed). Fix failures at the cause. Never skip, delete or loosen a test to get green.
6. **PR.** Merge commit only, when CI is green and there are no conflicts. Merging is not deploying.
7. **Record.** Dated entries in `docs/progress.md`, `docs/decisions.md`, `docs/known-issues.md` (skill `build-log`), and update the flow map status for every row touched.
8. **Report.** What passed (with the verify table), what could not be checked and is therefore **not verified**, and the exact live steps that need a yes.

## Step loop

For each numbered step in a plan: finish it, test it, commit it, tick it, push, then next. A new thread resumes at the first unticked step. A step marked STOP waits for a yes; later independent steps continue.

## Stop rules (the only reasons to come back early)

- A live step: deploy, server or VPS change, bucket change, n8n activation, provider key, DNS, Stripe, a real call, text or email. List the exact change and wait for a yes.
- A decision only Abdullah or counsel can make (`DECISIONS-NEEDED.md`).
- The same failure survives five distinct fix attempts.
- A hard rule would be broken.
- A change would touch a no-touch item: Nora, Emily, Retell agent tools, the live ElevenLabs Alex agent, Kynetic Restoration (Demo) records, AA Auto Body in cleanup work, `.env` files or secrets.
- A spec turns out to be wrong or incomplete: stop, amend the spec, get it re-approved, then continue. No quiet deviations.

## What verify does not cover

The Docker image build (CI does it), anything on the VPS, provider behavior, n8n, and whether a page looks right. Pages get screenshots at desktop and 390 px and an accessibility scan. Provider behavior is covered only by recorded smoke tests.

## Deploy hand-off

After the report: check `origin/main`, take the pre-deploy dump, deploy the exact commit, check `https://portal.kyneticai.com/api/health`, roll back only on deploy or health failure. Each step waits for a yes.

## Concurrency

At most two build threads at once. Order constraints are in `SAAS-ROADMAP.md`. If two threads add migrations, the second to merge renumbers.
