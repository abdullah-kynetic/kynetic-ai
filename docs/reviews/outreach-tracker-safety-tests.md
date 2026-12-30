# Outreach tracker safety tests (KOS-83)

Date: 2026-12-30. Branch: `t3/outreach-tracker-safety-tests`, created from `origin/claude/project-thread-j2tuhw` (origin/work is stale and lacks the code).

## What was added
- `crm/tests/unit/outreach-safety.test.ts` (19 tests, no database, no network). Covers `csv.ts` (valid row, BOM, CR/CRLF, quoted newlines, short and blank rows, unterminated quote, empty input, unknown and unlisted columns), `templates.ts` (missing markers, fallbacks, no placeholder re-expansion, hand-only channels) and the disabled flag: default env is off, every `service.ts` entry point refuses before touching the database (the db is a proxy that throws), both tracker pages return not-found, and the server actions fail closed.
- `crm/tests/integration/outreach-tracker-safety.test.ts` (7 tests, disposable local Postgres created and dropped by the test helper). Covers `service.ts`: a synthetic CSV with one valid prospect (`Test Owner`, `test@example.com`) imports one row and a row with no business name is rejected; bad state, FL, OK, bad rank and in-file duplicates are skipped; re-import adds nothing; bad files and an extra `send` key are rejected; dry run writes nothing; every tracker action (import, list, batch open, mark done, mark skipped, set status) leaves the fake sender at zero calls and makes no fetch call; messaging tables gain no rows.
- Fake sender: `@/server/messaging`, `/sms` and `/email` are mocked with a counter that throws if called. Global `fetch` is replaced by a trap. A last test proves the trap would register a send.

## Results
- Unit: `bunx vitest run tests/unit/outreach.test.ts tests/unit/outreach-safety.test.ts` -> 2 files, 27 tests passed.
- Integration: `TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres bunx vitest run --config vitest.integration.config.ts tests/integration/outreach-tracker-safety.test.ts tests/integration/outreach-tracker.test.ts` -> 2 files, 13 tests passed.
- Flags: no change to `env.ts` or any default. `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false` in tests; `OUTREACH_TRACKER_ENABLED` defaults to false and is set true only inside the integration process.
- The full suite was not run, so the known `ai_daily_cap` failure (fixed by PR #455) was not seen.

## Defects
None found in the tracker code. One test of mine failed once because the agency fixture seeds 2 rows in `messages`; I changed it to compare against a baseline. Observations, not defects: an invalid phone number is dropped silently without a skip reason, and a short CSV row is accepted with blank fields.

## Not covered
Real provider adapters were not exercised (mocked). Nothing was run against a live database, network or sender.
