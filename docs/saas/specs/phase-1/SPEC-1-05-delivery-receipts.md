# SPEC-1-05: Delivery receipts

```
Module: Delivery receipts                 Spec id: SPEC-1-05
Phase: 1                                  Status: draft
PRD ids: F-30                             Known issues touched: none
Depends on: SPEC-1-04                     Amends: INFORMATION-FLOW-MAP.md row C2
Approved by / date:
```

## 1. Purpose and non-goals
Status callbacks move an outbound message through queued, sent, delivered, failed, undelivered with the provider error code mapped to plain words, and record segments and price. Non-goals: read receipts, email events (Resend, Phase 6), retrying a failed text.

## 2. Information flow
Row C2. Existing path [code]: route `api/hooks/twilio/status/route.ts` calls `handleTwilioStatus`; `parseStatusCallback` maps Twilio `MessageStatus` to `sent|delivered|failed|undelivered` (everything non-final becomes `sent`); the processor `applyStatus` finds the message by (provider, providerMessageId), writes status, `delivered_at`, error code and message, bumps `integrations.error_count` on failure, writes an activity, and emits `message.status_changed`. Rules already in code: final states are not rewritten, and a late `sent` cannot undo `delivered`. The tenant is mapped from `fromE164` (our number) [code].

## 3. Data model
Uses migration 1113 (shared). Adds to `messages`: `segments int NULL`, `price_micros bigint NULL` (provider price in micro-dollars, avoids float), `price_unit text NULL`, `error_class text NULL` CHECK in (carrier_filtered, unreachable, landline, invalid_number, opted_out, unregistered, provider, unknown). `messages.status` CHECK allows (queued, sent, delivered, failed, bounced, complained, received) [code]: `undelivered` is stored as `failed` [code `applyStatus`], keep that and put the raw word in `error_message`. Rollback: drop columns.

## 4. Tenant isolation and RLS
Lookup of the message is by providerMessageId under the mapped tenant's RLS, so a callback for a SID that belongs to another tenant matches nothing. Test: a status for tenant B's SID delivered to tenant A's number changes nothing.

## 5. API surface
`POST /api/hooks/twilio/status` public, HMAC; same token-per-tenant rule as SPEC-1-04. Externally keyed `externalId = <sid>:<status>` [code], so each distinct status is stored once. Price arrives late or only on a fetch [K]; a follow-up job `messaging.price_fetch` (delay 5 minutes) fetches `Price` and `NumSegments` once for delivered or failed messages.

## 6. Events and jobs
`message.status_changed` v1 `{messageId, status}` emitted in the update transaction [code]. New queue `messaging.price_fetch` (retrying, short, payload ids). Subscribers: usage rollup (SPEC-1-11), inbox UI revalidation. Idempotent: same status is a no-op.

## 7. Outbound and consent
No send. A failure with class `opted_out` (Twilio 21610 [K]) calls the opt-out path of SPEC-1-06 so the carrier-level block becomes our block.

## 8. Flags and kill switches
None for ingest (receipts must always be recorded). Price fetch behind `PROVIDER_MODE` (stub returns fixed price).

## 9. Provider contract
`parseStatusCallback` returns status, `errorCode`, from, to; extend with `segments`. Error mapping table (code to `error_class` and plain text) lives in `adapters/sms/twilio-errors.ts` [new]; seeded from Twilio's list of messaging error codes, to be verified [K]: 30003 unreachable, 30004 blocked, 30005 unknown destination, 30006 landline, 30007 carrier filtered, 30008 unknown, 21610 recipient opted out, 21211/21214/21217/21614/21408 invalid number or permission [codes already used in `twilio.ts`], 30032/30034 unregistered [already used in `twilio.ts`]. Unknown codes map to `unknown` and keep the raw code.

## 10. UI states
Message row shows status chip (text plus icon): Sending, Sent, Delivered, Not delivered with the plain reason from `describe` helper (extends `messaging/block-reasons.ts` style). Filters in `MessageLogFilters`. Error state for failed: "Not delivered: the number cannot receive texts". Empty and loading follow SPEC-1-07. Phone width: chip under the preview.

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Callback never arrives | stays Sent | none | reconcile job after 30 min fetches status [new `messaging.reconcile`] | stuck-sent rule | run reconcile |
| Duplicate callback | none | duplicate | n/a | | |
| Out of order (delivered then sent) | stays Delivered | | | | |
| Worker crash | updates after retry | | yes | | |
| Unknown SID | ignored | step `no_message` | no | | |
| Clock skew | none (no time logic) | | | | |

## 12. Security and privacy
No new PII. Error text stored is Twilio's code and a short fixed phrase, never the provider response body.

## 13. Compliance
Carrier errors that signal filtering feed the A2P health view (SPEC-1-03). Opt-out via carrier block is enforced (SPEC-1-06).

## 14. Observability
Run kind `webhook.twilio.status`. Metrics: delivery rate per tenant, failure rate by `error_class`. Alert: failure rate over 20 percent across 20 sends [threshold to confirm].

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-1-05-A1 | integration | `twilio-sms.test.ts` | queued to sent to delivered sets timestamps once |
| SPEC-1-05-A2 | integration | same | delivered then late sent stays delivered (existing rule kept) |
| SPEC-1-05-A3 | unit | `tests/unit/twilio-errors.test.ts` | every listed code maps to a class and non-empty text |
| SPEC-1-05-A4 | integration | same | code 21610 creates an opt-out for that tenant's contact |
| SPEC-1-05-A5 | isolation | `isolation.test.ts` | callback for another tenant's SID changes nothing |
| SPEC-1-05-A6 | integration | same | reconcile job moves a message stuck in sent to its true state |

## 16. Acceptance
- SPEC-1-05-A1 Receipts move a message queued to sent to delivered with one delivered time.
- SPEC-1-05-A2 A late "sent" never replaces "delivered".
- SPEC-1-05-A3 Every mapped provider error code shows a plain reason and a class.
- SPEC-1-05-A4 A carrier "recipient opted out" error blocks further texts to that contact for that tenant.
- SPEC-1-05-A5 A callback for a message of another tenant changes nothing.
- SPEC-1-05-A6 A message stuck in sent is resolved by the reconcile job.

## 17. Rollout and rollback
Migration 1113 shared; flags none; reconcile job added with `monitor.check`. Rollback: drop columns, remove queues (existing messages untouched).

## 18. Open questions
OQ-1-05-1 Failure-rate alert threshold. OQ-1-05-2 Does Twilio send the final price in the callback or only on fetch [K]? Decide after the smoke.
