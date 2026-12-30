# Document access offline tests (KOS-171)

Date: 2026-12-30. Branch `t3/document-access-offline-tests`, created from `origin/main` (not the stale `origin/work`). Only tests and this doc changed. No application code, flags or migrations changed.

## What is covered

Files under test: `crm/src/server/documents/index.ts`, `pdf-file.ts`, `service.ts`.

- `crm/tests/unit/documents-pdf-file.test.ts` (no database): the `index.ts` barrel re-exports exactly the six service functions; `assertPdfUpload` accepts a PDF, the exact 10 MiB cap, and refuses cap+1, empty or under-8-byte bodies, bad names (`.txt`, `.exe`, `.pdf.exe`, trailing space, empty), and a `.pdf` name with a non-`%PDF-` body.
- `crm/tests/integration/document-access-offline.test.ts` (local Postgres, in-memory `FakeStorage`, synthetic tenants A and B):
  - Tenant A owner opens tenant A's document and gets NOT_FOUND for tenant B's (and the reverse).
  - Owner A with a tenant B context, and callers with no membership, are refused reads and lists.
  - Lists show only the caller's tenant; signed URLs only contain the caller's storage prefix.
  - Delete and replace of another tenant's document are NOT_FOUND and change no rows.
  - Roles: owner and staff read only; only the Kynetic admin uploads, replaces, deletes and admin-lists; a VA without view-as is refused reads and writes.
  - Invalid types (txt, exe, HTML body, empty body), oversize body, bad metadata (extra key, bad kind, blank or long title, null), nothing stored on refusal.
  - Missing id is NOT_FOUND, malformed id is a validation error, deleted and superseded documents are hidden and refused, double delete is NOT_FOUND, signed URLs expire on a fake clock, and the stored object is removed when the DB insert fails.
- Every integration test replaces `fetch` with a function that throws and asserts it was never called. Storage is `FakeStorage` (`fake-storage.invalid`), so no network is used. Postgres is the local cluster.

## Commands and results

```
cd crm && bun install --frozen-lockfile
export TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres
bunx vitest run tests/unit/documents-pdf-file.test.ts
  -> 1 file, 11 tests passed
bunx vitest run --config vitest.integration.config.ts \
  tests/integration/document-access-offline.test.ts tests/integration/documents-m9.test.ts
  -> 2 files, 26 tests passed (15 new + 2 existing in m9 + the rest of the new file)
```

`bunx tsc --noEmit` reported no errors in document files.

## Defects

None found. Observations (not defects):

- `getTenantDocumentUrl` for another tenant returns NOT_FOUND, not FORBIDDEN, so existence does not leak.
- There is no per-file size limit other than the 10 MiB cap, and the cap is checked on bytes, not on declared size.
- The unit tests only run where `vitest.config.ts` includes `tests/unit`; the integration file needs a local Postgres (`TEST_DATABASE_ADMIN_URL`).

## Not verified

The full repository suite was not run, and the routes or UI that call these services were not tested.
