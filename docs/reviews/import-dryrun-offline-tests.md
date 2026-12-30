# Contact import dry run and commit: offline tests (KOS-173)

Date: 2026-12-30. Branch `t3/import-dryrun-offline-tests`, branched from `origin/main` (not `origin/work`, which is stale: Nov 18, 1,153 commits behind). Only tests and this doc changed. No application code, flag defaults or migrations changed. `PROVIDER_MODE` and `OUTBOUND_ENABLED` were not touched.

Separate from the consent guard tests of KOS-120 (`import-consent-optout.test.ts`).

## What "offline" means here

- Synthetic data only: 555-01xx style phones, `example.test` emails, fixed fixture tenants A and B.
- Files go to `FakeStorage`; no R2.
- `tests/helpers/no-network.ts` replaces `fetch`, `http.request/get` and `https.request/get` with a throwing stub. Both new files assert that no blocked call was recorded, and the unit file proves a `fetch` really fails.
- The integration file uses the throwaway local Postgres 16 (`TEST_DATABASE_ADMIN_URL`), the same way every existing integration test does. Nothing leaves the machine.

## Files added

| File | Covers |
|---|---|
| `crm/tests/helpers/no-network.ts` | Network block helper |
| `crm/tests/unit/import-offline-access-csv-scope.test.ts` (21 tests) | `access.ts`, `csv.ts`, `dry-run.ts` `previewContacts`, `scope.ts` (auth, shell and actor mocked) |
| `crm/tests/integration/import-offline-dryrun-commit.test.ts` (16 tests) | `dry-run.ts` `dryRunContactBatch`, `commit.ts`, and `access.ts` and tenancy through the real functions |

## Done-means mapping

- Dry run of a CSV with one valid and one invalid contact reports both and writes nothing: unit "reports one valid and one invalid row" and integration "reports one valid and one invalid row and writes no contacts" (contact count unchanged, batch `dry_run_failed`, counts stored on the batch).
- Repeated commits: second and third commit of a done batch return `CONFLICT`, contact count unchanged; a dry run on a done batch is also `CONFLICT`; commit before dry run is `CONFLICT`; commit after the stored file changed is `CONFLICT`.
- Duplicate contacts: same contact in two batches, repeats inside one file (phone format, email case, external id), existing-contact match, `fill_empty` rule and its undo.
- Unauthorized synthetic callers: client staff, Kynetic VA, a caller with no role, and tenant B's owner naming tenant A are all `FORBIDDEN` on create, dry run, commit, undo and list, with nothing written.
- Two tenants: the same phone and email imports as two separate contacts; tenant B cannot dry run, commit, undo or list tenant A's batch (`NOT_FOUND`); undoing A leaves B's rows.

## Commands and results

Setup: `cd crm && bun install --frozen-lockfile`, `service postgresql start`, set the local postgres password, `export TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres`.

| Command | Result |
|---|---|
| `bunx vitest run tests/unit/import-*.test.ts` | 4 files, 28 tests passed |
| `bunx vitest run --config vitest.integration.config.ts tests/integration/import-offline-dryrun-commit.test.ts` | 1 file, 16 tests passed |
| Same config, new file plus `client-import`, `client-import-tenant-guard`, `import-consent-optout`, `import-workflow-m9`, `archive-import` | 6 files, 40 tests passed |
| `bunx tsc --noEmit` | 0 errors (baseline on main was also 0) |
| `bunx oxfmt --check` and `bunx oxlint` on the three new files | clean |

Mutation check: with the status guard in `commit.ts` temporarily replaced by `true`, the repeated-commit test failed (1 failed, 15 passed). The change was reverted; `git status` shows no change to `commit.ts`.

## Defects and observations (no application code changed)

1. **Dry run `ok` can overstate what commit imports (external id).** `previewContacts` ignores `externalId`, but `commitContactBatch` skips a second row that reuses an external id. Example from the tests: four rows where row 4 has a new phone but repeats `ext-1`; the dry run reports `ok: 2, duplicates: 2`, the commit imports 1 and skips 3. The test pins the current behavior. Suggested fix: count repeated external ids as duplicates in the preview. Needs Abdullah's decision, not changed here.
2. **A batch with failed rows can still be committed.** Commit accepts `dry_run_failed`; invalid rows are counted as failed and skipped. This looks intentional (the client sees the failures first) and is not a defect, but it is not covered by an explicit product rule I could find.
3. `commitContactBatch` recomputes `previewContacts` with empty existing lists only to compare `total` with the stored `rowsTotal`; the duplicate/ok numbers from that call are unused. Harmless.

## Not verified

- Behavior against the production database or real R2 storage.
- xlsx import paths (covered by existing tests, not extended here).
- Concurrent double-commit (two commits racing); the tests are sequential.
- CI on GitHub was not run.
