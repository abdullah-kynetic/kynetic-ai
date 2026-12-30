# Retention purge offline tests (KOS-198)

Date: 2026-12-30. Branch: `t3/retention-purge-offline-tests`, from `origin/main`.
Scope: tests and this doc only. No application code, flag, or migration changed.

## What was added

`crm/tests/integration/retention-purge-boundaries.test.ts` (21 tests) covers `crm/src/server/retention/purge.ts`.

Offline guards:
- Disposable local Postgres 16 (a throwaway database per run, created and dropped by `tests/helpers/db.ts`).
- Fake clock: every run passes `now = 2026-11-10T12:00:00Z` into `runRetentionPurge`.
- `FakeStorage` replaces R2. `fetch` is stubbed to throw, and a final test asserts it was never called.
- Synthetic rows only (`kos198-` markers, 555-01xx numbers, `example.test` and 203.0.113.x addresses).

Rule checked, with rows 1 s inside, exactly at, and 1 s past each boundary:

| Data | Rule (code) | Result |
|---|---|---|
| Messages | delete if `created_at < now - 24 months` | exact cutoff kept, 1 s older deleted |
| Email clicks | delete if `clicked_at < now - 13 months` | same |
| Consents | delete only if `revoked_at < now - 60 months`; active grants never | same |
| Calls | clear transcript and recording if `purge_after < now` | exact `now` and null kept |
| Recording policy | clear recording if call end < `now - policy days`, per tenant; transcript stays | same; tenant B's 30 days untouched by tenant A's 7 |
| Import files | clear `file_key` if `committed_at < now - 30 days` | uncommitted batches kept |
| Webhook payloads | blank if `received_at < now - 30 days` | exact cutoff kept |
| Form IPs | clear if older than 395 days unless a `portal_form` consent rests on the submission | evidence IP kept |
| Legal hold | held tenant keeps everything; lifting resumes | verified |
| Tenant status | all four allowed statuses are purged | verified |

Also checked: repeated runs at the same clock delete nothing and write no new audit row; a later clock catches rows that aged out; a storage key belonging to another tenant is never deleted (column is still cleared); audit rows hold counts only, no message bodies; each tenant gets its own audit row.

## Commands and results

Local Postgres 16 started with `initdb` and `pg_ctl` on port 55432, then:

```
cd crm
export TEST_DATABASE_ADMIN_URL=postgres://postgres@127.0.0.1:55432/postgres
npx vitest run --config vitest.integration.config.ts tests/integration/retention-purge-boundaries.test.ts
  -> 1 file, 21 passed
npx vitest run --config vitest.integration.config.ts tests/integration/portal-ops.test.ts \
  tests/integration/t1g-phase1-gaps.test.ts tests/integration/email-templates-service.test.ts \
  tests/integration/offboarding-export-s122.test.ts
  -> 4 files, 21 passed
npx vitest run tests/unit/portal-ops.test.ts
  -> 4 passed
npx prettier --check tests/integration/retention-purge-boundaries.test.ts   -> clean
npx tsc --noEmit -p .   -> no errors in the new file
```

Sensitivity check: temporarily changing the message delete from `lt` to `lte` made the boundary test fail. The change was reverted (`git status` shows only the new test and this doc).

## Defects and findings (reported, not fixed)

- **D-1: legal hold does not cover webhook payloads.** The hold check is inside `purgeTenant`. `purgeWebhookPayloads` is a separate global pass with no hold check, so a held tenant's payloads older than 30 days are still blanked. The test `D-1` pins this behavior. If a hold should freeze them, fix the app code and flip that test's expectation. Needs Abdullah's decision.
- **Note: no tenant status is skipped.** The retention list covers all four allowed statuses, so the status filter has no practical effect today.
- **Not covered:** form file purge (`purgeFormFiles`) and the worker/cron registration. The form file purge has its own tests in the forms area.
- **Not run:** `bun run verify` and the ESLint run (the ESLint config in this checkout errors with a flat-config migration message, unrelated to this change).
