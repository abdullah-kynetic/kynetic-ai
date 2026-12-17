# T3-C build notes: quotes, invoices, deposits and milestones backend

Built 2026-12-16 on branch `claude/t3-c`. Specs: SPEC-3-04, SPEC-3-05, SPEC-3-06. Migrations 1175 (quotes), 1176 (invoices), 1177 (payment schedules).

## What exists

- `crm/src/server/quotes/`: totals (integer cents, half-up), gapless numbering, quote service (draft, update, void, reissue, extend), send (user session only, through the gate, off unless `QUOTES_SEND_ENABLED`), public view/accept/decline by hashed token, daily expiry.
- `crm/src/server/invoices/`: invoice service, ledger postings (idempotent keys), manual and verified payments, refunds (owner only, off unless `REFUNDS_ENABLED`), send/receipt/first reminder (through the gate, off unless `INVOICES_SEND_ENABLED`), public view and return check, quote-to-invoice, payment schedules and milestones, hourly `money.sweep` job.
- API routes under `/api/quotes`, `/api/invoices`, `/api/schedules`, and public `/api/public/quotes/[token]` and `/api/public/invoices/[token]`. Owner-only actions `payments.refund` and `invoices.void` added to the permission matrix.
- Nothing here sends to a customer on its own. No code path issues or sends an invoice because a milestone came due (guard test `no-auto-send`). Every customer send goes through the outbound gate (guard test `gate-only`).

## Deviations from the specs (please confirm)

1. Public pages use a SECURITY DEFINER token resolver plus a system-role tenant context (the booking-link pattern), not the spec's `quote_public_view` and `quote_public_accept` functions. Same effect: the token hash is the only key and the page gets customer-safe fields.
2. Schedule triggers use `trigger_stage_id` (pipeline stages have no key). A deleted stage nulls the trigger and the schedule shows `triggerStageMissing`.
3. `payments` and `refunds` have no foreign key to a connection table, because T3-B built adapters without a `payment_connections` table.
4. Optional quote lines are excluded from totals in v1.
5. Milestone invoices are tax-inclusive: one line, tax 0.
6. A send during quiet hours is refused with a `retryAt` instead of queued (SPEC A6).
7. One hourly queue `money.sweep` covers quote expiry, date-triggered milestones and the opt-in first reminder, instead of three queues. Receipts are sent by a subscriber on `invoice.payment_recorded`.
8. New module keys `quotes` and `invoices` were added to `module_catalog` (migration 1175), so the gate can check them per tenant. Tests that counted modules or listed tables were updated for that. The 1097 idempotence test now skips its own constraint swap, because re-running it would narrow the key check below rows that exist.
9. Owner notices reuse the `action_needed` notification type.
10. MCP tools and service-token scopes (`quotes:read` and similar) are not built here; the MCP server lives in a separate package.
11. The customer pages (`/q/[token]`, `/i/[token]`) are UI and belong to T3-D. The links the senders write already point at those paths.

12. Journal order: forms (1220) merged first and also rewrites the module key check, so 1175-1177 are listed after 1193 in the migration journal and their check lists every key including `forms`. Any later module migration must list all keys too.

## Questions for Abdullah

- Q1: Should a quote accepted by the customer convert to a draft invoice automatically? Built as opt-in per tenant (`quotes.auto_convert`, default off). On-accept deposit milestones always draft, never issue.
- Q2: Is the opt-in first reminder (one text or email the day after the due date) wanted at all? Built, off until the tenant opts in and `INVOICES_SEND_ENABLED` is on.

## Still off, by design

`PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`, `QUOTES_SEND_ENABLED`, `INVOICES_SEND_ENABLED`, `REFUNDS_ENABLED` all default false. Stripe stays in test mode. No deploy.
