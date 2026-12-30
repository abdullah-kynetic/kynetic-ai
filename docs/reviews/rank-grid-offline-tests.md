# Rank grid and GBP checklist: offline tests (KOS-96)

Branch `t3/rank-grid-offline-tests`, branched from `origin/feature/rank-grid-gbp` (origin/work is stale and lacks this code).
Date: 2026-12-30. Synthetic data only. No network, no paid DataForSEO call, no database.

## What was added
`crm/tests/unit/rank-grid-offline.test.ts` (26 tests). The branch already had `tests/unit/rank-grid.test.ts` (grid layout, stub, import, stats, screens, GBP checklist screen, safety). The new file fills the gaps below and does not change source.

| Area | Result |
|---|---|
| Synthetic 3x3 grid, ranks 1, 3 and not found via a fake adapter | pass: 9 points, found 6, not found 3, average 2, top 3 and top 10 both 66.7% |
| Mixed ranks (1, 7, 12, not found, not checked) | pass: unchecked spot excluded from percentages |
| Empty grid, and a "ranked" point with a null rank | pass: zeros, no average, band "none" |
| DataForSEO adapter errors (HTTP 500 and 429, task status 40000, no tasks, empty body, network failure, bad JSON) | pass: all reject; HTTP errors are `PROVIDER_ERROR` |
| A failing point | pass: becomes `incomplete`, never a rank and never "not found" |
| Genuine empty answer vs error | pass: empty items gives `{rank: null}`, errors reject |
| Items with rank 0, string rank or missing rank | pass: skipped, no invented rank |
| Request shape | pass: one request per point, host api.dataforseo.com only |
| Stub mode (`PROVIDER_MODE=stub`) | pass: 37-point grid, `fetch` never called, provider is not paid |
| Paid provider in stub mode, even with flag and fake credentials | pass: blocked before build, `fetch` never called |
| `runPaidRankGrid` with paid flag off | pass: FORBIDDEN, provider and `fetch` untouched |
| Tenant and admin checks (offline) | pass: owner, VA, actor/context mismatch and read-only (view-as) all refused before any provider call |

## Tenant access checks: present
- Service: `requireAdmin` (Kynetic admin, actor id equals context user, not read-only) on every write; `withTenant` scoping; checklist and settings queries filter by `tenantId`; seo module and `RANK_GRID_ENABLED` required.
- Admin route: `page.tsx` calls `forbidden()` unless the admin role; all six server actions go through `caller()` which also blocks view-as.
- Row-level isolation between tenants is covered by the existing integration test `tests/integration/rank-grid.test.ts` ("tenant B sees none of tenant A rows"). It needs Postgres and was NOT run here (no server in this environment).

## Defects and observations
1. No code defects found.
2. Observation: `PROVIDER_MODE` defaults to `live` in `src/server/env.ts`. With it unset, `getRankGridProvider()` fails closed (no stub, no fetch) and the paid provider stays blocked by `RANK_GRID_PAID_PROVIDER_ENABLED=false`. Safe, but "stub by default" only holds when `PROVIDER_MODE=stub` is set explicitly. Tested both ways.
3. Not covered offline: `runPaidRankGrid` provider-error handling and budget reservation (the "stops part-way, rest incomplete" path) live in the DB transaction, so they rely on the integration test. The unit test mirrors the same per-point mapping with a fake adapter.
4. The DataForSEO adapter has never been run against the real service (stated in its source). Not confirmed.

## Run output
- `bunx vitest run tests/unit/rank-grid-offline.test.ts tests/unit/rank-grid.test.ts`: 2 files, 58 tests passed.
- `bun run test` (full unit suite): 1406 tests passed.
- Integration suite: not run (needs Postgres).
- Only a test file and this report were added.
