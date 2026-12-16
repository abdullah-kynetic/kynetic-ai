# SPEC-4-S1-02: Signed outbound event hook

```
Module: Signed outbound event hook   Spec id: SPEC-4-S1-02
Phase: 4 (Stage 1, DN-06)            Status: approved
PRD ids: F-70               Known issues touched: none
Depends on: SPEC-4-S1-04 (run ids), O-1   Amends: PHASE-4 "Stage 1" (replaces polling)
Approved by / date: Abdullah, 2026-12-15 (thread message, 7:15 PM PT)
```

## 1. Purpose and non-goals
Let n8n start from portal events instead of polling. A hook already exists: `crm/src/server/integrations/n8n.ts` subscribes to `lead.created`, `deal.stage_changed`, `call.completed`, and POSTs the envelope to the per-tenant `n8nWebhookUrl` stored in `tenant_modules` ('platform' config), signed with HMAC-SHA256 over the body only (header `x-kynetic-signature`, hex). This spec hardens it and widens the catalog.
Non-goals: no payload PII (ids only, per `events/index.ts`); no two-way channel (n8n answers through the service API); no client-visible hook settings; not the portal engine's trigger catalog (SPEC-4-01, deferred).

## 2. Information flow
Emit point (service function, inside its transaction) -> `emitEvent` -> pg-boss `event.dispatch` -> `event.subscriber` per subscriber -> `deliver()` -> HTTPS POST to n8n. Rows that change: every row that emits an event gains the n8n subscriber when its name is on the catalog below. Echo guard: events with `payload.origin === 'service-api'` are not pushed (kept).

## 3. Data model
- `tenant_modules.config` for 'platform' keeps `n8nWebhookUrl` (existing). New [proposal]: table `event_hook_deliveries(id, tenant_id, event_id, event_name, attempt, status, http_status, run_id, created_at)` with unique `(tenant_id, event_id, subscriber)` and an index on `(tenant_id, created_at)`; rows are append-only, kept 30 days (DN-22). No payload stored. Migration number reserved at build time; rollback drops the table.
- Secret: existing, read by `readN8nPushSecret` (`admin/lead-webhooks`), stored through the secrets keyring; never in this table.

## 4. Tenant isolation and RLS
`event_hook_deliveries`: RLS forced on `tenant_id = app_tenant_id()`; the worker role inserts under `withTenant({role:'system'})`; clients read nothing in Stage 1; owner and platform staff read through the platform context. Isolation test in the `isolation.test.ts` style.

## 5. API surface
Outbound only. Request to n8n:
- `POST <n8nWebhookUrl>` (https only, no userinfo, query or fragment: existing `pushUrl()` rule).
- Headers: `x-kynetic-event-id`, `x-kynetic-event-name`, `x-kynetic-timestamp` (unix seconds, new), `x-kynetic-signature: sha256=<hex>` over `${timestamp}.${rawBody}` (same scheme as `leads/signature.ts` `signLeadBody`, new), `x-kynetic-run-id` and `x-kynetic-correlation-id` (new). The old body-only signature stays as `x-kynetic-signature-v1` for one release, then is removed [proposal]. Verification instructions for the n8n side are part of the recipe SOP: recompute, constant-time compare, reject if the timestamp is more than 300 seconds old, and drop an `event-id` already seen (n8n data table).
- Body: the `EventEnvelope` (id, name, version 1, tenantId, occurredAt, actor, payload ids).
Event catalog for Stage 1 [proposal; the first three exist today]: `lead.created`, `deal.stage_changed`, `call.completed`, plus `call.missed` (new), `message.received` (inbound SMS/email, new), `consent.changed` (opt-out, STOP; used to cancel runs, new), `appointment.booked|cancelled|no_show` (new), `quote.sent` (new), `task.completed` (exists), `approval.decided` (SPEC-4-08). Each new name needs its emit point and a payload schema test. Events already emitted but not on the n8n list (`deal.won`, `deal.lost`, `contact.*`, `call.flagged`) stay internal until a recipe needs them.
Service scope: none (outbound). The per-tenant hook URL and secret are set by the owner through the platform settings page (existing).

## 6. Events and jobs
Queue `event.subscriber` with `retrying` policy `short` (existing). Idempotency key `${env.id}:${subscriberId}` (existing `singletonKey`). On duplicate delivery n8n dedupes by `x-kynetic-event-id`. Exhausted retries: the delivery row becomes `failed`, the run is `failed`, and `monitor.check` alerts when more than 3 failures occur in an hour for a tenant [proposal]. Replaying a failed delivery is an owner button that re-enqueues the same event id.

## 7. Outbound and consent
The hook sends no message to a person. It sends ids to our own n8n. Not applicable to the gate; any message n8n then wants goes through SPEC-4-S1-01. Guard: the payload schema test fails if any event payload contains a field named `phone`, `email`, `body` or `name` (ids only).

## 8. Flags and kill switches
Per-tenant: no URL or no secret means no delivery (existing). Global: new `N8N_HOOK_ENABLED` [proposal], default false in env, true only on the staging and production env when Abdullah sets it (an env change; that is his, not this thread's). Service API stop-all does not affect it.

## 9. Provider contract
Provider: n8n self-hosted on the VPS [K: host `n8n.kyneticai.com` per `n8n/CREDENTIALS.md`]. Timeout 10 seconds [proposal]. Any non-2xx is a retry. Webhook signature check runs on the n8n side. Replay rule: timestamp window and event-id dedupe above.

## 10. UI states
Owner platform settings, "n8n connection": URL field, secret (write-only, shows "set" or "not set"), "Send a test event" button (sends a `ping` event, signed, visible in the Runs viewer), last delivery status. States: not configured, configured, last delivery failed (with reason), module flag off. Phone width stacks. WCAG 2.2 AA.

## 11. Failure modes
| What fails | Sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| n8n down | delivery `failed` in Runs | delivery row | pg-boss short | 3 in 1h | owner "replay" |
| Duplicate event | n8n drops it | delivery row | none | none | none |
| Worker crash mid-delivery | event delivered again | none | automatic | none | n8n dedupe |
| Tenant suspended | no delivery [proposal: check status in `deliver`] | skipped row | none | none | unsuspend |
| Bad URL or secret missing | no delivery | skipped row | none | owner banner | fix settings |
| Clock skew on n8n | signature rejected | n8n side | resend | n8n log | sync NTP |
| Trigger storm from import | queue backpressure; imports emit no hook events [proposal: `origin:'import'` skipped] | count | n/a | queue depth alert | none |

## 12. Security and privacy
HMAC secret per tenant, stored encrypted, never logged. Payload ids only. Signature compare is constant-time. TLS only. A leaked secret is rotated by the owner in settings (rotation endpoint exists in `admin/lead-webhooks` [K: confirm name]).

## 13. Compliance
None directly (no message to a person). `consent.changed` exists so n8n can stop sequences on STOP, which supports TCPA handling; the gate remains the enforcement point.

## 14. Observability
Delivery rows and Runs. Metrics: deliveries by status, latency, retries. Alert as above.

## 15. Test plan
| Id | Level | File [proposal] | Asserts |
|---|---|---|---|
| A1 | unit | `tests/unit/n8n-hook-signature.test.ts` | v2 signature verifies; tampered body, stale timestamp, missing header all fail; compare is constant-time |
| A2 | integration | `tests/integration/n8n-hook.test.ts` | a `lead.created` produces one delivery with run and correlation headers |
| A3 | integration | same | an event with `origin:'service-api'` is not delivered |
| A4 | integration | same | duplicate `event.subscriber` job delivers once per event id (fake fetcher) |
| A5 | unit | `tests/unit/event-payloads.test.ts` | every catalog payload schema has ids only |
| A6 | isolation | `isolation.test.ts` | delivery rows of tenant A invisible to B |
| A7 | integration | n8n-hook | suspended tenant gets no delivery |

## 16. Acceptance
- SPEC-4-S1-02-A1 A receiver can verify authenticity and freshness from headers alone.
- A2 A portal event reaches n8n once with a run id.
- A3 Changes made by n8n through the API never come back as events.
- A4 Re-delivery of the same event is harmless.
- A5 No event leaks contact details.
- A6 One client's deliveries are invisible to another.
- A7 A suspended client's events are not pushed.

## 17. Rollout and rollback
Ship new headers alongside the old; update the n8n recipes to verify v2; later remove v1 in a separate change. Rollback: redeploy previous build; n8n keeps accepting v1. Data lost on rollback: delivery rows.

## 18. Open questions
OPEN-QUESTIONS Q1 (migration numbers), Q5 (event catalog final list), Q6 (is `N8N_HOOK_ENABLED` wanted or is the per-tenant URL enough?).
