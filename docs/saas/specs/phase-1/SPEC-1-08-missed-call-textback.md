# SPEC-1-08: Missed-call text-back

```
Module: Missed-call text-back             Spec id: SPEC-1-08
Phase: 1                                  Status: draft
PRD ids: F-81                             Known issues touched: KI-002
Depends on: SPEC-1-03, SPEC-1-06, SPEC-1-09, DN-09   Amends: INFORMATION-FLOW-MAP.md row C6
Approved by / date:
```

## 1. Purpose and non-goals
When an inbound call is missed or abandoned, send one configured text to the caller, once per caller per window, inside the gate. Non-goals: AI conversation after the text (Phase 4, SPEC-1-AUTO), voicemail transcription, outbound calling.

## 2. Information flow
Row C6 says "none as a packaged flow". The code has a first version: `registerMissedCallTextbackSubscriber` in `automations/missed-call-textback.ts` subscribes to `call.completed` (emitted by `calls/process.ts` when a call is first stored) and acts only when `direction='inbound'` and `outcome` is `no_answer` or `voicemail`. It loads `calls.contact_id`, returns silently when there is none, and calls `sendSms` with module and purpose `missed_call_textback`, idempotency key `missed-call-textback:<callId>`, and a hard-coded body. The template key `missed_call_textback` also exists in `automations/service.ts` (per-tenant toggle). Gaps found against the Phase 1 brief:
1. Dedup is per call, not per caller per window, so a second missed call five minutes later sends a second text. `idempotencyKey` is passed to Twilio but not enforced locally [code `messaging/sms.ts` inserts a `messages` row before the provider call with no check].
2. No delay setting; no configurable text; no business-hours rule.
3. An unknown caller (`contact_id` null) gets nothing.
4. A text blocked by quiet hours is dropped: `sendSms` returns `blocked` with `retryAt` and the subscriber ignores it [code].
5. The caller has no stored SMS consent, so the gate returns `no_consent` and the text never sends unless the caller was a consenting contact (`consent/can-contact.ts`). This is the central legal question (OQ-1-08-1).

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Call stored | calls processor | `calls` | voice provider | none | `call.completed` |
| Decide | subscriber `missed-call-textback` | `missed_call_textbacks` | none | module `missed_call_textback` | none |
| Send (after delay) | job `messaging.missed_call` | `messages` | Twilio | gate | `message.status_changed` |

## 3. Data model
Migration `1116_missed_call_textback.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b).
`missed_call_textbacks`: `id`, `tenant_id`, `call_id uuid NOT NULL`, `caller_e164 text NOT NULL`, `contact_id uuid NULL`, `window_start timestamptz NOT NULL`, `status text NOT NULL` CHECK in (scheduled, sent, blocked, skipped, failed), `skip_reason text NULL`, `message_id uuid NULL`, `scheduled_for timestamptz NOT NULL`, `created_at`. UNIQUE `(tenant_id, caller_e164, window_start)` where `window_start = floor(call time to window)`; a second call in the same window inserts nothing (ON CONFLICT DO NOTHING). UNIQUE `(tenant_id, call_id)`.
`tenant_messaging_settings` gains: `missed_call_enabled bool DEFAULT false`, `missed_call_body text NULL`, `missed_call_delay_seconds int DEFAULT 60 CHECK 0..900`, `missed_call_window_minutes int DEFAULT 240 CHECK 15..1440`, `missed_call_hours_only bool DEFAULT false` [meaning: only text when the shop is closed or whenever; uses opening hours `get_opening_hours` [K table]]. Rollback: drop table and columns.

## 4. Tenant isolation and RLS
Standard forced RLS. Subscriber uses `{tenantId, role:'system'}` from the event envelope [code]. The caller number is only ever compared inside the tenant. Test A5.

## 5. API surface
Settings screen action `saveMissedCallSettings` (permission `messaging.settings`). Body must include the business name token `{business}` and may contain `{callback_number}`; max 320 chars; no links v1; contains no promises of price or time [project rule: no invented offers]. Default text: "Sorry we missed your call to {business}. Reply here and our team will get back to you. Reply STOP to opt out." MCP: `list_automations` and `set_automation` exist [tool list]; settings changes through them are staff-only.

## 6. Events and jobs
Subscriber `missed-call-textback` v2 (replaces the current id; keep the old id disabled to avoid double handling): idempotent on `(tenant, call)`. Queue `messaging.missed_call` with `startAfter = scheduled_for`; payload `{tenantId, rowId}`. Handler re-reads settings, re-checks the opt-out state and the gate at send time (consent can change during the delay), and respects quiet hours by rescheduling to `retryAt` (SPEC-1-09 held send) only if `retryAt` is within the same window, else marks `skipped:quiet_hours`. Exhausted retries: status `failed`, run failed, staff notified.

## 7. Outbound and consent
Passes `sendSms -> checkOutbound` with module `missed_call_textback`, purpose `missed_call_textback`. Checks that apply: kill switch, global pause, tenant status, module, Alex pause, approved number, consent, DNC, quiet hours. Consent basis is undecided (OQ-1-08-1). Until counsel answers, the behaviour is the existing one: send only to a contact with stored SMS consent. An unknown caller creates a `skipped:no_contact` row and an in-app notice "Missed call from <masked number>"; no contact is created automatically.

## 8. Flags and kill switches
`missed_call_enabled` per tenant (default off), module `missed_call_textback` (default off), `OUTBOUND_ENABLED=false` default. The tenant can turn it off at any time; STOP from the caller stops all future texts.

## 9. Provider contract
Uses `SmsProvider.send` only. Stub covers the full flow.

## 10. UI states
Settings > Messaging > Missed calls: toggle, delay, window, text editor with preview (tokens filled with sample), hours-only toggle. Log table "Missed-call texts" with status and reason. States: loading, empty ("No missed calls yet"), error, success, no permission, module off ("Not in your plan"), flag off ("Sending is switched off"), phone width. Copy for `skipped` reasons: "No consent on file", "Outside texting hours", "Already texted this caller".

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Voice webhook duplicate | one row | unique conflict | n/a | | |
| Second missed call in window | "Already texted" skipped row | | | | |
| Worker crash after message insert | stays `queued`; reconcile | | yes | | |
| Provider down | `failed` after retries | run error | 6 | staff | resend from log |
| Tenant over cap | `blocked: spend_cap` | gate | no | notice | raise cap |
| Tenant suspended | `blocked` | | | | |
| Quiet hours | held to next open if same window else skipped | | | | |
| Caller is DNC or opted out | `blocked` | | no | | none |

## 12. Security and privacy
Stores caller number (PII) in `missed_call_textbacks`; retention same as calls. Body template is tenant text, no PII. Logs: ids only.

## 13. Compliance
TCPA: an automated text to someone who called, without prior written consent, is the contested point (counsel, DN-09, KI-002). Also quiet hours (SPEC-1-09) and opt-out (SPEC-1-06). Enforcement: gate. No Florida or Oklahoma owners in outbound [CLAUDE.md]; applies to Kynetic prospecting, a client's own callers are a counsel question.

## 14. Observability
Run kind `messaging.missed_call` with steps decide, wait, gate, send. Metrics: missed calls, texts sent, reply rate within 24 hours. Admin: counts by status.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-1-08-A1 | flow | `tests/flow/missed-call.test.ts` | a missed call yields one text after the configured delay |
| SPEC-1-08-A2 | flow | same | a second missed call from the same caller in the window yields no second text |
| SPEC-1-08-A3 | integration | same | a caller without consent is skipped with reason, no provider call |
| SPEC-1-08-A4 | integration | same | quiet hours reschedule inside the window and skip outside it |
| SPEC-1-08-A5 | isolation | `isolation.test.ts` | the same caller number in two tenants produces independent rows |
| SPEC-1-08-A6 | integration | same | STOP during the delay cancels the send |
| SPEC-1-08-A7 | unit | `tests/unit/missed-call-template.test.ts` | template tokens fill, links and over-length rejected |

## 16. Acceptance
- SPEC-1-08-A1 A missed call produces one text after the configured delay.
- SPEC-1-08-A2 A second missed call within the window produces no second text.
- SPEC-1-08-A3 A caller with no consent is not texted and the skip reason is stored.
- SPEC-1-08-A4 A text due in quiet hours waits for the next open time inside the window, otherwise is skipped.
- SPEC-1-08-A5 Two clients receiving calls from the same number are handled independently.
- SPEC-1-08-A6 A STOP received during the delay cancels the text.
- SPEC-1-08-A7 An invalid template is rejected on save.

## 17. Rollout and rollback
Migration 1116; subscriber v2 deployed with `missed_call_enabled=false` everywhere; enable per tenant under a go-live yes. Rollback: disable subscriber; drop table; remaining old subscriber behaviour is removed, not restored (it sent real texts; acceptable because outbound is off).

## 18. Open questions
OQ-1-08-1 Counsel: lawful basis for texting a caller who has not consented (DN-09). Blocks go-live of unknown or unconsented callers. OQ-1-08-2 Default window length (240 minutes) and delay (60 seconds). Non-blocking.
