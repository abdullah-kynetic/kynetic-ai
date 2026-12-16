# SPEC-2-03: Confirmations and reminders

```
Module: Confirmations and reminders   Spec id: SPEC-2-03
Phase: 2                              Status: draft
PRD ids: booking, messaging           Known issues touched: none
Depends on: SPEC-2-01, Phase 1 messaging   Amends: INFORMATION-FLOW-MAP D5, D6
Approved by / date: (not approved)
```

## 1. Purpose and non-goals
When an appointment is booked, the customer gets a confirmation; before it, reminders at the offsets the client configures; every message carries a signed link to reschedule or cancel without logging in. A reminder never goes out for an appointment that is cancelled, moved, or completed.

Non-goals: no marketing content in these messages, no two-way text conversation handling (Phase 1 inbox owns replies), no calling reminders, no per-customer language preference, no WhatsApp.

## 2. Information flow
Changes **D5** (OFF, STUB, SMS-only today) and **D6** (customer-facing link missing today).

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Booked event creates a schedule | subscriber `appointment-reminders-plan` | `appointment_reminders` | none | module `booking`, `BOOKING_REMINDERS_ENABLED` | none |
| Due reminder runs | worker queue `appointment.remind` | `appointment_reminders`, `messages` | SMS and email adapters | `outbound/gate.ts` | `appointment.reminder_sent` |
| Customer opens manage link | public route | `booking_links` | none | rate limit | none |
| Customer confirms cancel or move | public route → `updateAppointment` | `appointments`, `booking_links` | none | token valid | `appointment.updated` or `.cancelled` |

## 3. Data model
Migration 1142 `booking_reminders_links`.

**booking_reminder_settings** `tenant_id pk`, `confirmation_enabled bool default true`, `offsets_minutes int[] not null default '{1440,120}' check cardinality <= 4 and every value between 15 and 20160`, `channel_preference text default 'sms_then_email' check in ('sms_then_email','email_only','sms_only')`, `templates jsonb default '{}'` (per kind: `confirmation`, `reminder`, `cancelled`, `rescheduled`; max 600 chars each; variables whitelist `{first_name} {business} {service} {when} {link}`), `updated_at`. Defaults of offsets are OQ-8.

**appointment_reminders** `id`, `tenant_id`, `appointment_id` (composite fk), `kind text check in ('confirmation','reminder','cancelled','rescheduled','no_show_rebook')`, `due_at timestamptz not null`, `status text default 'pending' check in ('pending','sent','skipped','failed','cancelled')`, `skip_reason text null`, `channel text null check in ('sms','email')`, `message_id uuid null`, `attempts int default 0`, `sent_at`, timestamps. Unique `(appointment_id, kind, due_at)` (idempotency). Index `(tenant_id, status, due_at)`.

**booking_links** `id`, `tenant_id`, `appointment_id`, `token_hash text not null` (sha-256 of a 32-byte random token, base64url; raw token only ever in the message), `expires_at timestamptz not null`, `last_used_at null`, `use_count int default 0`, `revoked_at null`, `created_at`. Unique `token_hash`. Expiry is the appointment start (links stop working once the visit time passes); rescheduling issues a new link and revokes the old.

Rollback: drop three tables. Data lost: schedule rows for future reminders (they would be re-planned by a re-run planner).

## 4. Tenant isolation and RLS
`booking_reminder_settings`, `appointment_reminders`, `booking_links`: tenant policy as in INDEX 2. The public manage routes use `public_manage_link(token)` (definer) which looks up `token_hash`, returns the appointment's public view (service name, time, business name, status) and nothing about other appointments. Writes from a valid token go through `public_apply_link_action(token, action, payload)` which then calls the same `updateAppointment` rules. Tests SPEC-2-03-I1..I3 per table; I4: a token for tenant A's appointment cannot be used with a tenant B host.

## 5. API surface
| Route | Method | Auth | Input | Output | Errors | Limit | Idempotency |
|---|---|---|---|---|---|---|---|
| `/b/[token]` | GET | token | none | manage page (does not change anything) | 404 for invalid, expired or revoked (one body) | 30 per minute per IP | read |
| `/b/[token]/cancel` | POST | token plus origin check | `reason?` | confirmation page | 404, 409 already cancelled (returns success view) | 10 per hour per token | already-cancelled is a success |
| `/b/[token]/reschedule` | POST | token | new slot start | confirmation page | 409 `slot_taken`, 422 outside notice | 10 per hour per token | same new start twice is a no-op |
| Settings | server action | staff owner/admin/manager | zod | row | 422 | | |

GET never mutates, so mail scanners that open links do not cancel appointments. Cancellation and reschedule respect a per-service cutoff (`min_notice_minutes` of 2-01 reused as `change_cutoff_minutes`, default 0, OQ-8). No service scope, no MCP tool; existing MCP `cancel_appointment` and `reschedule_appointment` keep working and also revoke and reissue links.

## 6. Events and jobs
Subscribers (idempotency key in brackets, a duplicate does nothing): `appointment.booked` → plan rows [`plan:<id>`]; `appointment.updated` → cancel old pending rows, plan new, send `rescheduled` [`plan:<id>:<startsAt>`]; `appointment.cancelled` → cancel pending rows, send `cancelled` once [`cancel:<id>`]. Queue `appointment.remind` payload `{tenantId, reminderId}` (ids only), pg-boss retry 5 attempts with backoff 1, 5, 15, 60, 240 minutes; a sweep cron `*/5 * * * *` enqueues rows with `status='pending' and due_at <= now()` and no live job, the same pattern as the existing `sweepQueuedReviewRequests`. On exhausted retries the row becomes `failed`, a staff notification "Reminder could not be sent to {first name}" is created, and the appointment page shows it. Emits `appointment.reminder_sent` (payload ids and channel).

**Handler rule (the key behavior):** the handler re-reads the live appointment and the reminder row inside one transaction before sending. Skip with reason if appointment is not `scheduled`, start moved so `due_at` no longer matches the plan, `due_at` is in the past by more than 30 minutes (do not send stale reminders), or the contact opted out. Same pattern as `task.due` [code].

## 7. Outbound and consent
Every send goes through `outbound/gate.ts`. Text: needs stored SMS consent (2-02 consent row) and passes DNC, quiet hours (8am to 9pm local plus state rules) and kill switches; a confirmation sent right after booking at 9:30 pm is **held** until the next window, not dropped, except the immediate confirmation which is only text if inside the window (otherwise email now, text held is not sent for confirmations; OQ-8). Email: transactional template from the system sending address (DN-05: system and marketing are separate). Consent basis: customer-supplied contact for this appointment plus ticked SMS box. Text failure falls back to email once if channel preference allows and an email exists. Opt-out words (STOP) handled by Phase 1 and cancel all pending reminders for that contact's texts.

## 8. Flags and kill switches
`BOOKING_REMINDERS_ENABLED` (env, default false), module `booking`, `OUTBOUND_ENABLED` (existing). With the first false the planner still writes rows with `status='skipped', skip_reason='flag_off'` so the schedule is visible. Turned on by Kynetic staff after a named yes per tenant. Kill switch test: SPEC-2-03-A8.

## 9. Provider contract
Uses existing `SmsProvider` and `EmailProvider` interfaces (`adapters/sms/types.ts`, `adapters/email`). Stub behavior: records a message row with status `stubbed`. Real: provider timeouts 10 s; mapping: permanent errors (invalid number, suppressed email) → row `failed` with no retry and fallback to the other channel; transient → retry. Webhook signature checks and delivery receipts belong to Phase 1; this spec only reads the final status.

## 10. UI states
Manage page (`/b/[token]`): shows business name and logo, service, local time with zone, address if the service has one, two buttons "Reschedule" and "Cancel appointment".

| State | Copy |
|---|---|
| Loading | spinner under 300 ms, else skeleton |
| Empty | not applicable |
| Error | "We could not complete that. Your appointment was not changed." |
| Partial | reschedule list failed: "We couldn't load times. Try again or call {phone}." |
| Success cancel | "Your appointment is cancelled. {Business} has been told." |
| Success move | "You're now booked for {when}." |
| Invalid, expired, revoked | "This link no longer works. Call {phone} to change your appointment." |
| Past appointment | "This appointment has passed." |
| Module or flag off | same as invalid |
| Phone width | single column, large buttons |

Staff UI: appointment drawer lists the reminder schedule with status and skip reasons (built in 2-04). Settings screen for offsets and templates with live preview in stub mode.

## 11. Failure modes
| What fails | User sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Provider down | nothing (customer), staff sees "failed" | `reminder.failed` | backoff, fallback channel | notification after exhaustion | staff calls customer |
| Duplicate webhook or event | nothing | `reminder.dup` | none | none | none |
| Worker crash mid-job | none | job log | row stays `pending`, sweep re-enqueues | `monitor.check` if pending older than 15 min | none |
| Reminder for cancelled appointment | nothing sent | `skip_reason=not_scheduled` | none | none | none |
| Tenant over spend cap | held | gate reason | next window | owner notified (existing cap behavior) | raise cap |
| Tenant suspended | none sent | gate reason | none | none | resume |
| Bad input in template | save refused | none | none | none | fix template |
| DST: reminder 24 h before across a clock change | sent exactly 24 h earlier in absolute time, local clock shows 23 or 25 h | none | n/a | none | documented |

## 12. Security and privacy
Data: reminder rows reference messages; message bodies hold first name and time (PII). Retention follows the message log policy. Token: 256-bit random, stored hashed, constant-time compare, never logged, shown only in the outgoing message; URL path token, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`. Links do not reveal other customers' data. Secrets: none new.

## 13. Compliance
TCPA (consent, STOP handling, quiet hours), CAN-SPAM transactional category (no marketing in these emails; footer with business identity), 10DLC campaign must list appointment reminders as a use case (Phase 1 registration). Enforcement point: the gate. Counsel items under KI-002: whether a consent checkbox on a booking page is enough for reminder texts, and reminder wording rules.

## 14. Observability
Metrics: reminders planned, sent, skipped by reason, failed; confirmation latency (booked to sent). Alert: failure rate above 10% in an hour; pending older than 15 minutes. Screen: Integrations health plus appointment drawer.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-2-03-A1 | flow | `tests/integration/booking-reminders.test.ts` | reminder for a cancelled appointment sends nothing, row skipped `not_scheduled` |
| SPEC-2-03-A2 | flow | same | rescheduling replaces pending rows; old time sends nothing |
| SPEC-2-03-A3 | integration | same | duplicate `appointment.booked` event plans once |
| SPEC-2-03-A4 | integration | same | stale reminder (due more than 30 min ago) is skipped |
| SPEC-2-03-A5 | integration | same | text without consent is refused by the gate; email sent instead per preference |
| SPEC-2-03-A6 | integration | `tests/integration/booking-links.test.ts` | GET `/b/<token>` changes nothing; POST cancels; second POST is a success view |
| SPEC-2-03-A7 | integration | same | expired, revoked and unknown tokens return the same 404 body |
| SPEC-2-03-A8 | integration | booking-reminders | `BOOKING_REMINDERS_ENABLED=false` writes only skipped rows and calls no adapter |
| SPEC-2-03-A9 | unit | `tests/unit/reminder-plan.test.ts` | offsets across DST produce correct absolute times (frozen clock) |
| SPEC-2-03-A10 | integration | booking-reminders | provider permanent failure falls back to email once |
| SPEC-2-03-A11 | integration | `tests/integration/outbound-bypass.test.ts` | grep check: no send call in this module outside the gate |
| SPEC-2-03-I1..I4 | isolation | section 4 | |

## 16. Acceptance
1. A reminder for a cancelled appointment sends nothing (A1).
2. A moved appointment has exactly one live schedule (A2, A3).
3. No text goes out without consent, quiet hours or the kill switches passing (A5, A8).
4. Opening a manage link never changes an appointment; only the confirmed POST does (A6).
5. Tokens expire, can be revoked and never reveal other data (A7, I4).
6. A provider failure falls back once and then tells staff (A10, notification test).
7. No send bypasses the gate (A11).

## 17. Rollout and rollback
Migration 1142 (shared with 2-02), code, flags off. Staging first with stub providers. Turning real sends on is a separate named yes plus counsel (KI-002). Rollback: flag off stops everything; code; migration down. Data lost: pending schedules and link rows (customers lose old links, which then show the "no longer works" page).

## 18. Open questions
OQ-7 (consent wording), OQ-8 (default offsets, change cutoff, confirmation at night). See `OPEN-QUESTIONS.md`.
