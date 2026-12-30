# Missed-call text-back offline tests (KOS-165)

Date: 2026-12-30. Branch `t3/missed-call-offline-tests`, branched from `origin/main` (`origin/work` is stale, 1,153 commits behind). Only tests and this doc changed. No application code, flag defaults or migrations changed.

## What is covered

Files under test: `crm/src/server/missed-call/service.ts` and `template.ts`.

- `crm/tests/unit/missed-call-template-offline.test.ts` (10 tests, no database): template filling, repeated tokens, absent `{callback_number}`, no re-expansion of tokens inside a business name, trim, exact max length, rejected links/domains/unknown tokens, and the env rule that `PROVIDER_MODE=stub` with `OUTBOUND_ENABLED=true` fails to parse while `OUTBOUND_ENABLED` defaults to false.
- `crm/tests/integration/missed-call-offline.test.ts` (13 tests): synthetic contacts, `FakeSmsProvider`, stubbed scheduler. `fetch`, `http.request` and `https.request` are replaced with functions that throw and record; every test asserts no call was recorded. Postgres is the local throwaway test database only.
  - Consented contact: scheduled, then one filled text through the fake provider.
  - Opted out before the call, and STOP during the delay: nothing sent, row `cancelled/opted_out`.
  - No consent: `skipped/no_consent`. Unknown caller: `no_contact`, no contact created.
  - Answered, outbound, disabled tenant: skipped. Voicemail counts as missed.
  - Duplicates: same call twice, two calls in one window, delayed job run twice, missing row.
  - Flags: with the default gate (no `OUTBOUND_ENABLED`) the send is `blocked/outbound_disabled` and nothing is sent. The tests only open the gate per call with `outboundEnabled: true`, and only against the fake provider. They do not edit env flags.

## Commands and results

```
cd crm && bun install --frozen-lockfile
service postgresql start   # local, password set for the throwaway test cluster
export PROVIDER_MODE=stub
bun run vitest run tests/unit/missed-call-template.test.ts tests/unit/missed-call-template-offline.test.ts
  -> 2 files passed, 12 tests passed
TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres \
bun run vitest run --config vitest.integration.config.ts \
  tests/integration/missed-call-offline.test.ts tests/integration/t1d-messaging-autonomy.test.ts
  -> 2 files passed, 38 tests passed (13 new, 25 existing)
bunx tsc --noEmit | grep missed-call   -> no errors in the new files
```

First runs failed only from mistakes in my tests (an invalid `calls.outcome` value, and a default argument that swallowed `undefined`); both were fixed in the tests.

## Defects and observations (no behavior changed)

1. `PROVIDER_MODE` defaults to `live` in `env.ts` when unset. Stub mode is safe only if it is set explicitly. `OUTBOUND_ENABLED` does default to false. Not changed; flagged for Abdullah.
2. A same-window duplicate writes a second row with `caller_e164 = '<phone>#<callId>'` to satisfy the unique key. Works, but those rows hold a non-E.164 value. Observation only.
3. ESLint was not run: `bunx eslint` picked a version that rejects the repo's `.eslintrc`. Prettier and tsc were run.

## Not verified

Real provider behavior, the real job queue (`enqueue`), and production flags. All are out of scope for offline tests.
