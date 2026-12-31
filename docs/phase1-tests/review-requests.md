# Review requests (S20)

Job: every customer whose job or visit is completed gets one request with the client's Google review link, no star filtering. Recipe: `docs/saas/recipes/S20-review-requests/`. Code: `crm/src/server/reviews/auto.ts` (90-day window, default delay 1440 min).

| Row | Must get right | Launch-blocking bar | Good enough bar | Stub check |
|---|---|---|---|---|
| review-R1 | Asks after a completed visit | Visit marked completed, contact has text consent: one request after the delay (S20-C1) | Request goes within 5 min of the delay ending | exists: `tests/integration/review-auto.test.ts` |
| review-R2 | One per contact per 90 days | Two completions inside 90 days give one request (S20-C2) | A completion after 90 days gives a new request | exists: `tests/integration/review-auto.test.ts` |
| review-R3 | No star filtering | A customer who complained gets the identical request (S20-C3); no rating question, no survey first | Wording scan finds no sentiment gate | exists: `tests/unit/shop-review-request-wording.test.ts`; behavior case to confirm in `review-auto.test.ts` |
| review-R4 | Needs the review link | No link saved: nothing sent, reason `no_link` (S20-C4) | Setup checklist shows the missing link | exists: `tests/integration/p3-review-requests.test.ts` |
| review-R5 | Off switch | `REVIEW_REQUESTS_ENABLED=false`: nothing sent (S20-C5) | Same with the tenant toggle off | exists: `tests/integration/review-auto.test.ts` |
| review-R6 | Idempotent | The same completion delivered twice gives one request row (S20-C6) | Same under a job retry | exists: `tests/integration/review-auto.test.ts` |
| review-R7 | Consent and opt-out | Contact without text consent or with STOP gets no text | Email falls back only under the transactional rules | exists: gate matrix; review case to confirm |
| review-R8 | No incentives | Template has no discount or gift for a review | Owner cannot add one in settings | exists: `shop-review-request-wording.test.ts` |
| review-R9 | Quiet hours | A due request at night is deferred, not sent | Fires within 5 min of the window | to build: fixed-clock case |

## Open points
- A job-completion trigger waits for the jobs module; today only `appointment.updated` with status `completed` fires. Long jobs must mark only the final visit complete.
- Check the 90-day constant in `auto.ts` against the recipe before launch (both say 90).

## Message rules (2026-12-25)
Draft rules from the free-tools research are in `docs/message-rules/README.md` and `crm/src/server/automations/message-rules.ts`, with tests in `crm/tests/unit/message-rules.test.ts` and `crm/tests/integration/message-rules.test.ts`. Wording there is draft until Abdullah approves it.
