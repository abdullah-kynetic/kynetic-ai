# STATUS: start here (rewritten 2026-12-11)

One page of what is true now. History lives in `docs/progress.md` (dated log), `docs/decisions.md`, git, and `archive/`. On a mismatch between a doc and the live system or code, flag both values. The portal (`crm/`, portal.kyneticai.com) is the source of truth for lead, client and call data. Twenty is a frozen read-only safety copy (its notes and tasks are in `docs/roadmap/`).

## Operating mode (Abdullah, 2026-12-11)
Planning and documents only. Every spec in `docs/saas/` is perfected before any build. No Phase 0, no code for the SaaS build until he says so. Building happens later in separate threads. Entry point for the plan: `docs/saas/README.md`.

## Product direction (2026-12-09)
Productize the portal into Kynetic's own multi-tenant agency SaaS (the GoHighLevel sub-account model), instead of white-labeling GoHighLevel. Priorities in order: (1) map the full information flow, (2) a back end that actually works end to end, (3) premium design. Kynetic runs on its own portal as tenant zero (`docs/saas/AGENCY-SIDE-SPEC.md`). Decisions made and still open: `docs/saas/DECISIONS-NEEDED.md`.

## What is live (read 2026-12-11)
- `https://portal.kyneticai.com/api/health` returned `status: ok`, database ok, worker ok (heartbeat 3 s) and **commit `9574f06a652e84085fcc6e963e0161386a41f320`**. `/admin` returned 401, so sign-in is enforced.
- **Mismatch to resolve.** `9574f06a` (2026-12-01) is on `origin/release/aa-sidebar-pricing-followups`, **not on `main`**. It is 12 commits ahead of `main` and `main` is 21 commits ahead of it. `main` is `0c2423d8` (2026-11-30). The standing rule says `main` is the single build for production. Someone deployed the release branch. Decision needed on which line is production and how the two are merged (`docs/saas/DECISIONS-NEEDED.md`, DN-12).
- The live commit includes migrations through `1099`. Earlier notes that said 1098 and 1099 were not deployed, or that live was `02a14cea`, are out of date.
- `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` were last recorded as set. Not re-read here. Outbound stays off until Abdullah says otherwise.

## Code facts (counted from the repo 2026-12-11)
- `crm/`: Next.js 16, React 19, TypeScript 7, Bun, Drizzle, pg-boss 12, Zod 4. 71 server modules in `crm/src/server/`, 109 tables in `crm/src/server/db/schema/`, 74 migration files up to `1099`, 285 unit and integration test files, 53 browser spec files. Checks: `bun run verify` in `crm/`.
- Known test issue: two integration tests in `batch-3-ops.test.ts` hardcoded November dates. The release branch has a fix (`7887cc27`, "Pin the November usage rollup to a dated call"); `main` does not.

## CI
GitHub-hosted Actions is near the free monthly limit (about 1,800 of 2,000 minutes in 30 days, list capped, so likely higher). A self-hosted runner on the Oracle VPS passed trial runs (typecheck, lint, format, unit, integration, build, image, deploy-script rehearsal). The real `crm-ci.yml` has not been moved. Runbook: `docs/saas/runbooks/ci-runner.md`. The repo is public on purpose while building; it goes private only if everything stays free.

## Hard rules in force
No live-system change without a named yes. No deploy without an explicit yes. No-touch: Nora, Emily, the live ElevenLabs Alex agent, Kynetic Restoration Demo records, `.env` and secrets. Outreach is phone only by a human until three clients are signed. DNC scrub, stored consent and quiet hours are required. Full list: `CLAUDE.md`, `AGENTS.md`, `KYNETIC_CONTEXT.md`.

## Open items
- Production line: `main` versus `release/aa-sidebar-pricing-followups` (above).
- Counsel review of texting, AI calls, recording and the Terms (KI-002), planned after the Phase 1 design.
- Read-only secrets scan of the public repo's history (offered, not run).
- 248 unmerged remote branches; a triage proposal is planned, nothing is deleted.
- Scraping SOP (Abdullah is writing it with Grok); scraper work is on hold.
- Pricing is not set. Nothing in the docs assumes a price.

## Where to read next
`docs/saas/README.md` (build plan), `docs/progress.md`, `docs/decisions.md`, `docs/known-issues.md`, `KYNETIC_CONTEXT.md`. The old 2026-11 status sections (portal batches, agency sales tools, scorecard, Twenty cleanup) are in git history before this commit.
