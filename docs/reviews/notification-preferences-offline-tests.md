# Notification preferences and suppression: offline tests (KOS-200)

Date: 2026-12-30. Branch: `t3/notification-preferences-offline-tests` (from `origin/main`). Only tests and this doc changed. No application code, flag defaults or migrations were touched.

## What was added

| File | Tests | Needs |
|---|---|---|
| `crm/tests/unit/notification-gating-offline.test.ts` | 26 | nothing (job queue, env and shell are mocked) |
| `crm/tests/integration/notification-preferences-offline.test.ts` | 22 | throwaway local Postgres 16 (`TEST_DATABASE_ADMIN_URL`) |

Both files replace `fetch` with a function that throws, so any real network call fails the test. Email goes only through `FakeEmailProvider`. All data is synthetic (the shared two-tenant fixture, `example.test` addresses). The job queue is a spy or the `enqueueEmail` seam.

## Coverage by module

- `index.ts`: `notify` rejects bad type, blank title/body/link and non-uuid user before touching the transaction or queue; `enqueueSupportReplyEmail` queues nothing while `SUPPORT_ALERT_EMAIL_ENABLED` is off and exactly one job (keyed by notification id) when on; the bell still lists a notification whose email is suppressed.
- `email.ts`: a user who turned a type off gets nothing through the fake provider while the same type still reaches tenant B; per-type scope; re-enabling delivers; all-owners notices skip an owner who is off; a retry after suppression stays empty; cross-tenant job sends nothing; missing notification sends nothing; `support_reply` needs flag AND person setting; `support_request` never emails; `supportAlertEmailAllowed` truth table (incl. non-boolean values); `absoluteLink` and html escaping edge cases.
- `preferences.ts`: defaults (support types off), per-user isolation inside a tenant, tenant B cannot read tenant A rows, missing user is `UNAUTHENTICATED` with no write, payloads naming a user or tenant are rejected (`VALIDATION_FAILED`), empty/unknown/non-boolean/too-many inputs rejected with no change, a user id from another tenant is rejected by the database, a partly invalid set leaves state unchanged.
- `request.ts`: signed-out, staff without a tenant, and tenant context taken from the session (a header claiming another user, or a claimed tenant id, is ignored).

## Commands and results (run 2026-12-30, Bun 1.x, Postgres 16 on 127.0.0.1:55432)

```
cd crm
bunx vitest run tests/unit/notification-gating-offline.test.ts tests/unit/notifications.test.ts tests/unit/dev-notification-workflows.test.ts
  -> Test Files 3 passed, Tests 44 passed
TEST_DATABASE_ADMIN_URL=postgresql://postgres@127.0.0.1:55432/postgres \
bunx vitest run --config vitest.integration.config.ts \
  tests/integration/notification-preferences-offline.test.ts tests/integration/notifications-m7-04.test.ts \
  tests/integration/p3-support-alert-email.test.ts tests/integration/settings-tags-prefs.test.ts
  -> Test Files 4 passed, Tests 44 passed
bunx tsc --noEmit | grep notification-   -> no lines (no type errors in the new files)
bunx prettier --check (single quotes, width 100, no trailing commas, matching existing files) -> pass
```

Baseline before adding tests: the three existing integration files passed 22/22.

## Mutation checks (each reverted with `git checkout`; `git status` shows only the two new test files)

| Change to app code | Result |
|---|---|
| `email.ts`: stop filtering users with email off | 6+ integration tests failed |
| `email.ts`: `supportAlertEmailAllowed` `&&` to `\|\|` | 3 unit tests failed |
| `email.ts`: drop the `support_reply` flag check | 2 integration tests failed |
| `index.ts`: invert the `SUPPORT_ALERT_EMAIL_ENABLED` check | 2 unit tests failed |

## Defects and observations (reported, not fixed)

1. `supportAlertEmailAllowed` is exported and re-exported but never called by production code. The real gate is inline in `deliverNotificationEmail` (flag via `getEnv()`, person setting via `usersWithEmailOff`). The helper is tested but can drift from the real rule. Low risk today.
2. The shared test fixture seeds every owner with `booked = off` (`tests/helpers/fixtures.ts:311`), so a default-preference test sees `booked` off for owners. Tests account for it; worth knowing when writing new ones.
3. A rejected cross-tenant `setMyPreferences` surfaces as a raw database error ("Failed query ...", no `code`), not an `AppError`. Behavior is safe (no row written) but the caller would see an INTERNAL-style failure. Pinned with `rejects.toThrow()`.

## Not verified

- The real queue (`pg-boss`) and the worker registration (`registerNotificationEmailWorker`) were not run; the queue is a seam or spy.
- The real Resend provider was not exercised.
- Full `bun run verify` was not run; only the files above plus `tsc` and `prettier`. ESLint did not run (the repo has no flat config found for ESLint 9).
