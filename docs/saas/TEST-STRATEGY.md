# Test strategy: how "it works" is proven

Abdullah's worry (2026-12-08): screens ship while the back end behind them is not live. This document is the mechanism that makes that impossible to hide.

## 1. Levels

| Level | What it proves | Where it lives today [code] |
|---|---|---|
| Unit | Pure logic (quiet hours, phone normalize, scoring) | `crm/tests/unit` (468 unit tests reported 2026-11-08 [docs]) |
| Integration | Real Postgres, real RLS, real queue | `crm/tests/integration`, helpers in `crm/tests/helpers/db.ts` |
| Isolation | Client A cannot see or write client B, per table | `crm/tests/integration/isolation.test.ts` |
| Flow conformance (new) | Each step of the information flow actually fires the next step | `crm/tests/flow/` (to be created in Phase 0) |
| End to end | A browser or API session through a whole use case | Playwright, stub providers |
| Real-provider smoke | One real call, text, email, payment, under a named yes | Manual script, result recorded in the spec |

Gate command: `bun run verify` in `crm/` (script `crm/scripts/verify.sh`). Phase 0 adds the flow and isolation-coverage checks to it.

## 2. Flow conformance suite (the core idea)

`INFORMATION-FLOW-MAP.md` lists every step with an id such as `F-LEAD-03`. Each step gets one test file `crm/tests/flow/<flow-id>.test.ts` that:

1. Creates a tenant with the needed modules on, using the test helpers.
2. Injects the step's real input (a signed webhook body, a form post, a job payload).
3. Runs the worker for that tenant until the queue is idle.
4. Asserts the row written, the event emitted, the next job enqueued, and the gate decision.
5. Re-injects the same input and asserts nothing doubled (idempotency).
6. Runs once with the module off, the tenant suspended, and the kill switch on, and asserts the step stops and says why.

A flow step with no test is shown as **UNPROVEN** in the flow map's status column. The roadmap's "live" percentage counts only steps that are proven and, where a provider is involved, smoke-tested.

## 3. Traceability rule

Every acceptance line in a spec has an id, `SPEC-<phase>-<nn>-A<k>`. The test names it in its title: `it('SPEC-1-03-A4: STOP from a number blocks later sends', ...)`. A script (`crm/scripts/spec-trace.ts`, built in Phase 0) reads the specs and the tests and fails when:

- an acceptance id has no test and is not on its phase's pending list, or
- a test names an id that does not exist, or
- a spec is marked built or verified with an untested acceptance line, or
- a pending entry is stale: it now has a test, it is not an acceptance id of that phase, it is listed twice, or it sits under another spec's section.

Pending lists hold the honest remainder: Phase 0 in `docs/saas/TRACE-PENDING.txt`, Phases 1 to 7 in `docs/saas/specs/phase-<n>/TRACE-PENDING.txt`, one `# SPEC-x` section per spec, one `<id> <owner thread>` line per untested id. A PR that adds a test for a pending id deletes that line in the same PR. List an id only while no real test checks it; a test whose title names an id must check what that acceptance line says. One title may cover several ids of one spec with shorthand (`SPEC-2-11-A1/A2`, `SPEC-O1-A2 and A11`). Unit, integration and Playwright (`*.spec.ts`) titles all count; skipped and todo tests do not. The script runs in `bun run verify` and in CI through `tests/guards/spec-trace.test.ts`.

## 4. Structural guards (run in CI as tests)

| Guard | Fails when |
|---|---|
| Gate bypass | Any file outside `outbound/` imports a provider send method directly instead of going through `outbound/gate.ts` (grep over `src/server`) |
| Missing RLS | A table with a `tenant_id` column has no row-level security policy, or RLS is not forced |
| Missing isolation test | A table with `tenant_id` is not listed in the isolation test |
| Unregistered queue | A call to enqueue a name not in `jobs/queues.ts` |
| Event without subscriber test | An event name emitted but never subscribed to in a test |
| Flag default | An outbound flag defaults to on |
| PII in payload | A queue payload type contains a field named like email, phone, name, body |
| Secret in repo | Secret-pattern scan over the diff |

## 5. Data for tests

Synthetic tenants only. Fake phone numbers in the 555-01xx range. Never real client data, never the AA Auto Body tenant, never Nora, Emily, or the live Alex agent (`CLAUDE.md` hard rules).

## 6. Staging

Production-shaped copy with fake data, so a migration or a provider integration can be rehearsed before production. Where it runs is decision DN-07 in `DECISIONS-NEEDED.md`. Until it exists, migrations are rehearsed on a restored dump inside a throwaway container on the VPS (runbook: `docs/runbooks/restore.md`).

## 7. What counts as a failing build

Any of: verify fails, a guard fails, a spec-trace failure, an unproven flow step in a module marked built, a migration without a rollback statement. A failing build cannot be merged, and I do not ask for a deploy.

## 8. Load and chaos checks

Before Phase 3 (money) and again before Phase 7 (productize): `docs/load-test-phase-4.md` method repeated with N tenants; kill the worker mid-job and confirm no lost or doubled send; fill the disk threshold and confirm `monitor.check` alerts; drop the database connection and confirm health goes red and recovers.
