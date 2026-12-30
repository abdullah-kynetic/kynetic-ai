# Schedule fan-out offline tests (KOS-186)

Date: 2026-12-30. Branch: `t3/schedule-fanout-offline-tests` (from `origin/main`). Only tests and this doc changed. No application code, flag defaults or migrations were touched.

## What is covered

Files under test: `crm/src/server/schedules/index.ts`, `fanout.ts`, `calendar.ts`.

| Test file | Covers |
|---|---|
| `crm/tests/unit/schedules/calendar.test.ts` | `parseReportDay`, `safeTimeZone`, `zonedDate`, `zonedClock` (DST, date line), `zonedMonthStart`, `previousWeekRange`, `previousMonthStart`, `utcDay`, `addUtcDays` |
| `crm/tests/unit/schedules/fanout.test.ts` | metrics, usage, report and weekly-email fan-outs, tenant listing, worker and cron registration, weekly handler flag gating |
| `crm/tests/unit/schedules/index.test.ts` | the barrel re-exports every calendar and fanout symbol by identity; cron strings are distinct |

How it stays offline:
- `@/server/tenancy` (`withSystem`, `withTenant`) is replaced by an in-memory fake with two synthetic tenants (A: UTC, B: America/Los_Angeles). It records every tenant context opened.
- `@/server/jobs` is mocked; the real `enqueue` throws if reached. Fan-outs get a fake queue through their `send` option. The fake follows pg-boss singleton semantics: a repeated `singletonKey` returns `null` and creates no job.
- `fetch` is stubbed to throw, and every test asserts it was never called.
- Fake clock: explicit `now` values, plus `vi.useFakeTimers` for the default-`now` path.
- Retries: a send that fails once, then succeeds on a second run.
- Flags: fan-out output is identical with `OUTBOUND_ENABLED` false and true. `sendWeeklyClientEmail` returns `{ sent: 0 }` and never calls the provider when the env flag, the tenant toggle or both are off.

## Test commands and results

Run from `crm/` (after `bun install --frozen-lockfile`):

| Command | Result |
|---|---|
| `bunx vitest run tests/unit/schedules` | 3 files, 45 tests passed |
| `bunx vitest run tests/unit/schedules tests/guards` | 12 files, 189 tests passed |
| `bunx vitest run tests/unit/reports tests/unit/metrics` | 1 file, 3 tests passed |
| `TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres bunx vitest run --config vitest.integration.config.ts tests/integration/tenant-schedules.test.ts` (existing, local Postgres 16) | 1 file, 2 tests passed |
| `bunx tsc --noEmit -p .` | no errors |
| `bunx prettier --check tests/unit/schedules` | clean |

`eslint` could not run: the repo has no `eslint.config.*` for ESLint 10.

## Defects found (not fixed; behavior left unchanged)

- **DEFECT-1 (medium): a failed send stops the whole fan-out.** In `runMetricsFanout`, `runUsageFanout`, `runReportFanout` and `runWeeklyEmailFanout`, `send` is awaited with no per-tenant try/catch. If tenant A's `send` throws, tenants after it get no jobs on that tick. Later hourly ticks retry (singleton keys prevent duplicates), so the delay is bounded, but one bad tenant can block the rest for as long as it keeps failing. Pinned by `DEFECT-1` in `fanout.test.ts`.
- **DEFECT-2 (medium): a failing per-tenant report read stops the report fan-out.** In `runReportFanout`, the `withTenant` "already sent" read has no isolation, so one tenant's read error aborts the loop. No data crosses tenants (tests show only that tenant's context was opened), but other due tenants are skipped that tick. Pinned by `DEFECT-2`.
- **Note (low): the SQL function `list_schedule_tenants` is covered only by the existing integration test**, which also passed. The new unit tests fake it and do not check which tenants it returns.

If either defect is fixed later, the two pinned tests should be changed on purpose.

## Not verified

- Behavior against a real pg-boss queue is unchanged from the existing integration test; the new tests use a fake queue.
- CI was not run (no push to a PR was requested; nothing merged).
