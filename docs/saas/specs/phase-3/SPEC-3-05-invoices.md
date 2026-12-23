# SPEC-3-05: Invoices and payment links

```
Module: Invoices and payment links     Spec id: SPEC-3-05
Phase: 3                               Status: draft
PRD ids: none yet                      Known issues touched: none
Depends on: SPEC-3-03, SPEC-3-04, SPEC-3-07, SPEC-3-01   Amends: PHASE-3-MONEY.md SPEC-3-05 row
Approved by / date:
```

Shared conventions: `INDEX.md`.

## 1. Purpose and non-goals

A client creates an invoice (from an accepted quote or from scratch), sends it, the customer views and pays it (online through the client's own processor, or recorded by hand through Manual), and every state change is tied to the ledger. States: draft, sent, viewed, partially paid, paid, refunded (full or partial), void. Non-goals: no recurring client invoices (later); no automatic charging of saved cards; no collections beyond the first reminder (SPEC-3-09); no tax engine (SPEC-3-10); no processor fee handling beyond recording what the processor reports; no commercial retainage or AIA-style pay applications (later extension).

## 2. Information flow

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Create from quote or blank | client staff | `invoices`, `invoice_lines` | none | module `invoices` | `invoice.drafted` |
| Issue (number assigned, totals frozen) | staff | `invoices.status=sent`, ledger (debit receivable, credit revenue) | adapter `createPaymentRequest` | `PAYMENTS_ENABLED` | `invoice.issued` |
| Send link | staff click | `invoice_deliveries` | email or SMS through gate | gate, `INVOICES_SEND_ENABLED` | `invoice.sent` |
| Customer views | public page | `invoice_views` | none | none | `invoice.viewed` |
| Customer pays at processor | processor | via SPEC-3-01 | processor | verified webhook only | `money.payment.succeeded` |
| Manual payment recorded | staff | `payments(verified=false)`, ledger | none | permission | `invoice.payment_recorded` |
| Refund | owner click | `refunds`, ledger | adapter `refund` | human click, permission | `money.refund.created` |
| Void | staff | `invoices.status=void`, reversing entries | adapter cancels link | | `invoice.voided` |

## 3. Data model

Migration `1165_invoices.sql`.

`invoices`: `id`; `tenant_id`; `number text` unique `(tenant_id, number)` assigned at issue only (gapless per tenant via a counter row locked `for update`); `quote_id null`; `contact_id`; `deal_id null`; `schedule_milestone_id null` (SPEC-3-06); `kind` (`invoice`,`deposit`,`milestone`); `status` check in (`draft`,`sent`,`viewed`,`partially_paid`,`paid`,`void`); `currency` USD; `subtotal_minor`, `tax_minor`, `total_minor`, `amount_paid_minor` (derived, maintained by posting function, check `<= total_minor`), `amount_refunded_minor`; `due_on date`; `issued_at`, `paid_at`, `voided_at`; `connection_id null` (which processor connection created the link); `provider_external_id text null`; `payment_url text null`; `terms_text`; `created_by`; timestamps; `deleted_at`.

`invoice_lines`: as `quote_lines` plus `quote_line_id null`.

`payments`: `id`; `tenant_id`; `invoice_id`; `connection_id`; `provider_external_id text null` unique `(connection_id, provider_external_id)`; `amount_minor bigint check > 0`; `method text` (`card`,`bank`,`cash`,`check`,`other`); `verified boolean`; `reference text null`; `proof_file_key text null`; `status` (`succeeded`,`failed`,`disputed`); `received_at`; `recorded_by null`.

`refunds`: `id`, `tenant_id`, `payment_id`, `amount_minor check > 0`, `reason text`, `provider_external_id null`, `status` (`pending`,`succeeded`,`failed`), `requested_by`, `created_at`. Sum of refunds per payment cannot exceed the payment (checked in the posting function).

`invoice_deliveries`: id, tenant_id, invoice_id, channel, gate_decision jsonb, sent_at, provider_message_id. `invoice_views`: id, tenant_id, invoice_id, viewed_at, ip_hash. `invoice_links`: token hash as in quotes.

Rollback: drop in reverse; ledger rows remain by design (the ledger outlives invoices, so rollback after real money is refused by runbook).

## 4. Tenant isolation and RLS

By `tenant_id`; client users with `invoices` permission read and write; refund and void require owner or `payments:refund`. Public view uses SECURITY DEFINER function by token hash returning customer-safe fields. `payments` and `refunds` are insert-only for the app role except status transitions by the worker role (status columns only, via function). Tests as SPEC-3-04 plus: staff without `payments:refund` cannot create a refund.

## 5. API surface

| Route | Auth | Notes |
|---|---|---|
| `GET/POST /api/invoices`, `GET/PATCH /api/invoices/[id]` | client user, scope `invoices:read|write` | PATCH only on drafts |
| `POST /api/invoices/[id]/issue` | client user session | freezes totals; creates processor request when a connection with `invoice` or `paymentLink` capability is default; Manual path issues without a link |
| `POST /api/invoices/[id]/send` | client user session only | gate; idempotent per `(invoice, channel, day)` |
| `POST /api/invoices/[id]/payments` | client user | Manual record; `{amount_minor, method, reference, received_at, proof?}`; 400 over balance; idempotency key header required |
| `POST /api/invoices/[id]/refunds` | owner session only; never service tokens | `{payment_id, amount_minor, reason, idempotencyKey}`; adapter refund then ledger on verified event (Manual: immediate record) |
| `POST /api/invoices/[id]/void` | owner or `invoices:void` | refused when any payment succeeded unless refunded to zero |
| `GET /i/[token]`, `GET /api/public/invoices/[token]` | public | shows total, balance, Pay button (`payment_url`) or "Pay your contractor directly" instructions for Manual; rate limit 30/min |
| MCP `list_invoices`, `get_invoice` | `invoices:read` | read only; no create, send, refund or void tool (guardrail) |

Important rule repeated: the return from the processor's payment page lands on `/i/[token]?return=1`, which only shows "Checking your payment..." and polls `readStatus`; it never changes state.

## 6. Events and jobs

Events v1: `invoice.drafted|issued|sent|viewed|partially_paid|paid|voided|payment_recorded`, `money.payment.*`, `money.refund.*` (from SPEC-3-01). Subscribers: ledger poster (idempotent by transaction key), customer receipt sender (through the gate, module `invoices`, purpose transactional), owner notification, deal stage hook (paid deposit moves the deal when the tenant enabled it, existing pipeline rule). Queue `invoice.reminder.first` (payload `{invoiceId}`) schedules the single first reminder at `due_on + 1 day` in tenant time if still unpaid; later reminders belong to SPEC-3-09. Retry policy `retrying`; exhausted jobs alert the tenant owner via notification and admin via monitor.

## 7. Outbound and consent

Everything customer-facing passes `outbound/gate.ts`: invoice link send, payment receipt, first reminder. Module key `invoices` (new `OutboundModule` value). Consent basis: existing customer relationship for a purchased job; SMS needs a stored consent record, otherwise the screen offers email or "Copy link". Quiet hours 8 am to 9 pm tenant-local plus state rules; tenant `opt_out` and DNC honoured. Receipts are sent once per payment (idempotent by payment id). First reminder is allowed to be automatic unless the owner set `invoices.first_reminder` to false (default ON since 2026-12-23, Abdullah); it still passes the gate and `INVOICES_SEND_ENABLED`. No AI-composed text is sent without the owner's template approval.

## 8. Flags and kill switches

`PAYMENTS_ENABLED`, `INVOICES_SEND_ENABLED` (default false), `OUTBOUND_ENABLED`, tenant module `invoices` (default off), tenant setting `invoices.first_reminder` (default on), per-connection `revoked`. Refund endpoint also needs `REFUNDS_ENABLED` (default false) so a refund can be switched off alone.

## 9. Provider contract

Uses `createPaymentRequest`, `readStatus`, `verifyWebhook`, `parseEvent`, `refund`, `capabilities` of SPEC-3-03. Stub: deterministic link `https://stub.pay.invalid/<id>`, settle through test helper that posts a signed fixture event. Real behavior per adapter spec. Timeouts and error mapping as SPEC-3-03. A refund creates a `refunds` row `pending`, calls the adapter with idempotency key `refund-<id>`, and becomes `succeeded` only on the verified event (or immediately for Manual, labeled unverified).

## 10. UI states

Screens: Invoices list, Invoice editor and detail, Public invoice page, Record payment dialog, Refund dialog.

| State | Staff screens | Public page |
|---|---|---|
| loading | skeleton | skeleton |
| empty | "No invoices yet." | n/a |
| error | "Could not load. Retry." | "This link is not valid or has expired." |
| partial | payments list loads, processor status delayed: chip "Waiting for confirmation" | "Checking your payment..." up to 60 s then "We will email you when it clears." |
| success | chip Paid with date and method; Manual shows "Recorded by you, not verified automatically" | "Paid. Thank you." and receipt |
| no permission | buttons hidden (refund, void) | |
| module off, flag off | "Invoices are not switched on." Send disabled with reason | "This invoice is not available." |
| overdue | red chip with days, first reminder status | balance and Pay button |
| phone width | cards; Pay button full width 44 px | |

Refund dialog repeats the amount and the customer and requires the owner to type the amount. WCAG 2.2 AA.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Payment succeeded, webhook delayed | "Waiting for confirmation" | pending | reconciliation catches within a day | warn after 1 h | replay webhook or wait |
| Duplicate webhook | none | idempotent | | | |
| Processor link creation fails | invoice stays `draft` with error | | manual retry | | retry |
| Customer pays then disconnects client processor | payment still recorded (event may fail routing) | | | `unrouted` | reconnect, replay |
| Partial payment | status `partially_paid`, balance shown | | | | |
| Overpayment (payment above balance) | recorded, flagged `overpaid`, never auto-refunded | | | owner notified | owner decides refund |
| Refund fails at processor | refund `failed`, nothing posted | | | owner notified | retry |
| Dispute | payment `disputed`, ledger entry, owner alert | | | immediate | owner responds at the processor |
| Currency mismatch event | rejected, alert | | | | |
| Tenant suspended | invoice pages still show and still accept payment (a customer must not be blocked by Kynetic's billing dispute) | | | admin | |
| Timezone | `due_on` is a date in tenant timezone | | | | |

## 12. Security and privacy

Data classes: customer name, address, email, phone, job description, amounts, last4 and brand of card as given by the processor (never full numbers). Tokens hashed, 32 random bytes, expire when invoice is paid plus 90 days or voided. Proof files in R2 with signed short-lived URLs, tenant-prefixed keys. Never logged: tokens, processor payloads, contact fields with amounts. Retention: financial records (OQ-3-07); views 13 months.

## 13. Compliance

CAN-SPAM transactional email rules (accurate headers, the postal address in footer) [K]; TCPA for SMS (consent, STOP handling, quiet hours) enforced by the gate; Twilio A2P approval is not permission for cold SMS (project rule), and invoice SMS goes only to existing customers with consent. State rules on invoice contents and lien notices are the client's responsibility. Counsel items OQ-3-05.

## 14. Observability

Metrics: invoices issued, paid, overdue, days to pay (median), refund rate, webhook-to-paid lag. Alerts `invoice_overpaid`, `refund_failed`. Screens: client Money tile (outstanding, paid this month); admin per-tenant health.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-3-05-A1 | integration | `crm/tests/integration/money/refunds.test.ts` | a refund creates offsetting ledger entries and edits no existing row |
| SPEC-3-05-A2 | flow | `crm/tests/flow/invoice-payment.test.ts` | issue, send (stub), pay via signed fixture, invoice `paid`, ledger balanced, receipt sent once |
| SPEC-3-05-A3 | integration | `crm/tests/integration/money/invoices.test.ts` | the return redirect URL never changes state; only the verified event does |
| SPEC-3-05-A4 | integration | same | partial payment then second payment reaches `paid`; overpayment flagged, no auto refund |
| SPEC-3-05-A5 | integration | same | refund over the payment amount or by non-permitted user refused; service token refused |
| SPEC-3-05-A6 | integration | same | gate refusal (no consent, quiet hours) blocks send and records the decision |
| SPEC-3-05-A7 | integration | same | invoice numbers are gapless and unique under concurrent issue (20 parallel) |
| SPEC-3-05-A8 | integration | `isolation.test.ts` | tenant A cannot read B invoices, payments, refunds |
| SPEC-3-05-A9 | flow | `crm/tests/flow/manual-payment.test.ts` | Manual payment recorded, labeled unverified, ledger `verified=false` |
| SPEC-3-05-A10 | integration | invoices.test.ts | void with a succeeded payment refused |
| SPEC-3-05-A11 | guard | `crm/tests/guards/gate-only.test.ts` | receipt and reminder paths call the gate |
| SPEC-3-05-A12 | flow | `crm/tests/flow/billing-defaults.test.ts` | first reminder is on by default: one reminder the day after the due date, through the gate, never a second |
| SPEC-3-05-A13 | flow | same | `INVOICES_SEND_ENABLED` off sends nothing even with the reminder on |
| SPEC-3-05-A14 | flow | same | a tenant that sets `invoices.first_reminder` to false gets no reminder |

## 16. Acceptance

1. A refund never edits history (A1). 2. Only verified events mark online payments (A3). 3. A paid invoice has balanced ledger entries and one receipt (A2). 4. Over- and part-payments are handled without auto money movement (A4). 5. Refund and void are human-only and permissioned (A5, A10). 6. No send bypasses the gate (A6, A11). 7. Invoice numbers have no gaps or duplicates (A7). 8. Manual payments are always labeled unverified (A9).

## 17. Rollout and rollback

Order: migration 1165, module off, tenant zero demo data in stub, then a Stripe or Manual connection for one client in test mode, smoke: create, pay with test card, refund, ledger (named approval for any live charge). Rollback: flags off and module off; refuse table drops once real payments exist. Later extension (not this build): commercial retainage and progress billing as additive columns `retainage_pct` and a `pay_applications` table, own spec.

## 18. Open questions

OQ-3-02 (first client processor), OQ-3-05 (counsel), OQ-3-10 (receipt wording and whether to send receipts by SMS), OQ-3-07 (retention).
