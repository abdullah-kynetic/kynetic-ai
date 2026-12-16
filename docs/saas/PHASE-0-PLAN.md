# Phase 0: Safety and truth (detailed plan, rewritten 2026-12-15)

Status: APPROVED 2026-12-15 (Abdullah answered all eight blockers yes). Execution follows `BUILD-EXECUTION.md`. Deploys, real sends, real client data, secrets, Caddy, DNS, n8n, Honcho and the two outbound flags still need a named yes.

Goal: before any new feature, prove what exists works and is safe, and install the machinery (specs, flow tests, guards) that stops new work from being vibe coded. No new tables, no new providers, no new screens. 21 tasks (P0-01 to P0-07 and P0-09 to P0-22; P0-08 moved to after the Phase 1 design). Estimate 2 to 3 engineer-weeks [proposal, to be re-estimated after P0-01]. Executed through four threads, T0-A to T0-D, listed in `BUILD-EXECUTION.md`.

Scope reminder (Abdullah 2026-12-11 and 12-15): two sides first, Kynetic's own agency use and residential remodelers. Other niches wait. Positioning: the portal is features of the growth consulting service, not a standalone SaaS.

## 0. What changed since the first version of this plan
| Item | Then | Now (source) |
|---|---|---|
| Production line | "deploy main" | Live is `9574f06a` on `release/aa-sidebar-pricing-followups`, 12 commits ahead of main; main is 21 ahead of it (STATUS, DN-12). A merge of the two comes first. |
| Date-dependent tests | known issue | Fixed in PR #281 (dated call seeded; spend-cap month read from the DB clock). Not skipped or loosened. |
| Repo visibility and CI | public, GitHub-hosted CI | Abdullah makes the repo private himself, then `crm-ci` moves to the Oracle runner (P0-18). |
| Counsel | inside Phase 0 | After the Phase 1 design (DN-09). Phase 0 only prepares the question list. |
| Automations | open | n8n first, portal gates every send, replaced by our own code after the first few clients (DN-06). |
| Observability | not planned | Spec done; build starts in Phase 1 (needs migrations, so not Phase 0). |
| MCP admin key | open | Abdullah locks it to the VPS IP himself (P0-06). |

## 1. Order of work (dependencies)
```
Week 1  P0-15 docs drift  P0-11 flag registry  P0-03 guards  P0-04 spec trace
        P0-01 flow map ground truth  --> P0-02 flow conformance suite
        P0-12 gate coverage matrix   P0-05 isolation completeness (tests only)
Week 2  P0-17 production line merge (needs yes)  P0-09 staging on Oracle (needs yes)
        P0-18 move crm-ci to Oracle runner (after repo is private)
        P0-06 close KI-006   P0-07 KI-013/KI-033   P0-13 observability baseline drill
Week 3  P0-16 agency flow proof   P0-19 remodeler path proof   P0-14 deploy (needs named yes)
        exit review
```
Parallel where there is no arrow. P0-02 cannot finish before P0-01. P0-14 cannot start before P0-09, P0-12 and P0-17.

## 2. Tasks
Owner: C = Claude does it, A = Abdullah acts. "Yes" = a named yes is needed before the step.

| Id | Task | How (concrete) | Output | Owner | Yes needed |
|---|---|---|---|---|---|
| P0-01 | Flow map ground truth | For each row of `INFORMATION-FLOW-MAP.md` (A1 to J5, L1 to L14) read the code path, run it in stub mode, set PROVEN, BROKEN (with a KI id) or OFF (flag named). Record file and line. | Map with no unknown cells | C | no |
| P0-02 | Flow conformance suite | `crm/tests/flow/`, one test per flow row, helpers to sign webhooks, run the worker to idle, assert the event outbox (`TEST-STRATEGY.md` section 2). Uses the real Postgres 16, no mocks for the DB. | Passing tests or a BROKEN list | C | no |
| P0-03 | Structural guards | Gate-bypass grep (no direct provider send outside `outbound/`), missing-RLS check, isolation-coverage check, unregistered-queue check, flag-default check, PII-in-payload check, secret scan. Each guard has a fixture that proves it fails when the rule is broken. | Guards inside `bun run verify` | C | no |
| P0-04 | Spec trace | `crm/scripts/spec-trace.ts` links `SPEC-<phase>-<nn>-A<k>` ids to test titles; fails on an acceptance line with no test. | Script wired into verify | C | no |
| P0-05 | Isolation completeness | List every table with `tenant_id` (87 tables with tenant_id counted by the test on 2026-12-16; the earlier 109 included tables without tenant_id); extend `isolation.test.ts` until each is covered; add the new tables of later phases to the check. Manual A/B client run on production recorded for KI-006. | Check output equals table list | C; A for the manual run | yes for the production run |
| P0-06 | Close KI-006 | Per bullet: DB owner password in the app environment (recheck after the role split `kynetic_owner/app/worker/auth/backup`), off-server backups (R2 nightly exists), restore drill, MCP admin key lock to the VPS IP. | KI-006 states each bullet closed or accepted with date and proof | C checks; **A locks the key** | A acts |
| P0-07 | KI-013 and KI-033 | Sign-in enforced on live (probe: `/admin` returns 401). Staff email-code sign-in replaced the authenticator step. Decide: keep or restore TOTP for owner and partners. | Decision recorded | A decides, C writes | yes (security tradeoff) |
| P0-09 | Staging on the Oracle VPS | Second Postgres 16 and an app container on the Oracle box (24 GB RAM, 4 cores, Docker installed). Restore last night's dump with identifiers scrambled or fake data only; apply migrations; run the flow suite against it. Runbook `docs/runbooks/staging.md`. Real client data never leaves production before Phase 0 exits (DN-14). | Green staging run | C writes; A runs privileged steps | yes for the server change |
| P0-10 | Provider smoke harness | `crm/scripts/smoke/*.ts` for Twilio, voice, Resend, Cal.com. Run only under a named yes with test credentials, never in CI. Built here, executed in Phase 1. | Scripts and empty result tables | C | yes to run |
| P0-11 | Flag registry | `docs/saas/FLAG-REGISTRY.md` generated from `env.ts` and module keys: default, owner, what turns it on. A test fails if the list and the code differ. | Generated file plus test | C | no |
| P0-12 | Gate coverage matrix | One test per refusal reason in `outbound/gate.ts`, in the documented order (kill switch, shop away, global pause, tenant kill, suspension, spend cap, module off, Alex paused, approved number, rate caps, then consent, DNC, quiet hours). | Test per branch | C | no |
| P0-13 | Observability baseline | Induce failures on staging (kill the worker, fill a queue, stale backup) and confirm each `monitor.check` rule alerts within the window. External uptime check from the Oracle box. | Drill log | C; A for any external service | yes for an external monitor |
| P0-14 | Deploy | After P0-09, P0-12, P0-17: pre-deploy dump, migrations, health 200, the 9 deploy checks, rollback ready (`portal-new-deploy`). | Live sha equals main head | A runs the deploy command; C prepares and verifies | **named yes per deploy** |
| P0-15 | Document drift | The older docs are rewritten (STATUS done; PRD, ARCHITECTURE, DATABASE, SECURITY, TESTING, DESIGN_SYSTEM, CODE_STYLE, runbooks, progress, decisions, known-issues in progress). Fix duplicate KI-013 and KI-037 headings and stale statuses. | Clean issue list | C | no |
| P0-16 | Agency flow proof | Flow tests L1 to L14; click-through of every agency screen; check the Today numbers (signed per week, calls to audit booked, audit to proposal, proposal to signed, MRR, cash collected, clients at risk) against fixtures; agency alert rules (dead worker, failed backup, failed webhook, aging contracts and invoices). | Agency flows PROVEN or BROKEN | C | no |
| P0-17 | Production line merge | Merge `release/aa-sidebar-pricing-followups` into main with a merge commit (never rewrite main), resolve the 21-commit gap, run `bun run verify`, confirm the fix for the dated tests is not duplicated. Then main is the only line again. | One line, green CI | C | yes (decision DN-12) |
| P0-18 | Move `crm-ci` to the Oracle runner | After the repo is private: switch the `check` job to `[self-hosted, oracle]`, 35-minute timeout, guard or remove `sudo` steps, keep end-to-end and image jobs on GitHub-hosted until proven. Rollback: one line back to `ubuntu-latest`. Runbook `docs/saas/runbooks/ci-runner.md`. | CI green on Oracle | C | A must make the repo private first |
| P0-19 | Residential remodeler path proof | In stub mode, walk the S1, S3, S5, S4, S20 path on a fixture tenant: web lead to first response, missed-call text, booking, quote follow-up cadence, review request to every customer. Record gaps against `REMODELERS-NICHE-SPEC.md`. | Gap list feeding Phase 1 and 2 specs | C | no |
| P0-20 | Branch triage | **Done 2026-12-16 (proposal only):** `BRANCH-TRIAGE-PROPOSAL.md` (2026-12-15, 248 branches in six categories, safe-cleanup method) covers the task. Nothing deleted. Cleanup only after a yes, with archive tags first. | Proposal; later cleanup log | C | yes for any deletion |
| P0-21 | Secrets history scan | Read-only scan of git history for committed secrets, reported by file and commit only, never printing a value. Matters because the repo has been public. | Report | C | yes to run |

| P0-22 | Spend-cap clock injection | `note_spend_cap_reached` takes an optional `p_now timestamptz` (default `now()`); the outbound gate passes its injected clock; tests freeze the clock and assert the exact month key. One small function migration, the only allowed schema change in Phase 0, applied only by a normal deploy with a named yes (Abdullah 2026-12-15). | Exact, frozen-clock test; the PR #281 workaround removed | C | deploy needs a yes |

## 3. Migrations
None. Phase 0 must not change the schema, except P0-22 (one function migration) and possibly a test-only helper. A BROKEN row that needs a schema fix gets its own spec (Phase 1 or later).

## 4. Acceptance
| Id | Acceptance | Proof |
|---|---|---|
| P0-A1 | Every flow row is PROVEN, BROKEN with a KI id, or OFF with the flag named | Flow map and suite output |
| P0-A2 | Gate-bypass guard fails on a planted direct provider call and passes on main | Guard test with fixture |
| P0-A3 | Every `tenant_id` table appears in the isolation test | Check script output |
| P0-A4 | `spec-trace` fails on a planted untested acceptance id | Script test |
| P0-A5 | Restore of last night's dump into staging completes, migrations apply, flow suite is green | Staging run log |
| P0-A6 | Killing the worker mid-job on staging produces no duplicate send and an alert within the window | Drill log |
| P0-A7 | KI-006 has a resolved or consciously accepted state for each bullet, with date and evidence | Known-issues entry |
| P0-A8 | Counsel question list is ready; sending is deferred to after the Phase 1 design and recorded | Decisions log |
| P0-A9 | One production line; live sha equals main head after an explicit deploy; health 200; 9 deploy checks pass | Deploy log |
| P0-A10 | `crm-ci` runs green on the Oracle runner at least five times in a row, or the move is consciously deferred | Run list |
| P0-A11 | The date-dependent tests pass on any month, with the clock frozen through the injected clock (P0-22) | CI log |

## 5. Risks
| Risk | Effect | Response |
|---|---|---|
| Flow suite finds many BROKEN rows | Phase 0 grows | Record each as a KI id; fix only what blocks safety; the rest becomes Phase 1 specs |
| Release branch and main conflict heavily | P0-17 slips | Merge in small steps; keep the release branch until main passes verify |
| Oracle box runs both staging and CI and the Obsidian sync | Resource pressure | Cap concurrency at one job; monitor disk and memory; staging DB gets its own limits |
| Public repo history holds a secret | Exposure | P0-21 scan; rotate anything found (never recommend rotating the Treg token again, per standing rule) |
| Self-hosted runner on a public repo | Fork PRs run code on our server | Repo goes private first; approval for outside contributors set to "all" |

## 6. Exit gate
All of P0-A1 to P0-A11 (or a recorded conscious deferral for A10), DN-09, DN-12 and DN-14 answered, and Abdullah's written yes to start Phase 1 specs. Phase 1 specs are written and approved before any Phase 1 code.

## 7. Not in this phase
No new tables, providers or screens. No change to AA Auto Body, Nora, Emily, the live Alex agent, or Restoration Demo records. No real sends. No pricing work.

## 8. Rollback
Phase 0 is tests, docs and scripts, so rollback is a revert of the merge. Live changes (P0-14, P0-17 deploy) use `portal-new-deploy rollback` only on deploy or health failure. A rejected command that changed nothing is not a reason to roll back.

## 9. Still blocking, and only Abdullah can decide
See the list posted with this plan; mirrored in `DECISIONS-NEEDED.md` under "Blockers for starting Phase 0".
