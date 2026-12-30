# Archive parsing, import and download: offline tests (KOS-205)

Branch `t3/archive-access-offline-tests`. Only tests and this doc changed; no application code, flags or migrations.

## Files added
- `crm/tests/unit/archive-parse-offline.test.ts` (16 tests): `parse.ts` with synthetic text, including malformed notes and tasks.
- `crm/tests/integration/archive-access-offline.test.ts` (21 tests): `import.ts`, `queries.ts`, `download.ts` against a throwaway local Postgres 16, a `FakeStorage`, synthetic archives written to temp dirs, and a `fetch` stub that throws on any call.

## Commands and results (run locally)
```
cd crm
bunx vitest run tests/unit/archive-parse-offline.test.ts          -> 16 passed
TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres \
  bunx vitest run --config vitest.integration.config.ts tests/integration/archive   -> 5 files, 36 passed
  (the 4 pre-existing archive-*.test.ts files: 15 tests, plus the 21 new ones)
bunx tsc --noEmit            -> no errors printed
bunx oxlint <new files>      -> no findings printed
bunx oxfmt --check <new files> -> correct format
```
Mutation check: removing the `admin`/`va` role guard in `download.ts` made "staff and admin get a signed link; tenant A and tenant B users are refused" fail (1 failed, 20 passed); the file was then restored (`git status` shows no change under `src/`). A second mutation on `import.ts` broke the SQL and failed 15 tests for the wrong reason, so it is not counted as evidence.

## What is covered
- Duplicate rule: archive rows are upserted on the Twenty id (notes, tasks, records) or file name (attachments). Importing a synthetic archive twice gives equal results, equal counts and the same row ids. Changed text updates in place. Rows absent from a later import are kept.
- Malformed archives: note without title or metadata, task without metadata, invalid records.json, missing notes dir or tasks.md, DB error mid-batch. Each throws and leaves all four tables empty. Non-`.md` files in `notes/` are ignored.
- Two tenants: the archive has no tenant id by design (staff-only). Tenant A and tenant B owners are refused (`FORBIDDEN`) on every query and on the download; staff and admin get a signed link; unknown or malformed ids answer `NOT_FOUND`.
- Queries: filter schemas reject bad pages, dates and statuses; filters narrow results; `%` and `_` are searched literally; paging reports `hasNext`.
- No network: `fetch` is stubbed to throw and asserted not called.

## Defects found (pinned by tests, not fixed)
1. **Import counts overstate duplicates.** Two note files with the same Twenty id store one row, but `importArchive` returns `notes: 2`. The last file silently wins.
2. **No path-traversal check on stored keys.** The code only checks `startsWith('archive/')`, and the DB check is `LIKE 'archive/%'`, so `archive/../tenants/A/x.csv` yields a signed URL. Exploiting it needs write access to `archive_attachments` (admin/seed role), so severity is low.

## Not verified
- The real Cloudflare R2 adapter and real signed-URL behavior (only `FakeStorage`).
- The `import-cli.ts` entry point (not exercised).
- Role handling above the `ctx.role` check, such as HTTP routes or sessions.
- The full test suite was not run; only the archive tests.
