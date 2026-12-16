# Phase 5 specs: forms, surveys, simple sites

Status: all seven specs are **draft**, written 2026-12-16 by thread S5. None is approved. No code for a module starts until its spec is approved (PROTOCOL.md). Source plan: `../../PHASE-5-FORMS-SITES.md`. Template: `../../SPEC-TEMPLATE.md` (all 18 sections present in every spec).

Location note: SPEC-TEMPLATE names `docs/saas/specs/<phase>-<module>.md`; this thread was told to use the folder `docs/saas/specs/phase-5/`, so the files live here. The build thread or the docs thread may move them; ids do not change.

| Spec | File | Summary | Build thread |
|---|---|---|---|
| SPEC-5-01 | [SPEC-5-01-form-builder.md](SPEC-5-01-form-builder.md) | Immutable form versions, field types, conditional logic, spam defense, hosted page and embed | T5-A |
| SPEC-5-02 | [SPEC-5-02-consent-capture.md](SPEC-5-02-consent-capture.md) | Immutable consent wordings; consent row stores exact text, server time, IP, page URL, form version | T5-A |
| SPEC-5-03 | [SPEC-5-03-submission-pipeline.md](SPEC-5-03-submission-pipeline.md) | One intake path: form submit shares `ingestLead` with the signed webhook; attribution stored | T5-A |
| SPEC-5-04 | [SPEC-5-04-surveys.md](SPEC-5-04-surveys.md) | Post-job surveys by single-use token; never gates review requests | T5-B |
| SPEC-5-05 | [SPEC-5-05-landing-pages.md](SPEC-5-05-landing-pages.md) | Template blocks, tenant path, assets in R2, cross-tenant reference guard | T5-B |
| SPEC-5-06 | [SPEC-5-06-file-uploads.md](SPEC-5-06-file-uploads.md) | Limits, magic-byte typing, scan decision, signed links, 90-day retention | T5-A |
| SPEC-5-07 | [SPEC-5-07-accessibility-performance.md](SPEC-5-07-accessibility-performance.md) | WCAG 2.2 AA checks, weight budgets, zero third-party scripts, publish gates | T5-B (checks first) |

## Shared conventions (apply to every spec here)

- **Migrations:** provisional numbers 1160 forms core, 1161 consent wordings and capture, 1162 form submissions, 1163 surveys, 1164 landing pages, 1165 form files, 1166 public surface checks. The last committed migration read today is 1099, and Phases 0 to 4 will take numbers first. The build thread uses the next free number at merge and renames the file; the second thread to merge renumbers (PROTOCOL concurrency rule). Order dependencies are fixed: 1160 before 1161, 1162, 1164, 1165.
- **RLS idiom:** `ENABLE` and `FORCE ROW LEVEL SECURITY`, policies on `tenant_id = app_tenant_id()`, writes gated by `app_role()` and `NOT app_read_only()`, `REVOKE ALL` then explicit `GRANT`, composite FK `(id, tenant_id)` like `consents`. Roles: `kynetic_app`, `kynetic_worker`. Public routes reach data only through SECURITY DEFINER functions.
- **Immutability pattern:** a `*_versions` table with a trigger that rejects UPDATE and DELETE once `published_at` is set (forms, consent wordings, survey template versions, landing page versions).
- **Public routes** have no HMAC (a browser cannot hold a secret). Their controls are per-IP rate rules (pattern of `LEAD_WEBHOOK_IP_RULE`), per-object caps, honeypot and fill-time, and server-derived tenant, source and consent text.
- **Modules and flags added:** modules `forms`, `surveys`, `sites`; env `FORMS_PUBLIC_ENABLED`, `SURVEYS_PUBLIC_ENABLED`, `PAGES_PUBLIC_ENABLED`, `FORM_UPLOADS_ENABLED`, `FORM_SCANNER`, `CONSENT_WORDING_COUNSEL_APPROVED`, `FORM_TENANT_DAILY_CAP`; all default off or false in production. `PROVIDER_MODE` and `OUTBOUND_ENABLED` are never changed by Phase 5.
- **New service scopes:** `forms:read`, `forms:write`, `consents:read`, `surveys:read`, `surveys:write`, `pages:read`, `pages:write`, `files:read`.
- **Never from the browser:** tenant id, lead source, external id, consent text, IP.

## Order inside Phase 5

1. SPEC-5-07 checks and CI jobs (so every later PR is held to them).
2. T5-A: 1160, SPEC-5-02 (1161), the `ingestLead` extraction with the existing webhook tests green first, SPEC-5-03 (1162), SPEC-5-01 UI, SPEC-5-06 (1165).
3. T5-B: SPEC-5-04 (1163), SPEC-5-05 (1164) after SPEC-5-01 publishes forms and Phase 2 booking exists for the booking block.

## Cross-spec decisions worth a second look

- Consent is never inferred from submitting a form, never pre-ticked, never required, and is per channel (SPEC-5-02).
- Review requests are never gated by survey score (SPEC-5-04, matches the AA Auto Body rule).
- Real client forms wait on counsel for the default consent wording (DN-09, KI-002); the build is not blocked.
- Open questions: see `OPEN-QUESTIONS.md`.

Exit gate (from the phase plan): a public form on a test tenant creates a lead, attributed and consented, that triggers a workflow, with all guards passing (SPEC-5-01-A1, 5-02-A1 and A2, 5-03-A1).
