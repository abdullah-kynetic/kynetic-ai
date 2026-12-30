# External calendar busy-time: offline tests (KOS-167)

Date: 2026-12-30. Branch: `t3/external-calendar-offline-tests` (from `origin/main`). Only tests and this note changed.

## What was added

`crm/tests/integration/external-calendar-offline.test.ts` (24 tests). It covers
`crm/src/server/external-calendar/busy.ts`, `index.ts` and `types.ts` (and `fake.ts`, the provider they are tested with).
Everything is synthetic: `example.test` calendars, fake tokens, two seeded test tenants.

Offline guard: `fetch` is replaced with a function that records and throws, and `net.Socket.connect` refuses any host
except localhost (the throwaway test Postgres). An `afterEach` fails the test if any attempt was recorded. A deliberate
`fetch('https://example.com')` was added temporarily and failed the run, so the guard works (then removed).

| Area | Tests |
|---|---|
| Overlap | A 10:00-11:00 busy period blocks the 09:30, 10:00 and 10:30 slots (60 min visits, 30 min grid) and leaves 09:00 and 11:00 free. Window edges in `busyBlocksForResource` are half-open. Transparent, cancelled, zero-length and inverted events are ignored; duplicate ids collapse; repeated pull is idempotent; a moved or deleted event updates or frees the time. |
| Time zones / DST | Tenant timezone America/Los_Angeles on 2030-03-04 (PST), 03-11 (PDT, after spring-forward), 10-28 (PDT) and 11-04 (PST, after fall-back), plus Asia/Kolkata (+5:30). The same UTC block hits different local hours either side of spring-forward. A block across the spring-forward night keeps exact instants. |
| Provider failures | Non-401 permanent error, config error, transient error, non-ProviderError, wrong token (401), missing stored token, no provider, unknown connection, flag/stub matrix of `resolveExternalCalendarProvider`, fake provider contract, sweep continues after a failing connection. |
| Two tenants | Same-shaped busy times in A and B do not affect each other's slots. B cannot read A's blocks even by A's resource id. A sweep over both uses each connection's own token, and A's revoked sign-in does not touch B. A one-tenant sweep never calls the provider for the other. |

## Commands and results

Setup used: `bun install --frozen-lockfile`, `service postgresql start`, postgres password set locally,
`export TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres` (throwaway local DB, no secrets).

```
cd crm
bunx vitest run --config vitest.integration.config.ts tests/integration/external-calendar-offline.test.ts
  -> Test Files 1 passed, Tests 24 passed
bunx vitest run --config vitest.integration.config.ts tests/integration/gcal-sync.test.ts tests/integration/external-calendar-offline.test.ts
  -> Test Files 2 passed, Tests 31 passed (7 existing + 24 new)
bunx vitest run tests/unit/availability-engine.test.ts tests/unit/appointments-availability.test.ts
  -> Test Files 2 passed, Tests 9 passed
bunx prettier --check tests/integration/external-calendar-offline.test.ts -> clean after --write
```

The first run had 4 failures, all mistakes in the test (events built without the `opaque`/`cancelled` defaults, and
"now" too far from the DST dates so the service booking horizon hid slots). They were fixed in the test; none were app defects.

## Defects

No application defects were found. Observations, not changed (per the brief):

1. A connection moved to `error` (permanent provider error) is never retried by the sweep, which only pulls `active`
   connections. Recovery needs a reconnect. This matches the comment in `index.ts` but is worth confirming as intended.
2. Pulls read from now-1 day to now+365 days, but a service's booking horizon is shorter, so far-future DST dates only
   show in slots when "now" is near them. This is expected, not a bug.
3. `FakeExternalCalendarProvider.events.set(...)` bypasses the `add()` defaults, so a test that sets raw events must
   include `transparency` and `cancelled` or the events are silently dropped as non-busy.
4. `resolveExternalCalendarProvider` returns `null` even with live mode and the flag on until the Google adapter
   exists (OQ-3). Tested as such.

## Not verified

No real Google calls (by design). Full `bun run verify` and e2e were not run.
