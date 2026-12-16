# SPEC-3-02: Kynetic billing its clients (Stripe, test mode)

```
Module: Kynetic billing                Spec id: SPEC-3-02
Phase: 3                               Status: draft
PRD ids: F-53 (MRR), F-99 (admin only) Known issues touched: none
Depends on: SPEC-3-01, SPEC-3-07       Amends: PHASE-3-MONEY.md "Kynetic billing its clients"
Approved by / date:
```

Shared conventions: `INDEX.md`. Basis: DN-03 (2026-12-11): for now Kynetic bills its clients through Stripe; later Abdullah builds his own invoice automation (not in this spec). DN-19: pricing is not set, so **no amount is assumed anywhere in this spec, the migration or the seed data**.

## 1. Purpose and non-goals

Let an admin turn a signed deal into a Stripe customer, a one-time setup charge (single or installments, deposit and go-live split as the deal says), and a monthly subscription, then show each client's billing state from verified webhooks. Test mode only until Abdullah names a live approval.

Non-goals: the portal does not issue Kynetic's own invoices itself yet (later follow-on); no default price list; no usage rebill (SPEC-3-08); no client self-service plan changes; no live mode; the existing `agency_invoice_drafts`, `agency_dunning_drafts`, `agency_billing_events` stay as drafts and are not wired to charge anything.

## 2. Information flow

Kynetic's billing state is kept on Kynetic's own books (tenant zero, the agency workspace) with `counterparty_tenant_id` = the client tenant. Steps:

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Deal signed (`mark_contract_signed`, exists) | staff | `agency_deal_terms` (exists) | none | none | `contract.signed` (exists) |
| Admin creates billing plan from the deal | admin click | `billing_plans` (typed amounts) | none | admin role | `billing.plan.created` |
| Admin starts billing (confirm dialog shows typed amounts) | admin click | `billing_subscriptions`, `tenant_billing.stripe_customer_id` | Stripe: create customer, price, subscription, setup invoice | `PAYMENTS_ENABLED`, `STRIPE_MODE=test`, human checkpoint | `billing.started` |
| Stripe events | SPEC-3-01 | `billing_invoices`, `billing_subscriptions`, ledger | Stripe read | none | `billing.invoice.paid`, `billing.invoice.failed`, `billing.subscription.changed` |
| Failure and grace | worker daily | `billing_subscriptions.state` | none | none | `billing.past_due`, `billing.grace_ended` |
| Suspension proposal | worker | `billing_actions` | none | admin confirmation | `billing.suspension.proposed` |

## 3. Data model

Migration `1163_kynetic_billing.sql`. All amounts integer minor units, currency `USD` in v1.

`billing_plans`: `id uuid pk`; `tenant_id uuid not null` (the client tenant); `deal_id uuid null` (fk `deals` via composite key as the existing terms do); `name text not null`; `setup_minor bigint not null check >= 0`; `setup_schedule jsonb not null default '[]'` (array of `{label, amount_minor, trigger: 'on_start'|'on_go_live'|'date', due_on?}`; deposit and milestone shape is configurable per client; sum must equal `setup_minor`, enforced in the service and by a check function); `monthly_minor bigint not null check >= 0`; `billing_start_date date null`; `grace_days integer not null` (no default; admin must type it; OQ-3-04); `status text not null default 'draft'` check in (`draft`,`active`,`ended`); `created_by`, `created_at`. No default amounts, no seed rows.

`billing_subscriptions`: `id`, `tenant_id` (client), `plan_id fk`, `stripe_customer_id text`, `stripe_subscription_id text unique`, `state text not null` check in (`pending`,`active`,`past_due`,`grace`,`suspension_proposed`,`suspended`,`canceled`), `current_period_end timestamptz null`, `past_due_since timestamptz null`, `last_event_provider_created timestamptz null`, `created_at`, `updated_at`.

`billing_invoices` (mirror of Stripe invoices): `id`, `tenant_id`, `subscription_id null`, `stripe_invoice_id text unique`, `kind` (`setup`,`monthly`,`other`), `amount_due_minor`, `amount_paid_minor`, `currency`, `status` (`open`,`paid`,`void`,`uncollectible`), `hosted_invoice_url text null`, `due_on date null`, `paid_at null`, `created_at`.

`billing_actions` (human checkpoints): `id`, `tenant_id`, `kind` (`start`,`suspend`,`resume`,`cancel`,`change_amount`), `proposed_by` (user or `system`), `payload jsonb`, `status` (`proposed`,`approved`,`rejected`,`expired`), `decided_by null`, `decided_at null`, `created_at`.

Existing: `tenant_billing.stripe_customer_id` reused; `tenant_billing_modules` snapshots stay the per-module list price reference and are not changed. **Conflict to resolve (OQ-3-03):** `crm/src/server/billing/index.ts` exports `FOUNDING_REFERENCE` with hard-coded dollar text ("$6,500 setup ... $1,500 per month") and `agency_invoice_drafts_provider_check` allows only `'stub'`. This spec does not use the constant and leaves the check alone (drafts remain stub); the constant should be removed or labeled historical by Abdullah's decision on DN-19.

Rollback: drop the four tables; `tenant_billing.stripe_customer_id` values created in test mode are cleared by a documented script, never by the migration.

## 4. Tenant isolation and RLS

All four tables: admin role only (matches SECURITY F-99: owner, staff and VA get 403, same rule as `getTenantBilling`). The client sees none of these tables; the client's own billing page, if shown, is a view of `billing_invoices` selected through a SECURITY DEFINER function limited to their `tenant_id` and to columns `kind, amount_due_minor, status, due_on, hosted_invoice_url` (OQ-3-08 asks whether clients see it at all). Tests: owner of tenant A gets 403 on every route; direct select as tenant role returns zero rows.

## 5. API surface

| Route | Auth | Input | Output | Errors | Limit | Idempotency |
|---|---|---|---|---|---|---|
| `POST /api/admin/billing/plans` | admin session, or admin key scope `billing:write` (MCP draft only) | plan fields | plan (draft) | 400 sum of schedule != setup_minor | 30/min | by `(tenant_id, deal_id)` while draft |
| `POST /api/admin/billing/plans/[id]/start` | admin session only (human click; service tokens get 403) | `{confirmAmounts:{setup_minor, monthly_minor}}` must equal the plan | `{subscriptionId}` | 409 not draft, 400 amounts do not match, 403 live key present | 6/min | Stripe idempotency key `plan-<id>-start` |
| `GET /api/admin/billing/clients/[tenantId]` | admin or `billing:read` | | state, invoices, next actions | | 60/min | |
| `POST /api/admin/billing/actions/[id]/decide` | admin session | `{decision}` | action | 409 already decided | 30/min | |
| MCP `get_client_billing`, `get_platform_billing` (exist) | `billing:read` | | read | | | |
| MCP `create_billing_plan_draft` (new) | `billing:write`, drafts only | | draft | cannot call start | | |

No MCP tool can start billing, change an amount or suspend.

## 6. Events and jobs

Events (v1, same transaction as the write): `billing.plan.created|started`, `billing.invoice.paid|failed`, `billing.subscription.changed`, `billing.past_due`, `billing.suspension.proposed`. Subscribers: ledger poster (idempotent by Stripe event id), admin notification, tenant-zero KPI rollups (cash collected this month, MRR from `billing_subscriptions` with state `active`; DN-17). Queue `billing.daily` (payload `{}`): walks `past_due` subscriptions, advances `past_due` to `grace` when `now - past_due_since` exceeds nothing (grace starts at first failure) and to `suspension_proposed` when `grace_days` have elapsed. Never auto-suspends. Retry `retrying`; exhaustion alerts admin.

Stripe events handled [K]: `customer.subscription.created|updated|deleted`, `invoice.created|finalized|paid|payment_failed|voided|marked_uncollectible`, `charge.refunded`, `charge.dispute.created`. Stripe's own retry schedule (Smart Retries) is left on; the portal does not run its own card retries.

## 7. Outbound and consent

Stripe may email receipts to the client billing contact if enabled in Stripe settings; that is a Stripe-side setting recorded in the smoke checklist and left off in test mode. Any portal-originated dunning message to a client goes through SPEC-3-09 and `outbound/gate.ts` (module key `billing_notices`); this spec sends none. The existing `agency_dunning_drafts` remain drafts.

## 8. Flags and kill switches

`PAYMENTS_ENABLED` false; `STRIPE_MODE` must equal `test` and the service refuses to start billing when a key beginning `sk_live_` or `rk_live_` is configured, or when a webhook says `livemode:true`; `PAYMENTS_LIVE_ALLOWED` false. Per-plan `status`. Turn-on: Abdullah, for test mode by setting the test key himself (never pasted in chat), live only by a separate named yes.

## 9. Provider contract

Uses `PaymentProvider` in `platform` mode (Kynetic's own Stripe account, not Connect). Methods used: create customer, create price from typed amounts (inline price data), create subscription, create one-time invoice for each setup installment, read invoice and subscription, list balance transactions. Stub: fixtures. Real (test): timeouts 15 s writes, 10 s reads; every create carries an idempotency key derived from plan id and step; Stripe 402 card errors map to `billing.invoice.failed`, 429 retries, 5xx retries then admin alert; no silent partial start: the start action is a saga, recorded step by step in `billing_actions.payload`, resumable and safe to re-run (each step checks Stripe by idempotency key first).

## 10. UI states

Admin client page, tab Billing (extends the existing billing tab). Elements: plan card, "Start billing" (dialog repeating typed amounts and "TEST MODE" banner), invoice list, state chip, pending actions list.

| State | Copy |
|---|---|
| loading | skeleton |
| empty | "No billing plan yet. Create one from the signed deal." |
| error | "Could not load billing. Retry." |
| partial | invoices load, Stripe link unavailable: show rows without link |
| success | state chip Active / Past due / Grace / Suspension proposed / Suspended |
| no permission | 403 for non-admin |
| module off, flag off | banner "Payments are off. Test mode only." |
| phone width | stacked cards; dialog full screen |

A persistent "TEST MODE" ribbon shows while `STRIPE_MODE=test`. WCAG 2.2 AA.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Start saga fails midway | "Billing partly started. Resume." | step recorded | resume button | admin | resume re-runs safely |
| Duplicate webhook | none | idempotent | | | |
| Payment fails | state `past_due`, invoice `open` | event | Stripe's | admin notification | wait or contact client |
| Grace elapsed | suspension proposed, nothing happens until admin approves | action row | | admin | approve or extend |
| Client disputes | `charge.dispute.created` posts entry, state flagged | | | immediate admin alert | respond in Stripe (outside portal) |
| Amount typed wrong | dialog compares to plan; mismatch blocks | | | | edit draft plan |
| Subscription canceled in Stripe dashboard | state `canceled` from webhook | | | admin | recreate plan |
| Live key found | refuse, alert | `billing.live_key_refused` | | immediate | remove key |
| Clock | period boundaries use Stripe timestamps | | | | |

## 12. Security and privacy

Data classes: client business contact (name, email, address) sent to Stripe as customer data; Stripe ids; amounts. Keys: Stripe secret key in runtime env or `tenant_secrets` for tenant zero, set by Abdullah by script, never in chat, git or logs. Not stored: card data. Retention: follows the ledger (SPEC-3-07). Deletion: client deletion keeps billing rows (legal retention, OQ-3-07) with contact fields blanked.

## 13. Compliance

Auto-renewal and recurring-charge disclosure rules vary by state (contract language, counsel, tied to KI-002 Terms review; OQ-3-05). Sales tax on Kynetic's own services depends on state (SPEC-3-10 note). No outreach laws apply because nothing is sent.

## 14. Observability

Metrics: active subscriptions, MRR, past-due count, grace count, failed payments per week, invoices paid per month. Alerts `billing_past_due_over_grace`, `billing_live_key_refused`, `billing_saga_stuck` (more than 1 hour). Screens: agency Today KPI tiles (cash collected this month, MRR, clients at risk) read from these tables.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-3-02-A1 | integration | `crm/tests/integration/money/kynetic-billing.test.ts` | schedule sum must equal setup; no default amounts exist (seed scan) |
| SPEC-3-02-A2 | integration | same | start requires admin session and matching confirm amounts; service token gets 403 |
| SPEC-3-02-A3 | integration | same | start is idempotent: running twice creates one Stripe customer and one subscription (stub call log) |
| SPEC-3-02-A4 | integration | same | saga interrupted at each step resumes to the same end state |
| SPEC-3-02-A5 | flow | `crm/tests/flow/kynetic-billing-month.test.ts` | paid invoice posts ledger entries; failed renewal sets `past_due`, then grace, then proposes suspension, never suspends alone |
| SPEC-3-02-A6 | integration | same | live key or `livemode:true` refused |
| SPEC-3-02-A7 | integration | `isolation.test.ts` | client owner gets 403 and zero rows on all billing tables |
| SPEC-3-02-A8 | unit | `crm/tests/unit/money/billing-state.test.ts` | state machine transitions and invalid ones rejected |
| SPEC-3-02-A9 | integration | kynetic-billing.test.ts | MCP draft tool cannot start billing |
| SPEC-3-02-A10 | smoke | manual, Stripe test mode, recorded in this spec | customer, subscription, setup invoice, pay with test card, refund, ledger matches |

## 16. Acceptance

1. No default price exists (A1). 2. Only an admin human click starts billing (A2, A9). 3. Starting twice does nothing extra and an interrupted start resumes (A3, A4). 4. A failed payment never suspends a client automatically (A5). 5. Live mode cannot be reached (A6). 6. Clients cannot see Kynetic's billing tables (A7). 7. Test-mode month reconciles (A10, with SPEC-3-07-A7).

## 17. Rollout and rollback

Order: migration 1163; deploy with flags off; Abdullah sets the Stripe test key by script; enable for one tenant-zero test client; run smoke A10; record result here. Runbook: `docs/runbooks/deploy.md`. Rollback: flags off; Stripe test objects can stay; tables additive. Loses nothing real (test mode).

## 18. Open questions

OQ-3-03 (FOUNDING_REFERENCE constant, DN-19), OQ-3-04 (grace days and whether suspension is ever automatic), OQ-3-08 (does a client see their Kynetic invoices in the portal), OQ-3-05 (counsel: recurring-charge terms), DN-19 pricing (blocks nothing here because amounts are typed).
