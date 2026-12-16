# Phase 3 open questions (thread S3)

Written by thread S3, 2026-12-16. Each has a recommendation, not a decision. "Blocks" says what cannot be approved or started until it is answered. Items that already have a DN id are repeated here only to show which spec waits on them. DECISIONS-NEEDED.md is not edited by this thread; the coordinator can copy answers there.

| Id | Question | Recommendation | Blocks |
|---|---|---|---|
| OQ-3-01 | Migration numbers. | Settled by BUILD-EXECUTION 1b: Phase 3 owns 1160 to 1189; specs use 1160 to 1169. Closed. | Nothing. |
| OQ-3-02 | Which payment processor will the first two remodeler clients use? Ask during their audit call. | Build Manual first (no answer needed), then that processor, then Stripe Connect only if neither uses it (PHASE-3 build order). | SPEC-3-03 second adapter, thread T3-B step 2. |
| OQ-3-03 | `crm/src/server/billing/index.ts` exports `FOUNDING_REFERENCE` with hard-coded dollars ("$6,500 setup ... $1,500 per month"). DN-19 says no amounts are assumed. Remove it, relabel it historical, or keep? | Relabel as historical and stop displaying it once DN-19 is answered; do not use it in new code. This spec does not touch it. | Nothing in Phase 3 depends on it. |
| OQ-3-04 | Kynetic billing grace: how many days past due before a client's modules are proposed for suspension, and may the system ever suspend without a human click? | Grace days typed per plan, no default; suspension is only ever proposed, admin approves (never automatic). | SPEC-3-02 approval. |
| OQ-3-05 | Counsel and accountant list (ties to KI-002 Terms review): acceptance wording and e-sign (E-SIGN, UETA), cooling-off notices, state deposit caps and licence display on quotes, recurring-charge and auto-renewal disclosure for Kynetic's contract, whether Stripe Connect application fees raise any money-transmission question, FDCPA scope for client reminders, usage resale terms of Twilio and ElevenLabs, unsubscribe on reminders. | Collect these as one counsel email after Phase 1 design as already planned (12-15). Specs ship without legal claims. | Live use of 3-02, 3-04, 3-06, 3-08, 3-09; not building in test mode. |
| OQ-3-06 | Should clients be able to post manual ledger adjustments (for example a write-off or an opening balance)? | No in v1. Corrections are reversing entries created by the service on void, refund or write-off actions only. | SPEC-3-07 approval (needs a yes or a no). |
| OQ-3-07 | Retention of financial records and webhook payloads, and how it interacts with delete-on-request. | Keep ledger, invoices, quotes and acceptances 7 years after tenant end with contact fields blanked on request; webhook payloads 13 months then blanked (DN-22 pending). Accountant or counsel to confirm the 7 years. | SPEC-3-01, 3-07 approval. |
| OQ-3-08 | Does a client see their Kynetic invoices inside their own portal, or only through Stripe's hosted invoice emails and pages? | Not in v1; Stripe-hosted only. Add a read-only view later. | SPEC-3-02 UI scope. |
| OQ-3-09 | What does the first remodeler's real quote and payment schedule look like (options, good-better-best, optional lines, deposit and milestone shape)? | Test the editors against two real examples during their audit call before building SPEC-3-04 and 3-06 UIs. | SPEC-3-04, 3-06 UI approval. |
| OQ-3-10 | Do customers get receipts by email only, or also SMS, and what is the receipt wording? | Email by default, SMS only with stored consent; wording written by Abdullah. | SPEC-3-05 copy. |
| OQ-3-11 | `usage_daily` counts SMS, not SMS segments. Who adds `sms_segments`: the Phase 1 messaging thread or T3-A? | Phase 1 thread (it owns SMS); until then SMS rebilling is pass-through only. | SPEC-3-08 per-unit SMS. |
| OQ-3-12 | Collections caps: one reminder per invoice per 5 days, at most 5 per invoice, cadence 7, 14 and 30 days after due. Confirm or change. | Accept as owner-lowerable defaults, not raisable. | SPEC-3-09 approval. |
| OQ-3-13 | Adopt Stripe Tax or another tax tool later? Are Kynetic's own fees taxable in the client states? | Not in v1; ask the accountant about Kynetic's own taxability. | SPEC-3-10 later extension; SPEC-3-02 live use. |
| OQ-3-14 | Usage rebill period and rounding: UTC calendar months with minutes rounded up on the month total, as written, or tenant-local months? | UTC months, stated on each statement. | SPEC-3-08 approval. |
| DN-11 | Plans and pricing for resold accounts (parked). | Use the cost report from SPEC-3-08 to decide. | SPEC-3-08 approval. |
| DN-19 | Pricing source of truth (open). | Nothing here assumes a price; amounts are typed. | Not a blocker for building mechanisms. |

## Contradictions found while reading

- `PHASE-3-MONEY.md` calls the first entry "DN-03" while DN-02 and DN-03 are both answered in `DECISIONS-NEEDED.md`; the entry line is stale. The specs use the answered text.
- `PHASE-3-MONEY.md` data-model sketch lists `stripe_customers` and `stripe_connected_accounts`; DN-02 makes the model processor-agnostic, so these specs use `payment_connections` and keep Stripe ids in provider columns. The sketch should be updated by whoever owns that file (not edited here).
- `SPEC-TEMPLATE.md` says specs go in `docs/saas/specs/<phase>-<module>.md`; the S3 kickoff says `docs/saas/specs/phase-3/`. The kickoff path was used.
- `BUILD-EXECUTION.md` T3-A lists SPEC-3-07 after 3-01 and 3-02; the ledger has no dependency on them, so this index suggests building it first.
