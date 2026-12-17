# BUILD-NOTES T3-E: usage rebilling, collections, tax notes (2026-12-17)

Built by the landing thread from SPEC-3-08, 3-09 and 3-10. The older coordinator's T3-E thread never pushed its work, so this is a fresh build from the specs. Migrations 1370 (`rebill_*`), 1371 (`collection_*`, module key `collections`) and 1372 (`tenant_tax_settings`). Both new flags are off: `USAGE_REBILL_ENABLED`, `COLLECTIONS_SEND_ENABLED`. `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` are unchanged. Nothing in the tests sends real email or text or charges money.

## What works

- **Rebilling (SPEC-3-08).** Admin creates a rule per client and meter (inactive), activates it by typing back the rule's own sentence, and the monthly close (2nd of the month, 04:00 UTC, scheduled only while the flag is on) writes a preview with one explained line per meter plus correction lines for earlier approved months. Approval is session only, needs the total typed back and an acknowledgement when some days have unknown cost, then creates Stripe invoice items (stub in tests) keyed per line. Approved and invoiced runs are frozen by trigger. Cost report for DN-11 at `/api/admin/rebill/cost-report`.
- **Collections (SPEC-3-09).** Hourly job opens a case for each overdue unpaid invoice and drafts the next reminder from fixed templates. Every reminder waits for the owner's approval; only the first, and only when the owner turns on "send the first reminder automatically", goes out on its own. Sends go through `sendSms` or `sendEmailToContact` (the outbound gate) with module `collections`, re-check the invoice, case and caps right before sending, and are claimed so two calls send once. A payment, pause, dispute or close cancels anything waiting. Caps: 5 days apart and 5 per invoice, owner can tighten only.
- **Tax (SPEC-3-10).** `GET/PUT /api/settings/tax`. No default rate. The first save must accept the fixed tax note; a quote or invoice with tax cannot be sent or issued until it is accepted. Refunds now give back the tax pro rata (remainder on the last refund), and a void after full refunds no longer reverses that tax twice.

## Departures from the spec (decisions.md, 2026-12-17)

1. **SMS rebilling is pass-through only.** `usage_daily` has no `sms_segments` (OQ-3-11), so a per-unit or overage SMS rule is refused.
2. **Email has no stored cost.** Message cost is counted once on the SMS meter; email rules can only be per-unit. LLM rules are cost-based only (pass-through or markup), since there is no unit count.
3. **Periods are UTC calendar months** with minutes rounded up on the month total (OQ-3-14, as the spec recommends).
4. **Fixed reminder templates** in `server/collections/templates.ts` instead of owner-edited templates. The owner can edit a draft before approving; an edit with a banned phrase is refused.
5. **Extra columns and states:** `collection_actions` has `cancelled` and `sending` (a short claim) states, plus `warning` and `retry_at`; cases keep `reminders_sent` and `last_sent_at` for the caps.
6. **No `collections.send` queue.** Approving sends straight away through the same gate-checked function; blocked and stalled sends are retried by the hourly job.
7. **The payment hook runs inside the payment's own transaction** (`invoices/payments.ts` calls `onInvoicePaymentTx`), so a payment and the cancel of a waiting reminder commit together.
8. **Approve is owner only.** A staff permission `collections:approve` is not built.
9. **Tax default rate cap is 3000 basis points** as the spec says, but a quote or invoice still accepts at most 2500 (SPEC-3-04). A default above 2500 cannot be used on a document. Pick one number.
10. **Tax note gate covers quote send and invoice issue**, not drafting, as the spec says. Test fixtures now record the note as accepted for tenant A by default.

## Not built yet

- Screens: admin rebill pages, collections cases and approval, Settings Tax. Routes exist.
- MCP read tools for rebill runs, collections and tax settings.
- STOP replies showing "Customer opted out of texts" on the case (the gate already refuses the send).

## Open questions for Abdullah

- DN-11 and DN-19: prices, markups and allowances per client (the mechanism assumes none).
- OQ-3-11: who adds `sms_segments`.
- OQ-3-12: confirm the reminder caps (5 days, 5 reminders, cadence 7, 14, 30 days).
- OQ-3-14: UTC months, or each client's local month.
- OQ-3-05: counsel on collections wording, FDCPA scope, unsubscribe on reminders, and whether Twilio and ElevenLabs allow resale at a markup.
- Overlap: invoices already have an opt-in first reminder (`first_reminder`, SPEC-3-05). With collections on as well, a customer could get both. Suggest turning the invoices one off for clients who use collections, or folding it into collections step 1.
- Fixed templates: keep them, or let owners write their own (still checked for banned phrases)?
