# SPEC-3-01: Money webhook ingest

```
Module: Money webhook ingest           Spec id: SPEC-3-01
Phase: 3                               Status: draft
PRD ids: F-77 (inbound webhook)        Known issues touched: none new (KI ids to be added by T3-A if found)
Depends on: SPEC-3-03 (connections), SPEC-3-07 (ledger writes)   Amends: docs/saas/PHASE-3-MONEY.md SPEC-3-01 row
Approved by / date:
```

Conventions shared by all Phase 3 specs (migration block, roles, units, naming) are in `INDEX.md`. Stripe facts marked [K] are from memory and the first task of the build thread is to check each against current Stripe documentation and write the result into this file.

## 1. Purpose and non-goals

Receive payment-processor notifications, prove they are genuine, store each exactly once, and process them in a worker so that money state only ever changes from a verified event (PHASE-3 hard rule). Extends the existing generic ingest in `crm/src/server/webhooks/index.ts` (`ingestWebhook`, `processWebhookEvent`, `registerWebhookProcessor`), which already verifies before storing, dedupes on `(source, external_id)` and queues `webhook.process`.

Non-goals: no Twilio, Cal.com or ElevenLabs webhooks (other phases use the same ingest but have their own specs); no handler writes from a browser redirect; no outbound call to a processor from the HTTP route (the route only verifies, stores, queues, answers 200); no custom retry of the processor's own delivery.

## 2. Information flow

Rows of `INFORMATION-FLOW-MAP.md` that change: the "payment received" row (new, owned by this spec) and the existing "inbound webhook" row (adds `event_type`, status, routing).

| Step | Writer | Table | Provider | Gate or flag | Event emitted |
|---|---|---|---|---|---|
| 1 Receive raw body | route handler (app role) | none | processor | `PAYMENTS_WEBHOOKS_ENABLED` (default false = 404) | none |
| 2 Verify signature | route handler | none | processor secret | none | none |
| 3 Store once and enqueue | `ingestWebhook` in one transaction | `webhook_events` | none | none | none |
| 4 Route to tenant | worker (`processWebhookEvent`) | `webhook_events.tenant_id` | none | none | none |
| 5 Apply to money objects | adapter event handler (worker role) | `payments`, `refunds`, `invoices`, `billing_*`, `ledger_entries` | processor read API (fetch current object) | `PROVIDER_MODE` (stub reads fixtures) | `money.payment.succeeded`, `money.payment.failed`, `money.refund.created`, `money.dispute.opened`, `money.subscription.changed` |
| 6 Mark processed or dead | worker | `webhook_events` | none | none | `money.webhook.dead` when retries are exhausted |

## 3. Data model

Migration `1160_webhook_events_money.sql` (number reserved in INDEX.md). Existing table `webhook_events` (id, source, external_id, tenant_id, payload, received_at, processed_at, attempts, next_attempt_at, last_error; unique `(source, external_id)`) gains:

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| event_type | text | yes | null | for example `invoice.paid`; null for old rows |
| provider_account | text | yes | null | connected account id for Connect events [K], null for platform events |
| livemode | boolean | no | false | copied from the payload; `true` is refused while `PAYMENTS_LIVE_ALLOWED=false` |
| provider_created_at | timestamptz | yes | null | processor's own event time, used for ordering hints only |
| status | text | no | `'received'` | check in (`received`,`processed`,`unrouted`,`ignored`,`failed`,`dead`) |
| dead_at | timestamptz | yes | null | set when retries are exhausted |

Indexes: `webhook_events_money_status_idx (status, received_at) where source like 'pay.%'`. Constraint: check on `status`. Backfill: `status='processed'` where `processed_at is not null`, else `'received'`; `livemode=false` for all old rows. Rollback: drop the added columns and index (no data in them matters before the first real event).

New table `webhook_replays` (audit of replays): `id uuid pk`, `webhook_event_id uuid not null fk`, `tenant_id uuid null`, `requested_by uuid not null`, `reason text not null`, `created_at timestamptz not null default now()`. Insert-only for the app role.

Source naming: `pay.stripe.platform` (Kynetic's own Stripe account), `pay.stripe.connect`, `pay.<provider>` for other adapters. `external_id` is the processor's event id.

## 4. Tenant isolation and RLS

`webhook_events` keeps its current policies (app role INSERT only, worker role full, admin read). A client user never reads `webhook_events`; clients see money results through their own `payments` and `invoices` rows. `webhook_replays`: INSERT for admin through the existing replay function, SELECT for admin only. Tests: `isolation.test.ts` rows "client A cannot read webhook_events", "client A cannot read webhook_replays".

Routing rule (security critical): the tenant is never taken from the payload body alone. It is resolved from `payment_connections` by `(provider, provider_account)` for Connect events, from the per-connection path key plus secret for other adapters, and by `tenant_billing.stripe_customer_id` for platform events. No match sets `status='unrouted'` and writes nothing else.

## 5. API surface

| Method and path | Auth | Input | Output | Errors | Rate limit | Idempotency |
|---|---|---|---|---|---|---|
| `POST /api/webhooks/pay/stripe-platform` | public, Stripe-Signature HMAC with `STRIPE_WEBHOOK_SECRET` (runtime env, set by Abdullah, never in git) | raw body, max 1 MB | `200 {"received":true}` also for duplicates | 400 bad or missing signature (nothing stored), 404 flag off, 413 too large, 503 only if the database is down so the processor retries | 600 per minute per IP before verification | `(source, external_id)` unique |
| `POST /api/webhooks/pay/[provider]/[connectionKey]` | public, signature per adapter using the secret in `tenant_secrets` for that connection | raw body | same | same | same | same |
| `POST /api/service/platform/webhooks/[id]/replay` (exists) | admin key, scope `webhooks:replay` | none | `{replayed:boolean}` | 404, 409 if currently processing | existing | one replay at a time per event |
| MCP `replay_webhook` (exists) | admin key | id | same | same | existing | same |

The 400 for a forged signature is deliberate (processors treat any non-2xx as retry; an attacker learns nothing). The route reads the raw bytes (`request.text()`) before any JSON parse, because the signature covers the raw bytes. Signature scheme [K]: header `Stripe-Signature: t=<unix>,v1=<hex>`; expected value is HMAC-SHA256 of `t + "." + rawBody` with the endpoint secret; reject when `abs(now - t) > 300` seconds; compare in constant time; accept any one matching `v1` when several are present (secret rotation).

New service scope: none. Replay already exists; this spec only extends it (see section 6).

## 6. Events and jobs

Queue `webhook.process` already exists (retry limit 6, 30 s base, exponential, cap 1 h, policy short). Payload is `{webhookEventId, source}` (ids only).

Processing algorithm (per event, in the worker, one database transaction per event):
1. Load row; if `processed_at` is set, return `already_processed`.
2. Resolve tenant (section 4). Unresolved: set `status='unrouted'`, throw so the queue retries (a connection may be created a minute later). After retries are exhausted set `status='dead'`.
3. Dispatch by `event_type` to the adapter's handler. Unknown types set `status='ignored'` and succeed.
4. **Ordering rule.** Processors do not guarantee order [K]. Handlers must not trust the payload's object state. The handler re-reads the current object through the adapter (`PaymentProvider.readStatus`, SPEC-3-03) and applies that state, moving a payment or invoice only forward by status rank (`draft < open < partially_paid < paid`; `refunded` and `disputed` are overlays recorded as ledger entries, never edits). An event whose object does not exist locally yet creates the local row from the read (materialize on demand). Applying the same state twice writes nothing because every ledger entry has a deterministic idempotency key `"<source>:<event id>:<leg>"`.
5. Emit the `money.*` domain event inside the same transaction through the existing event dispatcher so a crash cannot emit without storing.
6. Set `processed_at`, `status='processed'`.

Dead letter: when the queue gives up, a job-failure hook sets `status='dead'`, `dead_at=now()`, and raises `monitor.check` alert `money_webhook_dead`. Replay (`admin_replay_webhook`) is extended to accept `dead`, `failed` and `unrouted`, clears `attempts`, `last_error`, `dead_at`, sets `status='received'`, inserts a `webhook_replays` row, and re-enqueues. Replaying a `processed` event is allowed only with `force=true` and is safe because of the idempotency keys.

## 7. Outbound and consent

None. This module causes no call, text or email. Receipts and failure notices are sent by SPEC-3-05 and SPEC-3-09 through `outbound/gate.ts`.

## 8. Flags and kill switches

| Flag | Default | Effect | Who turns it on |
|---|---|---|---|
| `PAYMENTS_WEBHOOKS_ENABLED` | false | routes return 404 | Abdullah, after secrets are set (named yes) |
| `PAYMENTS_LIVE_ALLOWED` | false | `livemode:true` events are stored as `ignored` and alert; never applied | Abdullah, only with a named live approval |
| `PROVIDER_MODE` | existing (`stub` in dev and test) | stub reads fixtures instead of calling the processor | existing rule |

Per-tenant: the adapter handler checks the tenant has module key `payments` (SPEC-3-03) enabled; otherwise the event is stored and `ignored`.

## 9. Provider contract

Uses `PaymentProvider.verifyWebhook(rawBody, headers, secret)`, `PaymentProvider.parseEvent(rawBody)` and `PaymentProvider.readStatus(ref)` from SPEC-3-03. Stub behavior: `verifyWebhook` accepts a test HMAC computed with a fixed test secret; `readStatus` reads from `crm/tests/fixtures/money/<provider>/`. Real behavior: Stripe library signature check or the manual HMAC above; timeouts 10 s on `readStatus`; processor 429 or 5xx maps to a retryable error, 404 on an object maps to `ignored` with an alert (object deleted at the processor), 401 or 403 maps to a connection health failure (`payment_connections.health='auth_failed'`) and a client notice. Replay rule: section 6.

## 10. UI states

Screens: admin Operations "Failed webhooks" list (exists in `src/app/admin/operations`) gains filter by `status` and money sources; the client billing page shows a small "Payment updates may take a few minutes" note when an invoice has been `open` for less than 10 minutes after the customer returned from the payment page.

| State | Admin failed-webhooks list | Client note |
|---|---|---|
| loading | skeleton rows | none |
| empty | "No failed money events." | none |
| error | "Could not load events. Retry." | none |
| partial | rows load, count unavailable: show rows | none |
| success | table: time, source, type, tenant, attempts, last error, Replay button (confirm dialog) | note while pending |
| no permission | 403 page for non-admin | not shown |
| module off | not applicable, admin-only | not shown |
| flag off | banner "Money webhooks are switched off" | not shown |
| phone width | cards, Replay behind a menu | one-line note |

Tokens: `docs/DESIGN_SYSTEM.md` table, badge, dialog. WCAG 2.2 AA; the replay button has an accessible name including the event id.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Hand repair |
|---|---|---|---|---|---|
| Forged or stale signature | processor sees 400 | `webhook.rejected` with ip, reason (no body) | processor's | alert when more than 20 per hour | none needed |
| Duplicate delivery | processor sees 200 | `webhook.duplicate` | none | none | none |
| Out-of-order events | final state correct | `webhook.reordered` info | none | none | none |
| Unknown tenant | nothing | `webhook.unrouted` | 6 | `money_webhook_dead` after exhaustion | create the connection, replay |
| Handler throws (bug or processor down) | invoice stays old state, banner after 10 min | `last_error` (500 chars, no PII) | 6 with backoff | `money_webhook_dead` | fix, replay |
| Worker crash mid-event | none | job redelivered | queue | none | none; idempotency keys make redelivery safe |
| Payment succeeded but webhook delayed | invoice open, note shown | none | none | warning if open and processor reports paid (reconciliation, SPEC-3-07) | replay or reconciliation job repairs |
| Tenant suspended or over cap | money still recorded | `webhook.tenant_suspended` | none | none | money events are never dropped for caps |
| Live-mode event while live is off | nothing | `webhook.live_refused` | none | immediate alert | Abdullah decides |
| Clock skew beyond 300 s | 400 | `webhook.skew` | processor's | alert if repeated | fix server clock |

## 12. Security and privacy

Data classes stored: processor payload JSON (customer name, email, last4 and brand of card, amounts). Never stored: full card numbers or CVC (they never reach us). Secrets: platform webhook secret in the runtime environment; per-connection secrets in `tenant_secrets`; neither is logged, echoed in errors or sent to the browser. Logging: ids, type, status, never the payload body or headers. Retention: payload kept 13 months then payload set to `{}` and headers-only row kept (DN-22 default, pending decision); tenant deletion path removes rows by `tenant_id`; unrouted rows older than 30 days are purged.

## 13. Compliance

PCI scope stays at hosted pages only [K]; this endpoint receives no card data. No telecom rule applies. Anything about retention of financial records (seven years is a common accountant rule) goes to OQ-3-07 for counsel or accountant.

## 14. Observability

Metrics: events received, rejected, duplicate, processed, dead per source per day; processing lag (received to processed, p95). Log events listed in section 11. Alert: `money_webhook_dead`, rejected-rate, lag over 15 minutes. Admin screen: Operations page, plus `get_integration_health` MCP tool shows last event time per source.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-3-01-A1 | integration | `crm/tests/integration/money/webhook-ingest.test.ts` | forged signature returns 400, no row |
| SPEC-3-01-A2 | integration | same | stale timestamp (over 300 s) returns 400, no row |
| SPEC-3-01-A3 | integration | same | duplicate event id returns 200 and one row, one queued job |
| SPEC-3-01-A4 | flow | `crm/tests/flow/money-webhook-order.test.ts` | events delivered in every permutation of a three-event fixture leave identical `payments` and ledger rows |
| SPEC-3-01-A5 | integration | webhook-ingest.test.ts | unknown account stores `unrouted`, writes no money rows, becomes `dead` after retries and raises the alert |
| SPEC-3-01-A6 | integration | same | replaying a dead event after the connection exists processes it once; a second replay without `force` is refused |
| SPEC-3-01-A7 | integration | same | `livemode:true` is stored `ignored` and changes nothing |
| SPEC-3-01-A8 | integration | `isolation.test.ts` | client A cannot read `webhook_events` or `webhook_replays` |
| SPEC-3-01-A9 | unit | `crm/tests/unit/money/signature.test.ts` | signature verify accepts rotated secret (two `v1`), rejects wrong secret, uses constant-time compare |
| SPEC-3-01-A10 | integration | webhook-ingest.test.ts | worker crash after ledger write and before `processed_at` then redelivery adds zero ledger rows |

## 16. Acceptance

1. A request with a forged signature is rejected with 400 and stores nothing (A1).
2. A request signed more than 300 seconds ago is rejected (A2).
3. A duplicate delivery of one event creates one row and one job and returns 200 (A3).
4. Any delivery order of the fixture events ends in the same payment and ledger state (A4).
5. An event for an unknown account never writes money rows and ends dead with an alert (A5).
6. A dead event can be replayed by an admin and is applied exactly once (A6, A10).
7. A live-mode event is never applied while live is off (A7).
8. A client cannot read webhook tables (A8). 9. Rotated secrets work (A9).

## 17. Rollout and rollback

Order: migration 1160, deploy code with `PAYMENTS_WEBHOOKS_ENABLED=false`, Abdullah sets the secret and the flag in a named step, send a Stripe test-mode event, confirm in Operations. Runbook: `docs/runbooks/deploy.md` (deploy needs his explicit yes). Rollback: flag off first (instant), then code rollback; the migration is additive and stays. A rollback loses nothing; stored events remain and can be replayed later.

## 18. Open questions

OQ-3-01 (migration block), OQ-3-07 (retention of financial records), DN-22 (retention defaults). None blocks approval except OQ-3-01, which only needs a number range confirmed.
