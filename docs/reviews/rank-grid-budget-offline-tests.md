# Rank grid import and paid-run budget: offline tests (KOS-118)

Date: 2026-12-30. Branch `t3/rank-grid-budget-offline-tests`, created from `origin/feature/rank-grid-gbp` (origin/work is stale and lacks this code). Only tests and this note changed. No application code, flag default or env file changed.

## What was added

- `crm/tests/unit/rank-grid-import-budget.test.ts` (32 tests, no database, no network). Storage is a fake transaction that records writes. `fetch` is stubbed to throw `UNMOCKED NETWORK CALL`, and every test asserts it was never called.
  - `parseGridImport`: one valid plus one invalid point (CSV names `Row 3`, JSON names `Point 2`), rank 0 and 101, blank latitude, longitude 181, missing rank column, unclosed quote, header only, rank deeper than depth, depth 0, empty, over 1 MB, bad JSON, non-object point, no points, 201 points (200 is the limit), unknown or missing legends-geogrid lane, `20+` and `?` cells.
  - `importRankGridRun` with mocked storage: bad point gives `VALIDATION_FAILED` and zero writes; no keyword is refused; valid file stored as `import` with points.
  - `runPaidRankGrid` with a fake provider and mocked storage: over per-run limit, over month limit (12 of 30 used), exact month boundary allowed, missing settings / paid off / zero cap, failure at point 3 (3 lookups, 17 points incomplete), failure at point 1 (19 incomplete), reservation carries the full need, env blockers (flag off, stub mode, no credentials, grid off), non-admin.
  - `DataForSeoRankGridProvider` with a fake fetch: HTTP error and bad task status throw `PROVIDER_ERROR`, name and place-id matching, one request per point.
- `crm/tests/integration/rank-grid-budget.test.ts` (5 tests, disposable local Postgres 16): an import with one valid and one invalid point writes no run or point rows; a fake paid run failing at point 4 stores 3 ranked and 16 incomplete and counts 4 lookups in the month; a DataForSEO provider whose fake fetch answers 500 stops at point 1 with 19 incomplete (global `fetch` replaced with a thrower); two simultaneous runs cannot both spend the last 19 lookups; no row added to any send table.

## Commands and results

```
cd crm && bun install --frozen-lockfile
bunx vitest run tests/unit/rank-grid-import-budget.test.ts     -> 32 passed
bunx vitest run tests/unit                                      -> 196 files, 1268 tests passed
service postgresql start; TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres
bunx vitest run --config vitest.integration.config.ts tests/integration/rank-grid.test.ts tests/integration/rank-grid-budget.test.ts
                                                                -> 2 files, 26 tests passed (21 existing + 5 new)
bunx tsc --noEmit -p .                                          -> clean
bunx oxlint <new files>                                         -> 0 errors, 3 style warnings (function scoping)
```

## Findings (not changed, per task)

1. **No budget stop inside a run.** The budget is checked once, before the first lookup, and the whole need is reserved. A run that would pass a limit is refused with nothing stored (verified). The only mid-run stop is a provider error, after which remaining points are `incomplete` (verified). A "fake run that reaches its budget part-way" cannot happen in the current code, so it is tested as the up-front refusal plus the provider-error stop.
2. **A failed lookup is counted as made.** `made` is incremented before `checkPoint`, so the call that threw is included in `paidLookups`. Conservative for spend, but a failed request is billed as a lookup against the month cap. Test asserts the current behaviour (3 lookups for a failure at point 3).
3. **Reservation and result are separate transactions.** If the second transaction (points and final update) failed, the reserved run would remain with `paid_lookups` equal to the full need and no points. Not tested: it needs fault injection into the database layer. Unverified.
4. `RankGridImportError` is mapped to `VALIDATION_FAILED`, but an invalid **JSON** `depth` that is not a number is silently ignored (`typeof meta.depth === 'number'`), unlike CSV which rejects it. Observed in source, not tested.
5. A real legends-geogrid export and real DataForSEO responses were never checked (source comments say so). Still unverified.

## Not verified

- Any live provider behaviour (no paid calls were made, none possible: all providers are fakes and `fetch` was guarded).
- Finding 3 and finding 4 above.
- `bun run lint` as a whole (the repo's `oxlint` run on the new files only).
