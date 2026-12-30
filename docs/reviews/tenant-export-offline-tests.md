# Tenant and contact export: offline tests (KOS-124)

Date: 2026-12-30. Branch `t3/tenant-export-offline-tests`, created from `origin/main` (`origin/work` is stale, Nov 18, 1,153 commits behind). Only tests and this note changed. No application code, flag, or default changed (PROVIDER_MODE=stub, OUTBOUND_ENABLED=false untouched).

## What was added

`crm/tests/unit/exports/tenant-export-offline.test.ts` (14 tests). Synthetic tenants A and B, `FakeStorage`, no database. `withTenant` is replaced by a fake transaction that projects only the columns each `select` asks for and records the tenant id bound in every `where`. `fetch` is stubbed to throw, so any network call fails the test.

Covers `crm/src/server/admin/tenant-export.ts` and `crm/src/server/contacts/export.ts`.

## Commands and results

```
cd crm && bun install --frozen-lockfile
bun run vitest run tests/unit/exports
  Test Files 1 passed, Tests 14 passed
bun run vitest run tests/unit/exports tests/unit/export-csv.test.ts tests/unit/batch-3.test.ts tests/unit/auth tests/guards
  Test Files 15 passed, Tests 223 passed
bunx tsc --noEmit -p .   -> no errors in the new file
bunx prettier --check    -> clean after --write
```

Mutation check (source restored afterwards, `git status` showed only the new test dir): removing the contacts tenant `where`, the formula neutraliser and the `export.csv` permission check made 5 tests fail, so the tests do bite.

## What the tests prove

- Exporting tenant A returns A's contacts, notes and file list and none of B's; every table query was filtered on A, never B.
- Unauthorised callers get nothing: contact export refuses staff without the toggle, an owner of another tenant, a VA and a caller with no membership (FORBIDDEN, no audit row). Download URL refuses a VA, a client, and a non-uuid tenant.
- Secrets: columns outside the export list (api key, password hash, signed URL placeholders planted on the rows) do not appear. Contact CSV header is exactly the eight documented columns.
- Formula characters: `=`, `+`, `-`, `@` as first character, also after whitespace, tab or CR, get a leading apostrophe in both cell values and headers, as the code documents.
- Row-count mismatch blocks `ready` and nothing is stored.

## Findings (no application code changed)

- **F1 (low, data fidelity):** `neutralizeCsvCell` prefixes every value starting with `+` or `-`. Every E.164 phone (`+1555...`) in contacts.csv and contacts export becomes `'+1555...`, and negative numbers (`-5`) become `'-5`. Safe but corrupts re-import. Pinned by a test so a fix is a visible change.
- **F2 (gap, not testable offline):** `signedTenantExportUrl` selects the export by id only; cross-tenant protection relies on database RLS plus the key-prefix check in `mintSignedUrl`. The prefix check is proven here; RLS needs the Postgres integration suite (`tests/integration/offboarding-export-s122.test.ts` exists, not run: no database in this container).
- **F3 (note):** `runTenantExport` has no caller check by design (worker job); authorisation is only at enqueue and download. messages.csv and consents.csv include message bodies and captured consent text, and files.csv includes storage keys (no signed URLs). Intended for offboarding; flag if that should be narrower.
- Not tested: the real `searchContacts` SQL filtering (mocked by tenant), service-API scope check `contacts:export`.
