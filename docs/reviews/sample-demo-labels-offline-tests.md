# Sample demo labels and sending guards: offline tests (KOS-117)

2026-12-30. Branch `t3/sample-demo-labels-offline-tests`, created from `origin/gtm/sample-remodeler-demo` (PR #389 line), because `origin/work` is stale and does not hold the code under test. Only tests and this note changed. No application code, flags or defaults changed.

## What was added

- `crm/tests/unit/sample-demo-labels-offline.test.ts` (13 tests)
- `crm/tests/helpers/offline-guard.ts`: stubs `fetch` and `net.Socket.connect`; any attempt is recorded and fails the test. The `postgres` module is mocked to throw, and the messaging module is replaced by a counting fake sender.

| Done-means item | Test |
|---|---|
| Synthetic demo tenant page shows "Sample data. Demo only. Sending is off." | `labels`: renders `DemoBanner` composed as `dashboard/layout.tsx` does, for both sample slugs; non-demo slugs show none |
| Projected numbers show the estimates disclaimer | renders the real `/dashboard/demo/estimate` page: 6 jobs, $150,000, disclaimer after the numbers |
| Seeding a fake production database URL is refused | `guardedSeed` with a fake prod URL, apply and remove, rejected with zero `postgres` connects; also unknown host, bad URL, missing URL, `NODE_ENV=production`, live provider mode, `OUTBOUND_ENABLED=true`; password never echoed |
| Reactivation and quote-follow-up previews leave sender counters at zero | `getReactivationPreview` and `getQuoteFollowUps` run on a fake transaction: zero writes, sender counters 0/0/0, `canLaunch` false, no network |

Not-sent badge render is also covered.

## Commands and results

From `crm/` after `bun install --frozen-lockfile`:

- `npx vitest run tests/unit/sample-demo-labels-offline.test.ts tests/unit/sample-remodeling-demo.test.ts tests/guards`: 11 files, 180 tests passed.
- New file alone together with `sample-remodeling-demo.test.ts`: 36 passed.
- Guard sanity check: a temporary test that calls `fetch` failed with `network attempts: fetch https://x.test` (temporary file removed).
- `tsc --noEmit`: no errors in the new files. Prettier applied.
- `eslint` could not run (repo has no flat config for this ESLint version, so it prints a migration notice). Not confirmed.

## Defects and gaps

1. No test defects found; nothing failed.
2. The real dashboard layout and `DemoBanner` mounting need a database (`loadShellContext`), so the page test composes the same condition rather than rendering the layout. The e2e spec `tests/e2e/sample-demo.spec.ts` (A6) is the real-page check and was not run here (needs build plus Chromium).
3. Previews use a fake transaction, so SQL correctness of the eligible count is not tested here (integration tests cover that and need Postgres; not run).
4. `isNotSent(demo, _status)` ignores its status argument by design; noted only.
