# Quote follow-up (S4)

Job: a quote that was sent gets polite follow-up until the customer answers or the deal closes. Recipe: `docs/saas/recipes/S4-quote-follow-up/`. Default timing to confirm with the owner: day 1, 3, 7, 14.

| Row | Must get right | Launch-blocking bar | Good enough bar | Stub check |
|---|---|---|---|---|
| quote-R1 | Enrolls on "Quoted" | Deal moved to "Quoted" by staff: one enrollment, first step due on day 1 (S4-C1) | Step times measured from enrollment, so a late step never bunches with the next | to build: flow row F1 test; `tests/unit/shop-quote-followup.test.ts` exists |
| quote-R2 | Stops on reply | A reply after step 1 cancels steps 2 to 4 (S4-C2) | Cancellation shown in the run record | to build: flow row F2 |
| quote-R3 | Stops on booking | A booked site visit cancels waiting steps (S4-C3) | Same for a manual booking by staff | to build |
| quote-R4 | Stops on won or lost | Deal marked won or lost cancels waiting steps (S4-C4) | Same on archive | to build |
| quote-R5 | Service API moves do not enroll | Stage move through the service API: no enrollment (S4-C5) | Documented in the API reference | to build |
| quote-R6 | Needs consent | Contact with no SMS consent: each step denied `no_consent`, nothing sent (S4-C6) | Denied step shows its reason on the deal | exists: `tests/integration/followup-gating.test.ts`, `gate-matrix.test.ts` |
| quote-R7 | No double enrollment | A deal moved to "Quoted" twice gives one active run | Re-entering "Quoted" after a lost result may enroll again | to build |
| quote-R8 | Wording is safe | No price, discount or promise in any step; no links | Owner approved the wording at setup | exists: template checks in `tests/integration/recipe-settings.test.ts` |
| quote-R9 | Commercial stage | "Bid submitted" does not enroll today (S4-C7); documented as manual | Fixed by open question 2 | to build: pins today's behavior |

## Open points
- Recipe default is days 1, 3, 7, 14, but the registry's `followUpDays` default is 2. Check which the owner sees before launch.
- `quote.sent` is not emitted; S4 depends only on the stage move.

## Message rules (2026-12-25)
Draft rules from the free-tools research are in `docs/message-rules/README.md` and `crm/src/server/automations/message-rules.ts`, with tests in `crm/tests/unit/message-rules.test.ts` and `crm/tests/integration/message-rules.test.ts`. Wording there is draft until Abdullah approves it.
