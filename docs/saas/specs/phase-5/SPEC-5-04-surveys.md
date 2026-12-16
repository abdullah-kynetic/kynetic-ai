# SPEC-5-04 Surveys

```
Module: Surveys                     Spec id: SPEC-5-04
Phase: 5                            Status: draft
PRD ids: reviews, F-76 (form path)  Known issues touched: none new
Depends on: SPEC-5-01, SPEC-5-03    Amends: reviews flow row (adds a survey step; reviews logic unchanged)
Approved by / date:
```

## 1. Purpose and non-goals

A short survey (1 to 5 questions) goes to a customer after a job. Answers are tied to the contact and the job or deal, and roll up into the client's reports. Surveys feed the client's own learning; they never decide who gets asked for a review. Abdullah's rule from the AA Auto Body work stands: **every customer gets the review link, no star filtering**. A low score must not suppress, delay or reroute the review request, and a high score must not be the only path to the review link.

Non-goals:
- No gating of review requests by survey score (review gating also breaks Google's policy).
- No NPS benchmarking against other tenants, no cross-tenant aggregates.
- No sending of the survey invitation in this module's own code. Invitations are sent by Phase 4 workflows through the gate; this module only creates the link and records answers.
- No anonymous surveys: every response is tied to a contact (via a signed link).

## 2. Information flow

Rows touched: the **reviews** row group (review request after job). Added step: survey link may be included in the same message as the review link, never instead of it.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| 1 Template created | `saveSurveyTemplate` | `survey_templates`, `survey_template_versions` | none | module `surveys` | `survey.template_published` |
| 2 Invitation issued (a workflow action `create_survey_link`) | `issueSurveyInvitation` | `survey_invitations` | none | module `surveys` | `survey.invited` |
| 3 Message carrying the link is sent | Phase 4 `send_text` or `send_email` action | outbound tables | Twilio or Resend | **gate** | existing send events |
| 4 Customer opens link and answers | public route | `survey_responses`, `survey_answers` | none | token, IP rule | `survey.completed` |
| 5 Reports read | reports module | read only | none | | none |

## 3. Data model

Migration: provisional `1163_surveys.sql`. Rollback: drop in reverse order (`survey_answers`, `survey_responses`, `survey_invitations`, `survey_template_versions`, `survey_templates`); response data is lost, contacts are not.

`survey_templates`: `id`, `tenant_id`, `name` (1..120), `status` ('draft','published','archived'), `published_version_id`, `created_at`, `archived_at`. Unique `(tenant_id, lower(name)) WHERE archived_at IS NULL`.

`survey_template_versions` (immutable after publish, same trigger pattern as `form_versions`): `id`, `tenant_id`, `template_id`, `version`, `questions jsonb`, `thank_you_text`, `published_at`. Question shape (strict): `{ key, type: 'rating_5'|'nps_10'|'yes_no'|'short_text'|'single_select', label (1..200), required (bool), options? }`; maximum 5 questions; no personal-data question types (no free "email", "phone" fields).

`survey_invitations`: `id`, `tenant_id`, `template_version_id`, `contact_id`, `deal_id` (nullable), `job_ref` (text, nullable, from shop or job module), `token_hash` (sha256 of a 32-byte random token; the raw token appears only in the link), `expires_at` (default now + 30 days), `used_at`, `created_at`. Unique `(tenant_id, token_hash)`. One invitation allows exactly one response.

`survey_responses`: `id`, `tenant_id`, `invitation_id` (unique, so one response per invitation), `contact_id`, `deal_id`, `template_version_id`, `completed_at`, `ip` (inet, nullable), `score_summary` (smallint, nullable, a copy of the first `rating_5` or `nps_10` answer for reports).

`survey_answers`: `id`, `tenant_id`, `response_id`, `question_key`, `value_int` (nullable), `value_text` (nullable, max 1000), unique `(response_id, question_key)`.

All tables carry `tenant_id` and composite FKs `(id, tenant_id)` like `consents`. Backfill: none.

## 4. Tenant isolation and RLS

All five tables: ENABLE and FORCE RLS. SELECT `tenant_id = app_tenant_id()` for `kynetic_app`, `kynetic_worker`. Writes: templates and versions by `owner` or `admin` through `kynetic_app`; invitations by `kynetic_worker` (workflow action) and `kynetic_app` for manual issue; responses and answers by function `record_survey_response(token, answers)` (SECURITY DEFINER) which looks up the invitation by `token_hash`, checks expiry and unused, derives `tenant_id`, `contact_id`, and writes both tables and sets `used_at` in one transaction. No UPDATE or DELETE grant on `survey_responses` and `survey_answers`. Free-text answers are PII-adjacent: partner roles see them masked per DN-23 when they contain detected phone or email patterns (display rule only).

Isolation tests: `ISO-5-04-templates`, `ISO-5-04-invitations`, `ISO-5-04-responses` (client A cannot read or write client B's rows); `ISO-5-04-token` a valid token from tenant A cannot be used to write an answer on tenant B's template version id passed in the body (body ids are ignored).

## 5. API surface

| Route | Method | Auth | Input | Output | Errors | Limit | Idempotency |
|---|---|---|---|---|---|---|---|
| `/s/:token` | GET | public (token) | none | survey page for that invitation | 404 (unknown, expired and used all show the same neutral page), `used` shows "Thanks, we already have your answers" | `survey_view_ip` 60 per 60 s | n/a |
| `/api/public/surveys/:token/respond` | POST | public (token) | `{ answers: [{ key, value }] }` | `{ ok, data:{ thankYou } }` | 400, 404, 410 expired, 429 | `survey_submit_ip` 20 per 60 s | token single use; a second call returns the same thank-you (200) |
| Server actions `saveSurveyTemplate`, `publishSurveyTemplate`, `archiveSurveyTemplate` | n/a | owner or admin | schema | rows | standard | `apiUser` | publish by `(template, expectedVersion)` |
| `POST /api/service/surveys/invitations` | POST | scope `surveys:write` | `{ templateId, contactId, dealId?, jobRef? }` | `{ invitationId, url }` (raw token appears once here only) | `NOT_FOUND`, `MODULE_DISABLED` | existing | by `(contactId, templateId, jobRef)` returns existing unused invitation |
| `GET /api/service/surveys/responses` | GET | scope `surveys:read` | filters | rows (masked per role) | | existing | |

New scopes `surveys:read`, `surveys:write`. MCP tool names: `list_survey_templates`, `issue_survey_invitation`, `get_survey_results`.

The token is a 32-byte random value in base64url (256 bits). It is not tenant-prefixed in the URL; the hashed lookup derives the tenant, so a visitor cannot enumerate tenants.

## 6. Events and jobs

- `survey.invited` `{ invitationId, contactId, templateVersionId }`; `survey.completed` `{ responseId, contactId, dealId, scoreSummary }` emitted inside the response transaction. Subscribers: reports rollup (idempotent upsert by response id); Phase 4 trigger "survey completed" (idempotent by envelope id); a notification to the owner when `scoreSummary <= 2` of 5 (a notification, not a gate).
- Job `survey.expire` (daily): marks invitations past `expires_at` as expired (no status column needed; query uses `expires_at`), no data deleted. Not retried specially; failure alerts via `monitor.check`.

## 7. Outbound and consent

The module sends nothing. A survey invitation is carried by a text or email sent by a Phase 4 action, which passes `outbound/gate.ts`. **Consent basis:** a post-job survey text is a message to an existing customer; it is only allowed when the contact has consent for that channel (express written consent from SPEC-5-02 or an existing client relationship consent recorded by staff). The gate has no "transactional" exemption unless counsel says so (OQ-5-04); so an invitation to a contact with no SMS consent is refused with `no_consent`. Review-request messages already follow the same rule. Quiet hours and caps apply. The survey link must never replace the review link: the Phase 4 template for "job done" includes both (acceptance A3 checks the recipe).

## 8. Flags and kill switches

Module `surveys` (new key), default off. Env `SURVEYS_PUBLIC_ENABLED` default false in prod (503 on public routes when false). Turned on per tenant by Abdullah or an admin. Outbound flags unchanged.

## 9. Provider contract

Not applicable because no provider is called by this module. Token handling and replay rule: single use, 30 day expiry, hashed at rest, constant-time compare not needed on hash lookup (indexed equality on a hash of a 256-bit secret), no signature needed.

## 10. UI states

Public survey: loading (skeleton question), error ("This link has a problem" neutral, never reveals whether it exists), partial (required question missing: inline message), success (thank-you text, optional "Leave a Google review" button **always shown to every respondent regardless of score**, link from the review settings), expired or used (neutral page), module off or flag off (neutral page), phone width (one question per screen option is not used; all questions in one scroll, 44 px targets, star ratings are radio groups with text labels, not icons only).

Client portal `/surveys`: template list, editor (max 5 questions), results page (response count, average of rating questions by month, distribution bar, latest comments with contact and job link). States: loading skeleton; empty "No surveys yet. Start from the After-job survey." (template seeded: rating_5 "How was your experience?", yes_no "Did we show up on time?", short_text "Anything we should know?"); error retry; no permission read-only; module off hidden; partners see masked comments.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Hand repair |
|---|---|---|---|---|---|
| Provider down (message carrying link) | not this module; Phase 4 retry rules | | | | |
| Duplicate submission | same thank-you, one response | `survey.duplicate` | n/a | none | none |
| Worker crash mid job (`survey.expire`) | none | job error | next day | monitor | rerun |
| Tenant over cap | invitation creation refused `SPEND_CAP` only if the carrying message is blocked; creating the link has no cost | | | | |
| Tenant suspended | public pages neutral 404, no write | | | | |
| Bad input | field errors; unknown question keys refused | | | | |
| Token guessed | 404 neutral; IP limited | `survey.bad_token` count | | alert over 100 per hour from one IP | block via rate rule |
| Contact opted out after invitation sent | page still works (answering is not messaging); no further survey messages go out | | | | |
| Clock or timezone | expiry in UTC; displayed in tenant tz | | | | |

## 12. Security and privacy

Data classes: ratings and comments tied to a contact (PII), IP (optional, retained 395 days then nulled). Retention: responses kept while the contact exists; comment text follows the "message bodies" shorter-retention rule from the 12-15 observability decision (default 13 months for text, scores kept as summaries). Delete-on-request: deleting a contact deletes their responses and answers. Secrets: none (token is the credential; stored only as a hash). Never log the raw token, comments or contact details. Free-text is escaped on display. Tokens are not placed in third-party analytics (no third-party scripts, SPEC-5-07) and the page sends `Referrer-Policy: no-referrer` so the token does not leak in referrer headers.

## 13. Compliance

Review solicitation: do not gate, filter or selectively solicit reviews (Google and FTC rules on review gating and fake reviews; also AA rule). The product never writes reviews for anyone. TCPA for the carrying message: see section 7. Survey data about minors: not collected (no age question). Counsel: none new; the gating prohibition is recorded in the spec so a future change must update it.

## 14. Observability

Counters: `survey_invited`, `survey_viewed`, `survey_completed`, response rate, `survey_bad_token`. Alerts: response rate dropping to zero for 14 days on a tenant with invitations; bad-token spike. Admin: Runs page "Surveys" kind; client results page.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-5-04-A1 | integration | `crm/tests/integration/surveys.test.ts` | a response is stored with the invitation's contact and deal ids, not ids from the body |
| SPEC-5-04-A2 | integration | same | second submit on the same token returns success and creates no second response |
| SPEC-5-04-A3 | flow conformance | `crm/tests/flow/reviews-survey.test.ts` | the job-done recipe in stub mode produces a review request for a contact whose survey score is 1 and for one whose score is 5, with identical review links and timing (no star filtering) |
| SPEC-5-04-A4 | integration | `surveys.test.ts` | expired and used and unknown tokens return the same neutral page body shape |
| SPEC-5-04-A5 | unit | `survey-definition.test.ts` | more than 5 questions, an email or phone question type, or an unpublished edit of a published version are refused |
| SPEC-5-04-A6 | integration | `surveys.test.ts` | invitation issuing is idempotent by `(contact, template, jobRef)` |
| SPEC-5-04-A7 | integration | `surveys.test.ts` | module off and flag off give neutral pages and no writes |
| SPEC-5-04-A8 | isolation | `isolation.test.ts` | ISO-5-04-templates, -invitations, -responses, -token |
| SPEC-5-04-A9 | integration | `reports-surveys.test.ts` | the monthly average and distribution match a seeded set of responses; a response from another tenant is not counted |
| SPEC-5-04-A10 | integration | `surveys.test.ts` | the survey page sends `Referrer-Policy: no-referrer` and no third-party origin appears in its CSP |
| SPEC-5-04-A11 | integration | `surveys.test.ts` | gate: an invitation message to a contact without SMS consent is refused by the gate (`no_consent`), the invitation row exists but is not delivered |

## 16. Acceptance

1. SPEC-5-04-A1: answers attach to the invited contact and job, never to ids the browser supplies.
2. SPEC-5-04-A2: one invitation, one response, however many submits.
3. SPEC-5-04-A3: review requests are identical for low and high scores.
4. SPEC-5-04-A4: bad links never reveal whether a token exists.
5. SPEC-5-04-A5: question limits and forbidden types are enforced; published versions are immutable.
6. SPEC-5-04-A6: issuing the same invitation twice returns the first.
7. SPEC-5-04-A7: switched-off surveys write nothing.
8. SPEC-5-04-A8: tenant isolation holds for every table and for token use.
9. SPEC-5-04-A9: reports count only the tenant's own responses and compute correct averages.
10. SPEC-5-04-A10: the survey page leaks no token via referrer and loads no third-party script.
11. SPEC-5-04-A11: invitation delivery obeys the consent gate.

## 17. Rollout and rollback

Order: after 1162. Flags: module `surveys` off and `SURVEYS_PUBLIC_ENABLED=false`; enable on the Kynetic tenant with a test contact in stub mode; AA Auto Body is not touched (cleanup and demo rules). Runbook `docs/runbooks/deploy.md`. Rollback: set the flag false (public pages 503, nothing lost); code revert is safe since tables are additive. Dropping the tables loses all survey data.

## 18. Open questions

- OQ-5-04 (shared with SPEC-5-02): is a post-job survey text covered by existing consent or does it need marketing-style consent? Counsel (DN-09). Blocking real sends only.
- OQ-5-10: show the Google review button on the thank-you page to everyone (recommended, matches the no-gating rule). Not blocking.
