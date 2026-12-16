# SPEC-1-03: A2P 10DLC registration per tenant

```
Module: A2P 10DLC registration            Spec id: SPEC-1-03
Phase: 1                                  Status: draft
PRD ids: F-74                             Known issues touched: KI-002
Depends on: SPEC-1-01, SPEC-1-02, DN-09   Amends: docs/SECURITY.md 3.7
Approved by / date:
```

## 1. Purpose and non-goals
Register each client's business as its own brand and campaign with the carriers through Twilio, track the result as a state machine, and show rejection reasons in the admin build checklist. The client portal never says texting is live before approval. Non-goals: toll-free verification, short codes, marketing-vs-conversational policy decisions (counsel, DN-09), cold SMS (Twilio A2P approval is not permission for cold SMS, `CLAUDE.md`).

## 2. Information flow
Flow C5. Today `phone_numbers.a2p_status` is a free text column, default `'not_registered'`, with no CHECK [code schema `baseline.ts`], the gate requires the literal `'approved'` [code `gate.ts`, `sms.ts`], and the adapter declares a different vocabulary `'none'|'pending'|'approved'|'rejected'` through the optional `getA2pStatus` that the Twilio class does not implement [code `adapters/sms/types.ts`, `twilio.ts`]. Nothing sets the status in code today [K]. This spec makes `a2p_registrations` the source of truth and derives `phone_numbers.a2p_status` from it.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Collect business details | staff / client intake | `a2p_registrations` | none | module `messaging_core` | none |
| Submit profile, brand, campaign | job | `a2p_registrations` | Twilio Trust Hub, Brand, Campaign (Messaging Service) [K] | `A2P_SUBMIT_ENABLED` | `messaging.a2p_submitted` |
| Poll or webhook status | job / signed webhook | `a2p_registrations`, `phone_numbers.a2p_status` | Twilio | | `messaging.a2p_status_changed` |
| Approval | job | same | | | `messaging.a2p_approved` |

## 3. Data model
Migration `1112_a2p_registrations.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b).
`a2p_registrations`: `id uuid PK`; `tenant_id uuid NOT NULL` FK; `subaccount_id uuid NOT NULL` FK; `status text NOT NULL DEFAULT 'not_started'` CHECK in (not_started, submitted, pending, approved, rejected, suspended); `business_legal_name text`, `ein_last4 text` (full EIN is stored only as a secret in `tenant_secrets` name `ein`, never here), `business_address jsonb`, `website text`, `contact_name text`, `contact_email text`, `use_case text`, `sample_messages jsonb`, `opt_in_description text`, `opt_in_proof_url text`; `profile_sid`, `brand_sid`, `campaign_sid`, `messaging_service_sid` text NULL; `rejection_code text`, `rejection_reason text`, `submitted_at`, `decided_at`, `created_at`, `updated_at`; `attempt int NOT NULL DEFAULT 1`. UNIQUE partial `(tenant_id) WHERE status NOT IN ('rejected','suspended')` so one live registration per tenant; a resubmission inserts a new row with `attempt+1` and keeps the old one.
`phone_numbers.a2p_status` gets a CHECK (not_registered, submitted, pending, approved, rejected, suspended) after the backfill. Backfill step: on staging run `SELECT DISTINCT a2p_status FROM phone_numbers` first, map unknown values to `not_registered` and write the result in this spec [K]. Status mapping from registration to number: `not_started -> not_registered`, others identical. Rollback: drop table, drop CHECK.
Trigger-free: the job that changes a registration status updates the number status in the same transaction.

## 4. Tenant isolation and RLS
Forced tenant RLS. App role: SELECT own, no INSERT of `*_sid` or status (the worker owns status). Client role sees a view `a2p_status_for_tenant` with status and a plain-language reason only. EIN secret in `tenant_secrets`. Test per table in `isolation.test.ts`.

## 5. API surface
Staff actions: `saveA2pDetails`, `submitA2p`, `resubmitA2p`. Client intake form (`/dashboard/settings/business` exists [code `dashboard/settings/business/business-form.tsx`]) may collect business details; submission stays staff-only. Webhook `POST /api/hooks/twilio/a2p` signed (SPEC-1-04 signature rule), stored through `ingestWebhook` with `externalId = <sid>:<status>`; polling job as fallback every 30 minutes while `pending`. Rate limit: one submit per tenant per hour.

## 6. Events and jobs
Queue `messaging.a2p` (`retrying`). Payload `{tenantId, registrationId}`. Exhausted: status stays, `last_error` set, staff notified. Duplicate status events are idempotent (same status is a no-op).

## 7. Outbound and consent
No contact message. This is the precondition the gate already enforces: `sms_not_approved` [code `gate.ts`]. Opt-in description and sample messages are part of the submission and must match the real consent capture (SPEC-1-06 and the Autonomy settings); counsel reviews wording (DN-09).

## 8. Flags and kill switches
`A2P_SUBMIT_ENABLED` default false (real submissions cost money and are hard to withdraw). Module `messaging_core`. In stub mode the fake provider walks `submitted -> pending -> approved` on a timer for tests and `rejected` for a magic business name.

## 9. Provider contract
`SmsAccountProvider` gains `createCustomerProfile`, `createBrand`, `createCampaign`, `getRegistrationStatus`, `fetchRejection`. [K] Twilio product names, required fields, fees, vetting times, and whether sole-proprietor registration applies must be read from current Twilio documentation first. Timeouts 15 s. Errors via `ProviderError`; rejection codes from Twilio are mapped to plain reasons in a table inside the code and shown to staff.

## 10. UI states
Admin build checklist "Texting registration": not started (form), submitted/pending ("Waiting on carriers, usually days", no promise of time [K]), approved (green, plus text), rejected (reason, "Fix and resubmit"), suspended (red). Loading skeleton; error from provider; no permission; module/flag off. Client portal: banner "Texting is not live yet" until approved, never wording that implies it is on. Phone width stacked, WCAG 2.2 AA.

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Twilio down | pending stays | run error | yes | staff | retry |
| Duplicate webhook | nothing | duplicate step | n/a | | |
| Crash mid-submit | status `submitted` with missing sids | run step | repair job resumes by stored sids | monitor | resubmit step |
| Rejected | reason on checklist | | no | staff notice | edit and resubmit |
| Tenant suspended | status shown, submission blocked | | | | |
| Bad input (missing EIN) | form errors | | | | |
| Clock | n/a | | | | |

## 12. Security and privacy
Data: business identity, contact person's name and email, EIN (secret). Retention: rows kept for the life of the tenant plus 4 years [K: carrier record-keeping, counsel]. Deletion on offboard export. EIN never logged or put in run payloads (redact key list).

## 13. Compliance
CTIA and carrier 10DLC rules, TCPA consent evidence (the opt-in proof). Enforcement point: gate `sms_not_approved`. Counsel list: opt-in wording, use-case classification, healthcare and lending exclusions (no HIPAA work, `CLAUDE.md`), KI-002.

## 14. Observability
Run kind `messaging.a2p` with a step per Twilio call. `monitor.check` rules: pending over 14 days, rejected without action over 3 days. Admin operations shows registrations by status.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-1-03-A1 | integration | `tests/integration/messaging-a2p.test.ts` | a rejected registration stores its reason, the number stays not approved and the gate denies `sms_not_approved` |
| SPEC-1-03-A2 | integration | same | approval sets the number to `approved` and a send passes the gate (stub) |
| SPEC-1-03-A3 | integration | same | duplicate status event changes nothing and emits no second event |
| SPEC-1-03-A4 | isolation | `isolation.test.ts` | tenant A cannot read B's registration |
| SPEC-1-03-A5 | unit | `tests/unit/a2p-mapping.test.ts` | every Twilio rejection code maps to a non-empty plain reason |
| SPEC-1-03-A6 | integration | same | the client view never returns the word "live" before approval |
| SPEC-1-03-A7 | integration | same | the EIN is absent from every non-secret table |

## 16. Acceptance
- SPEC-1-03-A1 A rejected campaign shows its reason on the admin checklist and blocks sending from that tenant.
- SPEC-1-03-A2 An approved registration lets a send pass the gate in stub mode.
- SPEC-1-03-A3 A duplicate status notification creates no second event or row.
- SPEC-1-03-A4 Tenant A cannot read tenant B's registration.
- SPEC-1-03-A5 Every known rejection code has a plain-language reason.
- SPEC-1-03-A6 The client-facing status never claims texting is live before approval.
- SPEC-1-03-A7 The full EIN is not in any table except `tenant_secrets`.

## 17. Rollout and rollback
Order: 1110, 1111, 1112; backfill check on staging; flag off; one real submission only for one test client under a named yes (Phase 1 exit gate). Rollback: flag off; the CHECK and table can be dropped; submitted registrations remain at Twilio and must be withdrawn by hand.

## 18. Open questions
OQ-1-03-1 Standard brand vs sole proprietor for very small clients [K]. OQ-1-03-2 Who signs the carrier authorization for a client (client or Kynetic)? Needs counsel (DN-09). Both block the real submission, not the build.
