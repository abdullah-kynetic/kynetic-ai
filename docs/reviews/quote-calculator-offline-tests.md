# Quote calculator offline tests (KOS-155)

Date: 2026-12-30. Branch `t3/quote-calculator-offline-tests`, created from `origin/main` (not `origin/work`, which is stale: Nov 18, 1,153 commits behind). Only tests and this doc changed; no application code, flag defaults or migrations.

## What was added

`crm/tests/unit/quote-calculator-offline.test.ts` (30 tests, runs in the default `bun run test` unit config).

Offline design: `@/server/env`, `@/server/db/client`, `@/server/tenancy` (withSystem/withTenant), the rate limiter and `ingestLead` are replaced by in-memory fakes. `fetch` is stubbed to throw, and an `afterEach` fails any test that made a network call or sent a fake email or SMS. Fake notification counters (`leadIngest`, `email`, `sms`, per tenant) are asserted. All data is synthetic (`*.example.test`, `203.0.113.x`, sample prices).

| File under test | Covered |
|---|---|
| `config.ts` | documented estimate (`$20,000 to $40,000` for 200 sq ft kitchen, standard), disclaimer text and `disclaimerSchema`, rejection of missing, empty, NaN, negative, zero and oversize size, unknown type, missing finish, duplicate keys, high below low, extra keys |
| `public.ts` | public flag on/off, null for draft, archived, module-off and unknown, unparseable stored config, token accept, forged, other-calculator, expired and future tokens |
| `submit.ts` | estimate stores nothing; flag off pauses before the rate limiter; rate-limit refusal; valid lead stores one row, ignores a client-sent estimate, notifies once; invalid input stores nothing and notifies nothing; honeypot and too-fast fill look like success but store nothing; repeat submission is `duplicate` (explicit and derived key) |
| `index.ts` | all imports in the test go through the barrel, so its re-exports are exercised |
| Tenants | two tenants with different configs and separate rows and counters; cross-tenant token refused; one tenant module-off does not affect the other |

## Commands and results

```
cd crm && bun install --frozen-lockfile
npx vitest run tests/unit/quote-calculator-offline.test.ts   -> 1 file, 30 passed
npx vitest run tests/unit/quote-calculator                   -> 2 files, 38 passed (new + existing unit test)
npx tsc --noEmit -p .                                        -> 0 errors mentioning the new file
npx prettier --check on the new file                         -> clean after --write
```

## Integration run (follow-up, throwaway local Postgres 16, synthetic data)

```
service postgresql start; set postgres password locally
cd crm && TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres \
  npx vitest run --config vitest.integration.config.ts tests/integration/quote-calculator.test.ts
-> 1 file, 10 passed
```
The existing integration suite passes against a real database, which supports the fakes' assumptions about `public_quote_calculator()` visibility and unique-key duplicates. The offline fakes themselves are still not compared line by line with the real function.

## Defects

None found in application behavior. Observations only (not changed):
- The spam-defence comment says a bot "learns nothing", but a bad or expired render token returns `VALIDATION_FAILED` (`_t: stale_token`), so a bot can tell a token failure from success. Probably intended (real users need the reload hint).
- The derived idempotency key includes the IP, so the same person on a changed IP within 10 minutes is stored twice.

## Not verified

- The e2e a11y spec (`tests/e2e/quote-calculator-a11y.spec.ts`) was not run (needs a browser and a running app).
- `eslint` could not run (the repo's config format is not found by the installed ESLint).
