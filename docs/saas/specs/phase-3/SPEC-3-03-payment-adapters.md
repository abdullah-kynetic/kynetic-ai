# SPEC-3-03: Payment adapters (processor-agnostic)

```
Module: Payment adapters               Spec id: SPEC-3-03
Phase: 3                               Status: draft
PRD ids: F-77                          Known issues touched: none
Depends on: SPEC-3-01, SPEC-3-07       Amends: PHASE-3-MONEY.md "Payment adapters", PROVIDER-SPECS.md
Approved by / date:
```

Shared conventions: `INDEX.md`. Basis: DN-02 (2026-12-11): the client keeps the processor they already use; the portal plugs in. Stripe is one adapter, not the model. Vendor facts [K] are checked live as the build thread's first task.

## 1. Purpose and non-goals

Define one `PaymentProvider` interface, a per-client connection record, a health check, and the first adapter: **Manual (record only)**. A second adapter is built only when a signed client needs it (DN-02, PHASE-3 build order); the interface is shaped so that Stripe Connect, Square, QuickBooks Payments and PayPal fit without changing callers.

Non-goals: the portal never holds, pools or pays out client funds (no Kynetic-collects model); no card data on our servers; no adapter built speculatively; no Stripe adapter code in this spec (its own spec is written from `SPEC-TEMPLATE.md` when needed; Kynetic's own Stripe usage is SPEC-3-02 and uses the same interface in `platform` mode).

## 2. Information flow

New rows (owned here): "client connects processor", "portal asks processor for a payment link", "processor reports payment". Steps:

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Owner opens Settings, Payments, Connect | client user action | `payment_connections` (pending) | adapter `connect` | module `payments` | `money.connection.started` |
| OAuth callback or manual setup | route (app role) | `payment_connections` (active), `tenant_secrets` | adapter | none | `money.connection.active` |
| Create payment link or invoice | SPEC-3-05 service | `payment_requests` | adapter `createPaymentRequest` | `PAYMENTS_ENABLED`, human click | `money.request.created` |
| Status or webhook | SPEC-3-01 | `payments` | adapter `readStatus` | none | `money.payment.*` |
| Disconnect | client owner | `payment_connections` | adapter `disconnect` | confirm dialog | `money.connection.ended` |

## 3. Data model

Migration `1161_payment_connections.sql`.

`payment_connections`: `id uuid pk default gen_random_uuid()`; `tenant_id uuid not null fk tenants`; `provider text not null` check in (`manual`,`stripe`,`square`,`quickbooks`,`paypal`); `mode text not null default 'test'` check in (`test`,`live`); `external_account_id text null`; `status text not null default 'pending'` check in (`pending`,`active`,`degraded`,`disconnected`,`revoked`); `health text not null default 'unknown'` check in (`unknown`,`ok`,`auth_failed`,`rate_limited`,`down`); `last_health_at timestamptz null`; `capabilities jsonb not null default '{}'` (which methods this connection supports, see section 9); `webhook_key text null` (random, for the per-connection path); `is_default boolean not null default false`; `created_at`, `updated_at`, `ended_at`. Unique `(tenant_id, provider, external_account_id)` where external id is not null; partial unique `(tenant_id) where is_default and status in ('active','degraded')`. Index `(provider, external_account_id)` for webhook routing. Every tenant gets a Manual connection row automatically, created by the migration for existing tenants (backfill) and by tenant creation afterwards. Rollback: drop table (nothing else references it until SPEC-3-05 ships; drop in reverse order).

Secrets (OAuth tokens, webhook secrets) live only in `tenant_secrets` keyed `payments.<connection id>.<name>`, never in `payment_connections`.

Module key: add `payments` to `tenant_modules` and `module_catalog` (migration `1161`, same file). Default off.

## 4. Tenant isolation and RLS

`payment_connections`: SELECT for tenant members with role owner or staff-with-permission `payments:read`; INSERT, UPDATE for owner only; DELETE revoked from all roles (status goes to `disconnected`). Admin read for support. Worker role read and health update. Tests: `isolation.test.ts` "client A cannot read or change client B connections" and "staff without `payments:read` sees none".

## 5. API surface

| Route | Auth | Input | Output | Errors | Limit | Idempotency |
|---|---|---|---|---|---|---|
| `GET /api/payments/connections` | client user (owner or `payments:read`) | none | list without secrets | 403 | 60/min | read |
| `POST /api/payments/connections` | owner | `{provider}` | `{id, authorizeUrl?}` | 400 unsupported provider, 409 already active | 10/min | one pending per provider |
| `GET /api/payments/connections/[provider]/callback` | public with signed `state` (HMAC, 10 min expiry, tenant bound) | provider query | redirect to settings | 400 bad state | 30/min | state single-use |
| `POST /api/payments/connections/[id]/disconnect` | owner | `{confirm:true}` | `{status}` | 409 open requests exist and `acknowledge` missing | 10/min | repeat is no-op |
| `POST /api/payments/connections/[id]/health` | owner or worker | none | `{health}` | 404 | 6/min | none |
| MCP tools `list_payment_connections`, `get_payment_connection_health` | service token scope `payments:read` | | | | | |

New scopes in `service-auth/scopes.ts`: `payments:read`, `payments:write` (write is never granted to MCP agents by default; money-moving tools are out of scope, guardrail).

## 6. Events and jobs

Events (version 1, emitted in the writing transaction): `money.connection.started|active|degraded|ended`. Subscribers: notification to owner on `degraded` and `ended` (idempotent by `(connection id, event name, day)`). Queue `payments.health` (new in `jobs/queues.ts`, payload `{connectionId}`), run every 15 minutes per active connection by fanout; retry policy `retrying`; on exhaustion health becomes `down` and the owner is notified once.

## 7. Outbound and consent

Notices to the owner about connection trouble are internal notifications (email to the owner address through the existing notification path, not marketing). They pass `outbound/gate.ts` with module key `payments` and purpose `transactional_owner`; the gate module list gets the new key (amends `outbound/types.ts` `OutboundModule`). No customer-facing send happens here.

## 8. Flags and kill switches

`PAYMENTS_ENABLED` (env, default false): all create-request and connect routes return 404. Per tenant `tenant_modules.payments` default off, turned on by Abdullah during client onboarding. Per connection `status` can be set `revoked` by admin as a kill switch for one tenant; revoked connections refuse every adapter call.

## 9. Provider contract

```ts
interface PaymentProvider {
  readonly id: 'manual' | 'stripe' | 'square' | 'quickbooks' | 'paypal';
  capabilities(): { paymentLink: boolean; invoice: boolean; refund: boolean; webhook: boolean; statusRead: boolean; partialPayment: boolean };
  connect(ctx: Ctx, input: ConnectInput): Promise<{ authorizeUrl?: string; connection: ConnectionPatch }>;
  completeConnect(ctx: Ctx, query: Record<string,string>): Promise<ConnectionPatch>;
  createPaymentRequest(ctx: Ctx, req: PaymentRequestInput): Promise<{ externalId: string; url: string | null; status: 'open' }>;
  readStatus(ctx: Ctx, ref: { externalId: string; kind: 'payment_request'|'invoice'|'payment'|'refund'|'dispute' }): Promise<ObservedState>;
  verifyWebhook(raw: string, headers: Headers, secret: string): boolean;
  parseEvent(raw: string): ParsedEvent;           // pure, no I/O
  refund(ctx: Ctx, input: { paymentExternalId: string; amountMinor: number; idempotencyKey: string }): Promise<{ externalId: string }>;
  disconnect(ctx: Ctx): Promise<void>;
  health(ctx: Ctx): Promise<{ health: 'ok'|'auth_failed'|'rate_limited'|'down'; detail: string }>;
}
```

All amounts are integer minor units plus ISO currency. Every method that creates something takes an idempotency key that the adapter passes to the processor where supported [K: Stripe supports `Idempotency-Key`; others vary] and stores otherwise. A method the adapter does not support throws `UnsupportedCapability`, and callers check `capabilities()` first so screens hide the control instead of failing.

**Manual adapter (first).** `capabilities`: `paymentLink=false`, `invoice=false`, `refund=true` (record only), `webhook=false`, `statusRead=false`, `partialPayment=true`. There is no processor: `createPaymentRequest` returns `{externalId: <uuid>, url: null}` and the owner records receipts with `recordManualPayment` (SPEC-3-05): method (cash, check, bank transfer, card terminal, other), reference, date, amount, optional proof file in R2. Manual payments are written to the ledger like any other but carry `verified=false`, the screen labels them "Recorded by you, not verified automatically", and reconciliation (SPEC-3-07) skips processor comparison for them and instead shows a "recorded, unverified" total.

**Stub** (every adapter in `PROVIDER_MODE=stub`): deterministic fakes with fixtures under `crm/tests/fixtures/money/`. Timeouts: 10 s read, 15 s write. Error mapping: 401 or 403 to `auth_failed` (connection `degraded`, owner told), 429 to retry with the processor's `Retry-After`, 5xx and timeouts to retryable `down`, 4xx validation to a user-visible `VALIDATION_FAILED` with the processor message trimmed to 200 characters and no secrets.

**Adding a later adapter.** Needs: a spec from `SPEC-TEMPLATE.md`; a sandbox check; passing the shared contract test suite `crm/tests/contract/payment-provider.contract.ts` (run against stub fixtures for every adapter and, in smoke, against the real sandbox); a ledger parity test (SPEC-3-07-A1 equivalent). Target for card data touching us: none, the processor hosts the page.

## 10. UI states

Screen: Settings, Payments. Cards per provider with state chip (Not connected, Connecting, Connected, Needs attention, Disconnected). Manual is always shown as "Always available".

| State | Copy and behavior |
|---|---|
| loading | skeleton cards |
| empty | only Manual shown; "Connect the processor you already use, or record payments by hand." |
| error | "We could not load your payment settings. Try again." |
| partial | health unknown: chip "Checking" |
| success | connected with account label, last check time, Disconnect |
| no permission | read-only for staff with `payments:read`, hidden otherwise; "Ask the owner" |
| module off | page says "Payments are not switched on for your account. Contact Kynetic." |
| flag off | same as module off |
| phone width | single column cards, buttons 44 px |
| needs attention | red chip, one sentence reason, "Reconnect" |
| disconnect with open requests | dialog lists count; requires checking "I understand open payment links will stop working" |

WCAG 2.2 AA; chips carry text, not color alone.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Hand repair |
|---|---|---|---|---|---|
| Processor down on create | "Payment link could not be created. Nothing was sent." | `payments.provider_error` | none by user, one automatic after 30 s | warn if repeated 5 in 10 min | retry button |
| Duplicate create (double click) | same link returned | idempotency hit | none | none | none |
| Token revoked by the client at processor | chip "Needs attention" | `payments.auth_failed` | health job | owner email | Reconnect |
| Worker crash during health | none | job retried | queue | none | none |
| Tenant over cap or suspended | read-only payments page; existing links keep working at the processor | `payments.tenant_suspended` | none | admin sees | admin decides |
| Bad input (negative or zero amount, bad currency) | field error | validation | none | none | fix input |
| Client disconnects with open invoices | warning dialog; invoices marked `needs_new_link` | `payments.disconnected_with_open` | none | owner told | create new links through another connection or Manual |
| Clock or timezone | state `expires_at` always stored in UTC; screens show the tenant timezone | | | | |

## 12. Security and privacy

Data classes: connection metadata and OAuth tokens (secrets, in `tenant_secrets`, encrypted as that table already does). No card data. Never logged: tokens, authorization codes, webhook secrets, full processor payloads. Deletion: disconnect revokes tokens at the processor where the API allows, then deletes secrets rows; metadata kept for the ledger audit.

## 13. Compliance

Money transmission: the portal never receives customer funds, so no money-transmitter question arises as long as no adapter routes funds through Kynetic (OQ-3-05 asks counsel to confirm for Stripe Connect configurations that take an application fee). PCI: hosted pages only [K]. State licensing of the client's contracts is the client's matter.

## 14. Observability

Metrics: connections by provider and status, health failures, request creation latency p95 and error rate per adapter. Alert `payments_connection_degraded`. Screen: admin client page, Payments tab (connection, last health, last event time).

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-3-03-A1 | contract | `crm/tests/contract/payment-provider.contract.ts` run for manual and stub | every adapter implements every method or declares it unsupported through `capabilities()` |
| SPEC-3-03-A2 | integration | `crm/tests/integration/money/connections.test.ts` | every tenant has exactly one Manual connection; creating a tenant adds it |
| SPEC-3-03-A3 | integration | same | connect state is single-use and tenant-bound; a state from tenant A is rejected for B |
| SPEC-3-03-A4 | integration | same | disconnect with open requests is refused without acknowledgement |
| SPEC-3-03-A5 | integration | same | revoked connection refuses every adapter call |
| SPEC-3-03-A6 | integration | `isolation.test.ts` | client A cannot read or write client B connections or secrets |
| SPEC-3-03-A7 | flow | `crm/tests/flow/money-manual-payment.test.ts` | owner records a manual payment, ledger entry exists with `verified=false`, screen label text present |
| SPEC-3-03-A8 | unit | `crm/tests/unit/money/amount.test.ts` | non-integer, negative, or non-USD amounts rejected |
| SPEC-3-03-A9 | integration | connections.test.ts | refund on Manual creates an offsetting entry, never edits |
| SPEC-3-03-A10 | grep | `crm/tests/guards/no-card-data.test.ts` | no column or log field named `card_number`, `cvc`, `pan` exists |

## 16. Acceptance

1. Every tenant has a working Manual connection (A2). 2. All adapters pass the same contract (A1). 3. OAuth state cannot cross tenants (A3). 4. Disconnect cannot silently strand open requests (A4). 5. A revoked connection does nothing (A5). 6. Tenants cannot see each other's connections (A6). 7. A manual payment is recorded, labeled unverified, and appears in the ledger (A7). 8. No card data fields exist (A10).

## 17. Rollout and rollback

Order: migration 1161, deploy with `PAYMENTS_ENABLED=false`, enable module `payments` for tenant zero first (agency workspace), then one client at Abdullah's yes. Runbook `docs/runbooks/deploy.md`. Rollback: flags off; the migration is additive; Manual rows can stay. Loses nothing except unsaved pending connection state.

## 18. Open questions

OQ-3-02 (which processor the first two remodelers use; blocks T3-B, not this spec's approval), OQ-3-05 (counsel on application fees), OQ-3-01 (migration numbers).
