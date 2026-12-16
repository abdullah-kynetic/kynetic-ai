# SPEC-5-03 Submission pipeline

```
Module: Submission pipeline         Spec id: SPEC-5-03
Phase: 5                            Status: draft
PRD ids: F-76                       Known issues touched: KI-042
Depends on: SPEC-5-01, SPEC-5-02, SPEC-5-06 (file refs)   Amends: crm/src/server/leads/intake.ts (extract shared function), leads/payload.ts (additive)
Approved by / date:
```

## 1. Purpose and non-goals

A form submission must enter the system by the **same path as every other lead**: a webhook event stored once, processed by `processLead`, creating contact, deal, consent rows and the `lead.created` event. There is one intake path (flow A1), not a second one. Because a browser cannot hold the tenant's HMAC secret, the public form route authenticates the request with its abuse controls (SPEC-5-01) and then calls the same internal ingest function that the signed webhook calls after its signature check. The submission is also stored as its own record with attribution (UTM, referrer, page URL) so reports can say which page and campaign produced a lead.

Non-goals:
- No second lead-creation code path. No direct inserts into `contacts` or `deals` from the form route.
- No sending. The lead enters A1; whether anyone is contacted is decided by existing flows and the gate.
- No deduplication of different people (contact merge rules are unchanged).
- No server-side form analytics beyond counters (no third-party tracking).

## 2. Information flow

Rows touched: **A1** (add a front door), **A2 downstream** (lead.created triggers, as already wired). The build thread adds row **A1-F**.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| 1 Request arrives | route handler | none | none | `FORMS_PUBLIC_ENABLED`, module `forms`, IP rule | none |
| 2 Validate against pinned version, spam checks | `submitForm` | none | optional challenge | honeypot, fill time | none |
| 3 Store submission and webhook event | `ingestFormSubmission` | `form_submissions`, `webhook_events` | none | idempotency | `form.submitted` (in tx) |
| 4 Process | `webhook.process` job -> `processLead` | `contacts`, `deals`, `consents`, `activities` | none | module `alex_core` (existing) | `lead.created`, `consent.recorded` |
| 5 Link back | `processLead` callback | `form_submissions.contact_id`, `status` | none | | none |

## 3. Data model

Migration: provisional `1222_form_submissions.sql`. Rollback: `DROP TABLE form_submissions` (contacts and deals created from submissions remain; only the attribution record is lost).

`form_submissions`
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK, unique `(id, tenant_id)` |
| tenant_id | uuid | no | | FK tenants |
| form_id | uuid | no | | composite FK to forms |
| form_version_id | uuid | no | | composite FK to form_versions |
| idempotency_key | text | no | | from header or `clientSubmissionId`; if absent the server derives `sha256(form_id + ip_hash + body_hash + 10-minute bucket)`; unique `(tenant_id, form_id, idempotency_key)` |
| status | text | no | 'received' | check in ('received','processed','failed','spam_dropped','consent_error') |
| values | jsonb | no | | the validated field values keyed by field key; size cap 16 KB (same as `LEAD_BODY_MAX_BYTES`) |
| consent_snapshot | jsonb | no | '[]' | array of `{ wordingId, channel, ticked, textSha256 }`; text itself is in `consents` and `consent_wordings` |
| attribution | jsonb | no | '{}' | `{ utm_source, utm_medium, utm_campaign, utm_term, utm_content, gclid?, fbclid?, referrer, landingUrl, pageUrl, firstTouchAt? }`, each string max 500, validated by a strict schema |
| ip | inet | yes | | evidence copy; nulled by retention purge after `FORM_SUBMISSION_IP_RETENTION_DAYS` (default 395) unless a consent row references the submission |
| user_agent | text | yes | | first 300 chars |
| file_ids | uuid[] | no | '{}' | refs to `form_files` (SPEC-5-06) |
| webhook_event_id | uuid | yes | | FK webhook_events(id) |
| contact_id | uuid | yes | | composite FK contacts |
| deal_id | uuid | yes | | |
| error_code | text | yes | | set on failed |
| created_at | timestamptz | no | now() | |
| processed_at | timestamptz | yes | | |

Indexes: `(tenant_id, form_id, created_at desc)`, `(tenant_id, contact_id)`, `(tenant_id, status) WHERE status <> 'processed'`. `webhook_events (source, external_id)` unique constraint is reused for dedupe: `external_id = <tenantId>:form-<formSlug>:<submissionId>`.

Amendment to `leadPayloadSchema` (additive, optional, keeps `strictObject`): `attribution` (same strict shape as above) and `consent.pageUrl`, `consent.formVersionId`, `consent.wordingId`, `consent.userAgent`, `submissionId`. The signed webhook path accepts the same optional keys; existing senders are unaffected. `processLead` forwards them into `recordConsent` (SPEC-5-02 columns) and stores attribution in the contact activity payload and on the deal's `source_detail` (existing column check by build thread; if absent, an `activities` row of kind `lead_attribution`).

Backfill: none.

## 4. Tenant isolation and RLS

`form_submissions`: ENABLE and FORCE RLS. SELECT `tenant_id = app_tenant_id()` for `kynetic_app` and `kynetic_worker`. INSERT for `kynetic_worker` and for the public route's role `kynetic_public_forms` (new, least privilege: INSERT on `form_submissions`, SELECT on published definitions through the function only, no other grants); the public role's insert policy checks `tenant_id` equals the tenant resolved from the form row inside a SECURITY DEFINER function `accept_form_submission(...)`, so a bug in the route cannot write into another tenant. UPDATE only for `kynetic_worker` on `status, contact_id, deal_id, processed_at, error_code`. No DELETE grant (retention purge runs as owner role).

Isolation tests: `ISO-5-03-submissions` client A cannot read client B submissions; `ISO-5-03-public-role` the public role cannot insert a submission whose `form_id` belongs to another tenant than `tenant_id`; `ISO-5-03-public-role-read` the public role cannot SELECT from `contacts`, `consents` or `form_submissions`.

## 5. API surface

| Route | Method | Auth | Input | Output | Errors | Limit | Idempotency |
|---|---|---|---|---|---|---|---|
| `/api/public/forms/:formId/submit` | POST | public (SPEC-5-01 controls) | JSON or `multipart/form-data` (files by SPEC-5-06); fields per pinned definition; `_hp` honeypot, `_t` render timestamp (signed by server, 2 hour expiry), `clientSubmissionId` uuid, `consent[<wordingKey>]=on`, `attribution` object collected by the page from `location.search` and `document.referrer` | `{ ok:true, data:{ status:'accepted'\|'duplicate', redirectUrl? } }` | 400 `VALIDATION_FAILED` with `fieldErrors`; 404; 413 body over 16 KB (files excluded); 415; 429; 503 | SPEC-5-01 | `Idempotency-Key` or `clientSubmissionId`; second call returns `duplicate` with the same body |
| `GET /api/service/form-submissions` | GET | scope `forms:read` | filters form, status, date | rows, paginated, masked per DN-23 for partners | | existing | |
| `POST /api/service/form-submissions/:id/replay` | POST | scope `forms:write` | none | re-enqueues processing | `CONFLICT` if already processed | | by submission id |

Internal function (not HTTP): `ingestLead(tenantId, lead: LeadPayload, meta)` extracted from `handleLeadIntake` steps 4. The signed webhook calls it after the HMAC, IP rule and tenant rule; the form route calls it after form-specific controls. A test asserts both call it (A3).

Server derives, not trusts: `tenantId` (from form row), `source` (`form-<slug>`, matching `^[a-z0-9_-]{1,40}$`), `externalId` (submission id), consent text (from pinned wording), IP and user agent (from request). Only field values, ticks and attribution come from the browser. Attribution values are length-capped and stripped of control characters.

## 6. Events and jobs

- `form.submitted` payload `{ submissionId, formId, formVersionId, status }` (no personal data in the payload; ids only), emitted in the transaction that inserts the submission. Subscribers: Phase 4 trigger catalog "form submit" (idempotent by envelope id; duplicate delivery runs the workflow once per SPEC-4-04), metrics.
- Existing queue `webhook.process` handles processing; payload is the `webhook_events` id only. Retry policy as existing. On exhausted retries: `form_submissions.status='failed'`, `error_code` set, the failed-webhooks admin list shows it, and the client's Today screen shows "N form leads need attention" (owner is told; Kynetic gets a `monitor.check` alert).
- Idempotency: `webhook_events (source, external_id)` unique violation means duplicate; the route returns `duplicate`, writes nothing.

## 7. Outbound and consent

The route sends nothing. A lead created here can later trigger instant follow-up (flow A2). That follow-up is outbound and **must** pass `outbound/gate.ts`; consent basis is the express written consent row from SPEC-5-02, or none (then the gate returns `no_consent` and no text goes). Email follow-up uses the email consent row. A lead with only a phone number and no ticked box gets no automated text. Hard rules respected: no Florida or Oklahoma business state (existing payload check), no cold texting, quiet hours applied downstream, outbound stays off (`OUTBOUND_ENABLED=false`, `PROVIDER_MODE=stub`) until Abdullah gives a go-live yes.

## 8. Flags and kill switches

| Flag | Default | Effect |
|---|---|---|
| `FORMS_PUBLIC_ENABLED` (SPEC-5-01) | false in prod | route returns 503 |
| module `forms` | off | 404 |
| module `alex_core` (existing gate in `processLead`) | per tenant | submissions are stored `received` and processing waits (job fails with `MODULE_DISABLED`, status `failed`, replay later) |
| `FORM_SUBMISSION_IP_RETENTION_DAYS` | 395 | purge of `ip` |
| per-tenant daily submission cap `FORM_TENANT_DAILY_CAP` | 500 | above it submissions are stored as `spam_dropped` with reason `tenant_cap` and the owner gets a notification |

## 9. Provider contract

Not applicable because the pipeline calls no provider. (The optional challenge adapter is specified in SPEC-5-01.) Webhook signature: the signed webhook path keeps its HMAC and timestamp check; the form route has none by design and relies on the controls above. Replay rule: duplicate by idempotency key, and `_t` token expiry prevents reusing a stale page load indefinitely.

## 10. UI states

Public form after submit: **success** (message or redirect), **duplicate** (same success message), **validation error** (field errors, values kept), **rate limited** ("Too many attempts. Try again in N seconds." with `Retry-After`), **service unavailable** (static page). Client portal: Submissions list per form.

| State | Submissions list |
|---|---|
| Loading | skeleton rows |
| Empty | "No submissions yet. Share your form link." with copy button |
| Error | "Could not load submissions." retry |
| Partial | rows with `failed` badge and "Replay" button (owner and admin) |
| Success | row opens a drawer: values, attribution, consent shown (channels ticked and wording version), linked contact and deal |
| No permission | partners see masked phone and email (DN-23); `va` outside impersonation read only |
| Module off | page hidden |
| Flag off | banner "Public forms are paused" |
| Phone width | cards instead of table; drawer becomes full screen |

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Hand repair |
|---|---|---|---|---|---|
| Provider down | not applicable | | | | |
| Duplicate webhook or double click | success again, one lead | `form.duplicate` | n/a | none | none |
| Worker crash mid job | lead appears late | job error | pg-boss retry | failed list after exhaustion | Replay button |
| Tenant over cap | success shown (does not tell bots), submission `spam_dropped` | `form.tenant_cap` | none | owner notification | raise cap |
| Tenant suspended | 404 | | | | |
| Bad input | field errors; hidden-field values refused | summary only | none | none | none |
| Stale `_t` token (page open for over 2 hours) | "Please reload the page and submit again" with values kept client side | `form.stale_token` | user | none | none |
| Phone and email both missing after logic | `VALIDATION_FAILED` | | | | |
| `processLead` fails (no default pipeline stage) | submission `failed` | error with tenant id | retry | alert | fix pipeline, replay |
| Clock edge | all times UTC; `_t` uses server clock | | | | |
| Submission referencing a version that was later archived | still processed (version rows are never deleted) | | | | |

## 12. Security and privacy

Data classes: names, phone, email, address, free text, IP, user agent (PII). Retention: `values` kept as long as the contact exists; IP per section 3; deleting a contact deletes `values` for that contact's submissions but keeps `status`, form id, version and a hashed identifier for counts (deletion path: existing contact deletion plus `form_submissions` cascade function). Never log: field values, phone, email, free text; logs carry ids and error codes only. Free text is untrusted: stored as text, rendered escaped, never interpreted. Prompt-injection note: if an AI agent later reads `message`, it must be passed as quoted data (Phase 4 agent runtime rule). Attribution strings are escaped on display. Body size cap 16 KB; JSON depth cap 5; unknown keys rejected (strict).

## 13. Compliance

TCPA and state laws apply downstream (SPEC-5-02). CCPA and similar: submissions are personal information; deletion path above; the form page footer shows the client's Privacy link (required by SPEC-5-02 wording). Financial or health data: not collected (SPEC-5-01 label guard); no HIPAA work. Counsel items: none new beyond SPEC-5-02's.

## 14. Observability

Counters per tenant and form: `submissions_received`, `accepted`, `duplicate`, `spam_dropped` by reason, `failed`, `processing_latency_ms` (received to processed). Alerts: `forms.processing_stuck` (status `received` older than 10 minutes), `forms.failed_rate` over 5 percent in 1 hour. Admin: Runs page "Forms" kind; failed-webhooks list shows form submissions with source `lead_webhook` and form id.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-5-03-A1 | flow conformance | `crm/tests/flow/a1-form.test.ts` | a form submission produces the same rows (`webhook_events`, `contacts`, `deals`, `activities`, consent) and the same `lead.created` event as a signed intake webhook with the equivalent payload; diff of normalized rows is empty apart from form-only columns |
| SPEC-5-03-A2 | integration | `forms-submit.test.ts` | the same `clientSubmissionId` twice yields one submission, one contact, one deal; second response status `duplicate` |
| SPEC-5-03-A3 | unit | `intake-shared.test.ts` | both `handleLeadIntake` and the form route call `ingestLead`; grep guard fails if `insert(contacts)` appears under `forms/` |
| SPEC-5-03-A4 | integration | `forms-submit.test.ts` | UTM, referrer and page URL are stored on the submission and visible on the contact's activity |
| SPEC-5-03-A5 | integration | `forms-submit.test.ts` | server ignores browser-sent `tenantId`, `source`, `externalId` and consent text |
| SPEC-5-03-A6 | integration | `forms-submit.test.ts` | body over 16 KB returns 413; unknown key returns 400; control characters stripped from attribution |
| SPEC-5-03-A7 | integration | `forms-submit.test.ts` | module `alex_core` off: submission stored, job fails safely, replay after enabling creates the lead once |
| SPEC-5-03-A8 | integration | `forms-submit.test.ts` | `processLead` failure sets `failed` and the replay endpoint works once, then returns `CONFLICT` |
| SPEC-5-03-A9 | isolation | `isolation.test.ts` | ISO-5-03-submissions, ISO-5-03-public-role, ISO-5-03-public-role-read |
| SPEC-5-03-A10 | integration | `forms-submit.test.ts` | daily cap marks overflow `spam_dropped` and notifies the owner once |
| SPEC-5-03-A11 | integration | `forms-submit.test.ts` | stale `_t` token refused with a reload message; valid token accepted |
| SPEC-5-03-A12 | integration | `forms-retention.test.ts` | IP nulled after retention window unless a consent row references the submission |
| SPEC-5-03-A13 | integration | `forms-submit.test.ts` | PII absent from event payloads and logs (log capture asserts no email or phone strings) |
| SPEC-5-03-A14 | integration | `forms-submit.test.ts` | a Florida or Oklahoma `businessState` is refused as in the signed path |

## 16. Acceptance

1. SPEC-5-03-A1: a form submission yields the same rows and event as a signed intake webhook.
2. SPEC-5-03-A2: a double click or retry creates one lead.
3. SPEC-5-03-A3: there is a single ingest function used by both paths, enforced by a guard test.
4. SPEC-5-03-A4: attribution (UTM, referrer, page URL) is stored and visible.
5. SPEC-5-03-A5: the server decides tenant, source, external id and consent text.
6. SPEC-5-03-A6: oversize, unknown-key and control-character input is refused or cleaned.
7. SPEC-5-03-A7: a disabled module never loses a submission; replay creates exactly one lead.
8. SPEC-5-03-A8: failed processing is visible and replayable once.
9. SPEC-5-03-A9: tenants and the public role are isolated as written.
10. SPEC-5-03-A10: the daily cap protects the tenant and tells the owner.
11. SPEC-5-03-A11: stale tokens are refused with a clear message.
12. SPEC-5-03-A12: IP retention is enforced.
13. SPEC-5-03-A13: no personal data in events or logs.
14. SPEC-5-03-A14: unsupported states are refused as on the webhook.

## 17. Rollout and rollback

Order: 1220, 1221, then 1222; the extraction of `ingestLead` ships in the same PR with the existing webhook tests unchanged and green first. Flag sequence as SPEC-5-01. Staging test with stub providers and `OUTBOUND_ENABLED=false`. Rollback: `FORMS_PUBLIC_ENABLED=false`; revert the PR; the signed webhook is unaffected because the extraction is behavior-preserving (guarded by the existing intake tests). Data lost on dropping the table: attribution and values copies (leads stay).

## 18. Open questions

- OQ-5-07: does `deals` have a column for lead source detail, or is attribution kept only in activities? The build thread checks the schema; either is fine.
- OQ-5-08: FORM_TENANT_DAILY_CAP default of 500, accept? Not blocking.
- OQ-5-09: should the public DB role be a separate Postgres role (needs a VPS role creation, a live step needing Abdullah's yes) or reuse `kynetic_app` plus the SECURITY DEFINER function? Recommendation: reuse `kynetic_app` plus the function for v1, to avoid a server change. If accepted, section 4's `kynetic_public_forms` becomes "function only". Blocking for the migration text, not for the design.
