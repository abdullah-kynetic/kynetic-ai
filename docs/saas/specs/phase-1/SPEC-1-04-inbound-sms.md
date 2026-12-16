# SPEC-1-04: Inbound SMS

```
Module: Inbound SMS                       Spec id: SPEC-1-04
Phase: 1                                  Status: draft
PRD ids: F-74, F-30                       Known issues touched: none new
Depends on: SPEC-1-01, SPEC-1-02          Amends: INFORMATION-FLOW-MAP.md row C3
Approved by / date:
```

## 1. Purpose and non-goals
Receive a text on a tenant's number through a signed webhook, store it once, match it to a contact inside that tenant, and handle an unknown sender safely. Non-goals: replies (SPEC-1-07), keyword handling (SPEC-1-06), MMS media storage (SPEC-1-07 policy; this spec only records that media arrived), AI answering (Phase 4).

## 2. Information flow
Flow map C3 says "probably MISSING for real use". The code shows it exists in stub-tested form: route `app/api/hooks/twilio/inbound/route.ts` calls `handleTwilioInbound` (`messaging/twilio-hooks.ts`), which verifies the signature through `SmsProvider.parseInbound`, stores a `webhook_events` row through `ingestWebhook` (unique on source + external id), and queues `webhook.process`. The processor `createTwilioProcessor` (`messaging/twilio-events.ts`) maps the tenant from the receiving number with `phone_number_tenant_lookup`, matches contacts by `primary_phone_e164` or the `phones` array, inserts a `messages` row (`status='received'`, `direction='inbound'`, `ON CONFLICT DO NOTHING` on the (tenant, provider, provider_message_id) unique key), writes an activity, and emits `message.received`. Update C3 to `STUB-TESTED, real untested` after Phase 0.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Signed hook | route | `webhook_events` | Twilio | signature | none |
| Process | worker queue `webhook.process` | `messages`, `activities` | none | module `messaging_core` or an existing messaging module | `message.received` |

## 3. Data model
Migration `1113_messages_inbound_fields.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b), additive on `messages` (shared with SPEC-1-05 and 1-11):
- `num_media int NOT NULL DEFAULT 0`, `media jsonb NULL` (list of `{contentType, providerUrl}`, URLs not fetched in this spec).
- `match_state text NULL` CHECK in (matched, unknown_sender, ambiguous) for inbound rows.
- `read_at timestamptz NULL` (used by SPEC-1-07).
Gaps found in code to close here: when two contacts share the sender's number the processor takes `matches[0]` silently [code `twilio-events.ts`]; the new rule stores `match_state='ambiguous'`, links no contact, and flags for staff. Unknown sender: store with `contact_id NULL`, `match_state='unknown_sender'` (already possible, `messages.contact_id` is nullable [code]); no contact is auto-created in v1. Backfill: existing inbound rows `match_state` computed (`matched` if contact_id not null else `unknown_sender`). Rollback: drop columns.

## 4. Tenant isolation and RLS
Tenant is derived only from the receiving number (our own mapping), never from the payload's tenant claim [code comment SECURITY 3.6 item 6]. `messages` RLS exists [code `0003`]. The processor runs as `{tenantId, role:'system'}` through `withTenant`. A sender that matches contacts in two tenants lands only in the tenant owning the `To` number, because `contacts` is read under that tenant's RLS. Tests: SPEC-1-04-A2.

## 5. API surface
`POST /api/hooks/twilio/inbound` public with HMAC (X-Twilio-Signature). Input: Twilio form fields `MessageSid`, `From`, `To`, `Body`, `NumMedia`, `MediaUrl{n}`. Output: 200 empty TwiML always for valid or replayed events, 401 bad signature with no detail, 400 malformed [code `twilio-hooks.ts`]. Rate limit: per-source IP limit via `security.rate_limit` [K name; confirm]. Idempotency: `externalId = MessageSid`.
Signature change required: with subaccounts (SPEC-1-01) Twilio signs with the subaccount's auth token [K]. `parseInbound` must read `To` from the raw form body, resolve the tenant's token through the worker-side secret lookup, then verify. Because the webhook route runs in the app process and `tenant_secrets` is worker-readable only [code RLS], verification moves to a security-definer function `twilio_webhook_token(e164)` or to verifying in the worker before processing (storing the raw body plus signature header first). Decision recorded as OQ-1-04-1; default: store raw verified-later events in a quarantine state and process only after worker-side verification.

## 6. Events and jobs
Queue `webhook.process` (existing, `retrying`, `short`). Event `message.received` v1, payload `{messageId, contactId}`, emitted in the storing transaction [code]. Subscribers: Phase 1 adds the missed-call and reply-routing subscribers; each must be idempotent on `messageId`. Exhausted retries: `webhook_events.last_error` set, shows in `/admin/operations`; O-1 shows the run failed.

## 7. Outbound and consent
Inbound causes outbound only through SPEC-1-06 replies (STOP/HELP), sent via `sendSms` with `replyToInbound` so they pass the gate with consent and quiet-hours checks skipped by design [code `gate.ts`]. An inbound message never grants marketing consent.

## 8. Flags and kill switches
No flag stops receiving (a kill switch must not drop STOP messages). `OUTBOUND_ENABLED=false` does not block storing inbound; it blocks the STOP confirmation reply [code gate `outbound_disabled`], which is acceptable because Twilio confirms STOP itself [K]. Module off: inbound is still stored, not shown (the processor does not check modules today [code]); shown as OQ-1-04-2.

## 9. Provider contract
`SmsProvider.parseInbound(headers, rawBody)` returns `VerifiedInboundSms {providerId, fromE164, toE164, body, isStop, isHelp}`; add `numMedia`, `mediaUrls`, `isStart`. Stub (`adapters/sms/fake.ts`) accepts a fake signature helper (`adapters/fake-signature.ts` [code]). Timeouts: none (inbound). Replay rule: duplicate externalId stores nothing and returns 200.

## 10. UI states
Messages page (`dashboard/messages/page.tsx`) and the contact thread show inbound rows. Unknown-sender inbound appears in the new Inbox "Unknown senders" filter (SPEC-1-07). States per SPEC-1-07. Copy for unknown: "Unknown number, not in your contacts yet".

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Bad signature | nothing | 401 counted | no | spike rule | check token |
| Duplicate webhook | one message | duplicate | n/a | | |
| Worker crash mid-job | message appears after retry | webhook attempts | yes | stuck backlog rule | replay in `/admin/operations` |
| Number released | message dropped | step `no_tenant` | no | weekly count | check numbers |
| Tenant suspended | stored, no reply | | | | |
| Ambiguous sender | flagged item | | | staff notice | merge contacts |
| Timezone | n/a | | | | |

## 12. Security and privacy
Data: sender number, message body (PII, may include sensitive text). Retention follows messages retention (DN-22: separate shorter retention and delete-on-request for bodies). Never log `Body`; log ids only (`security` rule: queues carry ids only). Payload in `webhook_events` follows `retention/purge.ts`.

## 13. Compliance
TCPA: receiving is not regulated; replying is. Carrier rule: honour STOP (SPEC-1-06). Counsel: retention of message bodies (DN-09).

## 14. Observability
Run kind `webhook.twilio.inbound` (O-1) with steps verify, map tenant, match contact, store, emit. Metric: inbound per tenant per day, unknown-sender rate, ambiguous count. Alert: webhook backlog.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-1-04-A1 | flow | `tests/integration/twilio-sms.test.ts` (extend) | duplicate delivery creates one message and one event |
| SPEC-1-04-A2 | isolation | same | sender in two tenants lands only in the tenant owning the To number |
| SPEC-1-04-A3 | integration | same | unknown sender stored with `contact_id NULL`, `match_state='unknown_sender'`, no contact created |
| SPEC-1-04-A4 | integration | same | two contacts on one number gives `ambiguous`, no contact linked |
| SPEC-1-04-A5 | unit | `webhook-signatures.test.ts` | wrong token fails, per-tenant token passes |
| SPEC-1-04-A6 | integration | same | message to a released number stores no message and returns 200 |

## 16. Acceptance
- SPEC-1-04-A1 A duplicate inbound webhook creates one message.
- SPEC-1-04-A2 An inbound from a number matching contacts in two tenants lands only in the tenant that owns the receiving number.
- SPEC-1-04-A3 An unknown sender is stored without a contact and without creating one.
- SPEC-1-04-A4 A sender matching two contacts is stored as ambiguous and linked to neither.
- SPEC-1-04-A5 A webhook signed with the wrong subaccount token is rejected with 401.
- SPEC-1-04-A6 An inbound to a released number creates no message and still answers 200.

## 17. Rollout and rollback
Migration 1113 additive; deploy with outbound off; point one test number's webhook to staging; real inbound check in the smoke. Rollback: drop columns; code falls back to current behaviour.

## 18. Open questions
OQ-1-04-1 Where does per-tenant token verification run (route via security-definer function vs worker)? Blocks build of A5. OQ-1-04-2 Should inbound for a tenant with messaging modules off be stored? Default yes (never lose a STOP).
