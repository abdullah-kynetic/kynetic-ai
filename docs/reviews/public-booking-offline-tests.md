# Public booking offline tests (KOS-119)

Date: 2026-12-30. Branch `t3/public-booking-offline-tests`, branched from `origin/main` (not `origin/work`, which is stale: Nov 18, 1,153 commits behind main).

Only tests and this doc changed. No application code, no flag defaults, no env files.

## What was added

| File | Covers | Needs DB |
|---|---|---|
| `crm/tests/unit/booking-public-schema.test.ts` (28 tests) | `schema.ts`: `bookInputSchema`, `validateBooking`, intake question schemas | No |
| `crm/tests/integration/public-booking-offline.test.ts` (25 tests) | `service.ts` (`submitBooking`), `close-link.ts` (`createCloseLink`, `resolveCloseService`), reminder notifications | Local throwaway Postgres 16 |

How "offline" is enforced:
- All data is synthetic (555-01xx phones, `example.test` domains, fixed dates in 2030).
- Providers are `FakeSmsProvider` and `FakeEmailProvider`. The env runs `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`.
- Before every integration test, `fetch`, `http.request/get` and `https.request/get` are replaced with functions that throw and record the call. An `afterEach` fails the test if any call was recorded. A test proves the guard blocks `fetch`. Postgres uses plain TCP and is unaffected.

## Done-means example, mapped to tests

- Valid synthetic booking creates one fake booking: "a synthetic valid booking creates exactly one fake booking and contact".
- Second booking for the same unavailable slot is refused: "a second booking for the same unavailable slot is refused and offers other slots" (result `slot_taken`, submissions `booked` + `conflict`, still one appointment).
- Expired link refused: "an expired link is refused" (checked at `now` after the 14 day expiry and with `expires_at` in the past). Revoked ("closed") link refused: "a closed (revoked) link is refused". Also covered: service switched off, empty/short/overlong/unknown tokens, token from another business, staff role, public or missing service when creating a link, and that only the token hash is stored.
- Notifications: planning queues a confirmation row and sends nothing. With `outboundEnabled:false`, with no gate override (env default false), and with the reminder switch off, nothing reaches the fake providers and no row is `sent`. With the gate opened in-process (positive control), messages reach only the fake providers, to 555 numbers. A booking with no consent sends nothing even with outbound on.

## Commands and results

Run from `crm/`. Postgres: `service postgresql start`, then `TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres`.

| Command | Result |
|---|---|
| `bun run test -- tests/unit/booking-public-schema.test.ts` | 28 passed |
| `bun run test -- tests/unit/booking-public-schema.test.ts tests/unit/booking-public-copy.test.ts tests/unit/booking-outbound-bypass.test.ts tests/unit/booking-slots.test.ts` | 4 files, 34 passed |
| `bun run test:integration -- tests/integration/public-booking-offline.test.ts` | 25 passed |
| `bun run test:integration -- tests/integration/public-booking.test.ts tests/integration/agency-booking.test.ts tests/integration/agency-booking-consent.test.ts tests/integration/booking-reminders.test.ts tests/integration/public-booking-offline.test.ts` | 5 files, 63 passed |
| `bun run typecheck` | clean |
| `bun run lint` | no errors (existing warnings in other files only) |
| `prettier --check` on the two new files | clean |

The full unit and integration suites were not run; only the booking-related files above.

One failure happened during development: my own cleanup deleted contacts that still had email consent rows (foreign key). Fixed in the test; not an application defect.

## Defects

None found. The new tests all pass against current `main`. Observations, not changed:
- A start time outside business hours returns `slot_taken` (with next slots), not `invalid`. Reasonable, but the status name is broad.
- The per-contact limit (3 per day) counts every attempt that passes validation, including ones later refused as `slot_taken`. Not confirmed as intended.

## Not verified

- No run against the real deployed portal or the real providers (by design).
- The `/api/public/booking/*` routes were not re-tested beyond what `public-booking.test.ts` already covers.
- The event-subscriber path (`registerBookingReminderSubscribers`) is not exercised: tests call `planForEvent` directly.
