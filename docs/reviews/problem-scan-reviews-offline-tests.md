# Problem scan: offline tests for reviews, ads, listings, search and size (KOS-121)

Date: 2026-12-30. Branch: `t3/problem-scan-reviews-offline-tests`, created from `origin/feature/problem-scan-free-checks` (origin/work is stale and lacks this code). Only a test file and this doc were added. No application code or flag default changed.

## What was added
`crm/tests/unit/problem-scan-reviews-offline.test.ts` (29 tests) covering `reviews.ts`, `ads.ts`, `gbp.ts`, `search.ts`, `size.ts` with synthetic data and fake fetchers.

- Network guard: `fetch` is stubbed to throw, and `node:net` and `node:tls` connects are mocked to throw. Every test's `afterEach` asserts none was called. A final test proves the guard is armed.
- No-reviews example: a synthetic business with `reviewCount: 0` gives count 0, no competitor ratio, and no pace or complaint fields. Null count and null rating give `unknown` with empty data.
- Timeout example: a fetcher result of status 0 / `TimeoutError` makes `collectSearch` return `unknown` with no `position` field and no evidence. A 200 challenge page is also `unknown`.
- Flags: `runScan` with `search: false` makes no DuckDuckGo request and no `search` signal; Unlighthouse is skipped when not enabled; the ads collector stays a stub (`unknown`, no connection) with no input.

## Commands and results
- `cd crm && bun install --frozen-lockfile` (deps only)
- `bunx vitest run tests/unit/problem-scan-reviews-offline.test.ts` : 1 file, 29 tests passed
- `bunx vitest run tests/unit/problem-scan tests/guards` : 16 files, 276 tests passed
- `bunx tsc --noEmit -p .` : no errors mentioning the new file
- ESLint could not be checked: the config format is not found by the installed ESLint (existing repo issue, not changed).

## Defects and observations (no behavior changed)
1. `collectSearch` does not catch a rejecting fetcher; a thrown error propagates. Real `passiveGet` never throws (returns status 0), so this only matters for other fetchers. Read from code; not covered by a test.
2. `collectReviews` returns `ok` for `reviewCount: 0` with `rating: null`; P5 then reports "found yes, Medium" via the no-competitor path. Looks intended, noted for awareness.
3. `sizeScore` returns 0 when no signals exist, which cannot be told apart from a real minimum score; callers use `used: []` to tell them apart.

## Not verified
Real-network behavior of `passiveGet`/`passiveCert` (out of scope, no live calls made). Integration tests (need Postgres) were not run.
