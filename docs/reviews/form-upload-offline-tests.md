# KOS-201: offline tests for form submissions and uploaded files

Date: 2026-12-30. Branch `t3/form-upload-offline-tests` (from origin/main). Only tests and this doc changed.
Settings used: `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`, synthetic data, in-memory `FakeStorage`,
`fetch` replaced so any network call throws and fails the test (asserted in `afterEach`).

## Files added

- `crm/tests/unit/form-upload-limits.test.ts` (38 tests, no database): `upload-limits.ts`, `multipart.ts`, and the pure `checkUploads` in `files.ts`.
- `crm/tests/integration/form-upload-offline.test.ts` (18 tests, throwaway Postgres 16): `submit.ts`, `files.ts` (storage, rows, tenant isolation), and the public submit route for malformed bodies.

## Commands and results

Throwaway Postgres 16.16 was started locally (port 54329); no shared or live database was used.

```
cd crm
bunx vitest run tests/unit/form-upload-limits.test.ts
  -> 1 file, 38 passed
TEST_DATABASE_ADMIN_URL=postgres://postgres@127.0.0.1:54329/postgres PROVIDER_MODE=stub OUTBOUND_ENABLED=false \
bunx vitest run --config vitest.integration.config.ts tests/integration/form-upload-offline.test.ts
  -> 1 file, 18 passed
# related existing suites, run together with the new integration file
bunx vitest run --config vitest.integration.config.ts tests/integration/form-files.test.ts \
  tests/integration/forms-submit.test.ts tests/integration/form-upload-offline.test.ts
  -> 3 files, 47 passed (29 existing + 18 new)
bunx vitest run tests/unit/form-upload-limits.test.ts tests/unit/forms-definition.test.ts tests/unit/intake-shared.test.ts
  -> 3 files, 44 passed
bunx tsc --noEmit -> clean
bunx oxfmt --check on both new files -> formatted
bunx oxlint on both new files -> warnings only (unused helpers, `_t`/`_files` key names), no errors
```

## Does the test fail when the code is wrong? (mutation checks, reverted afterwards)

Temporarily changed `file.bytes.byteLength > MAX_FILE_BYTES` to `>=` in `files.ts`:
unit run failed 2 tests (the 10 MB and 25 MB boundary tests); integration run failed 1 test
("exactly 10 MB is stored"). Reverted with `git checkout`; `git diff origin/main -- crm/src` is empty.

## Coverage against the done-means

- Small allowed file stored for its own tenant: integration "stores a small allowed file..." checks the row's `tenant_id`, the storage key prefix `<tenant>/forms/<form>/`, objects under tenant A only, and that tenant B (RLS) sees neither the file row nor the submission. Same bytes posted to tenant B land under B only.
- Oversized or disallowed file rejected without storing: 10 MB + 1 byte, an exe-like file, unknown field, all leave zero new submissions, file rows and objects.
- Malformed submissions: wrong content type (415), multipart without payload (400), broken multipart (400), declared length over cap (413), real body over cap (413), non-JSON payload, unknown payload keys, missing required values, stale token, honeypot, unknown form, too-short idempotency key.
- Size boundaries: file exactly 10 MB ok / +1 refused; empty file; 5 files ok / 6th refused; total exactly 25 MB ok / over refused; per-field `maxFiles` of 1 and 2; body cap exactly at / one over the limit; header lying low; short body; stream error.
- Two synthetic tenants: see first bullet, plus tenant B form refusal leaving both tenants' stores empty.
- Fake providers: `FakeStorage` only; scanner set to `off`, so scanning is not covered here (existing `form-files.test.ts` covers scan, links, purge, kill switch and cap).

## Defects and observations (no application code changed)

1. Low: in `checkUploads` the 25 MB total counts bytes of files that are later refused (the byte total is added before the size and type checks). One oversized file therefore also adds `_files: files_too_large` to the same response. It is still a refusal, so no safety impact, but the error list can be noisier than expected. Not pinned by a test; noted only.
2. Info: `extensionMatches` treats a name with no extension, a leading-dot name (`.png`) and a trailing dot as matching. This is documented in the code comment (some phones send no extension); bytes still decide the type.
3. Info: the smallest accepted JPEG/PNG signature needs 3 and 8 bytes, so a "1-byte" boundary file is always `file_type_blocked`, not accepted.

No defect needed a failing test to be pinned.

## Not verified

- Scan flow, signed links, purge and storage cap are covered only by existing tests, which were run but not changed.
- Real object storage, real scanner daemon and the browser upload UI were not exercised.
- Full `bun run verify` and e2e suites were not run.
- No PR was opened.
