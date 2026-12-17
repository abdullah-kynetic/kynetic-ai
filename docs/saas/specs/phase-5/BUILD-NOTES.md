# Phase 5 build notes (T5-A)

Written 2026-12-16 by build thread T5-A. Deviations and gaps found while building SPEC-5-01, 5-02 and 5-03 backend.

## Built in the first PR (migrations 1220 to 1223)

- 1220 `forms`, `form_versions` (frozen once published, trigger), module key `forms`.
- 1221 `consent_wordings` (append only, hash computed in the database), evidence columns on `consents`, wording pin check.
- 1222 `form_submissions`.
- 1223 `public_form()` SECURITY DEFINER function (OQ-5-09: functions only, no new Postgres role).
- Code in `crm/src/server/forms/`, route `POST /api/public/forms/:formId/submit`, `ingestLead` extracted in `leads/intake.ts`.

## Deviations from the specs

1. Consent rows written by the hosted form use `source = 'portal_form'`, not `'form'`. The signed lead webhook already writes `source = 'form'` without wording id or form version, so the evidence CHECK (`consents_portal_form_evidence`) applies to `portal_form` only. No old row is affected.
2. No `accept_form_submission` SECURITY DEFINER function and no `kynetic_public_forms` role (OQ-5-09 answer). The route resolves the form through `public_form()`, then writes `form_submissions` inside `withTenant` for the tenant read from the form row. The browser never supplies the tenant.
3. The migration `when` values in `_journal.json` are one day apart after the last entry; merge them in order if another thread added entries.
4. The consent evidence PDF (SPEC-5-02-A12), the daily tenant cap (`FORM_TENANT_DAILY_CAP`, OQ-5-08), the challenge adapter, the embed `frame-ancestors` header (A10), the service API routes and MCP tools, builder screens, and SPEC-5-06 file uploads are not in this PR. They follow in later T5-A PRs; migration 1225 is reserved for `form_files`.

## Questions

None blocking.


# Phase 5 build notes (T5-B)

Written 2026-12-16 by build thread T5-B. Surveys (SPEC-5-04), landing pages (SPEC-5-05) and the public surface checks (SPEC-5-07). Migrations 1230 to 1232.

## Built

- 1230 surveys: templates, frozen versions, hashed single-use invitations, responses and answers. Responses arrive only through `record_survey_response()` (SECURITY DEFINER, owned by `kynetic_rollup`); the app roles have no INSERT on `survey_responses` or `survey_answers`. `public_survey()` returns the questions for a token. Module keys `surveys` and `sites` added to the module check.
- 1231 landing pages: pages, frozen versions, assets. A trigger refuses blocks that point at another business's form or image. `public_page_by_slug()` serves the published version.
- 1232 `page_check_results`, append only.
- `src/lib/public-surface/`: budget constants, WCAG contrast, the static checks, the script-free HTML shell and the SPEC-5-07 headers (stylesheet pinned by hash, so the CSP needs no `unsafe-inline`).
- Routes under `src/app/(public)`: `/s/:token` (GET and native POST), `/p/:tenantSlug/:pageSlug`, `/f/:tenantSlug/:formSlug` and `/f/.../submit` (native POST into `submitForm`, so forms work without JavaScript), plus `POST /api/public/surveys/:token/respond`. Flags: `SURVEYS_PUBLIC_ENABLED`, `PAGES_PUBLIC_ENABLED` (both default false), `FORMS_PUBLIC_ENABLED` for the form pages.
- Pages are plain server-rendered HTML with no script, no web fonts and no third-party origin. A system font stack is used for now; self-hosted font subsets are a follow-up.
- Tests: `tests/unit/public-checks.test.ts`, `survey-definition.test.ts`, `tests/integration/surveys.test.ts`, `landing-pages.test.ts`, `public-headers.test.ts`, `tests/e2e/public-a11y.spec.ts` (axe at 390 and 1440 px on every surface and state, keyboard order and focus, reflow at 320 px, 200 percent text, reduced motion, target sizes, zero outside requests with scripts off).

## Deviations from the specs

1. Survey and page tables are added to the shared isolation fixture and the baseline-ops table list instead of new ISO test ids in `isolation.test.ts`; the generic isolation test now covers all nine tables. Cross-business reference and token isolation have their own tests in `surveys.test.ts` and `landing-pages.test.ts`.
2. Proof items of kind `review` need the client's own attestation (`typedByClient`). There is no table that stores review text, so `reviewId` is not supported yet.
3. The booking block links to the existing public booking page (`/book/:tenantSlug`) and publish requires `booking_page_settings` to exist. There is no `bookingLinkId`.
4. The survey page sends `Referrer-Policy: no-referrer`, so browsers post `Origin: null` from it. `isOriginAllowed` accepts `null` only on `/s/` and `/api/public/surveys/` (anonymous, token is the only credential, no session to ride).
5. `proxy.ts` does not overwrite the headers of `/s`, `/p` and `/f` responses; those routes set their own stricter CSP.
6. A used link and an unknown link show the same neutral page (SPEC-5-04-A4 wins over the route table line that said "we already have your answers").
7. Service API routes, MCP tools, the survey and page builder screens, the client results screen, image upload to R2 (`page_assets` rows and the processing rules exist, the upload route does not), the sitemap job, the weekly `public.audit` job, waivers and the Phase 4 job-done recipe test (SPEC-5-04-A3 flow half) are not in this PR. SPEC-5-04-A3 is covered here by an integration test that shows the review link to a 1-star respondent and creates no review request.
8. Lighthouse lab Web Vitals are not run in CI; weight, requests, third-party and axe budgets are enforced by unit and Playwright tests.
9. No `PUBLIC_SURFACE_CHECKS_ENFORCE` env flag was added: the P0-11 flag test requires every flag to default to false, and SPEC-5-07 says a check is never loosened to get green. Enforcement is unconditional; a tenant specific waiver (not built yet) is the only planned exception.
10. Manual screen reader pass (OQ-5-19) is still to be done by a person.


# Phase 5 build notes (T5-C)

Written 2026-12-17 by build thread T5-C. Part 1 is the rest of the submission pipeline (SPEC-5-03), the consent IP rule and evidence export (SPEC-5-02 A9, A12) and embed origins (SPEC-5-01 A10). No migration. Part 2 (file uploads SPEC-5-06, the browser checks 5-01 A11 and 5-02 A13, and the builder and Submissions screens) is a separate PR because it needs a migration.

## Built (part 1)

- `processLead` marks the form submission `processed` with the contact, deal and webhook event, only from `received` or `failed`, inside the lead's own transaction. A failed run marks it `failed` with a short code (`MODULE_DISABLED` or `PROCESSING_FAILED`, never the error text) and tells the owner once.
- Replay: `replayFormSubmission` (portal function) and `POST /api/service/form-submissions/:id/replay` (scope `forms:write`). Only `failed` can be replayed; anything else answers `CONFLICT`. List: `GET /api/service/form-submissions` (scope `forms:read`). MCP tools `list_form_submissions` and `replay_form_submission`. New scope group "Form submissions".
- Daily cap per business, `FORM_TENANT_DAILY_CAP` (default 500, OQ-5-08). Overflow is stored as `spam_dropped` with `error_code = tenant_cap`, the visitor sees the normal success, the owner is told once per UTC day. Submission rows now take the server clock time used for the checks.
- The lead is built and checked with the webhook's own schema before anything is stored, so a Florida or Oklahoma business state is a field error (A14) and never a stuck row.
- Attribution keys (UTM, gclid, fbclid, referrer, landing and page URL) travel on the lead payload and land on the activity. Control characters removed, unknown keys dropped.
- Public JSON submit: JSON only (else 415), 16 KB byte cap on the stream (413), depth cap 5, strict keys (400 `unknown_key`). A stale render token answers "Please reload the page and submit again."
- IP retention: `FORM_SUBMISSION_IP_RETENTION_DAYS` (default 395) clears `form_submissions.ip` in the nightly retention purge unless a `portal_form` consent row uses that IP.
- Consent evidence: `GET /api/consent/:consentId/evidence.pdf`, owner or Kynetic admin, one page with consent id, contact id, channel, exact text, time in UTC and the business time zone, IP, browser, page URL, form id and version, wording SHA-256. Every export writes `consent.evidence_export` to the audit log.
- Embed origins: `allowedEmbedOrigins` on the form draft (https origins only, at most 10, no paths or wildcards). The hosted form page and its submit page send `frame-ancestors` with that list, or `'none'` when empty.
- Tests: `tests/integration/forms-submit.test.ts`, `tests/flow/a1-form.test.ts`, `tests/unit/intake-shared.test.ts`, `tests/unit/client-ip.test.ts`.

## Deviations from the specs (part 1)

1. "Unless a consent row references the submission" (5-03 A12) is read as: a `portal_form` consent with the same contact, form version and IP. `consents` has no `submission_id` column and adding one needs a migration; part 2 can add it if wanted.
2. A non-JSON body gets 415 with code `VALIDATION_FAILED`, because the error code list is closed (no `UNSUPPORTED_MEDIA_TYPE`).
3. ISO-5-03-public-role tests run as `kynetic_app` because OQ-5-09 chose functions only, with no `kynetic_public_forms` role. The test shows the app role cannot store a submission under another business's form, and with no business set it reads no contacts, consents or submissions.
4. SPEC-5-03-A1 sits in `tests/flow/a1-form.test.ts` as planned, but no `A1-F` row was added to the flow map: the registry test only accepts plain row ids. Row A1 covers both front doors.
5. SPEC-5-03-A7 says module `alex_core` off. The submission is kept as `failed` with `MODULE_DISABLED` (not left at `received`), so it shows in the failed list and the replay button works.
6. The evidence route uses the `settings.business` permission (owner and Kynetic admin, not staff or VA), as there is no `consent.export` action yet.

## Questions for Abdullah

- OQ-5-08: daily cap default 500 per business. Fine?
- OQ-5-13: IP kept 395 days (13 months) then cleared unless it backs a consent. Fine?
- Should staff be able to download consent evidence too? Built as owner and admin only.

## Built (part 2: file uploads, SPEC-5-06 A1 to A13)

- Migration 1390 adds `form_files`: one row per stored file with the business, form, submission, contact, field, storage key, cleaned name, type found from the bytes, size, SHA-256, scan status and purge date. Row level security by business. Neither app role can delete rows; the worker can only change the scan, contact and purge columns. A purged row keeps its hash and size as a tombstone.
- Kill switch `FORM_UPLOADS_ENABLED` (default off). Off: hosted forms show no file input and a submission that carries files is refused with "Uploads are paused" (form page) or 503 (public API); forms without files still work.
- Limits: 10 MB a file, 5 files and 25 MB a submission, a field can lower its own count (`maxFiles`). Types are read from the first bytes (JPEG, PNG, WebP, HEIC, PDF), and the file name's extension has to agree. PDF only on fields with `allowPdf`. Ten uploads per IP per 10 minutes.
- Keys are `<business>/forms/<form>/<file id>.<ext>`; the visitor's name is cleaned and kept only in the row. Storage writes happen inside the submission's transaction and are removed again if anything fails, so an interrupted upload leaves nothing.
- A retried submission with the same idempotency key is answered as a duplicate before any file is stored.
- Scan: queue `formfile.scan`, three tries with back-off. With `FORM_SCANNER=off` (the default) files are stored as `skipped`. Infected files are logged and the owner is told; a file that still cannot be checked after the last try is `scan_failed` with a notification. Only `clean` or `skipped` files can be opened.
- Links: portal `GET /api/forms/files/:id/url` and service `GET /api/service/form-files/:id/url` (scope `files:read`, MCP tool `get_form_file_link`) give a five-minute signed link; each one is audited.
- Purge: the nightly retention job removes files past `FORM_FILE_RETENTION_DAYS` (default 90) and orphan files older than an hour, and is safe to run twice.
- Storage cap per business `FORM_TENANT_STORAGE_CAP_BYTES` (default 5 GiB): warns the owner at 80 percent, refuses uploads when full, one notification a day each.
- Tests: `tests/integration/form-files.test.ts` (A1 to A13, with ISO-5-06-rows, -objects and -key-build in A9).

## Deviations from the specs (part 2)

1. The spec's own error codes (`FILE_TOO_LARGE`, `FILE_TYPE_BLOCKED` and the rest) are field errors under `VALIDATION_FAILED`, because the error code list is closed. Over the body limit is `PAYLOAD_TOO_LARGE`; uploads paused is 503.
2. The whole multipart body (up to about 25 MB) is read into memory before checking; the spec describes streaming one file at a time.
3. Duplicates are caught by the submission's idempotency key before storing, not by matching file hashes.
4. The app role inserts `form_files` rows directly; there is no `accept_form_submission` function for files.
5. Purging runs inside the daily retention job, not a separate `formfile.purge` job.
6. Not built yet: a per-business retention setting (one env value for all), linking files to the contact's Documents tab (only `contact_id` is set), purging files at once when a contact is deleted, forcing PDFs to download rather than open (the storage link has no header option), a real ClamAV scanner (OQ-5-11), removing photo location data (OQ-5-12).
7. All A1 to A13 tests are in one file, not three.

## Questions for Abdullah (part 2)

- OQ-5-11: which virus scanner, if any? Until then files are stored unscanned (`skipped`) when uploads are turned on.
- OQ-5-12: should photo location data (EXIF) be stripped before storing?
- Keep form files 90 days? Per-business setting wanted?
- Uploads stay off (`FORM_UPLOADS_ENABLED=false`) until you say so.

## Built (part 3: browser checks and the Forms screens)

- Browser checks in `tests/e2e/forms-public.spec.ts` for the hosted form at 390 and 1440 px: keyboard only fill and send (SPEC-5-01-A11), consent box unticked with its wording visible and naming the box (SPEC-5-02-A13), and the file field's focus, keyboard opening, limits text and error state (SPEC-5-06-A14). The file input now has a 44 px target and a visible button style.
- A Forms tab under Leads (`/dashboard/leads/forms`): list of forms with status, live version, unsaved changes and 30-day submissions; a new form starts from the remodeler lead template with a free slug.
- Form builder page: name, success message, fields (add, move, remove, type, label, mapping, required, options, file limits), consent blocks from saved wordings, allowed embed sites, Save draft and Publish. Publish problems show in plain words. Copy link and Copy embed code once live.
- Submissions page per form: newest first with a status filter, the contact link, the files (opened through a five-minute link) and "Try again" on failed ones for owner and admin.
- Server side in `src/server/forms/portal.ts`, tested in `tests/integration/forms-portal.test.ts`. Fixed the publish message for a forbidden label, which used a code the check never sends.

## Deviations from the specs (part 3)

1. The Forms screens live under Leads at `/dashboard/leads/forms`, because the client sidebar is capped at six areas.
2. The builder does not edit show rules or spam settings yet; it keeps what is saved. Preview is the published hosted page, not a live side panel.
3. SPEC-5-06-A14 asks for upload progress; hosted forms send no script (SPEC-5-07), so the browser's own progress is all there is. The test checks focus, keyboard, limits text and the error state.

## Questions for Abdullah (part 3)

- Is Leads the right home for Forms, or should it be its own sidebar area?

# Phase 5 build notes (leftovers thread)

Written 2026-12-17 by the Phase 4 to 6 leftovers thread. Picks up the T5-B items left in deviation 7 above. Migrations 1410 and 1411.

## Built

- Image upload for landing pages (SPEC-5-05 step 2): `POST /api/pages/:pageId/assets` (multipart `file` and `altText`) and `uploadPageAsset()` in `src/server/pages/assets.ts`. JPEG, PNG or WebP only; the bytes are sniffed and must match the declared type and the file name; SVG and files over 3 MB are refused; the image is decoded, rotated, stripped and re-encoded at most 1600 px wide; only the derivative is stored, at `<tenant>/pages/<page>/<asset>.<ext>`. 30 uploads per business per hour. A failed store keeps no row.
- Weekly `public.audit` job (SPEC-5-07 step 3): `src/server/pages/audit.ts`, Mondays 09:30 UTC, behind `PUBLIC_AUDIT_ENABLED`. Lists live pages through the system-only `public_audit_pages()` (1410, same rules as `public_page_by_slug`), renders each the way `/p` serves it, reruns the publish checks and appends results with `detail.source = 'weekly'`. Suspended and offboarded businesses are skipped. A page version that already has weekly results from the last 6 days is skipped, so a retry or a double fire writes nothing new. Retries once.
- Check waivers (SPEC-5-07 failure table), migration 1411 `page_check_waivers`: `addCheckWaiver()` in `src/server/pages/waivers.ts`. Only a Kynetic admin working inside the business (role `admin`, enforced again by a restrictive insert policy) can waive one named check on one page, with a reason of at least 20 characters and an end date at most 90 days out. The waiver is written to `audit_log`, cannot be edited or deleted, and stops applying when it expires. Publish and the weekly audit still store the failing result as `fail`, with `detail.waiverId`, but it does not block publish or count as a failed page. There is no admin screen for it yet.
- The hero "Get a quote" button on a page with a form linked to `#` (the top of the page), because the link filter refused in-page anchors. It now links to `#quote`.
- Tests: `tests/integration/page-assets.test.ts` (SPEC-5-05-A5), `public-checks.test.ts` (SPEC-5-07-A11), `tests/e2e/landing-pages.spec.ts` (SPEC-5-05-A11: every template at 390 and 1440 px with a screenshot attached for review, axe, and a keyboard path to the hero button), `public-audit-job.test.ts` (SPEC-5-07-A9), the ISO-5-07-results case in `isolation.test.ts` (SPEC-5-07-A10), `survey-invitation-gate.test.ts` (SPEC-5-04-A11), and the keyboard, clipping and target-size checks in `tests/e2e/public-a11y.spec.ts` (SPEC-5-07-A3, A8, A12).

## Deviations from the specs

1. The upload route answers 400 `VALIDATION_FAILED` (not 415) for a wrong or mislabelled type and 502 `PROVIDER_ERROR` (not 503) when storage fails, because the error code list is closed.
2. The upload route takes the client owner's session (`tenant_data.write`); a Kynetic admin uploads through the same function inside the client, as there is no admin route for it.
3. Uploads are idempotent by content: the asset id is derived from the page and the image hash, so the same image twice is one row and one stored object.
4. The weekly audit renders pages in process with the same loader and renderer as `/p`, not through a loopback HTTP request. The result is the same HTML without the rate limit and network hop.
5. `PUBLIC_AUDIT_ENABLED` defaults to false (P0-11 requires every flag to default to false); the spec says on.
6. `monitor.check` does not yet alert on a weekly `fail`; the results are in `page_check_results` for the checks panel.
7. SPEC-5-04-A11 is tested with the send module `quote_followup`, because there is no survey send module in the gated send route's list.

## Questions for Abdullah

- Turn `PUBLIC_AUDIT_ENABLED` on once pages are live? It only reads our own pages.
- Should a weekly `fail` raise an admin alert, as the spec says, or stay on the checks panel only?
- Waivers have no admin screen yet (function only). Build one, or leave waivers as a rare engineer action?
- SPEC-5-05-A11 asks for the 390 and 1440 px screenshots to be "reviewed". They are attached to the CI report; a person still needs to look at them once.
