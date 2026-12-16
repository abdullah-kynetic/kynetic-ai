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
