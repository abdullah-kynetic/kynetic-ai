# Phase 3 money specs: index and shared conventions

Written 2026-12-16 by thread S3 from `PHASE-3-MONEY.md`, `SPEC-TEMPLATE.md`, DN-02, DN-03, DN-08, DN-11, DN-19 and the code in `crm/src/server/billing`, `crm/src/server/agency/billing*.ts`, `crm/src/server/webhooks/index.ts`, `crm/src/server/client-usage`, `crm/src/server/outbound`. All ten specs are **draft**. None is approved; Abdullah approves each in writing (PROTOCOL). Stripe and other vendor facts marked [K] are from memory and are checked live as the first task of the build thread before approval.

| Spec | File | One line |
|---|---|---|
| SPEC-3-01 | `SPEC-3-01-webhook-ingest.md` | Verified, deduped, replayable money webhooks; ordering rule; dead letters |
| SPEC-3-02 | `SPEC-3-02-kynetic-billing.md` | Kynetic bills clients through Stripe (test mode only); typed amounts; human checkpoints; no auto suspension |
| SPEC-3-03 | `SPEC-3-03-payment-adapters.md` | `PaymentProvider` interface; Manual adapter first; per-client connections |
| SPEC-3-04 | `SPEC-3-04-quotes.md` | Quotes, public accept page, acceptance record |
| SPEC-3-05 | `SPEC-3-05-invoices.md` | Invoices, payment links, partial, refund, void |
| SPEC-3-06 | `SPEC-3-06-deposits-milestones.md` | Payment schedules tied to job stages; drafts only |
| SPEC-3-07 | `SPEC-3-07-ledger.md` | Append-only double-entry ledger and reconciliation |
| SPEC-3-08 | `SPEC-3-08-usage-rebilling.md` | Usage to billable lines with a visible rule; no default prices; blocked by DN-11 |
| SPEC-3-09 | `SPEC-3-09-collections.md` | Reminders; first may be auto (opt-in), the rest need owner approval |
| SPEC-3-10 | `SPEC-3-10-tax-compliance.md` | Tax is the client's responsibility; typed amounts; documented limits |

## Build order and thread mapping (BUILD-EXECUTION)

1. SPEC-3-03 (interface, Manual, connections) and SPEC-3-07 (ledger) first; they have no dependency on a processor. Thread T3-B starts with 3-03 once the first-client processor is known (OQ-3-02); Manual needs no answer.
2. SPEC-3-01 then SPEC-3-02 (T3-A: webhook ingest, ledger, Kynetic billing in Stripe test mode).
3. SPEC-3-10, 3-04, 3-05, 3-06, then 3-09. SPEC-3-08 last, and only after DN-11.

The existing T3-A block names SPEC-3-01, 3-02 and 3-07; this index keeps that and suggests 3-07 is built before 3-01's handlers post to it.

## Shared conventions (apply to every Phase 3 spec)

- **Migrations.** The next free number is 1100 (latest in `crm/drizzle/` is `1099_client_proposal_stage.sql`). Other parallel threads may also need numbers. Settled in BUILD-EXECUTION section 1b: Phase 3 uses **only 1160 to 1189**, and these specs use 1160 to 1169: 1160 webhook events, 1161 payment connections, 1162 ledger, 1163 Kynetic billing, 1164 quotes, 1165 invoices, 1166 payment schedules, 1167 usage rebill, 1168 collections, 1169 tax settings. OQ-3-01 is closed. Migrations are applied in numeric order and each has a written down path; a table that holds real money is never dropped by a rollback.
- **Units.** Integer minor units plus ISO currency everywhere; no floats; basis points for rates; micros for provider costs. v1 accepts USD only and rejects anything else loudly. Rounding is half up, once, at the stated level.
- **Tenancy.** `tenant_id` on every table, RLS on every table, `tenant_id` first in composite foreign keys. Kynetic's own books live under the agency workspace tenant (tenant zero), with `counterparty_tenant_id` naming the client. Tables about Kynetic billing a client are admin-only.
- **Roles.** App role: inserts and tenant-scoped reads. Worker role: webhook handlers and jobs. Owner role: migrations only. No role may UPDATE or DELETE ledger rows.
- **Human checkpoint (project guardrail).** These actions need a human session click and are never callable by a service token, MCP tool or automation: start Kynetic billing, approve a usage rebill, issue a refund, void a paid invoice, approve any reminder after the first, suspend a client for non-payment, activate a usage rule. MCP and agents may read and may create drafts only.
- **Money state only from verified events.** A redirect page, a button or an agent never marks money received. Manual payments are recorded by a human and always labeled unverified.
- **Outbound.** Every customer-facing send passes `crm/src/server/outbound/gate.ts`. The `OutboundModule` union in `outbound/types.ts` gains new keys: `payments`, `quotes`, `invoices`, `collections`, `billing_notices`. `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` stay the defaults and this phase never changes them.
- **Flags (all default false):** `PAYMENTS_ENABLED`, `PAYMENTS_WEBHOOKS_ENABLED`, `PAYMENTS_LIVE_ALLOWED`, `QUOTES_SEND_ENABLED`, `INVOICES_SEND_ENABLED`, `REFUNDS_ENABLED`, `COLLECTIONS_SEND_ENABLED`, `LEDGER_RECONCILE_ENABLED`, `USAGE_REBILL_ENABLED`; `STRIPE_MODE` must be `test`; live-mode keys and `livemode:true` events are refused. The flag registry (T0-A) lists them.
- **New tenant module keys:** `payments`, `quotes`, `invoices`, `collections` (default off).
- **New service scopes:** `payments:read`, `payments:write`, `ledger:read`, `quotes:read`, `quotes:write`, `invoices:read`, `invoices:write`, `invoices:void`, `schedules:read`, `schedules:write`, `billing:read`, `billing:write`. `write` scopes are never granted to MCP agents by default.
- **New queues** (declare in `crm/src/server/jobs/queues.ts`): `payments.health`, `ledger.reconcile`, `billing.daily`, `quote.expire`, `invoice.reminder.first`, `schedule.date_triggers`, `rebill.close`, `collections.daily`, `collections.send`. Payloads carry ids only.
- **Test ids** follow `SPEC-3-nn-Ak`. Tests live under `crm/tests/{unit,integration,flow,guards,contract}/money/`. Guard tests: `gate-only`, `no-card-data`, `no-auto-send`, `no-tax-claims`.
- **Smoke.** Stripe test mode only. Creating a customer, subscription, invoice, paying with a test card, refunding, and confirming the ledger is the smoke (SPEC-3-02-A10, SPEC-3-07-A1). The test key is set by Abdullah through a script run from his terminal, never pasted into chat. A real live charge needs its own named yes. Definition-of-done item 11 stays open until then, so these modules are "built, not live".

## What the existing code already gives us (read 2026-12-16)

- `webhooks/index.ts`: verify-before-store ingest, unique `(source, external_id)`, `webhook.process` queue, `processWebhookEvent` with attempts and `last_error`. SPEC-3-01 extends it rather than replacing it.
- `admin_replay_webhook` function, MCP `replay_webhook`, `/api/service/platform/webhooks/[id]/replay`: reused.
- `agency/billing.ts` and `billing-policy.ts`: draft invoices (`agency_invoice_drafts`), stub-only (`provider='stub'` check), USD-only checks, a session-admin simulator for Stripe-shaped events refused in production and for `livemode:true`, dunning drafts that never deliver. They stay drafts; SPEC-3-02 adds new tables rather than loosening those checks.
- `billing/index.ts`: admin-only tenant billing view, `tenant_billing.stripe_customer_id`, per-module snapshots, and a hard-coded `FOUNDING_REFERENCE` dollar string that conflicts with "no amounts assumed" (OQ-3-03).
- `client-usage/` and `usage_daily`: quantity-only client page; `usage_daily` stores SMS count not segments, and a `cost_unknown` flag (SPEC-3-08 gaps).
- No Stripe SDK, no checkout, no `quotes`, `invoices`, `payments` or ledger tables exist today.
- `outbound/gate.ts` covers kill switch, tenant, module, pause, consent, DNC and quiet hours.

## Status

Spec files are the deliverable of thread S3. Next unblocked threads once Abdullah approves: T3-A (3-01, 3-02, 3-07) and T3-B (3-03, Manual adapter first). Open questions that block approval are in `OPEN-QUESTIONS.md`.
