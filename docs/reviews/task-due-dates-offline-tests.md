# Task due dates and access: offline tests (KOS-187)

Date: 2026-12-30. Branch: `t3/task-due-dates-offline-tests` (from origin/main). Only tests and this doc changed. No application code, flags, or migrations.

## What was added

| File | Covers |
|---|---|
| `crm/tests/helpers/no-network.ts` | Guard: any `fetch` or socket to a non-loopback host fails the test (and is listed in `blockedNetworkCalls`). Loopback and unix sockets stay open for the local test Postgres. |
| `crm/tests/unit/tasks-offline.test.ts` (30 tests) | `schemas.ts` (title, priority, assignee, strict keys, `dueAt` validity, list schemas), `time.ts` (DST spring-forward and fall-back, half-hour round trips, other zones, malformed input), `groupTasks` on 23-hour and 25-hour days, `due.ts` `scheduleTaskDue` with a fake job queue. |
| `crm/tests/integration/tasks-offline-two-tenants.test.ts` (23 tests) | `service.ts` and `due.ts` against a local throwaway Postgres with two synthetic tenants (A and B, both CRM Lite, zone America/Los_Angeles): cross-tenant assign, link, get, update, complete, reopen, delete, restore, list; invalid dates and input; completion and idempotence; due reminders; DST day boundaries through `listMyTasks`. |

All data is synthetic (`example.test` addresses, fixed test UUIDs). Existing fixtures were reused.

## Commands and results

Run from `crm/`. Postgres 16 started locally (`service postgresql start`), `TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres`.

```
node node_modules/vitest/vitest.mjs run tests/unit/tasks-offline.test.ts tests/unit/tasks-time-group.test.ts
  Test Files 2 passed, Tests 34 passed
node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts \
  tests/integration/tasks-offline-two-tenants.test.ts tests/integration/tasks.test.ts \
  tests/integration/task-due.test.ts tests/integration/service-api-tasks-write.test.ts
  Test Files 4 passed, Tests 53 passed
bun run test            (whole unit suite)
  Test Files 204 passed, Tests 1378 passed
bunx oxlint --deny-warnings <3 new files>   clean
bunx oxfmt --write <3 new files>            applied
bunx tsc --noEmit                           no errors in the new files
```

Note: the network guard patches Node's `net.Socket`. It works under Node (what `bun run test` uses via the vitest shebang). Under `bunx vitest` (Bun's own runtime) the socket patch is not hit; the `fetch` stub still is.

## Done-means evidence

- A user cannot assign, read, or complete another tenant's task: tested both directions (A to B user, B to A owner and staff, unknown user id); B gets `TaskNotFoundError` for get, update, complete, reopen, delete, restore on A's task and A's row is unchanged; linking B's contact or deal is refused; lists (`mine`, `all`, by contact) never include B rows; a due job carrying the wrong tenant id sends nothing.
- DST: a due time typed as local time keeps its local date and clock across both 2026 changes in America/Los_Angeles; "today" ends at 07:00Z on the 23-hour day (2026-03-08) and 08:00Z on the 25-hour day (2026-11-01).
- Invalid dates: no offset, date only, Feb 30, month 13, hour 25, free text, empty string are rejected by the schema, and nothing is written.

## Defects and observations (not fixed; behavior left unchanged)

1. `localToInstant` rolls impossible local dates over instead of returning null. `2026-02-30T10:00` gives 2026-03-02 10:00 local, `2026-13-01T10:00` gives 2027-01-01, `2026-10-27T25:00` gives 2026-10-28 01:00. The comment says "Returns null if malformed", but only the regex shape is checked. Not exploitable through `createTaskSchema` (it validates `dueAt`, an instant, strictly), but any UI path that converts typed local text first will silently move the date. Suggested fix: reject when `instantToLocal(result) !== input`.
2. `localToInstant` for a time inside the spring-forward gap (`2026-03-08T02:30`, which does not exist) returns 09:30Z, which reads back as 01:30 local. The local date is kept, the clock moves one hour earlier. Reading it as 03:30 is the more usual convention. Behavior is characterized only through the date assertion.
3. `localToInstant` for an ambiguous fall-back time (`2026-11-01T01:30`) picks the first (PDT) occurrence, 08:30Z. Fine, but undocumented.
4. `localToInstant` throws `RangeError` for an unknown time zone name instead of returning null. The tenant zone comes from the database, so low risk.
5. The test seed gives the integration suite one module row set per tenant; the 53-test related run shows the existing tests are unaffected by the new file.

No other defects found. Nothing needs a deploy, merge, secret, or live-system write.
