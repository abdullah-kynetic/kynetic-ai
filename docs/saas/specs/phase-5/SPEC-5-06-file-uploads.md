# SPEC-5-06 File uploads

```
Module: File uploads                Spec id: SPEC-5-06
Phase: 5                            Status: draft
PRD ids: F-76, documents           Known issues touched: none new
Depends on: SPEC-5-01               Amends: adapters/storage usage (new key namespace), retention purge list
Approved by / date:
```

## 1. Purpose and non-goals

Let a visitor attach photos or a document (project photos, a plan, an insurance letter) to a form. Files are stored in R2 under the tenant key prefix, scanned, shown to staff only through short-lived signed links, and deleted on a schedule. A form file is untrusted input from a stranger and is treated as hostile until proven otherwise.

Non-goals: no video; no archive files (zip, rar); no executable or script types; no public file URLs; no image editing; no direct-to-R2 browser uploads in v1 (every byte passes through the server so limits and checks cannot be skipped); no file preview rendering of documents in the portal other than images and PDF through a sandboxed viewer.

## 2. Information flow

Rows touched: **A1** (attachment on a lead), documents row group (storage). New row **A1-F-files**.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| 1 Visitor sends files with the form | submit route | `form_files` (status `quarantined`) | R2 (`StorageAdapter.put`) | `FORM_UPLOADS_ENABLED`, limits | none |
| 2 Scan job | worker `formfile.scan` | `form_files.scan_status` | scanner adapter | | `form_file.scanned` |
| 3 Link to contact on processing | `processLead` | `form_files.contact_id`, `documents` link | none | | none |
| 4 Staff views | server action `getFormFileUrl` | audit row | R2 signed URL (5 min) | role check | none |
| 5 Retention | purge job | `form_files`, R2 delete | R2 | retention | `form_file.purged` |

## 3. Data model

Migration: provisional `1225_form_files.sql`. Rollback: `DROP TABLE form_files`; objects in R2 under `<tenant>/forms/` are not deleted by the rollback and need the purge tool (list in section 17).

`form_files`
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK, unique `(id, tenant_id)` |
| tenant_id | uuid | no | | FK |
| form_id | uuid | no | | composite FK |
| submission_id | uuid | yes | | set when the submission row is created; files not attached within 1 hour are purged as orphans |
| contact_id | uuid | yes | | set on processing |
| field_key | text | no | | which form file field |
| storage_key | text | no | | `<tenant_id>/forms/<form_id>/<file_id>.<ext>`, built only by `tenantKey()`; the original filename is never part of the key |
| original_name | text | no | | sanitized for display only (strip path, control chars, max 120) |
| detected_type | text | no | | from magic bytes, not from the browser's type or extension |
| size_bytes | integer | no | | check `> 0 AND <= 26214400` |
| sha256 | text | no | | hex |
| scan_status | text | no | 'pending' | check in ('pending','clean','infected','scan_failed','skipped') |
| scanned_at | timestamptz | yes | | |
| created_at | timestamptz | no | now() | |
| purge_after | timestamptz | no | | set at creation, see retention |
| purged_at | timestamptz | yes | | row kept as a tombstone without name or key |

Indexes: `(tenant_id, submission_id)`, `(tenant_id, purge_after) WHERE purged_at IS NULL`, unique `(storage_key)`.

Limits (config in `forms/upload-limits.ts`, per form definition may only lower them): max 5 files per submission, 10 MB per file, 25 MB per submission, per-tenant storage soft cap 5 GB (owner notified at 80 percent, uploads refused at 100 percent). Allowed types by magic bytes: `image/jpeg`, `image/png`, `image/webp`, `image/heic` (converted? no, stored as is), `application/pdf`. Blocked always: html, svg (script risk), executables, archives, office files with macros, anything whose magic bytes disagree with the extension.

## 4. Tenant isolation and RLS

`form_files`: ENABLE and FORCE RLS; SELECT for `kynetic_app`, `kynetic_worker` where `tenant_id = app_tenant_id()`; INSERT via `accept_form_submission` function (SPEC-5-03) and `kynetic_worker`; UPDATE only `kynetic_worker` on `scan_status, scanned_at, submission_id, contact_id, purged_at`; no DELETE. Object isolation: every key starts with the tenant id; `keyBelongsToTenant()` is called before every `get`, `remove`, and `mintSignedUrl` (already the rule in `tenant-keys.ts`); a key from another tenant returns `NOT_FOUND`.

Isolation tests: `ISO-5-06-rows` client A cannot read B's `form_files`; `ISO-5-06-objects` client A's signed-link action for a B key returns `NOT_FOUND` and mints nothing; `ISO-5-06-key-build` building a key with a slash or `..` segment throws.

## 5. API surface

| Route | Method | Auth | Input | Output | Errors | Limit | Idempotency |
|---|---|---|---|---|---|---|---|
| (part of) `POST /api/public/forms/:formId/submit` | POST | public (SPEC-5-01 controls) | multipart parts under the field keys of file fields | adds nothing to the success body | 413 `FILE_TOO_LARGE`, 415 `FILE_TYPE_BLOCKED`, 400 `TOO_MANY_FILES`, 507 `STORAGE_FULL` | stricter upload limit: `form_upload_ip` 10 per 10 minutes | a retried submit with the same idempotency key reuses already stored file rows (matched by sha256 within the key) and stores no second object |
| Server action `getFormFileUrl(fileId)` | n/a | staff or client user with contact access | id | 5-minute signed URL (`SIGNED_URL_TTL_S`) | `NOT_FOUND`, `FILE_NOT_CLEAN` for infected or pending | `apiUser` | n/a |
| `GET /api/service/form-files/:id/url` | GET | scope `files:read` | | same | | existing | |

New scope `files:read`. Streaming: the route reads the multipart stream with a hard byte cap and aborts at the limit; the declared `Content-Length` is checked first; nothing is buffered beyond one file's size (10 MB). The server writes to R2 only after type check on the first 4 KB and size verified; objects are written under a `quarantine` marker (DB status, not a different bucket) and served only when `scan_status='clean'` or `skipped` where scanner is not enabled and the type is image or pdf.

## 6. Events and jobs

- Queue `formfile.scan` payload `{ tenantId, fileId }`; retry 3 times with backoff 1, 5, 30 minutes; on exhaustion the file is set `scan_failed`, staff cannot open it, the owner gets a notification "A file could not be checked", `monitor.check` alert.
- `form_file.scanned` `{ fileId, status }`; `form_file.purged` `{ fileId }`. Subscribers: audit log.
- Job `formfile.purge` (daily): deletes objects and nulls name and key where `purge_after < now()` and also orphans (no submission within 1 hour). Idempotent: deleting an absent object is success.

## 7. Outbound and consent

Not applicable because the module causes no call, text or email. (Files are never attached to outbound messages by this module.)

## 8. Flags and kill switches

| Flag | Default | Effect |
|---|---|---|
| `FORM_UPLOADS_ENABLED` | false in prod | submit route refuses file parts with 503 `UPLOADS_PAUSED`; forms without file fields unaffected |
| module `forms` | off | as SPEC-5-01 |
| `FORM_SCANNER` env | `off` | `clamav` enables the scan adapter; with `off`, only images and PDFs pass and are marked `skipped` (see decision below) |

Per-form: file fields exist only if the form definition has them.

## 9. Provider contract

Two adapters. **Storage** `StorageAdapter` (existing: `put`, `get`, `remove`, `signedGetUrl`, `list`) with `R2Storage` real and `fake.ts` stub; timeouts 15 s upload, 5 s others; on R2 5xx the route returns 503 `STORAGE_UNAVAILABLE` and stores no row (row insert happens after a successful put, and a failed insert triggers a best-effort `remove`). **Scanner** `ScanAdapter { scan(bytes): Promise<{ result:'clean'|'infected', signature?:string }> }`: stub returns `clean` for everything except a fixed test string (the EICAR test file), real `clamav` is a local daemon on the Oracle staging box or the VPS (a **server change, needs Abdullah's yes**, so v1 default is `off`). Webhooks: none. Replay: scan job is idempotent by file id.

Malware scan decision (required by the Phase 5 table): v1 accepts only JPEG, PNG, WebP, HEIC, PDF; these are re-identified by magic bytes; files are never executed or rendered inline outside a sandboxed `<img>` or the browser PDF viewer in an iframe with `sandbox`; a scanner is added when the first client enables PDF upload on a real tenant (OQ-5-11). Until then PDFs on real tenants are disabled by default (per-form switch `allowPdf`, default false).

## 10. UI states

Public form file field: shows allowed types and limits as text; drag-drop plus a normal "Choose files" button (keyboard accessible); per file: queued, uploading with progress bar (`role=progressbar`), done, error with reason ("This file is too large (max 10 MB)"). Phone width: camera and gallery picker (`accept="image/*,application/pdf"`, `capture` not forced).

Portal: file chips on the submission drawer and contact page. States: loading (placeholder chip), empty (no files section), error (chip shows "Could not load"), partial (pending scan: "Checking this file", disabled), infected ("Blocked: malware detected"), scan failed ("Could not be checked"), purged ("Deleted after 90 days"), no permission (no chips), module or flag off (field hidden in builder with note), phone width (chips stack).

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Hand repair |
|---|---|---|---|---|---|
| Upload over limit or blocked type | field error, nothing stored, other fields kept | `form.file_refused` reason, no filename | user | none | none |
| Upload interrupted | submit fails 400 `UPLOAD_INCOMPLETE`, partial object removed by the abort handler; orphan purge catches leftovers | | user retries | none | purge job |
| Provider (R2) down | "We could not save your file. Try again or submit without it." | `storage.unavailable` | user | alert | none |
| Duplicate submit | files not stored twice | | | | |
| Worker crash mid scan | file stays `pending`, job retried | | 3 | `scan_failed` alert | rerun scan from admin |
| Tenant over storage cap | "Uploads are paused for this form" | `form.storage_full` | none | owner notification | delete or raise cap |
| Tenant suspended | 404 | | | | |
| Bad input (magic bytes disagree with extension) | blocked type message | | | | |
| Infected file | blocked, never opened | `form_file.infected` | none | owner notification | none |
| Clock | `purge_after` computed in UTC at creation | | | | |

## 12. Security and privacy

Data classes: photos of homes (may show people, plates, addresses) and documents (insurance letters can hold policy numbers): PII. Retention: `purge_after = created_at + 90 days` by default, per tenant adjustable 30 to 365; files attached to a **won deal** are copied into the tenant's documents store by an explicit staff action, outside this module. Delete-on-request: contact deletion purges their files immediately. Secrets: R2 credentials in `runtime.env` (existing, not touched). Never log: file names, contents, signed URLs. Signed links: 5 minutes, issued only after authorize, each issuance audited with actor and file id. Download response headers: `Content-Disposition: attachment` for PDF (no inline rendering of stranger PDFs on the portal origin), `X-Content-Type-Options: nosniff`, and images served from the R2 signed host, not the portal origin (no cookie exposure). Filenames never reach a filesystem path. Image metadata (EXIF GPS) is not stripped in v1 and is flagged to staff as sensitive; stripping is OQ-5-12.

## 13. Compliance

Privacy laws on stored personal data (deletion on request, retention limit above). No HIPAA work (hard rule): the form builder refuses health-related labels in file fields? Not detectable reliably, so the rule is policy: the form help text for file fields states "Do not upload medical or payment documents." Counsel: retention and EXIF handling (OQ-5-12).

## 14. Observability

Counters: `form_file_uploaded`, `refused_by_reason`, `scan_clean`, `scan_infected`, `scan_failed`, bytes stored per tenant. Alerts: `scan_failed` over 3 per hour; storage over 80 percent; purge job not run for 36 hours. Admin: storage usage per tenant on the client's usage page.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-5-06-A1 | integration | `crm/tests/integration/form-files.test.ts` | a file over 10 MB or of a blocked type is refused, no `form_files` row and no object in the fake storage |
| SPEC-5-06-A2 | integration | same | a PNG renamed `.pdf` (or an HTML file named `.jpg`) is detected by magic bytes and refused |
| SPEC-5-06-A3 | integration | same | the stored key equals `<tenant>/forms/<form>/<uuid>.<ext>`; a filename like `../../x.png` never appears in the key |
| SPEC-5-06-A4 | integration | same | the 6th file or the 26th MB in one submission is refused and the submission stores nothing |
| SPEC-5-06-A5 | integration | same | interrupted stream leaves no row and no committed object |
| SPEC-5-06-A6 | integration | same | retried submission with the same idempotency key stores each file once |
| SPEC-5-06-A7 | integration | `form-files-scan.test.ts` | EICAR test string in stub scanner makes status `infected`; `getFormFileUrl` returns `FILE_NOT_CLEAN`; pending also refused |
| SPEC-5-06-A8 | integration | `form-files-scan.test.ts` | scan retries three times then `scan_failed` and a notification row exists |
| SPEC-5-06-A9 | isolation | `isolation.test.ts` | ISO-5-06-rows, -objects, -key-build |
| SPEC-5-06-A10 | integration | `form-files.test.ts` | signed URL lifetime equals `SIGNED_URL_TTL_S`; issuance writes an audit row |
| SPEC-5-06-A11 | integration | `form-files-purge.test.ts` | files past `purge_after` and orphans older than 1 hour are removed from storage, rows tombstoned without name or key; running twice is safe |
| SPEC-5-06-A12 | integration | `form-files.test.ts` | `FORM_UPLOADS_ENABLED=false` refuses file parts but accepts a submission with no files |
| SPEC-5-06-A13 | integration | `form-files.test.ts` | tenant storage cap: at 100 percent uploads refused with `STORAGE_FULL` and an owner notification exists |
| SPEC-5-06-A14 | e2e | `forms-public.spec.ts` | file field works by keyboard only, shows progress and errors, at 390 and 1440 px |

## 16. Acceptance

1. SPEC-5-06-A1: an upload over the limit or of a blocked type is refused and no object or row is stored.
2. SPEC-5-06-A2: file type is decided by content, not by name or the browser's claim.
3. SPEC-5-06-A3: storage keys never contain user-supplied names or path pieces.
4. SPEC-5-06-A4: per-submission count and size limits hold.
5. SPEC-5-06-A5: an interrupted upload leaves nothing behind.
6. SPEC-5-06-A6: retries do not duplicate files.
7. SPEC-5-06-A7: infected or unchecked files cannot be opened.
8. SPEC-5-06-A8: scan failures are retried, then surfaced to the owner.
9. SPEC-5-06-A9: tenants cannot read, link or build keys for each other's files.
10. SPEC-5-06-A10: download links last five minutes and are audited.
11. SPEC-5-06-A11: retention purge removes files and orphans safely and repeatedly.
12. SPEC-5-06-A12: the uploads kill switch works without breaking forms.
13. SPEC-5-06-A13: the storage cap protects Kynetic's R2 bill and tells the owner.
14. SPEC-5-06-A14: the upload control is keyboard and phone usable.

## 17. Rollout and rollback

Order: 1225 after 1222. Flags: `FORM_UPLOADS_ENABLED=false` and `FORM_SCANNER=off` on deploy; enable uploads on the Kynetic tenant in staging with the fake adapter, then real R2 on staging; real tenants only after Abdullah's yes and OQ-5-11. A real-provider smoke test (one upload to R2 and one signed-link fetch) is run once under a named approval. Rollback: set `FORM_UPLOADS_ENABLED=false`. Objects remain in R2 until the purge runs; manual removal command is `list('<tenant>/forms/')` then `remove`, run only with a yes. Dropping the table loses file metadata, so run the purge before dropping.

## 18. Open questions

- OQ-5-11: malware scanning: ClamAV daemon (needs a server change and Abdullah's yes) or accept images only on real tenants for now. Recommendation: images only until a client needs PDFs. Blocking only for PDFs on real tenants.
- OQ-5-12: strip EXIF GPS from uploaded images (recommended, needs an image library decision). Not blocking v1 if staff are warned.
- OQ-5-13: 90 day default retention. Accept?
