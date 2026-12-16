# SPEC-5-02 Consent capture

```
Module: Consent capture             Spec id: SPEC-5-02
Phase: 5                            Status: draft
PRD ids: F-76, consent store         Known issues touched: KI-002, KI-037 (Terms gate)
Depends on: SPEC-5-01               Amends: crm/src/server/consent/record.ts inputs (additive), leads/payload.ts consent object (additive)
Approved by / date:
```

## 1. Purpose and non-goals

Every form that can lead to a text, call or email stores, for each consent given, the **exact wording the visitor saw, the server time, the visitor's IP, the page URL, and the form version**. Wording versions are immutable. This is the evidence a client needs if a carrier or a person disputes a message. The existing `consents` table already stores `captured_text`, `wording_version`, `ip`, `captured_at`; this spec adds the page URL, form version and wording id, plus the immutable wording registry that makes "exact text" provable.

Non-goals:
- It does not decide whether a message may be sent. That stays in `consent/can-contact.ts` and `outbound/gate.ts`.
- It does not migrate or reinterpret old consent rows.
- It does not provide legal wording. Default wording is a draft for counsel (DN-09, KI-002).
- It does not treat a tick on a form as consent for channels the wording did not name.
- No consent is ever inferred from the act of submitting.

## 2. Information flow

Rows touched: **A1** (consent row written while the lead is processed) and the consent store row group. Change: A1 step "consent row" now carries `page_url`, `form_version_id`, `wording_id`.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| 1 Author creates wording | `createConsentWording` | `consent_wordings` | none | module `forms`, role owner/admin | `consent_wording.created` |
| 2 Publish form pins wording ids | `publishForm` (SPEC-5-01) | `form_versions.consent_wording_ids` | none | must reference existing wordings | `form.published` |
| 3 Visitor ticks box, submits | submit route (SPEC-5-03) | `form_submissions.consent_snapshot` (copy) | none | | `form.submitted` |
| 4 Lead processing writes consent | `processLead` -> `recordConsent` | `consents` (one row per ticked channel) | none | | `consent.recorded` |

## 3. Data model

Migration: provisional `1161_consent_wordings_and_capture.sql`. Rollback: `ALTER TABLE consents DROP COLUMN page_url, form_version_id, wording_id; DROP TABLE consent_wordings;` (rows written by this module lose only those three extra columns; the text, time and IP stay in the original columns).

`consent_wordings` (append only)
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| tenant_id | uuid | no | | FK tenants, unique `(id, tenant_id)` |
| key | text | no | | e.g. `sms_marketing`, `sms_service`, `email_marketing`, `phone_call`; `^[a-z0-9_]{3,40}$` |
| version | int | no | | unique `(tenant_id, key, version)`, starts at 1 |
| channel | text | no | | check in ('phone_call','sms','email') matching `CONSENT_CHANNELS` |
| text | text | no | | the full sentence or paragraph shown; 20 to 1500 chars; plain text only |
| text_sha256 | text | no | | hex sha256 of `text` computed in the database by a trigger so it cannot disagree |
| required_elements | jsonb | no | | which compliance elements the text contains, checked at creation (below) |
| created_by | uuid | yes | | |
| created_at | timestamptz | no | now() | |

Constraints and triggers: `consent_wordings_no_update` trigger raises on UPDATE and DELETE; grants are INSERT and SELECT only. Version assigned by a function `next_wording_version(tenant, key)` under advisory lock so two authors cannot produce a duplicate.

Additive columns on `consents` (all nullable, so old rows are valid):
| Column | Type | Notes |
|---|---|---|
| page_url | text | URL of the page the form was on, max 2000, https or http, query string kept only for utm_ keys and a short allow list; fragment removed |
| form_version_id | uuid | composite FK `(tenant_id)`; `form_versions(id)` ON DELETE RESTRICT |
| wording_id | uuid | FK `consent_wordings(id)` ON DELETE RESTRICT |
| user_agent | text | first 300 chars of the visitor's user agent (evidence only) |

Existing columns used as is: `captured_text` (exact text, copied from the wording row, **never from the browser**), `captured_at` (server `now()` at the moment the submission was accepted, not a client clock), `ip` (`inet`, the address the request came from, after the trusted-proxy rule used by `clientIp`), `wording_version` (`<key>@v<version>`), `source` (`'form'`), `channel`, `kind='express_written'`.

Constraint added: `CHECK (source <> 'form' OR (captured_text IS NOT NULL AND wording_id IS NOT NULL AND ip IS NOT NULL AND form_version_id IS NOT NULL))`. Added `NOT VALID` first, validated after backfill (old form rows have no wording_id; the constraint applies to rows with `created_at` after the migration: `AND created_at < '<migration time>'` clause makes old rows exempt). Index: `(tenant_id, wording_id)` for "who consented under this text".

Backfill: none. Old `consents` rows stay as they are.

## 4. Tenant isolation and RLS

- `consent_wordings`: ENABLE and FORCE RLS. SELECT policy `tenant_id = app_tenant_id()` for `kynetic_app` and `kynetic_worker`. INSERT policy for `kynetic_app` with role `owner` or `admin`. No UPDATE or DELETE grant (REVOKE ALL then GRANT SELECT, INSERT).
- `consents`: existing policies unchanged; new columns inherit them. The runtime still has no UPDATE grant, which is the property this spec depends on.
- Public rendering reads wording text through `public_form_by_slug` (SPEC-5-01), which joins only the wording ids pinned in the published version.

Isolation tests: `ISO-5-02-wordings` client A cannot read or insert client B wordings; `ISO-5-02-consents-cols` client A cannot read B's consent rows including the new columns; `ISO-5-02-pin` a form version in tenant A cannot reference a wording id from tenant B (composite FK or trigger refuses).

## 5. API surface

| Route | Method | Auth | Input | Output | Errors | Limit | Idempotency |
|---|---|---|---|---|---|---|---|
| Server action `createConsentWording` | n/a | owner or admin | `{ key, channel, text }` | wording row | `VALIDATION_FAILED` (missing required element), `FORBIDDEN` | `apiUser` | by `(tenant, key, text_sha256)`: submitting the same text again returns the existing latest version instead of creating a new one |
| Server action `listConsentWordings` | n/a | any tenant user | `{ key? }` | rows | | | |
| `GET /api/service/consent-wordings` | GET | scope `consents:read` | | rows | | existing | |
| `GET /api/service/contacts/:id/consents` | GET | scope `consents:read` | | consent rows with wording text, ip, page url, form version | `NOT_FOUND` | existing | |
| Evidence export `GET /api/consent/:consentId/evidence.pdf` | GET | owner or admin; every call audited | | one-page PDF: contact id, channel, exact text, time (UTC and tenant tz), IP, page URL, form id and version, wording sha256 | `NOT_FOUND` | `exportImportTenant` | n/a |

New scope: `consents:read`. No write scope: consent rows are written only by the intake processor and staff manual entry (existing).

Required elements (checked by `createConsentWording` for channel `sms`, per 10DLC and CTIA guidance, final list for counsel): business name; what kinds of messages; "message frequency varies"; "message and data rates may apply"; "reply STOP to cancel and HELP for help"; link text to Privacy Policy and Terms; a statement that consent is not a condition of purchase. Email wording must name the sender and say how to unsubscribe. Phone wording must say calls may use automated technology. A wording that lacks an element is refused with the missing element named. The element checker is a keyword match, a convenience only: counsel approval is the real gate (open question OQ-5-03).

## 6. Events and jobs

- `consent_wording.created` payload `{ wordingId, key, version, channel, textSha256 }`, emitted in the same transaction.
- `consent.recorded` payload `{ consentId, contactId, channel, wordingId, formVersionId }` emitted by `recordConsent` in the processing transaction. Subscribers: audit log (idempotent by envelope id); Phase 4 trigger catalog may use it as a trigger (SPEC-4-01).
- Queue: none new. Consent rows are written inside the existing `webhook.process` job (SPEC-5-03). If the job exhausts retries the submission row stays `status='failed'` and the existing failed-webhooks list shows it (the lead and consent are not partially written because both happen in one transaction).

## 7. Outbound and consent

This module sends nothing. It is the **consent basis** for later sends: express written consent captured on a form, per channel. The gate reads the latest row per `(contact, channel)` through `can-contact`: a later `opt_out` or `dnc` row wins. A tick for `sms` does not grant `phone_call` or `email`. Marketing and service wording are separate keys so a service-only tick cannot authorize promotional texts (the gate's existing categories are not changed here; if the gate has no category concept, OQ-5-04 asks whether to add one before Phase 6). Gate checks that apply downstream: `no_consent`, `consent_revoked`, `opted_out`, `internal_dnc`, `quiet_hours`, `sms_not_approved`, `outbound_disabled`. Twilio A2P approval is not permission for cold texts (hard rule); this spec only covers inbound form leads.

## 8. Flags and kill switches

Module `forms` (SPEC-5-01) governs wording authoring and capture. No separate outbound flag. `CONSENT_WORDING_COUNSEL_APPROVED` env (default `false`) is a safety valve: while false, published forms show a banner in the builder "Wording not yet counsel approved" and the portal refuses to enable the form on a **non-demo, real client** tenant; staging and the Kynetic tenant ignore it. Flipped by Abdullah only after counsel answers (DN-09).

## 9. Provider contract

Not applicable because no provider is called. IP comes from the request via the existing `clientIp` helper (trusted proxy headers behind Caddy); the spec requires that helper's trusted-proxy rule be re-tested here (A9).

## 10. UI states

Screens: consent wording library (`/forms/consent`), consent block in the form editor, evidence panel on a contact.

| State | Behaviour and copy |
|---|---|
| Loading | skeleton rows |
| Empty | "No consent wording yet. Start from the default SMS wording." (button creates draft text for editing, not saved until the author saves) |
| Error | "Could not save wording. Nothing changed." |
| Partial | validation list naming each missing required element |
| Success | "Saved as version N. Existing forms keep their old wording until you republish." |
| No permission | read-only table; create button hidden |
| Module off | not rendered |
| Flag off (`CONSENT_WORDING_COUNSEL_APPROVED=false`, real tenant) | yellow banner, publish disabled with reason |
| Phone width | list becomes cards; text shown in full, never truncated |
| Visitor view | each consent block is a labelled checkbox, unticked, with the full wording visible beside it (not behind a link), the Privacy and Terms links in the sentence, text size 16 px minimum, contrast AA |

Contact evidence panel: shows channel, status (granted, revoked), exact text, timestamp with timezone, IP, page URL, form name and version, with a "Download evidence" button.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Hand repair |
|---|---|---|---|---|---|
| Wording edited after submissions exist | cannot happen: edit creates version N+1; old forms keep pinning the old id | `consent_wording.created` | none | none | republish forms |
| Visitor tampers with posted wording text | browser text is ignored; server copies text from the pinned wording | `form.consent_text_ignored` if a posted text differs | none | metrics only | none |
| Ticked channel not in pinned wording ids | submission refused 400 | `form.consent_channel_invalid` | none | none | none |
| Provider down | not applicable | | | | |
| Duplicate delivery | webhook dedupe stops a second consent row; unique `(tenant, contact, channel, wording_id, form_submission_id)` backstop | duplicate noted | none | none | none |
| Worker crash mid job | transaction rolls back lead and consent together; job retries | `webhook.process` failure | pg-boss policy | failed-webhooks list | replay from admin |
| Tenant over cap | not applicable | | | | |
| Tenant suspended | submission refused before any write | | | | |
| Bad input (IP missing) | processing refuses consent row (`ip` required by constraint), lead is created without consent and marked `consent_error` in `form_submissions` | `consent.capture_failed` | none | alert if more than 3 per hour | investigate proxy header config |
| IPv6 or proxy chain | IP stored as `inet`; the first untrusted hop per `clientIp` | | | | |
| Clock or timezone | `captured_at` is server UTC; evidence PDF prints UTC and tenant tz; quiet-hours logic unchanged | | | | |

## 12. Security and privacy

Data classes: consent text (not sensitive), IP address, user agent, page URL (personal data in the evidence sense), linked to a contact. Retention: consent rows are kept for the life of the tenant plus **5 years after the contact's last message** (the safe reading of TCPA limitation periods; counsel to confirm, OQ-5-05); the retention purge from `retention/` skips consent rows and `consent_wordings`. Delete-on-request: a person's request removes name and contact details from `contacts` but keeps a minimal evidence row (hashed phone or email, channel, wording id, time) because deleting proof of consent or opt-out is itself a risk; this needs counsel's view (OQ-5-05). No secrets. Never log: the full consent text in application logs (store it only in the table), phone numbers or emails in the clear. Evidence export is audited with actor, contact and time.

## 13. Compliance

- TCPA (47 CFR 64.1200) express written consent: clear and conspicuous disclosure, not a condition of purchase, signature satisfied by E-SIGN style electronic acceptance (a ticked box plus the stored evidence).
- CTIA and 10DLC campaign rules: sample opt-in flow and opt-in wording must match what carriers reviewed for the client's campaign. Since DN-04 chose one subaccount and campaign per client, each client's wording must be consistent with its campaign registration (OQ-5-06).
- State mini-TCPA laws and quiet hours: enforced downstream by `can-contact` and `quiet-hours`.
- CAN-SPAM: email consent here is not required by the law but is kept as a permission record; unsubscribe is Phase 6.
- Counsel needed: default wording, retention, delete-on-request (KI-002, DN-09).

## 14. Observability

Counters: `consent_recorded`, `consent_capture_failed`, `consent_text_mismatch_ignored`. Log events in section 11. Alert: `consent.capture_failed` over 3 per hour; `consent.forms_without_wording` check (a published form that offers a text follow-up but pins no wording). Admin screen: contact evidence panel and a per-form "consent rate" figure (ticked / submissions) for the client.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-5-02-A1 | integration | `crm/tests/integration/forms-consent.test.ts` | submission with no consent box ticked creates a lead and **zero** consent rows; `canContact(sms)` returns `no_consent` |
| SPEC-5-02-A2 | integration | same | submission with the SMS box ticked creates one `consents` row with `captured_text` equal byte for byte to the pinned wording, `wording_version`, `wording_id`, `form_version_id`, `page_url`, `ip` and a `captured_at` within 5 seconds of the server clock |
| SPEC-5-02-A3 | integration | same | the text posted by the browser is ignored: posting altered wording stores the pinned wording |
| SPEC-5-02-A4 | integration | `consent-wordings.test.ts` | UPDATE and DELETE on `consent_wordings` fail for every role; creating new text makes version N+1 and old forms still show N |
| SPEC-5-02-A5 | integration | `consent-wordings.test.ts` | same text again returns existing version (no duplicate row) |
| SPEC-5-02-A6 | unit | `consent-elements.test.ts` | SMS wording missing STOP, rates or business name is refused with the element named |
| SPEC-5-02-A7 | integration | `forms-consent.test.ts` | a tick for `sms` does not create an `email` or `phone_call` row |
| SPEC-5-02-A8 | integration | `forms-consent.test.ts` | a later `opt_out` row beats the form grant in `canContact` |
| SPEC-5-02-A9 | unit | `client-ip.test.ts` | forwarded header handling: spoofed `X-Forwarded-For` from an untrusted peer is ignored; IPv6 stored |
| SPEC-5-02-A10 | integration | `forms-consent.test.ts` | `CHECK` refuses a new `source='form'` row missing wording id, IP, text or form version |
| SPEC-5-02-A11 | isolation | `isolation.test.ts` | ISO-5-02-wordings, ISO-5-02-consents-cols, ISO-5-02-pin |
| SPEC-5-02-A12 | integration | `consent-evidence.test.ts` | evidence PDF contains the exact text, time, IP, page URL, form version; export is audited |
| SPEC-5-02-A13 | e2e | `forms-public.spec.ts` | consent checkboxes render unticked with full wording visible on 390 px and 1440 px |

## 16. Acceptance

1. SPEC-5-02-A1: a form submitted with the consent box unticked creates a lead with no text consent.
2. SPEC-5-02-A2: a ticked box stores the exact wording text, server time, IP, page URL and form version in the consent row.
3. SPEC-5-02-A3: wording text sent by the browser is never trusted or stored.
4. SPEC-5-02-A4: wording versions cannot be changed or deleted; edits create a new version and old forms keep the old one.
5. SPEC-5-02-A5: re-saving identical wording creates no new version.
6. SPEC-5-02-A6: SMS wording missing a required element cannot be saved.
7. SPEC-5-02-A7: consent applies only to the channel ticked.
8. SPEC-5-02-A8: a later opt-out outranks the form's consent.
9. SPEC-5-02-A9: a spoofed forwarded header cannot set the stored IP.
10. SPEC-5-02-A10: the database refuses a new form-sourced consent row with missing evidence.
11. SPEC-5-02-A11: no tenant can read or write another tenant's wordings or consent evidence.
12. SPEC-5-02-A12: the evidence export shows what the visitor saw and is audited.
13. SPEC-5-02-A13: consent checkboxes are unticked and the full wording is visible on phone and desktop.

## 17. Rollout and rollback

Order: 1160 forms core, then 1161 (this). Flags: ship with module `forms` off. Seed default wordings (draft text, `CONSENT_WORDING_COUNSEL_APPROVED=false`) on the Kynetic tenant only. Real client forms wait for counsel. Runbook `docs/runbooks/deploy.md`. Rollback: the additive columns can stay unused; dropping them (SQL in section 3) loses page URL, form version, wording id and user agent for rows created since, but not text, time or IP. Wording rows are evidence: do not drop the table once any `consents.wording_id` references it.

## 18. Open questions

- OQ-5-03 (blocking first real client publish): counsel review of default SMS, email and phone wording (DN-09, KI-002).
- OQ-5-04: does `outbound/gate.ts` distinguish marketing and service messages? If not, add a category before Phase 6 broadcasts.
- OQ-5-05: retention length and delete-on-request treatment of consent evidence (counsel).
- OQ-5-06: per-client campaign wording alignment with Twilio A2P registration (DN-04).
