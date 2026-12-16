# SPEC-5-01 Form builder

```
Module: Form builder                Spec id: SPEC-5-01
Phase: 5                            Status: draft
PRD ids: F-76 (lead intake)         Known issues touched: KI-042 (website back end parked), KI-002
Depends on: SPEC-5-02, SPEC-5-03    Amends: PHASE-5-FORMS-SITES.md (adds table list and routes)
Approved by / date:
```

Shared conventions for all Phase 5 specs (migration numbering, RLS idiom, role names, file layout) are in `INDEX.md`. Source facts used here were read from `crm/src/server/leads/intake.ts`, `leads/payload.ts`, `consent/record.ts`, `security/rate-limit.ts` and `drizzle/0001_baseline_tenancy.sql` on 2026-12-16.

## 1. Purpose and non-goals

Let a client (or Kynetic staff on a client's behalf) build a public lead form, publish it at a hosted URL, and embed it on the client's own site. A published form is the front door of intake flow A1: it turns what a stranger typed into a validated lead payload without any new write path. Fields supported: short text, long text, phone, email, select, multi-select (checkbox group), file (SPEC-5-06), date, and a consent checkbox group (SPEC-5-02). Conditional logic shows or hides a field based on one earlier field's value. Spam defense is a honeypot, a per-IP rate limit using the `LEAD_WEBHOOK_IP_RULE` pattern, a minimum fill time, and an optional challenge that is off by default.

Non-goals:
- No multi-page wizards, payment fields, signatures, calculated fields, or A/B tests (Phase 5 scope line: funnels and A/B are out unless Abdullah asks).
- No form that sends a text or email by itself. Everything outbound goes through `outbound/gate.ts` after the lead exists (flow A1 onward).
- No third-party form SDK and no third-party scripts on the form page (SPEC-5-07).
- No editing of a published version. Editing creates a new version.

## 2. Information flow

Rows of `INFORMATION-FLOW-MAP.md` touched: **A1** (lead arrives by signed webhook). This spec adds a second front end to A1 and changes the "Breaks today" note that public intake forms do not exist. Row A1 keeps its steps; a new row **A1-F** is added by the build thread.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| 1 Staff or client builds draft | server action `saveFormDraft` | `forms`, `form_versions` (draft row) | none | module `forms` | `form.drafted` |
| 2 Publish | `publishForm` | `form_versions` (frozen), `forms.published_version_id` | none | module `forms`, wording must exist (SPEC-5-02) | `form.published` |
| 3 Visitor loads form | `GET /f/:tenantSlug/:formSlug` | none (read) | none | form status published, module on | none |
| 4 Visitor submits | `POST /api/public/forms/:formId/submit` | handed to SPEC-5-03 | none | IP rule, honeypot, fill-time, challenge flag | `form.submitted` (SPEC-5-03) |

Flow after step 4 is owned by SPEC-5-03.

## 3. Data model

Migration: provisional `1160_forms_core.sql` (see INDEX for renumbering rule). Rollback: `DROP TABLE form_versions, forms` in that order (no other table references them until 1161).

`forms`
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| tenant_id | uuid | no | | FK tenants(id) ON DELETE RESTRICT |
| slug | text | no | | `^[a-z0-9-]{3,60}$`, unique per tenant |
| name | text | no | | 1 to 120 chars |
| kind | text | no | 'lead' | check in ('lead','survey_link') ; surveys use SPEC-5-04 tables, so only 'lead' is used here |
| status | text | no | 'draft' | check in ('draft','published','archived') |
| published_version_id | uuid | yes | | FK form_versions(id) (composite with tenant_id) |
| success_message | text | no | 'Thanks. We will be in touch.' | max 500 |
| redirect_url | text | yes | | https only, must be on tenant's allowed host list |
| created_by | uuid | yes | | users.id |
| created_at, updated_at | timestamptz | no | now() | |
| archived_at | timestamptz | yes | | |

Indexes: unique `(tenant_id, slug) WHERE archived_at IS NULL`; `(tenant_id, status)`. Unique `(id, tenant_id)` so children can use a composite FK, matching the `consents` pattern.

`form_versions` (immutable once `published_at` is set)
| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK |
| tenant_id | uuid | no | composite FK `(form_id, tenant_id)` to forms |
| form_id | uuid | no | |
| version | int | no | starts at 1, unique `(form_id, version)` |
| definition | jsonb | no | validated by `formDefinitionSchema` (below); size cap 64 KB (check `pg_column_size`) |
| definition_sha256 | text | no | hex, computed server side at publish |
| consent_wording_ids | uuid[] | no | default `'{}'`; ids from `consent_wordings` (SPEC-5-02) |
| published_at | timestamptz | yes | null while draft |
| created_at | timestamptz | no | now() |

Constraint: a trigger `form_versions_immutable` raises on UPDATE or DELETE when `OLD.published_at IS NOT NULL`. The runtime role also has no UPDATE grant on columns other than `definition` and `consent_wording_ids` while draft; publishing is done by a SECURITY DEFINER function `publish_form_version(form_id, expected_version)` that sets `published_at` and `definition_sha256` once.

`definition` shape (Zod, strict, in `crm/src/server/forms/definition.ts`):
- `fields[]`: `{ key (^[a-z][a-z0-9_]{0,39}$, unique), type, label (1..120), helpText?, required (bool), maxLength?, options? [{value,label}] (select types, 2..30), maps_to? }`
- `maps_to` is one of `firstName`, `lastName`, `phone`, `email`, `serviceType`, `projectType`, `budget`, `message`, `address.line1`, `address.city`, `address.region`, `address.postalCode`, `businessState`, or null (stored only in the submission payload). At most one field per target. A published lead form must map `phone` or `email` (the lead payload requires one).
- `logic[]`: `{ show: fieldKey, when: { field: fieldKey, op: 'eq'|'neq'|'in', value } }`. A field may appear in one rule. The `when` field must come earlier in `fields[]`. No cycles by construction (earlier-only rule).
- `consent`: `{ blocks: [{ wordingKey, channel, defaultChecked: false }] }`. `defaultChecked` is a literal false, enforced by schema, because pre-ticked consent is not valid express consent.
- `antispam`: `{ minFillSeconds (default 3, range 0..30), challenge: 'off'|'turnstile' }`.

Backfill: none (new tables). Existing website lead flows keep using the signed webhook untouched.

## 4. Tenant isolation and RLS

Both tables: `ENABLE` and `FORCE ROW LEVEL SECURITY`.
- `forms_tenant_select`: `FOR SELECT TO kynetic_app, kynetic_worker USING (tenant_id = app_tenant_id())`.
- `forms_owner_write`: `FOR INSERT, UPDATE TO kynetic_app USING/WITH CHECK (tenant_id = app_tenant_id() AND app_role() IN ('owner','admin') AND NOT app_read_only())`. Staff `va` role is read only on client tenants unless impersonating (existing impersonation rules).
- Same pair for `form_versions`.
- Public rendering does not use a user session. A narrow SECURITY DEFINER function `public_form_by_slug(tenant_slug, form_slug)` returns only the published definition JSON and wording text. `kynetic_app` has EXECUTE on it; it never returns draft versions or other tenants' rows.
- No DELETE grant on either table; archive instead.

Isolation tests (file `crm/tests/integration/isolation.test.ts`, entries added): `ISO-5-01-forms` client A cannot select or update client B's `forms`; `ISO-5-01-versions` same for `form_versions`; `ISO-5-01-public-fn` `public_form_by_slug` for tenant A slug never returns tenant B form even with a colliding form slug.

## 5. API surface

| Route | Method | Auth | Input | Output | Errors | Rate limit | Idempotency |
|---|---|---|---|---|---|---|---|
| `/f/:tenantSlug/:formSlug` | GET | public | none | HTML page | 404 not published or module off | CDN cache 60 s, per-IP `form_view_ip` 300 per 60 s | n/a |
| `/api/public/forms/:formId/definition` | GET | public | none | `{ version, definition, wordings[] }` | 404 | `form_view_ip` | n/a |
| `/api/public/forms/:formId/submit` | POST | public, no HMAC (a browser cannot hold a secret); abuse controls below | multipart or JSON, see SPEC-5-03 | `{ ok, data:{ status } }` | 400 VALIDATION_FAILED with `fieldErrors`, 429 RATE_LIMITED, 404, 413 | `form_submit_ip` 20 per 60 s per IP, `form_submit_form` 120 per 60 s per form | `Idempotency-Key` header or `clientSubmissionId` body field (uuid) |
| Server actions `saveFormDraft`, `publishForm`, `archiveForm`, `cloneForm` | n/a | client owner or admin session | `formDefinitionSchema` | form and version rows | `VALIDATION_FAILED`, `FORBIDDEN`, `MODULE_DISABLED`, `CONFLICT` if version moved | `apiUser` | publish idempotent by `(form_id, expected_version)` |
| `GET /api/service/forms`, `GET /api/service/forms/:id` | GET | service token scope `forms:read` | | form list and definition | | existing service limits | |
| `POST /api/service/forms/:id/publish` | POST | scope `forms:write` | `{ expectedVersion }` | | | | by expectedVersion |

New scopes (`service-auth/scopes.ts`): `forms:read`, `forms:write`. MCP tools (names only, build thread decides schemas): `list_forms`, `get_form`, `save_form_draft`, `publish_form`. Publishing through MCP is allowed because it sends nothing.

New rate-limit rules added to `RATE_LIMITS`: `formViewIp {300/60}`, `formSubmitIp {20/60}`, `formSubmitForm {120/60}`. The pattern copies `LEAD_WEBHOOK_IP_RULE`: the per-IP cap runs first, before parsing the body, so floods cost almost nothing.

Embed snippet: a single `<iframe src="https://portal.../f/slug?embed=1" loading="lazy" title="...">` plus an optional 6-line `<script>` that only resizes the iframe via `postMessage` (origin-checked). Default snippet is iframe only so a client site needs no script. `Content-Security-Policy: frame-ancestors` for form pages is the client's declared site origins (`forms.allowed_embed_origins text[]`, added in 1160, default empty meaning hosted page only).

## 6. Events and jobs

- `form.drafted`, `form.published`, `form.archived`: payload `{ formId, versionId, version }`, emitted inside the same transaction as the write (uses `emitEvent(tx, ...)`). Subscriber: audit log only (idempotent by envelope id).
- Submission events belong to SPEC-5-03.
- No queue of its own. No retries to describe here.

## 7. Outbound and consent

This module sends nothing. It cannot call, text or email. It captures consent for later sends: the consent checkbox blocks are rendered from immutable wordings and stored by SPEC-5-02. Gate checks that later apply to a texted follow-up are the existing ones (`no_consent`, `quiet_hours`, `outbound_disabled`, and the rest in `DenyReason`). A submitted form with no consent box ticked creates a lead with no text consent (SPEC-5-02-A1), so the gate returns `no_consent` for any SMS to that contact.

## 8. Flags and kill switches

| Flag | Where | Default | Effect |
|---|---|---|---|
| module `forms` (new `ModuleKey`, added to `modules/keys.ts` and catalog) | `tenant_modules` | off | form builder UI and all public routes return 404 |
| `FORMS_PUBLIC_ENABLED` env | `env.ts` | `false` in prod until Abdullah says yes, `true` in staging | global kill switch for public render and submit (returns 503 with static message) |
| `FORMS_CHALLENGE_PROVIDER` env | `env.ts` | `off` | `turnstile` enables the optional challenge |
| per-form `status` | `forms` | draft | only `published` renders |

Turned on by: Abdullah or an admin staff user per tenant. `PROVIDER_MODE` and `OUTBOUND_ENABLED` are untouched by this module.

## 9. Provider contract

Only the optional challenge uses a provider: interface `ChallengeAdapter { verify(token, ip): Promise<{ok:boolean, reason?:string}> }`, in `adapters/challenge/`. Stub: always `ok:true` and records the call. Real (Cloudflare Turnstile): POST to the siteverify endpoint, 3 s timeout, one retry on network error only. Provider error (timeout, 5xx) maps to **fail closed for flagged forms**: submission refused with `CHALLENGE_UNAVAILABLE` 503 and the form shows "Please try again in a minute" (a real person retries; a bot does not matter). Turnstile loads a third-party script, which conflicts with SPEC-5-07's no-third-party-scripts default, so challenge is off unless a form turns it on and the page then declares that script in its CSP. No webhook from this provider. No replay concern (tokens are single use at the provider).

## 10. UI states

Builder (client portal, `/forms`, `/forms/:id`) and public form.

| State | Builder | Public form |
|---|---|---|
| Loading | skeleton list, skeleton field canvas | skeleton of the first three fields |
| Empty | "No forms yet. Start from the remodeler lead form." with a template button | n/a |
| Error | "Could not load forms. Retry." with request id | "This form could not be loaded." with retry |
| Partial | draft with unmapped required target shows a blocking list on Publish | fields with errors keep entered values |
| Success | "Published as version N" with copy URL and embed snippet buttons | success message or redirect |
| No permission | read-only banner for `va` outside impersonation; edit controls disabled | n/a |
| Module off | page "Forms are not enabled for this account" with contact link | 404 |
| Flag off | n/a | static "This form is not accepting responses right now." (503) |
| Phone width (390 px) | one column; field list becomes a sheet; preview toggles full screen | single column, 44 px targets, native inputs (`type=tel`, `inputmode`, `autocomplete`) |

Tokens from `docs/DESIGN_SYSTEM.md` (Frappe-style table and form patterns per the 11-26 design direction). Targets: WCAG 2.2 AA (SPEC-5-07 owns the checklist): labels bound to inputs, errors announced via `aria-live`, no color-only errors, focus not obscured (2.4.11), target size 24 px minimum with 44 px used.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Hand repair |
|---|---|---|---|---|---|
| Bot flood | 429 after threshold, then normal | `form.rate_limited` with ip hash, form id | none | `monitor.check` when over 1000 per hour on one form | pause form (`status=draft`) |
| Honeypot filled | normal-looking success (bot learns nothing) | `form.spam_dropped` reason honeypot | none | none | none |
| Submitted faster than `minFillSeconds` | same as honeypot | reason `too_fast` | none | none | lower `minFillSeconds` |
| Double click or retry | one lead; second returns the same success | duplicate by idempotency key (SPEC-5-03) | n/a | none | none |
| Publish with broken form (no phone or email mapping, orphan logic rule, missing wording) | blocking error list; nothing published | `form.publish_refused` | none | none | fix and publish again |
| Published definition fails schema at render (should be impossible) | static failure page | error with form and version id | none | alert | rollback via `publishForm` of previous version |
| Challenge provider down | "try again in a minute" on challenge forms | `form.challenge_unavailable` | user retries | alert after 10 in 5 min | set `FORMS_CHALLENGE_PROVIDER=off` (Abdullah change) |
| Provider down (other) | n/a | | | | |
| Worker crash mid job | not applicable (no job here) | | | | |
| Tenant over cap | not applicable (no sends); submission cap lives in SPEC-5-03 | | | | |
| Tenant suspended | form 404; submit 404 | `form.refused_suspended` | none | none | reactivate tenant |
| Bad input | field-level messages, entered values kept | validation summary, no field values | none | none | none |
| Clock or timezone edge | `published_at` and timestamps are UTC; display in tenant timezone; `minFillSeconds` uses server clock only | | | | |

## 12. Security and privacy

Data classes: form definitions (not sensitive); submitted values are PII and are handled in SPEC-5-03. Forms never collect payment data or government ids (schema has no such field types; `label` text is scanned at publish for the words "card number", "SSN", "social security" and refused with a message). Secrets: the form route needs none; the challenge secret, if used, lives in `tenant_secrets` (`provider: challenge`, `name: secret_key`). Never log: field values, IP in clear (store a salted hash `ip_hash` for rate-limit logs; the clear IP is kept only in the consent row and submission row where it is evidence). Render escapes all label and help text (no HTML in labels; `helpText` supports plain text and one link pattern rendered by the server). Open-redirect defense: `redirect_url` must match the tenant's declared hosts. Click-jacking: `frame-ancestors` as above.

## 13. Compliance

- TCPA and 10DLC: the form is where express written consent is captured; the wording rules are in SPEC-5-02. The form must not require a consent tick to submit (consent cannot be a condition of purchase); `required` is refused by schema on consent blocks. Counsel review of the default wording: KI-002 and DN-09.
- CAN-SPAM: not triggered by form submission alone.
- State rules: `businessState` check already refuses FL and OK for business location per the existing payload schema; the form builder exposes `businessState` as a select limited to supported states.
- Accessibility law exposure (ADA): handled by SPEC-5-07.

## 14. Observability

Metrics: `form_views`, `form_submit_attempts`, `form_submit_accepted`, `form_spam_dropped`, `form_rate_limited` (counters per tenant and form id, kept in existing `metrics`). Log events listed in section 11. Alert: `monitor.check` `forms.public_5xx_rate` over 2 percent in 10 minutes; `forms.zero_submissions_7d` for a form that had at least 5 the week before (tells the client their form may be broken). Admin screen: the Runs page from `OBSERVABILITY-AND-DATA-VIEWER-SPEC.md` gets a "Forms" kind (client-safe, per DN-20).

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-5-01-A1 | integration | `crm/tests/integration/forms-public.test.ts` | 200 submits from one IP in a minute: first 20 accepted, rest get 429 with `Retry-After`; counter increments |
| SPEC-5-01-A2 | unit | `crm/tests/unit/forms-definition.test.ts` | schema refuses duplicate keys, two fields mapped to one target, logic referencing a later field, `defaultChecked: true`, a required consent block |
| SPEC-5-01-A3 | integration | `forms-publish.test.ts` | publishing a form with no phone or email mapping is refused; nothing is written |
| SPEC-5-01-A4 | integration | `forms-publish.test.ts` | a published version cannot be updated or deleted (trigger raises); an edit creates version N+1 and the live page still serves N until publish |
| SPEC-5-01-A5 | integration | `forms-public.test.ts` | honeypot filled returns the same success body as a real submit and creates no submission row |
| SPEC-5-01-A6 | integration | `forms-public.test.ts` | submit faster than `minFillSeconds` is dropped silently |
| SPEC-5-01-A7 | integration | `forms-public.test.ts` | module off returns 404 on view and submit; `FORMS_PUBLIC_ENABLED=false` returns 503 |
| SPEC-5-01-A8 | isolation | `isolation.test.ts` | ISO-5-01-forms, ISO-5-01-versions, ISO-5-01-public-fn |
| SPEC-5-01-A9 | unit | `forms-logic.test.ts` | hidden conditional fields are neither required nor accepted server side (a value posted for a hidden field is rejected) |
| SPEC-5-01-A10 | integration | `forms-embed.test.ts` | form page `frame-ancestors` equals the declared origins; empty list means `'none'` |
| SPEC-5-01-A11 | e2e (Playwright) | `crm/tests/e2e/forms-public.spec.ts` | 390 px and 1440 px render, keyboard-only completion, axe scan has no serious or critical issues |
| SPEC-5-01-A12 | integration | `forms-publish.test.ts` | label containing "social security" is refused at publish |

## 16. Acceptance

1. SPEC-5-01-A1: 200 submissions from one IP within a minute are throttled after the 20th (429, nothing stored for throttled ones).
2. SPEC-5-01-A2: a definition with a duplicate field key, a doubly mapped target, a forward logic reference, a pre-ticked consent block or a required consent block is rejected with a field-level error.
3. SPEC-5-01-A3: a form that maps neither phone nor email cannot be published.
4. SPEC-5-01-A4: a published version is immutable; editing creates a new version and the live page serves the old one until publish.
5. SPEC-5-01-A5: a filled honeypot looks like success to the sender and stores no submission.
6. SPEC-5-01-A6: a submit under the minimum fill time is dropped.
7. SPEC-5-01-A7: with the module off the pages return 404; with `FORMS_PUBLIC_ENABLED=false` they return 503.
8. SPEC-5-01-A8: tenant A cannot read or write tenant B forms or versions, and the public function never crosses tenants.
9. SPEC-5-01-A9: values posted for conditionally hidden fields are refused.
10. SPEC-5-01-A10: the embed origin list controls `frame-ancestors`.
11. SPEC-5-01-A11: the hosted form passes the keyboard and axe checks at 390 and 1440 px.
12. SPEC-5-01-A12: labels asking for card or social security numbers cannot be published.

## 17. Rollout and rollback

Migration order: 1160 (this spec) before 1161 (SPEC-5-02). Flag sequence: deploy with module `forms` off and `FORMS_PUBLIC_ENABLED=false`; enable the module on the Kynetic agency tenant (tenant zero); publish one test form; run flow conformance; then flip `FORMS_PUBLIC_ENABLED=true` in staging; production flip is Abdullah's explicit yes. Runbook: `docs/runbooks/deploy.md`. Rollback: set `FORMS_PUBLIC_ENABLED=false` (instant, no data change); for a code rollback the tables stay (additive). `DROP` only on a fresh database. Data lost on a full table drop: form definitions only (no leads, those live in contacts and submissions).

## 18. Open questions

- OQ-5-01: embed script yes or no (iframe only is the default). Not blocking.
- OQ-5-02: should the challenge ever be on by default? Recommendation: no. Not blocking.
- Blocking: DN-09 (counsel review of default consent wording) blocks the first live publish, not the build. See `OPEN-QUESTIONS.md`.
