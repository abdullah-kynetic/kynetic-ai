# Territory offline tests (KOS-152)

Branch `t3/territory-offline-tests`, created from `origin/main` (the stale `origin/work` was not used). Only tests and this doc changed. No application code, flags or migrations.

## Files
- `crm/tests/unit/territory/geo-edge.test.ts` (geo.ts): rule on synthetic remodelers, band boundaries, antipodes, date line, poles, invalid coordinates.
- `crm/tests/unit/territory/service.test.ts` (index.ts and service.ts): all seven exported service functions run against an in-memory fake `Db`. The fake mirrors the documented SQL-function rules (radius 60 mi, margin 5 mi) using the geo mirror. `fetch` is stubbed to throw and every test asserts it was never called. No real database or network.
- Existing `geo.test.ts` untouched.

## Commands and results
```
cd crm && bun install --frozen-lockfile
bunx vitest run tests/unit/territory     -> 3 files, 35 tests passed
bunx vitest run                          -> 205 files, 1380 tests passed (full unit suite)
bunx vitest run --coverage --coverage.include='src/server/territory/**' tests/unit/territory
                                         -> geo/index/service lines 100%; service.ts branches 95% (lines 79, 186)
bunx tsc --noEmit                        -> no territory errors
bunx oxlint tests/unit/territory; bunx oxfmt --check tests/unit/territory -> clean
```

## Covered
- Two synthetic remodelers 20 mi apart conflict (nothing written); 120 mi apart both claim; other niche never conflicts.
- Boundaries: 54.9 conflict, 55.1 and 64.9 borderline (pending ruling), 65.1 claimed; exact 55/60/65 at the classifier.
- Released territories stop blocking, release is idempotent, refuse/allow rulings, double ruling is CONFLICT, unknown id NOT_FOUND.
- Unauthorized callers: roles owner/staff/system and malformed user id rejected before any database call; VA may claim/list but ruling, release and settings writes are FORBIDDEN and leave no audit row.
- Error mapping, including unknown errors rethrown unchanged.

## Defects (reported, not fixed)
- D-1: `classifyDistance(NaN)` returns `clear`. A NaN coordinate in the TypeScript preview mirror would look claimable.
- D-2: `distanceMiles` accepts out-of-range coordinates (lat 91) and returns a finite number. Validation exists only in the database (mapped to VALIDATION_FAILED).
- D-3: A non-staff role or malformed user id fails with a raw ZodError from `platformContextSchema`, not an `AppError` (`FORBIDDEN`). Callers that map `AppError` only would return a 500.
- D-4: `classifyDistance` classifies a negative distance as `conflict` (harmless, noted).
D-1 to D-3 are asserted in the tests as current behavior.

## Not verified
- The real SQL functions (`admin_territory_*`). The fake mirrors the rules but does not prove the database matches. The existing integration tests (`tests/integration/territory*.test.ts`) need Postgres and were not run here.
