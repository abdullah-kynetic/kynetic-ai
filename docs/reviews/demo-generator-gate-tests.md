# Demo generator gate tests (KOS-98)

Date: 2026-12-30. Branch: `t3/demo-generator-gate-tests`, created from `origin/feature/demo-generator` (origin/work is stale and lacks this code).
Test file: `crm/tests/unit/demo-generator-gates.test.ts` (62 tests). Synthetic data only ("Example Remodeling"). Fake worker tokens are generated inside the test with `randomBytes` and never printed. The database, brand pull, Next.js helpers and session check are mocked, so no provider, worker service or hosting starts.

Run: `cd crm && bun run test -- tests/unit/demo-generator` and `bun run test`.

| # | Check | Result |
|---|---|---|
| 1 | `DEMO_GENERATOR_ENABLED` and `DEMO_SHARE_LINKS_ENABLED` default to false; `DEMO_WORKER_TOKEN` unset by default | passing |
| 2 | Worker token under 32 characters is refused by the env schema | passing |
| 3 | Checked-in `.env` examples do not enable either flag | passing |
| 4 | Flags off: creating 'Example Remodeling' creates no demo, starts no brand pull, opens no database transaction, even for a signed-in admin | passing |
| 5 | Flags off: batch import, demo ops and mark-notifications actions all refuse (404) and touch nothing | passing |
| 6 | Flags off, or only one of the two flags on: public share page returns 404 and never reads the database | passing |
| 7 | Flag on, no session / no staff role / second factor pending: all four admin actions refuse (403), create nothing | passing |
| 8 | Worker, flag off: 404 even with a correct token, no database access | passing |
| 9 | Worker, flag on: no header, empty header, no Bearer scheme, empty bearer, wrong token (same and different length), lowercase scheme, raw token: 401 for each of the 6 actions, no database access | passing |
| 10 | Worker, flag on, token unset: every request refused (401) | passing |
| 11 | Correct token reaches the (mocked) database layer; unknown action 404 and bad body 400 before any database access | passing |
| 12 | Refusal responses never contain the configured token | passing |
| 13 | HTTP route: no Authorization header gets 401 with `Cache-Control: no-store`; flags off gets 404; wrong token gets 401 | passing |

## Results

- New file: 62 of 62 passing. Demo-generator unit tests together: 6 files, 154 of 154 passing. Whole crm unit suite: 209 files, 1502 of 1502 passing.
- Mutation check: with the worker token gate temporarily disabled, 46 of 62 tests failed; source was restored afterwards (no source change committed).
- No failing access check found, so no defect is recorded. Flags and `PROVIDER_MODE=stub` / `OUTBOUND_ENABLED=false` were not changed.
- Test output contains no credentials (fake tokens are never logged).

## Not covered / unverified

- Real session verification (`getVerifiedSessionUser`) is mocked; the `decideAdminAccess` branches are covered in the real guard's own tests, not here.
- Integration and e2e suites (`test:integration`, Playwright) were not run: they need a database and a server.
- The admin pages (`page.tsx` render) are not tested; only the server actions and the share page.
