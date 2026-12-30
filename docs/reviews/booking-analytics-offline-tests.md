# Booking analytics offline tests (KOS-164)

Scope: `crm/src/server/booking-analytics/{index,metrics,report}.ts`. Only tests and this doc changed. No application code, flag defaults or migrations changed. Synthetic data dated 2032; a `fetch` stub fails any unmocked network call (checked by the last test in the file).

New file: `crm/tests/integration/booking-analytics-kos164.test.ts` (15 tests, throwaway local Postgres 16, no fake providers needed because the module sends nothing).

## Commands and results

```
service postgresql start
export TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres
cd crm
bun run test:integration -- tests/integration/booking   -> 7 files passed, 65 tests passed (existing booking files + new)
bun run test -- tests/unit/booking-metrics               -> 1 file, 6 tests passed
```

Mutation check: temporarily changing `a.ends_at < ${t}` to `<=` in `report.ts` made 2 new tests fail (cancelled/total and date-boundary); reverted, and `git status` showed only the new test file.

## What is covered

- 4 completed bookings + 1 cancellation: appointments = 4, no-shows = 0, cancellation excluded, no-show rate null (4 is under MIN_SAMPLE 5).
- Empty range (2040): no rows, all counts 0, all rates null.
- Date boundaries: both local dates inclusive; instants at 07:59:59Z and 08:00:00Z around local midnight (America/Los_Angeles, UTC-8) land on the right day.
- Time zones: tenant zone used by default; explicit `UTC` override changes grouping; invalid override falls back to the tenant zone.
- Tenant isolation: tenant B sees zero for tenant A's range in `bookingReport` and `bookingNumbers`; output carries no names or phones.
- `bookingNumbers`: reversed and over-366-day ranges throw `invalid range`.
- `parseBookingQuery`: default groupBy, 366 days ok, 367 refused, impossible dates, reversed range, empty and bad groupBy.

## Defects / observations

- **D-1 (needs decision):** `booked` counts any appointment created within 30 days of the contact, including cancelled ones. With 4 completed + 1 cancelled for 5 contacts the booked rate is 100%, not 80%. Pinned by a test (comment says what to change). Not fixed, as instructed.
- **D-2 (note):** `parseBookingQuery` validates the range in UTC while the report uses the tenant zone. Both use inclusive local dates so results agree today; not a failure.

## Not verified

Not run: the HTTP route `/api/service/reports/booking` (outside the named files), the full integration suite, e2e, and a DST-day report through the DB (DST is covered only by the existing unit test).
