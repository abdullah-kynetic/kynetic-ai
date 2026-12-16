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
