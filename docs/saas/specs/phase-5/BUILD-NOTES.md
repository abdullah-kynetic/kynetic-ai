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
