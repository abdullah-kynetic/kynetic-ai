# Speed to lead (S1)

Job: a new inbound lead gets a text and a call back within about a minute. Recipe: `docs/saas/recipes/S1-instant-lead-response/`. Missed-call text-back is bundled in the price ($3,000 + $600) and has its own table: [missed-call-text-back.md](missed-call-text-back.md).

| Row | Must get right | Launch-blocking bar | Good enough bar | Stub check |
|---|---|---|---|---|
| speed-R1 | Responds fast to a consented lead | Lead with stored SMS consent, inside calling hours: exactly one text and one call attempt are created, both allowed by the gate (S1-C1) | Median lead-to-first-attempt under 60 s in stub, with a fixed clock | to build: flow test on `lead.created` with a fixed clock; gate path covered by `tests/integration/outbound-gate.test.ts` (exists) |
| speed-R2 | Never double-acts on a repeat event | Same `lead.created` delivered twice gives one sequence run and one call job (S1-C2) | Same for the web form retried within a minute | to build: flow test; idempotency pattern in `tests/integration/outbound-call.test.ts` (exists) |
| speed-R3 | Respects calling hours | Lead at 10 pm contact-local: call deferred to the next window, not placed, not dropped (S1-C3) | Deferred call fires within 5 min of the window opening | to build: fixed-clock outbound test |
| speed-R4 | Needs consent | Lead with no stored consent: gate denies `no_consent`, nothing sent, no call (S1-C4) | Denial shows a readable reason on the contact | exists: `tests/integration/gate-matrix.test.ts`, `outbound-gate.test.ts` |
| speed-R5 | Kill switch holds | `OUTBOUND_ENABLED=false`: call deferred with `outbound_disabled`, zero provider calls (S1-C5) | Same with the global pause on | exists: `tests/integration/outbound-bypass.test.ts` |
| speed-R6 | Stops when the lead answers | A reply, booking, or deal won or lost cancels the remaining text steps (S1-C6) | Cancellation is visible in the run record | to build: flow test |
| speed-R7 | Recording disclosure | No tenant disclosure text: no call, `no_disclosure` note (S1-C7) | Owner sees the missing disclosure on the setup checklist | to build: outbound-call test case |
| speed-R8 | Writes the call row before dialing | A crash between row write and dial never dials twice | Restart after crash resumes without a second attempt | exists in part: `tests/integration/outbound-call.test.ts`; crash case to build |
| speed-R9 | n8n cannot bypass the gate | No path from n8n places a call or sends a text without `checkOutbound` | Same for every service API route | exists: `tests/flow/n8n-cannot-bypass-gate.test.ts` |

## Open points
- Recipe S1 says "within about a minute"; no test pins the number yet. R1 good-enough sets it at 60 s median in stub.
- Missed calls count toward this system's value model (decision of 2026-12-23, S4-C2). That is pricing, not behavior, and is not tested here.

## Message rules (2026-12-25)
Draft rules from the free-tools research are in `docs/message-rules/README.md` and `crm/src/server/automations/message-rules.ts`, with tests in `crm/tests/unit/message-rules.test.ts` and `crm/tests/integration/message-rules.test.ts`. Wording there is draft until Abdullah approves it.
