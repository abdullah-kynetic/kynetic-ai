# Command Center offline tests (KOS-102, for PR #454)

Branch: `t3/command-center-offline-tests`, created from `origin/feature/command-center` (`origin/work` is stale and does not contain this code). Nothing was pushed to `feature/command-center`, `main` or `work`. No application code, flag default or env file was changed.

## How the tests stay offline

- Users, tokens, tenants and task rows are synthetic (`crm/tests/unit/command-center/helpers/fakes.ts`).
- `@/server/env`, `@/server/db/client`, `@/server/agency`, `@/server/tenancy`, the rate limiter and the service-API switch are mocked per file. The only env value read is a faked `COMMAND_CENTER_ENABLED`. No `.env` or real secret is read; no database is opened.
- `blockNetwork()` replaces `fetch` in every new file, and each file asserts in `afterEach` that it was never called. An unmocked fetch fails the test.
- Tokens come from `generateAgentToken()` (random, local, never real).

## New test files (all under `crm/tests/unit/command-center/`)

| File | Covers | Tests |
|---|---|---|
| `access.test.ts` | `access.ts`: admin can read a synthetic task; VA and non-admin client are refused FORBIDDEN and the callback and storage are never touched; flag off gives NOT_FOUND (checked before role); `asAgent` pins tenant from the token with the system role | 12 |
| `route-auth.test.ts` | `route-auth.ts`: anonymous, malformed, client-token, admin-key, unknown, wrong-secret, revoked, wrong-scope and stop-all callers get 401 and no task data; flag off gives 404 before any DB read; per-token rate limit rules; 429 | 14 |
| `agent-auth.test.ts` | `agent-auth.ts`: token lookup success and every refusal path (no touch on refusal); owner-only issue/list/revoke refused for non-owner admin, VA, client; name validation; one live token per agent | 27 |
| `service.test.ts` | `service.ts`: views, overdue, ordering, validation rejected before any write, no-op completion writes no log, reorder checks, `refillTemplates` with a fixed clock | 33 |
| `periods-extra.test.ts` | `periods.ts`: fixed-clock Chicago midnight, week start Monday, year/leap-year rollover, day-31 monthly in short months, no daily backfill, weekly catch-up cap, creation-day floor | 19 |
| `key-numbers-access.test.ts` | `key-numbers.ts`: empty data gives 0 counts, "No data" (null) for unreadable active clients and for retainers collected; `loadKeyNumbers` refuses VA/client and flag off; active-client filter | 14 |

Existing tests kept as they were: `agent-token`, `key-numbers`, `nav-and-migration`, `periods`.

## Commands and results

```
cd crm && bun install --frozen-lockfile
bunx vitest run tests/unit/command-center   -> Test Files 10 passed (10), Tests 149 passed (149)
bunx vitest run                              -> Test Files 213 passed (213), Tests 1497 passed (1497)
bunx tsc --noEmit -p .                       -> 0 errors in command-center files
```

Mutation check: temporarily inverting the admin check in `access.ts` made `access.test.ts` fail (2 tests); the file was restored and `git diff -- crm/src` is empty.

The known `ai_daily_cap` failure did not occur in these runs.

## Not run

- `tests/integration/command-center.test.ts` and `tests/e2e/command-center.spec.ts` need a local Postgres or a browser stack. They were not run, so row-level security is not verified by this work (the fake transaction cannot prove it).
- `bunx eslint` could not run (repo eslint config uses a format the installed eslint rejects; not related to these files). Prettier was applied.

## Defects found

None in application code. Observations, not fixed:

1. A monthly template whose day-of-month is before its creation day (e.g. day 5, made on Dec 10) marks December as filled but makes no task. Probably intended; stated in a test so a change is noticed.
2. First four commits on this branch carry the author name "Abdullah Ahmed" (a `GIT_AUTHOR_NAME` env var in this container overrode the git config). Email is correct. Later commits use `abdullah-kynetic`. They were already pushed, so history was not rewritten; say if you want it fixed.
