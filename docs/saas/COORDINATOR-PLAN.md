# COORDINATOR-PLAN: Kynetic portal, from Dec 17 2026

Written from the coordinator's audit of 2026-12-17 02:45 UTC (main `7f9ade7d`, production `9574f06a`), updated 2026-12-17 for #338 (main `d88a10a`). This file is the working plan and is updated after every merge, together with `BUILD-EXECUTION.md`. Short state for every session is in `docs/STATUS.md`.

## 1. Where things stand

- Production runs `9574f06a` and has migrations up to 1099. Main is 59 merged PRs and 42 migrations ahead. Nothing new is live.
- Four feature PRs (#332, #334, #335, #337) were blocked by Docker Hub pull limits in CI, not by their code. CI fix PR #338 (postgres and node images from the ECR Public mirror) merged 2026-12-17 02:47 UTC as `d88a10a`. `crm/deploy/Dockerfile` still starts with `# syntax=docker/dockerfile:1`, which pulls from Docker Hub; that is the rest of C-1.
- Main has one real e2e failure (SPEC-2-02-A11 booking page axe check) and one flaky test (pipeline drag), seen on `9ece9495`.
- Outbound stays off: `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`. No thread changes either.

## 2. Percent done per phase

"Built" means merged to main with tests. "With open PRs" adds the four open PRs if they pass. "Verified or live" follows the roadmap rule (real provider test or real tenant). Percent is by spec module, weighted by how much of each is built.

| Phase | Built on main | With open PRs | Verified or live | Main gaps |
|---|---|---|---|---|
| 0 Safety and checks | 76% (16 of 21) | 76% | n/a | P0-06, P0-09, P0-13, P0-18, P0-14, all Abdullah |
| 1 Texting and calls | 90% | 90% | 0% | quiet hours (1-09), recording screens (1-10), run ids on messages and calls, MMS viewing |
| 2 Booking and reviews | 70% | 70% | 0% | external calendar sync (2-05), staff calendar (2-04), GBP (2-08), analytics (2-09), settings screens |
| 3 Money | 35% | 60% | 0% | usage rebilling, collections, tax notes, quote and invoice screens, processor adapters |
| 4 Workflows, agents, Composio | 50% | 50% | 0% | agent runtime, evaluation, MCP and API parity, recipe SOPs, Composio callback |
| 5 Forms and pages | 30% | 65% | 0% | uploads, rest of the submission pipeline, builder screens |
| 6 Email and PWA | 25% | 55% | 0% | broadcasts, sequences, email editor |
| 7 Custom domains and admin | 0% (specs done) | 0% | 0% | everything |

## 3. Rules every thread follows

- Branch `claude/<thread-id>` from the latest main. Commits as `abdullah-kynetic <abdullah@kyneticai.com>`, no AI trailer.
- Tests first for each acceptance id, and every test title cites its id (`SPEC-x-yy-Ak`). Never skip, loosen or delete a test.
- When a test covers an id on `docs/saas/specs/phase-<n>/TRACE-PENDING.txt`, delete that line in the same PR, or `spec-trace` fails CI.
- Merge with a merge commit on green CI. Merging is not deploying.
- After about 3 failures on the same check, rethink; 3 more tries; then stop and report.
- Stops that need Abdullah: deploys, secrets, `.env`, Caddy, DNS, n8n, Retell, ElevenLabs, Notion, production data, the two outbound flags, branch deletion.
- Hard limits: no Nora, Emily, live Alex agent or Restoration Demo. No feature that places AI cold calls, sends cold SMS at scale or drops ringless voicemail.
- **New migration numbers.** From now on, every new migration in any phase takes the next free number from 1300 upward (claimed in this file before the thread starts). The open PRs keep their numbers. This keeps every new migration above anything the first deploy applies, so the rule "never deploy a lower number after a higher one" holds after P0-14.
- At most 4 build threads run at once; pace by thread count.

## 4. Threads

### Wave 0: unblock CI and the merge queue (start now)

| Id | Job | Branch | Done when | Depends on |
|---|---|---|---|---|
| C-1 | Finish the CI mirror fix (#338 merged): also remove or mirror `# syntax=docker/dockerfile:1` in `crm/deploy/Dockerfile` so the image build never pulls from Docker Hub; check `crm-preview`, `tools-ci` and `oracle-runner-test` for other Hub pulls | new branch from main (#338 is merged) | no Docker Hub pull left in CI; main `check` and `e2e` green, or e2e red only on C-2's test | nothing |
| C-2 | Fix the main e2e failure SPEC-2-02-A11 (`public-booking.spec.ts:53`, click timeout at line 62) and the flaky `pipeline.spec.ts:25` drag test by fixing the cause, not the test | `claude/ci-e2e-booking-a11y` | both tests pass three runs in a row on CI. Pipeline drag done in PR #351 (2026-12-17): the drop point was above the window on the 3,800 px columns; the test now centers the card and drops at the same height. Same PR fixed the History tab 390 px flake (it read the page during React's streamed reveal, when a hidden copy exists). Two full e2e runs green with no retries; the booking test passed in both | C-1 |
| Q-1 | Merge queue (coordinator work, no new code): rerun #334 on main and merge; then rebase and merge #337, #335, #332 in that order, one at a time, resolving journal, catalog, keys, fixtures and seed test conflicts | existing branches | all four merged on green, or each failure diagnosed and handed back with a reason | C-1 |
| D-1 | Truth pass on docs: every status line in `BUILD-EXECUTION.md`, rewrite `docs/STATUS.md` (it still says planning only), add this file as `docs/saas/COORDINATOR-PLAN.md`, record the 1300+ migration rule in section 1b | `claude/project-thread-ejsj1r` | PR merged on green | nothing (can run beside C-1) |
| D-2 | Close #275 as superseded (all its commits are in main). Propose, do not act on, #277, #276, #265, #113 | none | #275 closed with a comment; the other four listed in the triage proposal. Done 2026-12-17: #275 closed (its two commits came in with #283; branch kept). Proposal for the other four is the 2026-12-17 section of `BRANCH-TRIAGE-PROPOSAL.md`: close #113 and #276, re-apply #265 to the moved file then close it, keep #277 open until Abdullah decides on Audatex intake | nothing |

### Wave 1: close Phase 1 to 3 gaps (start as Wave 0 merges; up to 4 at once)

| Id | Job | Branch | Done when | Depends on |
|---|---|---|---|---|
| T0-T | Extend `spec-trace` to every phase: a pending list per spec, CI fails when an acceptance id has no test and is not listed. Back-fill ids into existing test titles where the test exists | `claude/t0-trace-all` | trace runs in `bun run verify` for phases 1 to 7; pending list is the honest remainder | C-1 |
| T1-G | Phase 1 leftovers: SPEC-1-09 quiet hours in the gate (with gate-matrix tests), 1-10 A2, A3, A6, A7 and recording screens, `messages.run_id` and `calls.run_id`, O-1 A11 and A12, 1-03-A6, 1-04 A2 and A5, 1-05-A2, 1-11-A2 | `claude/t1-g` | every listed id has a passing test; merged | C-1, T0-T helps |
| T2-D | Phase 2 backend gaps: SPEC-2-05 external calendar sync (stub adapter, one-way busy time), 2-09 analytics A3 to A7, 2-11 subscriber (prospect match, deal to Audit pending), DNC suppression, Today tile count | `claude/project-thread-0o9w2d` | listed ids tested and merged. PR #347 (2026-12-17): 2-05 A3, A5, A8, A9, I5 and 2-09 A1 to A7 tested; 2-11 subscriber, DNC and Today tile were already on main from T1-F; Google adapter waits on OQ-3 (KI-051) | C-1 |
| T2-E | Phase 2 screens: staff calendar 2-04 A2, A4 to A7, booking settings screens, `/b/<token>` manage page, GBP 2-08 A3 to A6, review gaps 2-07 A6, A8, A11 | `claude/t2-e` | listed ids tested, a11y spec passes, merged | T2-D for shared data shapes |
| T3-D | Quotes and invoices screens and customer status link | `claude/t3-d` | SPEC-3-04 to 3-06 screen ids tested; merged | #334 merged |
| T3-E | Usage rebilling, collections, tax notes (SPEC-3-08 to 3-10). Collections messages only go through the gate and stay off | `claude/t3-e` | ids tested; merged | #334 merged |
| T3-F | T3-A follow-ups: money replay route and MCP tool, Stripe billing flows in test mode, back-fill 3-01 and 3-02 test ids | `claude/t3-f` | ids tested; merged | nothing |

### Wave 2: Phases 4 and 5

| Id | Job | Branch | Done when | Depends on |
|---|---|---|---|---|
| T4-C2 | Agent runtime (4-07), evaluation (4-09), MCP and API parity (4-10), including Composio MCP tools and `tools:read`/`tools:write` scopes | `claude/project-thread-sicnv8` (PRs #355, #359) | ids tested; merged | check first that the other coordinator has no live agent-runtime branch |
| T4-B2 | Composio follow-ups: `tools.health` cron, nav link, callback route code with its secret name added to `env.ts` and the feature flag off. Setting the secret value is Abdullah's | `claude/project-thread-fvi6qf` (PR #348) | code merged; secret noted as an Abdullah item | nothing |
| T4-A2 | T4-A follow-ups: owner replay button and hook failure alert, recipe settings screen, emit points for `call.missed`, `appointment.cancelled`, `appointment.no_show`, `quote.sent` | `claude/t4-a2` | merged | T3-D for `quote.sent` |
| T4-D | Recipe SOPs for remodelers (S1, S3, S4, S5, S12, S20) as ICM stage folders. Docs only; no n8n writes | `claude/t4-d` | docs merged | nothing |
| T5-C | Uploads (5-06), rest of the submission pipeline (5-03 A3 to A14), consent gaps (5-02 A5, A9, A12, A13), evidence export, form builder screens | `claude/t5-c` | ids tested; merged | #335 merged |

### Wave 3: Phases 6 and 7

| Id | Job | Branch | Done when | Depends on |
|---|---|---|---|---|
| T6-D | Broadcasts (6-02) with suppression and the outbound gate; flag off | `claude/t6-d` | ids tested; merged | #337 merged |
| T6-B | Email editor and sequences (6-05, 6-03) | `claude/t6-b` | ids tested; merged | T6-D |
| T7-A | Custom domains: verification UI, ask endpoint use, failure states (7-05). Caddy and DNS config itself is Abdullah's | `claude/t7-a` | ids tested; merged | Phase 6 merged |
| T7-B | Platform admin and scale and cost review (7-08, 7-10) | `claude/t7-b` | ids tested; merged | Phase 6 merged |

### Abdullah's track (runs beside everything)
P0-06 key lock, P0-09 staging, P0-13 drill, P0-05 manual isolation run, repo private then P0-18, Cal.com key rotation, counsel package (P0-08), DN-02 decision, then the P0-14 deploy with a named yes. The coordinator prepares each step and checks the result.

## 5. Order and parallel runs

1. Now: C-1 and D-1 together. Q-1 starts the moment C-1 merges. D-2 any time.
2. After C-1: C-2, T0-T, T1-G, T2-D (4 at once), with Q-1 merges in between.
3. As each finishes: T2-E, T3-F, then T3-D and T3-E once #334 is in.
4. Then Wave 2 (T4-C2, T4-B2, T4-D, T5-C; T4-A2 after T3-D).
5. Then Wave 3 (T6-D, T6-B, T7-A, T7-B).
At most 4 build threads run at once. Two threads that both edit `modules/catalog.ts`, `modules/keys.ts` or the drizzle journal run in parallel but merge one at a time.

## 6. What "done" means here
Built, tested and only waiting to merge counts as done. Failing tests do not. Nothing in this plan is live until Abdullah names a commit to deploy.
