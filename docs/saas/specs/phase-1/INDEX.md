# Phase 1 specs index (written 2026-12-16 by thread S1)

All specs follow `docs/saas/SPEC-TEMPLATE.md` (18 sections). Status of every spec: draft, not approved. Evidence tags: [code] read in the named file, [K] not verified. Migrations use the Phase 1 range 1110 to 1139 (BUILD-EXECUTION section 1b).

| File | Spec id | Module | Migration | Blocked on |
|---|---|---|---|---|
| SPEC-1-01-twilio-subaccount.md | SPEC-1-01 | Twilio subaccount per tenant | 1110 | Twilio doc check |
| SPEC-1-02-number-purchase.md | SPEC-1-02 | Number purchase and assignment | 1111 | OQ-1-02-2 (offboarding only) |
| SPEC-1-03-a2p-registration.md | SPEC-1-03 | A2P 10DLC registration | 1112 | counsel for real submission |
| SPEC-1-04-inbound-sms.md | SPEC-1-04 | Inbound SMS | 1113 (shared with 1-05) | OQ-1-04-1 (per-tenant token verification) |
| SPEC-1-05-delivery-receipts.md | SPEC-1-05 | Delivery receipts | 1113 | none |
| SPEC-1-06-opt-out.md | SPEC-1-06 | Opt-out (STOP, START, HELP) | 1114 | counsel for START (go-live) |
| SPEC-1-07-inbox-ui.md | SPEC-1-07 | Two-way inbox UI | 1115 | OQ-1-07-1 (MMS only) |
| SPEC-1-08-missed-call-textback.md | SPEC-1-08 | Missed-call text-back | 1116 | counsel for consent basis (go-live) |
| SPEC-1-09-quiet-hours.md | SPEC-1-09 | Quiet hours, state windows, held sends | 1117 | counsel for state table (go-live) |
| SPEC-1-10-recording-disclosure.md | SPEC-1-10 | Recording and disclosure | 1118 | counsel (build blocked past migration) |
| SPEC-1-11-cost-caps.md | SPEC-1-11 | Messaging cost and caps | 1119 | OQ-1-11-1 default cap |
| SPEC-1-AUTO-autonomy-settings.md | SPEC-1-AUTO | Autonomy settings | 1120 | counsel for go-live |
| O-1-run-recorder.md | SPEC-O1 | Runs, steps, links, withRun, redact, correlation | 1121 to 1123 | none |
| O-2-history-tab.md | SPEC-O2 | History tab | 1124 (indexes) | O-1 |

Suggested build order: O-1; 1-01, 1-02; 1-04, 1-05, 1-06; 1-09, 1-11; 1-03 (state machine; real submission later); 1-07; 1-08; 1-AUTO; O-2; 1-10 last.

## Findings that change the Phase 1 plan (all from reading code)
1. Flow map rows C2, C3, C4 say missing or unverified. The code already has signed Twilio status and inbound routes, receipts, inbound storage with dedupe, STOP and HELP handling and replies (`messaging/twilio-hooks.ts`, `twilio-events.ts`, `adapters/sms/twilio.ts`). Real-provider behaviour is untested. Update the map to "stub-tested".
2. `phone_numbers` already exists and is read by the gate, `sms.ts` and the inbound lookup function. SPEC-1-02 extends it instead of creating `tenant_numbers`.
3. Nothing in `src/` writes `phone_numbers` or sets `a2p_status`; there is no CHECK on it, and the adapter type uses a different vocabulary. SPEC-1-03 fixes this.
4. With per-tenant subaccounts, webhook signatures use the subaccount token, but `tenant_secrets` is worker-readable only. See OQ-1-04-1.
5. START and UNSTOP are not handled; the spec decides START restores prior consent only.
6. Spend cap counts calls only, never texts. SPEC-1-11 extends the gate.
7. A quiet-hours block is dropped, never retried. SPEC-1-09 adds held sends.
8. Missed-call text dedup is per call, not per caller per window, and a caller with no consent cannot be texted at all by the gate. Counsel question.
9. Retention in code deletes messages after 24 months, which differs from the DN-22 decision of shorter body retention.

Not done by this thread: no code, no migrations applied, no provider calls, no edits outside `docs/saas/specs/phase-1/`.
