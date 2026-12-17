# Phase 3 build notes (thread T3-A)

Written 2026-12-16 by T3-A. Questions and deviations from SPEC-3-01, 3-02 and 3-07. None blocks the merge.

## Built
- Migrations 1160 (webhook_events columns, webhook_replays), 1162 (ledger, reconciliation, processor balance rows), 1163 (Kynetic billing tables). 1161 is left for T3-B (payment connections); 1164-1174 are free inside my range.
- `crm/src/server/billing/`: `signature.ts`, `ledger.ts`, `reconciliation.ts`, `money-webhooks.ts`, `kynetic-billing-state.ts`. The existing `billing/index.ts` is untouched.
- Route `POST /api/webhooks/pay/stripe-platform` (404 until `PAYMENTS_WEBHOOKS_ENABLED`). Flags added to `env.ts`: `PAYMENTS_ENABLED`, `PAYMENTS_WEBHOOKS_ENABLED`, `PAYMENTS_LIVE_ALLOWED`, `STRIPE_MODE` (only `test`), `STRIPE_WEBHOOK_SECRET`.

## Not built yet (follow-ups)
1. **Stripe API calls and the start saga** (SPEC-3-02 sections 5 and 9, tests A2-A4, A9, A10). They need the `PaymentProvider` interface from SPEC-3-03 (T3-B). Only the pure rules (plan validation, confirm amounts, state machine, live refusal) and the tables exist.
2. **Admin routes, MCP draft tool, UI, `billing.daily` queue.** Same dependency; `nextAutomaticState` is ready for the job.
3. **Worker registration.** `processMoneyEvent` is not yet registered as a processor for `pay.stripe.platform`, because it needs `booksTenantId` (tenant zero). OQ-T3A-1: how is tenant zero's id resolved at runtime (env var or lookup by slug)?
4. **`money.*` domain events, `monitor.check` alerts, `ledger.reconcile` queue and `listBalanceTransactions`.** Adapter-dependent.
5. **Disputes** (`charge.dispute.created`) are stored and marked `ignored`: the dispute object has no customer, so routing needs the charge read (adapter `readStatus`).
6. **Processing fees** are not posted (the fee is on the balance transaction, an adapter read). Reconciliation therefore compares gross-to-net only for fee-free fixtures.
7. **Extending `admin_replay_webhook` (SQL) and the existing replay route/MCP tool** to money statuses: `replayMoneyWebhook` is a TypeScript function with the same rules; wiring it to the route is a small follow-up.
8. **Per-connection webhook route** (`/api/webhooks/pay/[provider]/[connectionKey]`) waits on `payment_connections` (1161, T3-B).

## Deviations
- Ledger idempotency keys for invoice money are per invoice (`inv:<id>:issued|paid`), not per event, so two different events for one invoice cannot double-post. Refund keys include the cumulative refunded total and only the difference is posted.
- `ledger_transactions` grants no column UPDATE; instead the owner keeps its table privileges (foreign-key checks run as the owner) and the BEFORE UPDATE/DELETE/TRUNCATE triggers refuse everything, superuser included. Tests A2 prove it per role.
- Reconciliation matches a ledger transaction to the processor's balance transaction through `ledger_transactions.memo` (no PII). Reconciliation tables are not append-only.
- Billing tables are keyed by the client `tenant_id` and read by admin only; ledger rows for Kynetic's own billing live under the books tenant passed in, with `counterparty_tenant_id` = the client.

## T3-F: ledger follow-ups (2026-12-17)

Branch `claude/t3-f`, migration 1301, nothing deployed, `PROVIDER_MODE` and `OUTBOUND_ENABLED` untouched, no Stripe key added anywhere. Closes T3-A follow-ups 1, 2 (except the UI) and 7.

### Built
- **Starting billing** (`crm/src/server/billing/kynetic-billing.ts`, `platform-provider.ts`). `startBilling` runs the SPEC-3-02 section 9 saga: customer, then product and monthly subscription, then one finalized setup invoice per `on_start` installment, then plan `active`. Each step is saved on the `start` billing action, every Stripe create carries the idempotency key `plan-<id>-start-<step>`, and re-running resumes where it stopped. Admin session only (an admin key or service token gets 403), confirmed amounts must equal the plan, `PAYMENTS_ENABLED` must be on, and a live key (`sk_live_`, `rk_live_`) or a `livemode: true` answer is refused. With `PROVIDER_MODE=stub` a deterministic stub provider is used and nothing leaves the server; otherwise a Stripe test-mode client reads the new optional `STRIPE_SECRET_KEY` (schema entry only, no value set).
- **Daily job function** `runBillingDaily` with migration 1301 (`billing_due_subscriptions()`, system only): past_due to grace, grace to suspension_proposed after the plan's grace days, plus one proposed `suspend` action. It never suspends. `decideBillingAction` (admin session) approves or rejects that action; approve is the only path to `suspended`.
- **Routes.** Admin session: `POST /api/admin/billing/plans`, `POST /api/admin/billing/plans/{id}/start`, `GET /api/admin/billing/clients/{tenantId}`, `POST /api/admin/billing/actions/{id}/decide`. Service API (admin key): `POST /api/service/platform/billing/plans` (draft only, idempotent per deal) and `POST /api/service/platform/money-webhooks/{id}/replay` (reason required, audit row in `webhook_replays`, money sources only).
- **MCP tools** `create_billing_plan_draft` and `replay_money_webhook`.
- **Spec ids in test titles.** Every SPEC-3-01 and SPEC-3-02 test now names its id; A6 was split out of A5 in `webhook-ingest.test.ts`. New: `kynetic-billing-month.test.ts` (A5 month), `money-service-routes.test.ts` (A2, A6, A9 through the routes), `platform-provider.test.ts` (A3, A6 at the Stripe client).

### Deviations
- Service routes use scope `settings:write`, the same as the existing `replay_webhook` tool, not new `billing:write` or `webhooks:replay` scopes.
- The start, client and decide admin routes take `tenantId` in the body or path, because RLS needs the tenant context before the plan row is visible.
- The monthly subscription is created with `payment_behavior=default_incomplete`, so Stripe does not try to charge before an invoice is paid.
- Money replay is a separate route instead of widening `admin_replay_webhook`; `replayMoneyWebhook` now refuses any event whose source is not `pay.*`, so a forced replay cannot re-run a non-money processor. The old `replay_webhook` tool can still reset a processed money row and writes no `webhook_replays` row; prefer `replay_money_webhook` for money events.

### Still open
1. `billing.daily` queue and cron, and worker registration of `processMoneyEvent` (OQ-T3A-1, tenant zero at runtime). The functions are ready.
2. `on_go_live` and dated installments are not invoiced yet; only `on_start` ones are invoiced at start.
3. `billing.*` domain events are not emitted.
4. No admin billing screen.
5. SPEC-3-02-A10 is Abdullah's manual run in Stripe test mode, so SPEC-3-02 stays `draft` for spec trace.
