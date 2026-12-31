# STATUS: start here (rewritten 2026-12-17)

One page of what is true now. History lives in `docs/progress.md` (dated log), `docs/decisions.md`, git, and `archive/`. On a mismatch between a doc and the live system or code, flag both values. The portal (`crm/`, portal.kyneticai.com) is the source of truth for lead, client and call data. Twenty is a frozen read-only safety copy (its notes and tasks are in `docs/roadmap/`).

## Operating mode (Abdullah, 2026-12-16)
Building, not planning. The specs in `docs/saas/` are approved and build threads execute them. One coordinator owns the portal build: it audits, plans, opens build threads, and merges a PR with a merge commit once it is built, tested and green on CI. That merge needs no approval. Merging is not deploying.
- Working plan: `docs/saas/COORDINATOR-PLAN.md` (threads, order, per-phase percent done).
- Thread blocks and status lines: `docs/saas/BUILD-EXECUTION.md`.
- End goal and phases: `docs/saas/SAAS-ROADMAP.md`. Phase 0 tasks: `docs/saas/PHASE-0-PLAN.md`.
- At most 4 build threads run at once. New migrations take numbers from 1300 upward (`BUILD-EXECUTION.md` section 1b).

## Product direction
A fully productized back end that Kynetic runs for each client, in place of tools like GoHighLevel. It is sold as part of the consulting service, not as a standalone SaaS (DN-25). Each client gets its own Composio sub-account so the client's AI can call every tool over MCP. Client automations run on self-hosted n8n for the first few clients, then move to custom code. Kynetic runs on its own portal as tenant zero (`docs/saas/AGENCY-SIDE-SPEC.md`). Open decisions: `docs/saas/DECISIONS-NEEDED.md`.

## What is live (read 2026-12-17 02:45 UTC)
- `https://portal.kyneticai.com/api/health` returned `status: ok`, database ok, worker ok and **commit `9574f06a652e84085fcc6e963e0161386a41f320`**. That commit is now an ancestor of `main` (the release line was merged in P0-17), so the Dec 11 line mismatch is resolved.
- Production migrations stop at `1099`. Main has 42 more (1100 to 1241). None of the Phase 0 to 6 code is live. The first deploy (P0-14) applies all of them and needs Abdullah's named yes on an exact commit.
- `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` were last recorded as set. Not re-read here. Both stay as they are until Abdullah says otherwise.
- `scripts/verify-deploy.sh` exists (S1-01, 9 post-deploy checks, `--rehearsal` in CI); Abdullah confirmed the 9-check list on 2026-12-31. The deploy process is `docs/runbooks/deploy.md` plus `portal-new-deploy` on the VPS.

## Build state (main `d88a10a`, 2026-12-17)
| Phase | Built on main | Open PR |
|---|---|---|
| 0 Safety and checks | 16 of 21 tasks; the other 5 are Abdullah's (below) | none |
| 1 Texting and calls | about 90%; quiet hours (SPEC-1-09) and recording screens left | none |
| 2 Booking and reviews | about 70%; external calendar sync (SPEC-2-05) has no code | none |
| 3 Money | about 35% | #334 quotes, invoices, deposits |
| 4 Workflows, agents, Composio | about 50%; agent runtime not started | none |
| 5 Forms and pages | about 30% | #335 surveys, landing pages |
| 6 Email and PWA | about 25% | #337 email budget, #332 PWA |
| 7 Custom domains and admin | specs only | none |
Detail and the remaining threads: `docs/saas/COORDINATOR-PLAN.md`.

## Code facts (counted from the repo 2026-12-17)
- `crm/`: Next.js 16, React 19, TypeScript 7, Bun, Drizzle, pg-boss 12, Zod 4. 115 migration files up to `1241`, 353 unit and integration test files, 57 browser spec files. Checks: `bun run verify` in `crm/`.
- `spec-trace` checks Phases 0 to 7 (T0-T). Untested ids sit on per-phase pending lists in `docs/saas/specs/phase-<n>/TRACE-PENDING.txt`; on 2026-12-17 the counts were 0, 34, 48, 26, 43, 37 and 49 for Phases 1 to 7.

## CI
- Docker Hub rate limits broke CI on Dec 16. #338 (merged 2026-12-17) pulls postgres and node images from the ECR Public mirror. Thread C-1 then dropped the `# syntax=docker/dockerfile:1` line from `crm/deploy/Dockerfile` and pointed the Oracle runner trial builds at the same mirror, so CI pulls nothing from Docker Hub. The VPS compose files still name Docker Hub images; they run on the server, not in CI.
- Main's e2e fails on the SPEC-2-02-A11 booking page accessibility test and has one flaky pipeline drag test (thread C-2).
- The repo is public, so hosted Actions minutes are free. Making it private moves CI onto metered minutes (about 1,800 of 2,000 used in 30 days when last counted), so P0-18 (CI on the Oracle runner, `docs/saas/runbooks/ci-runner.md`) follows right after.

## Waiting on Abdullah, in order
1. Rotate the Cal.com API key named in the P0-21 secrets scan report (it is in public git history), or confirm it was rotated.
2. P0-06: lock the MCP admin key to the VPS IP.
3. P0-09: staging on the Oracle box (`docs/runbooks/staging.md`).
4. P0-13: observability drill and external uptime check.
5. P0-05: read-only A/B isolation run with two test clients on production (KI-006).
6. Make the repo private, then P0-18 starts the same day.
7. Before the first deploy, enroll Google sign-in and the authenticator in a private window.
8. P0-14: a named yes on the exact main commit to deploy.
9. P0-08: send the counsel package. Real texting and calls stay off until counsel answers.
10. Which payment processor the first two remodeler clients use (DN-02 follow-up), so processor adapters (T3-B) can start.
11. Branch triage: yes or no on the old PRs and merged branches (`docs/saas/BRANCH-TRIAGE-PROPOSAL.md`). Nothing is deleted without it.
12. Composio callback secret (T4-B2): when the first client's tools are approved, set `COMPOSIO_CALLBACK_SECRET` (32 or more random characters) in the production environment file, then `COMPOSIO_CALLBACK_ENABLED=true`. Not needed for the first deploy; the flag is off and the code is stub only.

## Hard rules in force
No live-system change without a named yes. No deploy without an explicit yes. No-touch: Nora, Emily, the live ElevenLabs Alex agent, Kynetic Restoration Demo records, `.env` and secrets. No feature that places AI cold calls, sends cold SMS at scale or drops ringless voicemail. Outreach is phone only by a human until three clients are signed. DNC scrub, stored consent and quiet hours are required. Full list: `CLAUDE.md`, `AGENTS.md`, `KYNETIC_CONTEXT.md`.

## Other open items
- Scraping SOP (Abdullah is writing it); scraper work is on hold.
- Pricing is not set (DN-19). Nothing in the docs assumes a price.
- n8n license: a written answer is needed before the third client.

## Where to read next
`docs/saas/COORDINATOR-PLAN.md`, `docs/saas/README.md`, `docs/progress.md`, `docs/decisions.md`, `docs/known-issues.md`, `KYNETIC_CONTEXT.md`. The Dec 11 planning-only version of this page is in git history.
