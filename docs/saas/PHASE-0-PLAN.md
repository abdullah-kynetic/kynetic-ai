# Phase 0: Safety and truth

Goal: before any new feature, make what exists provably work and safe, and install the machinery (specs, flow tests, guards) that stops new work from being vibe coded. Estimate 2 to 3 engineer-weeks [proposal]. No new customer-facing features in this phase.

Entry: this doc set approved. Exit: gate list at the bottom.

## Tasks

| Id | Task | Detail | Output | Needs a yes from Abdullah |
|---|---|---|---|---|
| P0-01 | Flow map ground truth | Resolve every "verify" cell in `INFORMATION-FLOW-MAP.md` by reading code and running in stub mode | Updated flow map, no unknown cells | no |
| P0-02 | Flow conformance suite | `crm/tests/flow/` with one test per flow row (A1 to J5), per `TEST-STRATEGY.md` section 2; helpers to sign webhooks, run the worker to idle, assert outbox | Passing tests or BROKEN list | no |
| P0-03 | Structural guards | Gate-bypass grep, missing-RLS check, isolation-coverage check, unregistered-queue check, flag-default check, PII-in-payload check, secret scan | Guards in `bun run verify` | no |
| P0-04 | Spec trace script | `crm/scripts/spec-trace.ts` linking `SPEC-<phase>-<nn>-A<k>` ids to test titles | Script in verify | no |
| P0-05 | Isolation test completeness | List every table with `tenant_id`; extend `isolation.test.ts` until every one is covered; manual A/B client run (KI-006 last bullet) | Test list equals table list; manual run recorded | yes for the manual run on production data |
| P0-06 | Close KI-006 | Remaining bullets: DB superuser and owner passwords in the app container environment (check whether still true after the role split into kynetic_owner/app/worker/auth/backup [code]); off-server backups (R2 nightly exists [memory]); restore test (drill passed 2026-11-14 [memory]) | KI-006 updated line by line with evidence | yes for any VPS change |
| P0-07 | Close or restate KI-013 and KI-033 | Sign-in enforced on live (probe 2026-11-12 [docs]). KI-033: staff email-code login removes the authenticator step; decide keep or restore TOTP | Decision and fix spec if needed | yes (security tradeoff) |
| P0-08 | Counsel package | KI-002 and the Terms, using `docs/counsel-questions.md`; sends nothing until Abdullah approves the email (`docs/counsel-email.md`) | Email draft ready, answers tracked | yes to send |
| P0-09 | Staging environment | Rehearsal copy with fake data: restore a dump, run migrations, run flow suite against it. Location per DN-07 | Runbook `docs/runbooks/staging.md`; a green run | yes for any new server setup |
| P0-10 | Provider smoke harness | A script per provider (Twilio, voice, Resend, Cal.com) that sends one real test and records the result, run only under a named yes with test credentials, never in CI | `crm/scripts/smoke/*.ts`, empty results table in each spec | yes per smoke run |
| P0-11 | Flag registry | One file listing every environment flag and per-tenant module key, default, owner, what turns it on; test that the list equals the flags read in `env.ts` | `docs/saas/FLAG-REGISTRY.md` generated and checked | no |
| P0-12 | Gate coverage matrix | For every reason the gate can refuse, a test that proves the refusal and its reason code; checks the order in `outbound/gate.ts` | Test per gate branch | no |
| P0-13 | Observability baseline | Confirm `monitor.check` rules fire (dead worker, backup age, disk, queue depth) by induced failure on staging; uptime check from the second server | Alert fired in a drill | yes for any external monitor |
| P0-14 | Deploy main | Apply migrations 1098 and 1099 and the PRs merged since the live revision, via the documented deploy (`git archive <sha>:crm | ssh kynetic-vps "sudo /usr/local/sbin/portal-new-deploy deploy <sha>"` [memory]); pre-deploy dump; health 200 | Live sha updated in memory and `docs/STATUS.md` | yes, explicit (DN-12) |
| P0-16 | Agency flow proof | Flow tests for L1 to L14; click-through of every agency screen; data checks for a Today view and prospect-to-client funnel metrics; agency alert rules (dead worker, failed backup, failed webhook, aging contracts and invoices) | Agency rows PROVEN or BROKEN; gap list for Today and funnel | no |
| P0-15 | Document drift | Reconcile `docs/known-issues.md` (duplicate KI-013 and KI-037 headings, stale statuses), `docs/STATUS.md` | Clean issue list | no |

## Migrations in Phase 0

None planned. Phase 0 must not change the schema, except possibly a test-only helper. If a BROKEN row needs a schema fix, it gets its own spec.

## Acceptance (each maps to a test or recorded check)

| Id | Acceptance | Proof |
|---|---|---|
| P0-A1 | Every flow row has status PROVEN, BROKEN with a KI id, or OFF with the flag named | Flow map and flow suite output |
| P0-A2 | Gate bypass guard fails on a planted direct provider call and passes on main | Guard test with a fixture |
| P0-A3 | Every `tenant_id` table appears in the isolation test | Check script output |
| P0-A4 | `spec-trace` fails on a planted untested acceptance id | Script test |
| P0-A5 | Restore of last night's dump into staging completes, migrations apply, flow suite is green | Staging run log |
| P0-A6 | Killing the worker mid-job on staging produces no duplicate send and an alert within the documented window | Drill log |
| P0-A7 | KI-006 has a resolved or consciously accepted state for each bullet, with date and evidence | Known issues entry |
| P0-A8 | Counsel email sent or consciously deferred, recorded | Decisions log |
| P0-A9 | Live portal sha equals main head after an explicit deploy, health 200, 9 deploy checks pass | Deploy log |

## Exit gate

All of P0-A1 to P0-A9, DN-09 answered, DN-12 answered, DN-14 answered, and Abdullah's written yes to start Phase 1 specs.

## What this phase deliberately does not do

No new tables, no new providers, no screens. Not touching AA Auto Body, Nora, Emily, the live Alex agent, or Restoration Demo records (`CLAUDE.md` hard rules).

## Rollback

Phase 0 is tests, docs and scripts, so rollback is a revert of the merge. The one live change, P0-14, uses the deploy tool's rollback (`portal-new-deploy rollback`) only on deploy or health failure [memory].
