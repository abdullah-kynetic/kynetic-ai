# Phase 3: Money

Goal: two money flows, kept apart. (1) Kynetic bills its clients (setup fee, monthly fee, usage). (2) Each client sends quotes and invoices and takes deposits and payments from their own customers. Estimate 4 to 6 weeks [proposal]. Today there is no Stripe SDK, webhook, or checkout in the code [audit], so this is built from zero, with webhook ingest proven first.

Entry: Phase 2 exit; DN-03 (DN-02 answered: processor-agnostic, see SPEC-3-03). Stripe facts are [K] until checked against current Stripe documentation as the first task.

## Hard rules

- Card data never touches our servers or logs: hosted checkout and payment links only, so we stay out of card-data scope [K].
- Money state changes only from verified Stripe webhooks, never from a redirect page.
- Every money-moving action by an agent or automation requires a human checkpoint (project guardrail: no autonomous high-risk financial action).
- All amounts are integer minor units plus ISO currency; no floats anywhere.

## Specs

| Spec id | Module | Summary |
|---|---|---|
| SPEC-3-01 | Stripe webhook ingest | Signature verification, `webhook_events` dedupe by event id, out-of-order handling, replay tool (MCP `replay_webhook` exists [code]) |
| SPEC-3-02 | Kynetic billing | Customer per client, subscription (monthly), one-time setup invoice, deposit and milestone schedule configurable per client (pricing is not set yet; no amounts are assumed in this spec); dunning; pause on non-payment with a grace rule |
| SPEC-3-03 | Payment adapters | DN-02 answer (2026-12-11): the client keeps whatever processor they already use. One `PaymentProvider` interface (create payment link or invoice, read payment status, receive verified webhook, refund, disconnect, health). Stripe Connect is the first adapter; others follow by client demand. Connection state per client per processor |
| SPEC-3-04 | Quotes and estimates | Line items, tax, expiry, public view and accept page, signed acceptance record, becomes an invoice or deposit request |
| SPEC-3-05 | Invoices and payment links | Draft, send, view, pay, partial, refund, void; reminders through the gate |
| SPEC-3-06 | Deposits and milestone payments | Schedule tied to job stages (S8, S18) |
| SPEC-3-07 | Ledger | Append-only `ledger_entries` per tenant; every Stripe event maps to entries; reconciliation report that must equal Stripe's balance transactions |
| SPEC-3-08 | Usage rebilling | Meter SMS segments, voice minutes, LLM tokens from `client-usage/` into billable line items with a visible markup rule; depends on DN-11 |
| SPEC-3-09 | Collections | Overdue reminders (S17) with human approval for anything past the first reminder; quiet hours and consent apply |
| SPEC-3-10 | Tax and compliance notes | Sales tax handling is the client's responsibility unless we adopt Stripe Tax; documented limitation, counsel or accountant question |

## Data model sketch

New: `stripe_customers`, `stripe_connected_accounts`, `quotes`, `quote_lines`, `invoices`, `invoice_lines`, `payments`, `refunds`, `ledger_entries` (append-only, enforced by revoking UPDATE and DELETE from app roles), `billing_plans`. RLS on all; webhook handler runs as the worker role.

## Acceptance (examples)

| Id | Acceptance | Level |
|---|---|---|
| SPEC-3-01-A1 | A forged signature is rejected with 400 and stores nothing | integration |
| SPEC-3-01-A2 | Duplicate and out-of-order events leave the ledger identical | flow |
| SPEC-3-07-A1 | The ledger total for a test period equals the sum of Stripe test balance transactions | integration with fixtures, smoke with real test mode |
| SPEC-3-07-A2 | App role cannot UPDATE or DELETE a ledger row | integration |
| SPEC-3-05-A1 | A refund creates an offsetting entry, not an edit | integration |
| SPEC-3-09-A1 | A second overdue reminder is held for approval | flow |

## Failure modes to specify

Payment succeeds but the webhook is delayed; webhook arrives for an unknown tenant; a client disconnects their Stripe account with open invoices; dispute and chargeback; currency mismatch; partial refunds; failed subscription renewal and the grace period before suspending the tenant's modules.

## Smoke

Stripe test mode only until Abdullah approves live: create a customer, subscription, invoice, pay it with a test card, refund it, confirm ledger. A real live-mode charge needs its own named yes.

## Exit gate

Reconciliation matches in test mode across a scripted month; failure-mode drills pass.

## Payment adapters (added 2026-12-11, from DN-02)
Rule: money state changes only from a verified webhook or a verified status read from the client's own processor, never from a redirect page. The portal never holds client funds.

| Adapter | Likely client type | Method | Status |
|---|---|---|---|
| Stripe (Connect, OAuth link to the client's account) | most online-first shops | payment links, invoices, webhooks | first adapter, facts [K] until checked against current docs |
| Square | shops, contractors using Square POS | Square Invoices and Payment Links API, OAuth, webhooks | to verify |
| QuickBooks Payments | clients already on QuickBooks | QuickBooks Online API invoices and payments, OAuth | to verify; ties to the QuickBooks phase-2 idea for AA Auto Body |
| PayPal / Venmo business | small trades | PayPal invoicing API, OAuth, webhooks | to verify |
| Clover, Authorize.net, others | by request | per processor | only when a signed client needs it |
| Manual (record only) | clients paid by check, cash, Zelle, bank transfer | owner marks paid, attaches proof; no webhook | always available, labeled unverified |

Build order: Manual first (needed by everyone), then the processor the first two remodeler clients actually use (ask during their audit call), then Stripe if neither uses it. Do not build an adapter before a signed client needs it. Each adapter gets its own spec from `SPEC-TEMPLATE.md`, a sandbox or test-mode check, and a ledger test (SPEC-3-07) showing the portal total equals the processor's own report. Where a processor has no usable API or webhook, the client falls back to Manual and the screen says "not verified automatically".
Open question for each adapter: which of the client's customers' card data (if any) ever touches us. Target is none; the processor hosts the payment page.

## Kynetic billing its clients (added 2026-12-11, from DN-03)
- **Now:** Kynetic bills its clients through Stripe (Kynetic's own Stripe account). Setup fee and monthly fee are created and collected in Stripe. The portal records what Stripe reports through verified webhooks (SPEC-3-01) and shows each client's billing state; it does not issue Kynetic's invoices itself yet. Amounts are typed per deal because pricing is not set (DN-19); no default price list exists in the docs or the code.
- **Later, follow-on (not in the current build):** Abdullah builds Kynetic's own invoice automation in the portal: invoice creation from a signed deal, scheduled monthly invoices, reminders and dunning, and reconciliation, using the same ledger (SPEC-3-07) and the same payment adapters as client payments. It gets its own spec when he starts it. Until then nothing in Phases 0 to 2 depends on it.
- **Already in the portal and untouched:** agency invoice and dunning drafts (`agency_invoice_drafts`, `agency_dunning_drafts`, `agency_billing_events`) stay as drafts only; nothing sends or charges from them.
- Stripe live mode stays off until Abdullah approves live use. Test mode only until then.
