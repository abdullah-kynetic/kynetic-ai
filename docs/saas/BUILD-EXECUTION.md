# BUILD-EXECUTION: every phase split into threads that only execute

Status: approved by Abdullah 2026-12-15 (all decisions pre-approved). Written 2026-12-16. Companion to `SAAS-ROADMAP.md` (what and why) and `PROTOCOL.md` (how). This file is how the build is run.

## 1. How the build runs
- **Two kinds of thread.** *Spec threads* (`S1` to `S7`) turn the one-line specs in each phase doc into full module specs using `SPEC-TEMPLATE.md`. They need judgment, so they run at normal effort and are written by Claude in this planning thread before each phase starts. *Build threads* (`T...`) only execute a finished spec: Sonnet 5.5, low reasoning, minimal discussion. This split is the one change to the request: a low-effort thread cannot write good specs, so the specs are finished first. Abdullah's pre-approval covers the spec content; a spec that contradicts a recorded decision stops for him.
- **At most two build threads run at once.** The "Runs with" column shows the allowed pair. Backend and frontend of the same feature are different threads and do not run together unless listed.
- **Order.** Phase 0, then S1, then Phase 1 threads, and so on. Inside a phase follow the dependency column. A thread starts only when its dependencies are merged and green.
- **Who starts threads.** Only the coordinator can start a thread. This planning thread executes Phase 0 itself and asks the coordinator to start each later thread with the kickoff prompt below. The coordinator needs no decision from Abdullah between threads.
- **Stops.** Production deploys, any real outbound send, real client data, secrets or `.env` or Caddy or DNS or n8n or Honcho changes, any change to `PROVIDER_MODE` or `OUTBOUND_ENABLED`, and 3+3 failed fix attempts on the same check. Tests are never weakened or skipped.
- **Merges.** Each thread opens a PR and merges it with a merge commit on green CI (pre-approved). Merging is not deploying. Deploys are separate and always need a named yes.
- **State.** Each thread block ends with a status line that the thread updates (`not started`, `running`, `merged <PR>`, `blocked: <reason>`).
- **From 2026-12-17.** `COORDINATOR-PLAN.md` is the working plan for the rest of the build and replaces two lines above: at most 4 build threads run at once, paced by thread count, and build threads run on the same model as the coordinator. Status lines below were checked against main `d88a10a` on 2026-12-17.

## 1b. Settled for all threads (2026-12-16)
**Migration number ranges** (written when the latest migration on main was `1099`; production still stops at `1099`, main is at `1241` as of 2026-12-17; spec and build threads use only their own range so parallel work cannot collide; gaps are fine):
| Phase | Range | Notes |
|---|---|---|
| 0 | 1100 to 1109 | P0-22 spend-cap clock function takes 1100 |
| 1 | 1110 to 1139 | messaging core, run recorder (O-1), autonomy settings |
| 2 | 1140 to 1159 | booking, reviews, hostname-to-tenant mapping |
| 3 | 1160 to 1189 | payments, ledger, quotes, invoices |
| 4 | 1190 to 1219 | send endpoint support, Composio tables, agents |
| 5 | 1220 to 1239 | forms, landing pages |
| 6 | 1240 to 1269 | email domains, broadcasts, suppression |
| 7 | 1270 to 1289 | custom domains, platform admin |
Rule: a migration with a higher number must never be deployed before a lower-numbered migration that exists on `main`. Phases deploy in order, so this holds. A spec thread that needs more numbers than its range asks the planning thread; it never takes numbers from another range.

**New migrations from 2026-12-17 take 1300 and up.** Every migration written from now on, in any phase, takes the next free number from 1300 upward, claimed in `COORDINATOR-PLAN.md` before the thread starts. The phase ranges above stay only for migrations already on main or in the PRs open on 2026-12-17 (#332, #334, #335, #337), which keep their numbers. Reason: gap work for Phases 1 to 3 would otherwise take numbers below migrations the first deploy (P0-14) applies, and break the rule that a lower number is never deployed after a higher one.

**Who may send through the service API (S4 question Q2).** Only per-client service tokens carrying the `messages:send` scope may send, and every send passes the outbound gate and `OUTBOUND_ENABLED`. The owner admin key (and the MCP admin key) may not send messages, place calls or charge cards, so a leaked admin key cannot send to a client's customers. This keeps the 2026-11-20 rule "outbound via API stays off until Abdullah gives rules" and extends it: admin key never sends. Reversible by Abdullah.

## 2. Frontend items now in the plan

| Item | Plan |
|---|---|
| PR #275 (proposal pricing from saved deal terms, client Alex tab 404) | Its change already exists on `release/aa-sidebar-pricing-followups` (commit `6e4c1933`), so it arrives in `main` with the P0-17 merge. After that merge T0-D diffs #275 against main: if nothing is left, close it as superseded; if something is left, rebase it onto main and merge on green. |
| Deploy the merged restyle (Frappe-style sweep #272 and #273 are in `main`) | Part of P0-14 after the Phase 0 checks, with the release-branch merge. Needs a named yes at the time. Until then production stays on `9574f06a`. |
| 44px buttons | New task FE-0 in T0-D. Shared button, icon button, input and select controls get a 44px minimum height and tap target on every screen, with a Playwright spec that measures them (SPEC-FE0-A1 buttons, A2 inputs, A3 no layout break at 390px). Note: WCAG 2.2 AA only requires 24px (2.5.8); 44px is the stricter AAA and Apple guideline, chosen deliberately. It reverses the earlier 32px desktop density, so the Clients board and tables need a visual check. |

## 3. Phase 0 changes (task count fixed)

Phase 0 now has **21 tasks**: P0-01 to P0-07 and P0-09 to P0-22 (P0-08, the counsel package, moved to after the Phase 1 design, so the gap in numbering is on purpose). New: **P0-22 spend-cap clock injection.** `note_spend_cap_reached` reads the database clock, so tests could not freeze it. Production code change with one small migration: the function takes an optional `p_now timestamptz` that defaults to `now()`, and the outbound gate passes its injected clock. Tests then freeze the clock and the month-key assertion is exact. This is the one allowed migration in Phase 0 (it changes a function, not data); it is applied only by a normal deploy with a named yes. The test change in PR #281 stays until P0-22 replaces it.

## 4. Thread map

| Thread | Phase | Kind | What it builds | Specs | Depends on | Runs with |
|---|---|---|---|---|---|---|
| T0-A | 0 | backend/tooling | Guards, spec trace, flag registry, gate matrix | P0-03, P0-04, P0-11, P0-12 | none | T0-B |
| T0-B | 0 | backend/tests | Flow map ground truth and flow conformance suite, isolation completeness, agency and remodeler path proof | P0-01, P0-02, P0-05, P0-16, P0-19 | none | T0-A |
| T0-C | 0 | ops | Staging on Oracle, observability drill, KI-006, uptime monitor, authenticator restore, secrets history scan, smoke harness | P0-06, P0-07, P0-09, P0-10, P0-13, P0-21 | T0-A, T0-B for the flow suite run on staging | T0-D |
| T0-D | 0 | backend+frontend | Production line merge, spend-cap clock injection, 44px buttons, PR #275, CI move, deploy prep | P0-17, P0-18, P0-22, FE-0, P0-14 (prepare only) | P0-17 before P0-18; T0-A guards in place | T0-C |
| S1 | 1 | specs | Phase 1 module specs (spec thread, normal effort) | SPEC-1-01..11, O-1, O-2 | Phase 0 exit | none |
| T1-A | 1 | backend | Messaging core backend: Twilio subaccount per tenant, numbers, A2P registration state, inbound SMS, receipts, opt-out, quiet hours, caps | SPEC-1-01, 1-02, 1-03, 1-04, 1-05, 1-06, 1-09, 1-11 | S1, Phase 0 exit | T1-C |
| T1-C | 1 | backend | Run recorder foundation: runs, run_steps, run_links tables, withRun wrapper, redact(), correlation id at webhook and job entry | O-1 (OBSERVABILITY spec), A-1, A-4, A-5, A-9 | S1 | T1-A |
| T1-B | 1 | frontend | Two-way inbox UI and Runs list and detail screens | SPEC-1-07, O-1 screens | T1-A, T1-C | T1-D |
| T1-D | 1 | backend | Missed-call text-back, call recording and disclosure, autonomy settings | SPEC-1-08, 1-10, DN-13 settings | T1-A | T1-B |
| T1-E | 1 | backend+frontend | History tab on records and the safe data viewer (registry, row drawer, audited CSV) | O-2, O-3 | T1-C | none |
| T1-F | 1 | frontend+backend | Agency Today screen KPIs and agency flow fixes | AGENCY-SIDE-SPEC items 1 to 8 | Phase 0 (P0-16) | T1-E |
| S2 | 2 | specs | Phase 2 module specs | SPEC-2-01..09, host mapping (DN-10) | Phase 1 exit | none |
| T2-A | 2 | backend | Availability engine, confirmations and reminders, no-show follow-up, hostname-to-tenant mapping and Caddy ask endpoint | SPEC-2-01, 2-03, 2-06, host mapping | S2 | T2-C |
| T2-B | 2 | frontend | Public booking page (also Kynetic's own audit-call page) and staff calendar UI | SPEC-2-02, 2-04 | T2-A | T2-C |
| T2-C | 2 | backend+frontend | Reviews: requests to every customer, Google Business Profile link, booking analytics, external calendar sync | SPEC-2-05, 2-07, 2-08, 2-09 | S2 | T2-A |
| S3 | 3 | specs | Phase 3 module specs | SPEC-3-01..10 | Phase 2 exit | none |
| T3-A | 3 | backend | Webhook ingest, ledger, Kynetic billing through Stripe (test mode only) | SPEC-3-01, 3-02, 3-07 | S3 | T3-B |
| T3-B | 3 | backend | Payment adapters: Manual first, then the processor of the first two remodeler clients | SPEC-3-03 | S3, first-client processor answer | T3-A |
| T3-C | 3 | backend | Quotes, invoices, payment links, deposits and milestones backend | SPEC-3-04, 3-05, 3-06 | T3-A, T3-B | T3-D |
| T3-D | 3 | frontend | Quotes and invoices UI, customer status link | SPEC-3-04, 3-05, 3-06 screens | T3-C | T3-E |
| T3-E | 3 | backend | Usage rebilling, collections, tax notes | SPEC-3-08, 3-09, 3-10 | T3-A | T3-D |
| S4 | 4 | specs | Phase 4 module specs | SPEC-4-01..10, COMPOSIO-SPEC, Stage 1 n8n endpoints | Phase 3 exit | none |
| T4-A | 4 | backend | Portal side of Stage 1: gated send endpoint with messages:send scope, signed event hook, recipe settings endpoint, run log-back | Stage 1 in PHASE-4, O-6 | S4 | T4-B |
| T4-B | 4 | backend+frontend | Composio per-client connections | COMPOSIO-SPEC | S4 | T4-A |
| T4-C | 4 | backend | Agent runtime, human checkpoints, evaluation, MCP and API parity | SPEC-4-07, 4-08, 4-09, 4-10 | T4-A | T4-D |
| T4-D | 4 | docs | Recipe SOPs for remodelers (S1, S3, S4, S5, S12, S20) written as ICM stage folders; n8n workflow builds are Abdullah-gated | NICHE-SYSTEMS-SPEC, REMODELERS-NICHE-SPEC | S4 | T4-C |
| S5 | 5 | specs | Phase 5 module specs | SPEC-5-01..07 | Phase 4 exit | none |
| T5-A | 5 | backend+frontend | Form builder, consent capture, submission pipeline, file uploads | SPEC-5-01, 5-02, 5-03, 5-06 | S5 | T5-B |
| T5-B | 5 | frontend | Surveys, landing pages, accessibility and performance | SPEC-5-04, 5-05, 5-07 | S5 | T5-A |
| S6 | 6 | specs | Phase 6 module specs | SPEC-6-01..09 | Phase 5 exit | none |
| T6-A | 6 | backend | Sending domains, broadcasts, unsubscribe and bounce handling, deliverability monitor (Resend) | SPEC-6-01, 6-02, 6-04, 6-06 | S6 | T6-B |
| T6-B | 6 | frontend+backend | Email editor and sequences | SPEC-6-05, 6-03 | T6-A | T6-C |
| T6-C | 6 | frontend | PWA and mobile field mode | SPEC-6-07, 6-08 | S6 | T6-B |
| S7 | 7 | specs | Phase 7 specs (only the active ones) | SPEC-7-05 (custom domains), 7-08 (platform admin), 7-10 (scale and cost review) | Phase 6 exit | none |
| T7-A | 7 | backend+frontend | Custom domains: DNS verification UI, Caddy on-demand TLS, failure states | SPEC-7-05 | S7 | T7-B |
| T7-B | 7 | backend+frontend | Platform admin and scale and cost review | SPEC-7-08, 7-10 | S7 | T7-A |

Parked by DN-25 (the portal is features of the consulting service, not a standalone SaaS): SPEC-7-01 snapshots v2, 7-02 self-serve signup, 7-03 plans and entitlements, 7-04 white-label, 7-06 agency sub-account switching, 7-07 help and onboarding, 7-09 public API for clients. Commercial core (SPEC-C-01..12) waits for the commercial remodeler segment. Social planner (SPEC-6-09) is the cut line.
Phase 0 tasks with no T0 thread: P0-15 (document drift) ran in its own docs thread on branch `claude/t0-p015-docs` and merged as #306 (2026-12-16). P0-20 (branch triage) status: done 2026-12-16 as a proposal only (`BRANCH-TRIAGE-PROPOSAL.md`); no branch is deleted without Abdullah's yes and an archive tag first.


## 5. Kickoff prompts (copy and paste one per thread)

Every prompt is the standing-rules block below plus a short thread block. Start a build thread with Sonnet 5.5 at low effort.

```
STANDING RULES (every build thread)
- Model: Sonnet 5.5, effort low. You execute a written plan. You do not redesign, re-scope or debate. If the spec is unclear or missing, STOP and message the coordinator with the exact gap; do not guess.
- Read first: docs/STATUS.md, CLAUDE.md, docs/saas/PROTOCOL.md, docs/saas/BUILD-EXECUTION.md (your thread block), then every spec file named in your block.
- Branch: claude/<thread-id> from the latest main. Small commits. Author and committer abdullah-kynetic <abdullah@kyneticai.com>. No AI trailer, no Co-authored-by, no Generated-by footer.
- Tests first for each acceptance line (ids SPEC-...-Ak). Never skip, disable, loosen or delete a test to get green. Re-run only the failing tests while fixing; run `bun run verify` in crm/ before the PR.
- Open a PR to main. Merge with a merge commit when CI is green (gh api -X PUT repos/abdullah-kynetic/kynetic-ai/pulls/N/merge -f merge_method=merge). Never squash, rebase or rewrite main.
- STOP and ask Abdullah (decision card) ONLY for: any deploy to production; any real outbound send; real client data; secrets, .env, Caddy, DNS, n8n or Honcho changes; changing PROVIDER_MODE or OUTBOUND_ENABLED; or after 3 failed fix attempts on the same check, then 3 more after a re-read (3+3).
- Hard limits: no Nora, Emily, live Alex agent, Restoration Demo records, AA Auto Body changes. No Google Drive/Docs/Sheets. No secrets in git or output. Outbound stays off (PROVIDER_MODE=stub, OUTBOUND_ENABLED=false).
- Finish: update docs/saas/BUILD-EXECUTION.md thread status line, append dated entries to docs/progress.md, and tell the coordinator the next thread that is now unblocked.
```

### T0-A: Guards, spec trace, flag registry, gate matrix

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T0-A (Guards, spec trace, flag registry, gate matrix)
PHASE: 0   KIND: backend/tooling
SPECS TO IMPLEMENT: P0-03, P0-04, P0-11, P0-12
SCOPE (files and places): crm/scripts/spec-trace.ts; guard scripts and fixtures under crm/tests/guards/; docs/saas/FLAG-REGISTRY.md generator; outbound gate refusal tests in crm/tests/integration/gate-matrix.test.ts
ACCEPTANCE TESTS: P0-A2, P0-A4, flag registry equals env.ts, one test per gate refusal reason
DEPENDS ON (must be merged and green): none
MAY RUN WITH: T0-B
BRANCH: claude/t0-a
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #301 (2026-12-16). P0-03 guards, P0-04 spec trace plus TRACE-PENDING.txt (Phase 0 ids only; T0-T extended it to Phases 1 to 7 on 2026-12-17), P0-11 flag registry, P0-12 gate matrix.

### T0-B: Flow map ground truth and flow conformance suite, isolation completeness, agency and remodeler path proof

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T0-B (Flow map ground truth and flow conformance suite, isolation completeness, agency and remodeler path proof)
PHASE: 0   KIND: backend/tests
SPECS TO IMPLEMENT: P0-01, P0-02, P0-05, P0-16, P0-19
SCOPE (files and places): docs/saas/INFORMATION-FLOW-MAP.md; crm/tests/flow/; extend crm/tests/integration/isolation.test.ts
ACCEPTANCE TESTS: P0-A1, P0-A3; BROKEN rows get a KI id in docs/known-issues.md
DEPENDS ON (must be merged and green): none
MAY RUN WITH: T0-A
BRANCH: claude/t0-b
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #302 (2026-12-16). P0-01, P0-02, P0-05 (automated part), P0-16, P0-19. The manual A/B isolation run on production (P0-05, KI-006) is Abdullah's.

### T0-C: Staging on Oracle, observability drill, KI-006, uptime monitor, authenticator restore, secrets history scan, smoke harness

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T0-C (Staging on Oracle, observability drill, KI-006, uptime monitor, authenticator restore, secrets history scan, smoke harness)
PHASE: 0   KIND: ops
SPECS TO IMPLEMENT: P0-06, P0-07, P0-09, P0-10, P0-13, P0-21
SCOPE (files and places): docs/runbooks/staging.md; crm/scripts/smoke/; scan report (no secret values printed); authenticator step restored per SECURITY.md 2.1
ACCEPTANCE TESTS: P0-A5, P0-A6, P0-A7
DEPENDS ON (must be merged and green): T0-A, T0-B for the flow suite run on staging
MAY RUN WITH: T0-D
BRANCH: claude/t0-c
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: cloud part merged #308 and #285 (2026-12-16): P0-07 authenticator restored, P0-10 smoke harness, P0-06 KI-006 status, P0-09 and P0-13 runbooks, P0-21 secrets scan report (it flags a likely real Cal.com key in public history). blocked: Abdullah's terminal for staging bring-up (P0-09), the drill and uptime check (P0-13), the MCP key lock (P0-06) and the A/B isolation run.

### T0-D: Production line merge, spend-cap clock injection, 44px buttons, PR #275, CI move, deploy prep

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T0-D (Production line merge, spend-cap clock injection, 44px buttons, PR #275, CI move, deploy prep)
PHASE: 0   KIND: backend+frontend
SPECS TO IMPLEMENT: P0-17, P0-18, P0-22, FE-0, P0-14 (prepare only)
SCOPE (files and places): merge release/aa-sidebar-pricing-followups into main (merge commit); function note_spend_cap_reached(p_tenant, p_now) migration with default now(); gate passes the injected clock; shared Button/input min height 44px with an accessibility spec; .github/workflows/crm-ci.yml runner switch after the repo is private
ACCEPTANCE TESTS: P0-A9 prepared, P0-A10, P0-A11, SPEC-FE0-A1..A3
DEPENDS ON (must be merged and green): P0-17 before P0-18; T0-A guards in place
MAY RUN WITH: T0-C
BRANCH: claude/t0-d
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: code part merged (2026-12-16): P0-17 line merge #279, #280, #283; P0-22 spend-cap clock #303 (migration 1100); FE-0 44px controls #307. PR #275 had no commit left that main lacks and was closed as superseded on 2026-12-17 (coordinator thread D-2). blocked: P0-18 waits for Abdullah to make the repo private; P0-14 deploy waits for his named yes.

### S1: Phase 1 module specs (spec thread, normal effort)

```
SPEC THREAD (normal effort)
THREAD: S1 (Phase 1 module specs (spec thread, normal effort))
PHASE: 1   KIND: specs
SPECS TO IMPLEMENT: SPEC-1-01..11, O-1, O-2
SCOPE (files and places): docs/saas/specs/phase-1/*.md from SPEC-TEMPLATE.md
ACCEPTANCE TESTS: spec self-check list in SPEC-TEMPLATE
DEPENDS ON (must be merged and green): Phase 0 exit
MAY RUN WITH: none
BRANCH: claude/s1
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #293 (2026-12-16).

### T1-A: Messaging core backend: Twilio subaccount per tenant, numbers, A2P registration state, inbound SMS, receipts, opt-out, quiet hours, caps

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T1-A (Messaging core backend: Twilio subaccount per tenant, numbers, A2P registration state, inbound SMS, receipts, opt-out, quiet hours, caps)
PHASE: 1   KIND: backend
SPECS TO IMPLEMENT: SPEC-1-01, 1-02, 1-03, 1-04, 1-05, 1-06, 1-09, 1-11
SCOPE (files and places): crm/src/server/messaging/, adapters/sms/ (stub mode only), migrations
ACCEPTANCE TESTS: SPEC-1-0x-A* in specs/phase-1
DEPENDS ON (must be merged and green): S1, Phase 0 exit
MAY RUN WITH: T1-C
BRANCH: claude/t1-a
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #311, #318, #319 (2026-12-16): SPEC-1-01 to 1-06 and 1-11 in stub mode, reconcile sweep. Left: SPEC-1-09 quiet hours (deferred, gate edit), untested 1-03-A6, 1-04-A2 and A5, 1-05-A2, 1-11-A2. Picked up by thread T1-G in COORDINATOR-PLAN.md. T1-G (PR #346, 2026-12-17): SPEC-1-09-A2 quiet hours tested in the gate, 1-03-A6, 1-04-A2 and A5, 1-05-A2 and 1-11-A2 covered; the call cap now counts text spend.

### T1-C: Run recorder foundation: runs, run_steps, run_links tables, withRun wrapper, redact(), correlation id at webhook and job entry

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T1-C (Run recorder foundation: runs, run_steps, run_links tables, withRun wrapper, redact(), correlation id at webhook and job entry)
PHASE: 1   KIND: backend
SPECS TO IMPLEMENT: O-1 (OBSERVABILITY spec), A-1, A-4, A-5, A-9
SCOPE (files and places): crm/src/server/runs/, migration, instrument webhooks, jobs, gate
ACCEPTANCE TESTS: A-1, A-2, A-4, A-5
DEPENDS ON (must be merged and green): S1
MAY RUN WITH: T1-A
BRANCH: claude/t1-c
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #300, #314 (2026-12-16). Left: `messages.run_id`, `calls.run_id`, gate instrumentation, O-1-A11 and A12 (thread T1-G). Closed by T1-G (PR #346, 2026-12-17): run ids on messages and calls, O-1-A11 and A12; gate steps were already on main.

### T1-B: Two-way inbox UI and Runs list and detail screens

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T1-B (Two-way inbox UI and Runs list and detail screens)
PHASE: 1   KIND: frontend
SPECS TO IMPLEMENT: SPEC-1-07, O-1 screens
SCOPE (files and places): crm/src/app/(client)/inbox, crm/src/app/admin/runs, shared components
ACCEPTANCE TESTS: SPEC-1-07-A*, a11y spec, 44px targets
DEPENDS ON (must be merged and green): T1-A, T1-C
MAY RUN WITH: T1-D
BRANCH: claude/t1-b
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #317, #324 (2026-12-16): inbox (SPEC-1-07) and staff Runs screens. Left: MMS media viewing.

### T1-D: Missed-call text-back, call recording and disclosure, autonomy settings

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T1-D (Missed-call text-back, call recording and disclosure, autonomy settings)
PHASE: 1   KIND: backend
SPECS TO IMPLEMENT: SPEC-1-08, 1-10, DN-13 settings
SCOPE (files and places): crm/src/server/messaging/, settings tables, gate checks
ACCEPTANCE TESTS: DN-13 acceptance A1..A5
DEPENDS ON (must be merged and green): T1-A
MAY RUN WITH: T1-B
BRANCH: claude/t1-d
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #315, #322, #323 (2026-12-16): SPEC-1-08, autonomy settings, recording policy. Left: SPEC-1-10 A2, A3, A6, A7 and its screens (thread T1-G). Closed by T1-G (PR #346, 2026-12-17): retention purge, delete on request and the Call recording settings screen.

### T1-E: History tab on records and the safe data viewer (registry, row drawer, audited CSV)

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T1-E (History tab on records and the safe data viewer (registry, row drawer, audited CSV))
PHASE: 1   KIND: backend+frontend
SPECS TO IMPLEMENT: O-2, O-3
SCOPE (files and places): crm/src/server/data-viewer/, registry guard test, /admin/data
ACCEPTANCE TESTS: A-6, A-8, A-10
DEPENDS ON (must be merged and green): T1-C
MAY RUN WITH: none
BRANCH: claude/t1-e
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #316 (2026-12-16): O-2 History card (migrations 1135 to 1137) and O-3 data viewer. Open items in specs/phase-1/BUILD-NOTES-T1-E.md.

### T1-F: Agency Today screen KPIs and agency flow fixes

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T1-F (Agency Today screen KPIs and agency flow fixes)
PHASE: 1   KIND: frontend+backend
SPECS TO IMPLEMENT: AGENCY-SIDE-SPEC items 1 to 8
SCOPE (files and places): crm/src/app/admin/today*, agency metrics
ACCEPTANCE TESTS: fixtures for the seven numbers
DEPENDS ON (must be merged and green): Phase 0 (P0-16)
MAY RUN WITH: T1-E
BRANCH: claude/t1-f
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #312, #327 (2026-12-16): agency Today scoreboard and SPEC-2-11 booking wiring.

### S2: Phase 2 module specs

```
SPEC THREAD (normal effort)
THREAD: S2 (Phase 2 module specs)
PHASE: 2   KIND: specs
SPECS TO IMPLEMENT: SPEC-2-01..09, host mapping (DN-10)
SCOPE (files and places): docs/saas/specs/phase-2/*.md
ACCEPTANCE TESTS: SPEC-TEMPLATE
DEPENDS ON (must be merged and green): Phase 1 exit
MAY RUN WITH: none
BRANCH: claude/s2
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #291, approved in #297 (2026-12-16).

### T2-A: Availability engine, confirmations and reminders, no-show follow-up, hostname-to-tenant mapping and Caddy ask endpoint

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T2-A (Availability engine, confirmations and reminders, no-show follow-up, hostname-to-tenant mapping and Caddy ask endpoint)
PHASE: 2   KIND: backend
SPECS TO IMPLEMENT: SPEC-2-01, 2-03, 2-06, host mapping
SCOPE (files and places): crm/src/server/appointments/, hosts table and endpoint
ACCEPTANCE TESTS: SPEC-2-0x-A*
DEPENDS ON (must be merged and green): S2
MAY RUN WITH: T2-C
BRANCH: claude/t2-a
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #313, #320 (2026-12-16): SPEC-2-01, 2-03, 2-06, 2-10 host mapping, booking settings service and MCP tools. Left: 2-06-A2 and A7, 2-10-A10, settings screens (thread T2-E). 2-01-A9 tested by T2-D (2026-12-17).

### T2-B: Public booking page (also Kynetic's own audit-call page) and staff calendar UI

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T2-B (Public booking page (also Kynetic's own audit-call page) and staff calendar UI)
PHASE: 2   KIND: frontend
SPECS TO IMPLEMENT: SPEC-2-02, 2-04
SCOPE (files and places): crm/src/app/book, calendar screens
ACCEPTANCE TESTS: SPEC-2-02-A*, a11y
DEPENDS ON (must be merged and green): T2-A
MAY RUN WITH: T2-C
BRANCH: claude/t2-b
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: done for the booking UI (2026-12-16). Merged: staff calendar agenda view and status actions (#309), public booking page and API with migration 1145 (#321), browser and accessibility tests plus the close-call link with migration 1146 (#325). Open for a thread that owns agency pipeline code: the SPEC-2-11 subscriber (prospect match, deal to Audit pending), DNC suppression, Today tile count, Google busy time, staff close-link button. Nothing is turned on; `BOOKING_PUBLIC_ENABLED` is off. Status record #326. Checked 2026-12-17: SPEC-2-04 A2, A4 to A7, the `/b/<token>` manage page and Turnstile are still open (threads T2-D and T2-E in COORDINATOR-PLAN.md), and the SPEC-2-02-A11 axe test fails in main's e2e (thread C-2). Google busy time on the booking page (SPEC-2-11-A8) and the consent test (A5) were added by T2-D on 2026-12-17.

### T2-C: Reviews: requests to every customer, Google Business Profile link, booking analytics, external calendar sync

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T2-C (Reviews: requests to every customer, Google Business Profile link, booking analytics, external calendar sync)
PHASE: 2   KIND: backend+frontend
SPECS TO IMPLEMENT: SPEC-2-05, 2-07, 2-08, 2-09
SCOPE (files and places): crm/src/server/reviews/, calendar sync adapter
ACCEPTANCE TESTS: no star filtering test
DEPENDS ON (must be merged and green): S2
MAY RUN WITH: T2-A
BRANCH: claude/t2-c
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: partly merged #310 (2026-12-16): SPEC-2-07 review requests, part of 2-08 and 2-09. Left: 2-07 A6, A8, A11, 2-08 A3 to A6 (thread T2-E). T2-D (2026-12-17) built SPEC-2-05 busy time behind a fake provider (A3, A5, A8, A9, I5; the Google adapter, push and connect flow wait on OQ-3, KI-051) and SPEC-2-09 A1 to A7 with the booking report route (PR #347).

### S3: Phase 3 module specs

```
SPEC THREAD (normal effort)
THREAD: S3 (Phase 3 module specs)
PHASE: 3   KIND: specs
SPECS TO IMPLEMENT: SPEC-3-01..10
SCOPE (files and places): docs/saas/specs/phase-3/*.md
ACCEPTANCE TESTS: SPEC-TEMPLATE
DEPENDS ON (must be merged and green): Phase 2 exit
MAY RUN WITH: none
BRANCH: claude/s3
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #290 (2026-12-16).

### T3-A: Webhook ingest, ledger, Kynetic billing through Stripe (test mode only)

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T3-A (Webhook ingest, ledger, Kynetic billing through Stripe (test mode only))
PHASE: 3   KIND: backend
SPECS TO IMPLEMENT: SPEC-3-01, 3-02, 3-07
SCOPE (files and places): crm/src/server/billing/, ledger tables
ACCEPTANCE TESTS: 3-07-A1 ledger equals Stripe test balance
DEPENDS ON (must be merged and green): S3
MAY RUN WITH: T3-B
BRANCH: claude/t3-a
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #305 (2026-12-16): SPEC-3-01 ingest, 3-07 ledger and reconciliation, 3-02 tables and rules. Notes: docs/saas/specs/phase-3/BUILD-NOTES.md.
T3-F follow-ups 2026-12-17 (branch claude/t3-f): Stripe test-mode start saga, daily grace job function, admin and service billing routes, money replay route and MCP tool, MCP tool create_billing_plan_draft, SPEC-3-01 and SPEC-3-02 ids in every test title. Still open: billing.daily queue and worker registration (OQ-T3A-1), go-live installments, billing events, admin screen, Abdullah's manual A10 run.

### T3-B: Payment adapters: Manual first, then the processor of the first two remodeler clients

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T3-B (Payment adapters: Manual first, then the processor of the first two remodeler clients)
PHASE: 3   KIND: backend
SPECS TO IMPLEMENT: SPEC-3-03
SCOPE (files and places): crm/src/server/payments/adapters/
ACCEPTANCE TESTS: adapter contract tests
DEPENDS ON (must be merged and green): S3, first-client processor answer
MAY RUN WITH: T3-A
BRANCH: claude/t3-b
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: Manual adapter merged #299 (2026-12-16). blocked: processor adapters wait on DN-02 and the first two clients' processor.

### T3-C: Quotes, invoices, payment links, deposits and milestones backend

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T3-C (Quotes, invoices, payment links, deposits and milestones backend)
PHASE: 3   KIND: backend
SPECS TO IMPLEMENT: SPEC-3-04, 3-05, 3-06
SCOPE (files and places): crm/src/server/quotes/, invoices/
ACCEPTANCE TESTS: versioned quote and signature tests
DEPENDS ON (must be merged and green): T3-A, T3-B
MAY RUN WITH: T3-D
BRANCH: claude/t3-c
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: done 2026-12-16, PR pending merge on green CI. Migrations 1175-1177, `quotes/` and `invoices/` services, API routes, owner-only refund and void, hourly `money.sweep`. Notes and deviations in specs/phase-3/BUILD-NOTES-T3-C.md. Next unblocked: T3-D (UI, customer link pages). PR #334; an earlier CI failure was the Docker Hub image pull only (fixed on main by #338).

### T3-D: Quotes and invoices UI, customer status link

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T3-D (Quotes and invoices UI, customer status link)
PHASE: 3   KIND: frontend
SPECS TO IMPLEMENT: SPEC-3-04, 3-05, 3-06 screens
SCOPE (files and places): crm/src/app screens, customer link page
ACCEPTANCE TESTS: a11y, 44px
DEPENDS ON (must be merged and green): T3-C
MAY RUN WITH: T3-E
BRANCH: claude/t3-d
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: done 2026-12-17, PR pending merge on green CI. Customer pages `/q/[token]` and `/i/[token]`, staff screens under `/dashboard/money`, read-only payment status route. Notes, the module key list rule and open items in specs/phase-3/BUILD-NOTES-T3-D.md. Next unblocked: T3-E.

### T3-E: Usage rebilling, collections, tax notes

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T3-E (Usage rebilling, collections, tax notes)
PHASE: 3   KIND: backend
SPECS TO IMPLEMENT: SPEC-3-08, 3-09, 3-10
SCOPE (files and places): crm/src/server/billing/
ACCEPTANCE TESTS: SPEC-3-09-A*
DEPENDS ON (must be merged and green): T3-A
MAY RUN WITH: T3-D
BRANCH: claude/t3-e
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #358 (2026-12-17, landing thread); not deployed. Migrations 1370 to 1372. Usage rebilling preview, approval and Stripe test-mode invoice items behind `USAGE_REBILL_ENABLED` (off); collections module with drafts, owner approval and gate-checked sends behind `COLLECTIONS_SEND_ENABLED` (off); tax settings with the tax-note acknowledgement and pro rata tax reversal on refunds. No screens yet. Departures and open items in specs/phase-3/BUILD-NOTES-T3-E.md.

### S4: Phase 4 module specs

```
SPEC THREAD (normal effort)
THREAD: S4 (Phase 4 module specs)
PHASE: 4   KIND: specs
SPECS TO IMPLEMENT: SPEC-4-01..10, COMPOSIO-SPEC, Stage 1 n8n endpoints
SCOPE (files and places): docs/saas/specs/phase-4/*.md
ACCEPTANCE TESTS: SPEC-TEMPLATE
DEPENDS ON (must be merged and green): Phase 3 exit
MAY RUN WITH: none
BRANCH: claude/s4
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #286, approved in #296 (2026-12-16).

### T4-A: Portal side of Stage 1: gated send endpoint with messages:send scope, signed event hook, recipe settings endpoint, run log-back

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T4-A (Portal side of Stage 1: gated send endpoint with messages:send scope, signed event hook, recipe settings endpoint, run log-back)
PHASE: 4   KIND: backend
SPECS TO IMPLEMENT: Stage 1 in PHASE-4, O-6
SCOPE (files and places): crm/src/server/service-api/, outbound/
ACCEPTANCE TESTS: n8n-cannot-bypass-gate flow test
DEPENDS ON (must be merged and green): S4
MAY RUN WITH: T4-B
BRANCH: claude/t4-a
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #330 (2026-12-16): S1-01 gated send, S1-02 hook v2 and delivery log, S1-03 recipe settings, S1-04 run log-back; migrations 1190 to 1193; not deployed. T4-A2 follow-ups merged #357 (2026-12-17): replay button and failure alert on the admin Lead webhooks page, recipe settings screen, `call.missed` and `appointment.no_show` emitted (the other catalog events already were); migration 1360; not deployed. Open: `consent.changed` never emitted, ping test button, delivery row retention (`docs/saas/specs/phase-4/BUILD-NOTES-T4-A2.md`).

### T4-B: Composio per-client connections

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T4-B (Composio per-client connections)
PHASE: 4   KIND: backend+frontend
SPECS TO IMPLEMENT: COMPOSIO-SPEC
SCOPE (files and places): crm/src/server/tool-connections/, settings screen
ACCEPTANCE TESTS: SPEC-COMP-A1..A7
DEPENDS ON (must be merged and green): S4
MAY RUN WITH: T4-A
BRANCH: claude/t4-b
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #328 (2026-12-16): migration 1205, stub provider only. T4-B2 (2026-12-17, PR #348, merged on green CI): callback route behind `COMPOSIO_CALLBACK_ENABLED` (off; the secret value is Abdullah's), `tools.health` hourly job (migration 1320), Connected tools nav tab; SPEC-COMP-A11 to A13. Left: service scopes and MCP tools (T4-C2), real adapter. Notes: specs/phase-4/BUILD-NOTES-T4-B.md.

### T4-C: Agent runtime, human checkpoints, evaluation, MCP and API parity

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T4-C (Agent runtime, human checkpoints, evaluation, MCP and API parity)
PHASE: 4   KIND: backend
SPECS TO IMPLEMENT: SPEC-4-07, 4-08, 4-09, 4-10
SCOPE (files and places): crm/src/server/agents/
ACCEPTANCE TESTS: SPEC-4-07-A1, 4-08-A1, 4-09-A1
DEPENDS ON (must be merged and green): T4-A
MAY RUN WITH: T4-D
BRANCH: claude/t4-c
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: part 1 merged #333 (2026-12-16): SPEC-4-08 human checkpoints, migration 1194. T4-C2 (2026-12-17): part 1 merged #355 (4-07 agent runtime, 4-09 evaluation, migration 1340, flag `AGENTS_ENABLED` off); part 2 #359 (4-10 MCP and API parity, scopes `runs:read`, `agents:read`, `agents:run`, `tools:read`, `tools:write`). Client AI runs screens and the admin Recipe quality page merged #367 (leftovers thread, 2026-12-17). Left: Composio read tools inside the runtime, a screen to send an approved message draft, a model and paid eval run (Abdullah). Notes: specs/phase-4/BUILD-NOTES-T4-C2.md.

### T4-D: Recipe SOPs for remodelers (S1, S3, S4, S5, S12, S20) written as ICM stage folders; n8n workflow builds are Abdullah-gated

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T4-D (Recipe SOPs for remodelers (S1, S3, S4, S5, S12, S20) written as ICM stage folders; n8n workflow builds are Abdullah-gated)
PHASE: 4   KIND: docs
SPECS TO IMPLEMENT: NICHE-SYSTEMS-SPEC, REMODELERS-NICHE-SPEC
SCOPE (files and places): ops/ workspaces, SOP files; n8n edits STOP for Abdullah
ACCEPTANCE TESTS: SOP walk test
DEPENDS ON (must be merged and green): S4
MAY RUN WITH: T4-C
BRANCH: claude/t4-d
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: SOPs written 2026-12-17 (branch claude/t4-d). Workspace `docs/saas/recipes/` (ICM: shared guardrails and portal contract, a template, one folder per recipe with five stage folders and test cases) instead of a new `ops/` folder, so it sits where `NICHE-SYSTEMS-SPEC.md` asks for recipe files. S1, S3, S4, S5 and S20 describe what the portal already runs; S12 is SOP only, to run in n8n, and sends nothing until a send module exists. SOP walk test: `crm/tests/unit/recipe-sops.test.ts` (ten recipe fields, stage contracts, cases, and recipe keys, modules and events checked against the code). No n8n, Retell or production change. Open questions are listed in `docs/saas/recipes/CONTEXT.md`.

### S5: Phase 5 module specs

```
SPEC THREAD (normal effort)
THREAD: S5 (Phase 5 module specs)
PHASE: 5   KIND: specs
SPECS TO IMPLEMENT: SPEC-5-01..07
SCOPE (files and places): docs/saas/specs/phase-5/*.md
ACCEPTANCE TESTS: SPEC-TEMPLATE
DEPENDS ON (must be merged and green): Phase 4 exit
MAY RUN WITH: none
BRANCH: claude/s5
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #289, approved in #297 (2026-12-16).

### T5-A: Form builder, consent capture, submission pipeline, file uploads

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T5-A (Form builder, consent capture, submission pipeline, file uploads)
PHASE: 5   KIND: backend+frontend
SPECS TO IMPLEMENT: SPEC-5-01, 5-02, 5-03, 5-06
SCOPE (files and places): crm/src/server/forms/
ACCEPTANCE TESTS: consent record per submission
DEPENDS ON (must be merged and green): S5
MAY RUN WITH: T5-B
BRANCH: claude/t5-a
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: part 1 merged #329 (2026-12-16): migrations 1220 to 1223, forms module, consent record per submission. T5-C part 1 (2026-12-17): rest of 5-03 (A1 to A14), 5-02 A9 and A12 evidence export, 5-01 A10 embed origins. T5-C part 1 is PR #353. T5-C part 2 (2026-12-17): file uploads SPEC-5-06 A1 to A13, migration 1390, behind FORM_UPLOADS_ENABLED (off). T5-C part 2 is PR #354. T5-C part 3 (2026-12-17): browser checks 5-01 A11, 5-02 A13, 5-06 A14, and the Forms list, builder and Submissions screens under Leads. Phase 5 forms work for T5-C is complete. See specs/phase-5/BUILD-NOTES.md.

### T5-B: Surveys, landing pages, accessibility and performance

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T5-B (Surveys, landing pages, accessibility and performance)
PHASE: 5   KIND: frontend
SPECS TO IMPLEMENT: SPEC-5-04, 5-05, 5-07
SCOPE (files and places): crm/src/app/(public)
ACCEPTANCE TESTS: Lighthouse and a11y budget
DEPENDS ON (must be merged and green): S5
MAY RUN WITH: T5-A
BRANCH: claude/t5-b
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: PR 1 up 2026-12-16 (migrations 1230 to 1232): surveys, landing page render and publish gate, hosted form page, public-surface checks and the axe and budget tests. Builders, uploads, service API and weekly audit follow. Leftovers thread (2026-12-17): #363 merged (SPEC-5-04-A8, A11, 5-07-A3, A8, A12 tests); #367 merged (landing page image upload 5-05-A5, weekly audit 5-07-A9 and A10 behind `PUBLIC_AUDIT_ENABLED` off, check waivers 5-07-A11, landing page browser checks 5-05-A11, migrations 1410 and 1411). See specs/phase-5/BUILD-NOTES.md.

### S6: Phase 6 module specs

```
SPEC THREAD (normal effort)
THREAD: S6 (Phase 6 module specs)
PHASE: 6   KIND: specs
SPECS TO IMPLEMENT: SPEC-6-01..09
SCOPE (files and places): docs/saas/specs/phase-6/*.md
ACCEPTANCE TESTS: SPEC-TEMPLATE
DEPENDS ON (must be merged and green): Phase 5 exit
MAY RUN WITH: none
BRANCH: claude/s6
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #287, #292, #295 (2026-12-16).

### T6-A: Sending domains, broadcasts, unsubscribe and bounce handling, deliverability monitor (Resend)

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T6-A (Sending domains, broadcasts, unsubscribe and bounce handling, deliverability monitor (Resend))
PHASE: 6   KIND: backend
SPECS TO IMPLEMENT: SPEC-6-01, 6-02, 6-04, 6-06
SCOPE (files and places): crm/src/server/email/
ACCEPTANCE TESTS: suppression and unsubscribe tests
DEPENDS ON (must be merged and green): S6
MAY RUN WITH: T6-B
BRANCH: claude/t6-a
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: partly merged (2026-12-16): #304 suppression scope, unsubscribe and bounce (SPEC-6-04), #331 public unsubscribe routes, #336 sending domains and senders (SPEC-6-01, migrations 1240, 1241). #337 merged: email budget and deliverability monitor (6-02 budget, 6-06, migrations 1242, 1244). Broadcast backend (6-02, migration 1245, the `email_marketing` module, webhook feed into recipients and stream stats) merged in #344. Broadcast screens (A12), the `email.upgrade_recommended` alert (A15), the review-step finish estimate and the read-only MCP tools merged #361 (2026-12-17, landing thread), not deployed; notes in `docs/saas/specs/phase-6/BUILD-NOTES-T6-D.md`. SPEC-6-01-A8 and SPEC-6-06-A8 (Settings > Email sending: domains and health card) and the 6-04-A7 complaint test merged #367 (leftovers thread, 2026-12-17); notes in `docs/saas/specs/phase-6/BUILD-NOTES-LEFTOVERS.md`.

### T6-B: Email editor and sequences

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T6-B (Email editor and sequences)
PHASE: 6   KIND: frontend+backend
SPECS TO IMPLEMENT: SPEC-6-05, 6-03
SCOPE (files and places): crm/src/app email editor
ACCEPTANCE TESTS: sequence uses the Phase 4 engine rules
DEPENDS ON (must be merged and green): T6-A
MAY RUN WITH: T6-C
BRANCH: claude/t6-b
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: part 1 (backend) merged in #360 on 2026-12-17: templates, block renderer, tracked links, gated sequence email steps; SPEC-6-03-A1 to A7 and SPEC-6-05-A1 to A9 and A11 tested. Part 2 (template list, block editor, sandboxed preview) merged in #366 on 2026-12-17; SPEC-6-05-A10 tested. Follow-ups (2026-12-17): read scope `email:templates:read`, the read-only route and MCP `list_email_templates`, and the 13-month click retention in the daily purge (write scope not built, see decisions). Still open: image upload. Notes and open questions: `docs/saas/specs/phase-6/BUILD-NOTES-T6-B.md`.

### T6-C: PWA and mobile field mode

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T6-C (PWA and mobile field mode)
PHASE: 6   KIND: frontend
SPECS TO IMPLEMENT: SPEC-6-07, 6-08
SCOPE (files and places): crm/public manifest, service worker, field screens
ACCEPTANCE TESTS: install and offline checks
DEPENDS ON (must be merged and green): S6
MAY RUN WITH: T6-B
BRANCH: claude/t6-c
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged to main in PR #332 on 2026-12-17 (migration 1260; flags `PWA_ENABLED`, `FIELD_MODE_ENABLED`, `FIELD_VOICE_ENABLED` all off, nothing deployed; voice recording screen, real-device tests A9 and A11 and the transcription provider are not done, see specs/phase-6/BUILD-NOTES-T6-C.md; the leftovers thread left A9 and A11 for Abdullah, they need a real phone)

### S7: Phase 7 specs (only the active ones)

```
SPEC THREAD (normal effort)
THREAD: S7 (Phase 7 specs (only the active ones))
PHASE: 7   KIND: specs
SPECS TO IMPLEMENT: SPEC-7-05 (custom domains), 7-08 (platform admin), 7-10 (scale and cost review)
SCOPE (files and places): docs/saas/specs/phase-7/*.md
ACCEPTANCE TESTS: SPEC-TEMPLATE
DEPENDS ON (must be merged and green): Phase 6 exit
MAY RUN WITH: none
BRANCH: claude/s7
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: merged #284, #294, #298 (2026-12-16).

### T7-A: Custom domains: DNS verification UI, Caddy on-demand TLS, failure states

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T7-A (Custom domains: DNS verification UI, Caddy on-demand TLS, failure states)
PHASE: 7   KIND: backend+frontend
SPECS TO IMPLEMENT: SPEC-7-05
SCOPE (files and places): crm/src/server/hosts/, deploy/prod Caddy change (Caddy changes STOP for Abdullah)
ACCEPTANCE TESTS: SPEC-7-05-A*
DEPENDS ON (must be merged and green): S7
MAY RUN WITH: T7-B
BRANCH: claude/t7-a
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: done 2026-12-17, PR #364 (SPEC-7-05-A1 to A15 tested; flag off; Caddy, firewall and DNS steps wait for Abdullah, see docs/saas/specs/phase-7/BUILD-NOTES-T7-A.md).

### T7-B: Platform admin and scale and cost review

```
BUILD THREAD (Sonnet 5.5, effort low)
THREAD: T7-B (Platform admin and scale and cost review)
PHASE: 7   KIND: backend+frontend
SPECS TO IMPLEMENT: SPEC-7-08, 7-10
SCOPE (files and places): crm/src/app/admin/platform
ACCEPTANCE TESTS: SPEC-7-08-A*
DEPENDS ON (must be merged and green): S7
MAY RUN WITH: T7-A
BRANCH: claude/t7-b
(Standing rules block above applies.)
DONE WHEN: all listed acceptance tests pass in `bun run verify`, the PR is merged on green CI, this thread's status line in docs/saas/BUILD-EXECUTION.md is updated, and the next unblocked thread is named to the coordinator.
```

Status: done (2026-12-17), merged #368, #374 and #375. Part 1 (SPEC-7-08 read side, suspend and resume, size job) merged in #368, part 2 (guarded client deletion) in #374, part 3 (SPEC-7-10 load-test CLI, cost report and Cost tab) in #375. SPEC-7-10 A4, A5, A11 and A12 wait for staging load runs (deferred). Notes: `docs/saas/specs/phase-7/BUILD-NOTES-T7-B.md`.

## 6. Reading order for a build thread
`docs/STATUS.md`, `CLAUDE.md`, `docs/saas/PROTOCOL.md`, this file (its block), the phase doc, the module spec in `docs/saas/specs/`, `docs/saas/INFORMATION-FLOW-MAP.md` rows it touches, `docs/saas/OBSERVABILITY-AND-DATA-VIEWER-SPEC.md` if it creates runs or data views.
