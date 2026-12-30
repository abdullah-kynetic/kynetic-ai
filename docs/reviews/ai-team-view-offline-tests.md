# Managed AI Team view: offline tests (KOS-103)

Date: 2026-12-30. Branch `t3/ai-team-view-offline-tests`, created from `origin/claude/project-thread-3x3ppf` (PR #460), because `origin/work` is stale and lacks the code under test. Application code and flags are unchanged.

## Test files (crm/tests/unit/)
- `ai-team-offline-guard.ts`: stubs `fetch`, `WebSocket` and `XMLHttpRequest` so any unmocked network call throws and fails the test.
- `ai-team-isolation.test.ts` (8 tests): flag defaults off; flag off gives not-found for synthetic clients A and B (mocked session); flag on only inside the test: A sees demo data and none of B's names, ids or markers, and the reverse; A and B output is byte-identical; flag flipped back off returns not-found; source guard that `src/server/ai-team/` and the page import no db, provider, outbound or network code and read no `process.env`.
- `ai-team-demo-data.test.ts` (5 tests): page says "Demo data only." and the business is labelled "(fake data)"; roster, outcomes and optimization log match `demo.ts`; `buildDemoView` returns copies; demo data holds no email, phone or URL; an empty view (no employees, no log, zero outcomes) renders with both empty messages and no NaN/undefined.

## Commands and results
| Command (in `crm/`) | Result |
|---|---|
| `bunx vitest run tests/unit/ai-team` | 4 files, 23 tests passed (8 + 5 new, 10 existing) |
| `bun run test` (whole unit suite) | 207 files, 1371 tests passed |
| `bun run typecheck` | passed |
| `bunx oxlint` and `bunx oxfmt --check` on the new files | clean |

The known `ai_daily_cap` failure did not occur (that test is not in the unit suite).

## Acceptance checks
- New tests pass locally: yes, see above.
- No flag defaults changed, no live AI agent called: the diff touches only `crm/tests/unit/` and this file; the source guard and network stubs enforce no provider or network use.
- No writes outside a disposable test database: the tests use no database at all, so there are no writes.

## Defects found (reported, not fixed)
1. **No per-client data path.** `page.tsx` never reads the session or a client id, and `buildDemoView()` takes no arguments, so every signed-in user sees the same demo data. The "client A sees only A" tests therefore pass trivially (identical output for A and B). When real per-client numbers are wired in, isolation must be tested again against a database with two tenants. Auth today comes only from `dashboard/layout.tsx`.
2. **404 is flag-only.** With the flag on, any signed-in user (including any role) reaches the page; there is no role or module check. Fine for demo data, not for real data.
3. **Commit author name.** The environment sets `GIT_AUTHOR_NAME`/`GIT_COMMITTER_NAME` to "Abdullah Ahmed", overriding `git config user.name`. The first two test commits carry that name with the correct email; they were already pushed and were not rewritten.
