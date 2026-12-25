# Referral requests (`referral_requests`)

Job: ask happy past clients with documented consent to refer someone, through the gate. Spec: `docs/saas/specs/referral-requests/SPEC-RR-01-referral-requests.md`. Flag `REFERRAL_REQUESTS_ENABLED` (off), stub senders. Fixed template, no reward wording, no AI step.

| Row | Must get right | Launch-blocking bar | Good enough bar | Stub check |
|---|---|---|---|---|
| referral-R1 | Audience | Only a contact marked happy can be queued; unmarked gives `not_in_audience`; removing the mark cancels the queued request (A1) | Reason text clear in the UI | exists: `tests/integration/referral-requests.test.ts` |
| referral-R2 | Past client only | Won deal or completed appointment older than the minimum qualifies; recent job, open deal or none gives `not_past_client` (A2) | Minimum age is a setting | exists: `tests/integration/referral-requests.test.ts` |
| referral-R3 | Documented consent | No consent row, consent without wording, revoked grant, opt-out and DNC are each refused with a reason and write no request (A3) | Channel order falls back to the other channel (A5) | exists: `tests/integration/referral-requests.test.ts` |
| referral-R4 | Ask window | A second request inside the window is refused `window`; after it queues; cancelled ones do not count (A4) | Window length is a setting | exists: `tests/integration/referral-requests.test.ts` |
| referral-R5 | Batch limits | Over 25 is a validation error; duplicates queue once; one refusal does not stop the rest (A6) | Per-contact outcomes shown | exists: `tests/integration/referral-requests.test.ts` |
| referral-R6 | Flag off | Flag off: worker returns `flag_off`, nothing enqueued, no message row (A7) | Flag registered, default false, module default off (A16) | exists: `tests/integration/referral-requests.test.ts`; good: `tests/unit/referral-requests-guards.test.ts` |
| referral-R7 | Gated send, once | Flag on: one stub send as an outbound message, marked `sent`, replay sends nothing twice (A8) | Template text matches what was sent | exists: `tests/integration/referral-requests.test.ts` |
| referral-R8 | Blocks hold | Opt-out between queue and send cancels; quiet hours keep it queued and reschedule; kill switch or `OUTBOUND_ENABLED` off keeps it queued (A9) | Rescheduled within 5 min of opening | exists: `tests/integration/referral-requests.test.ts` |
| referral-R9 | No reward, no filtering | Default template has no reward, discount or payment wording and stays within 400 characters (A10); no module code reads rating, sentiment or score, only the shared senders are used (A15) | Custom template variables fill | exists: `tests/integration/referral-requests.test.ts`, `tests/unit/referral-requests-guards.test.ts` |
| referral-R10 | Tracking, roles, isolation | Linking a referral completes the request once and refuses another tenant's (A11); module off refuses; tenant B sees nothing of A (A12, A13) | Service API needs scope and idempotency key (A14) | exists: `tests/integration/referral-requests.test.ts`; good: `tests/integration/service-api-referral-requests.test.ts` |

## Message rules (2026-12-25)
Draft rules from the free-tools research are in `docs/message-rules/README.md` and `crm/src/server/automations/message-rules.ts`, with tests in `crm/tests/unit/message-rules.test.ts` and `crm/tests/integration/message-rules.test.ts`. Wording there is draft until Abdullah approves it.
