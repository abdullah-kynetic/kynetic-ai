# Custom fields: offline tests (KOS-208)

Date: 2026-12-30. Branch: `t3/custom-field-validation-offline-tests` (from `origin/main`).
Only tests and this document changed. No application code, flag defaults or migrations were touched.
Separate from the shop setup command tests (KOS-144).

## What was added

| File | Tests | Covers |
|---|---|---|
| `crm/tests/unit/custom-fields-offline.test.ts` | 42 | `types.ts` value rules for all 7 field types, `schemas.ts` (defaults, key, label and option boundaries, strictness), `filters.ts` shape checks and rendered SQL (parameters, LIKE escaping, checkbox literals), `scope.ts` (`customFieldsScope`) with fake auth, shell and actor |
| `crm/tests/integration/custom-fields-offline.test.ts` | 14 | `service.ts` on a throwaway local Postgres 16 with row-level security and two synthetic tenants: create, update, reorder, delete, `validateCustomValues`, the 50-field limit, and every filter type run as SQL |

Both files replace `fetch` with a function that throws, so any network call fails the run
(a test confirms the guard). `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`. Data is synthetic
(`555` numbers, fixed tenant UUIDs from `tests/helpers/fixtures.ts`). No provider or email path is reachable.

## Done-means example

A numeric field `visit_count` in tenant A: accepts `12` (stored as number 12), rejects `'twelve'`
(error keyed `custom.visit_count`, value not echoed). Tenant B: cannot list it, cannot save a contact with it
(`unknown_field`), cannot filter by it, cannot update or delete it by id (`NOT_FOUND`), and a reorder using its ids is refused.
Tenant B can define its own `visit_count` as text without changing A's number field. Deleting A's field leaves B's values.

## Commands and results (run 2026-12-30 on a local Postgres 16.16)

```
cd crm && export TEST_DATABASE_ADMIN_URL=postgres://postgres:<local>@localhost:5432/postgres PROVIDER_MODE=stub OUTBOUND_ENABLED=false
bunx vitest run tests/unit/custom-fields-offline.test.ts
  -> 1 file, 42 passed
bunx vitest run --config vitest.integration.config.ts tests/integration/custom-fields-offline.test.ts
  -> 1 file, 14 passed
bunx vitest run tests/unit/custom-fields.test.ts tests/unit/custom-field-inputs.test.ts tests/unit/custom-fields-offline.test.ts
  -> 3 files, 68 passed
bunx vitest run --config vitest.integration.config.ts tests/integration/custom-fields.test.ts tests/integration/custom-field-values.test.ts tests/integration/custom-fields-offline.test.ts tests/integration/service-api-custom-fields.test.ts
  -> 4 files, 31 passed (before final lint edits; the new file was re-run alone afterwards: 14 passed)
bunx tsc --noEmit        -> no errors in tests/ or src/
bunx oxfmt --check <new files> -> formatted
```

## Do the tests catch real breakage? (temporary mutations, reverted)

| Temporary change in `src/` | Result |
|---|---|
| `filters.ts`: date bounds `>=`/`<=` changed to `>`/`<` | integration filter test and unit SQL test failed |
| `filters.ts`: LIKE escaping removed | integration filter test and unit SQL test failed |
| `service.ts`: writer check (`needWriter`) disabled | integration staff-forbidden test failed |

All three were reverted; `git status` shows only the two new test files and this document.

## Defects and observations (not fixed, per the brief)

1. No failing behavior found. Existing behavior matched the source comments in every case tested.
2. Observation (low): the checkbox filter treats any `any` value other than the string `true` as "unticked". Filtering by junk such as `maybe` returns unticked records instead of an error. It is safe from injection (only `true`/`false` literals are emitted; tested) but loose. Suggested follow-up: restrict checkbox filter values to `'true' | 'false'`.
3. Observation (low): a `number` filter casts `custom ->> key` to numeric. This is safe today because writes are validated, but a row written by a raw SQL path with non-numeric text under a number key would make the whole list query error. Not exercised, since it needs a write that bypasses `validateCustomValues`.

## Not verified

- `customFieldsScope` is tested with faked auth, shell and actor modules and the real permission matrix; it was not run against a real session, cookie or database.
- Server actions and pages that call these functions are not covered.
- The tests ran only locally, not in CI.
