# Missed-call text-back (S3, bundled with speed to lead)

Job: a caller who does not reach the office gets one text back about a minute later. Recipe: `docs/saas/recipes/S3-missed-call-text-back/`. Code: `crm/src/server/missed-call/service.ts` (default delay 60 s, window 240 min).

| Row | Must get right | Launch-blocking bar | Good enough bar | Stub check |
|---|---|---|---|---|
| textback-R1 | Texts a missed inbound call | Inbound `no_answer` or `voicemail` gives one text after the delay, allowed by the gate (S3-C1) | Text arrives within 90 s of the call end in stub | to build: flow test (flow row C6 in `tests/flow/flow-registry.ts` points at the service tests) |
| textback-R2 | One text per caller per window | Two misses inside the window give one text (S3-C2) | Third miss after the window gives a new text | to build: service test with fixed clock |
| textback-R3 | Only for inbound calls | An outbound call with no answer gives no text (S3-C3) | Same for a call to a number that is not the tenant's | to build |
| textback-R4 | STOP wins during the delay | STOP received during the delay blocks the send with `opted_out`; gate runs at send time (S3-C4) | Blocked send shows "blocked: opted_out" on the contact | exists in part: `tests/integration/gate-matrix.test.ts`; delay case to build |
| textback-R5 | No text before approval | Number not approved for texting: denied `sms_not_approved` (S3-C5) | Setup screen shows the A2P status that caused it | exists in part: A2P status work (S1-21); text-back case to build |
| textback-R6 | Quiet hours | Missed call at 11 pm caller-local: no night text; held to the next allowed time if inside the window, else skipped `quiet_hours` (S3-C6) | Held text sends within 5 min of the window opening | to build: fixed-clock test |
| textback-R7 | Wording is safe | Template renders with allow-listed merge fields only, no links, includes how to stop | Callback time uses the owner's real hours | exists: `tests/unit/missed-call-template.test.ts` |
| textback-R8 | Never texts a non-caller | No text to a number that did not call | n/a | to build: negative test on contact lookup |

## Open points
- `call.missed` exists in `HOOK_EVENTS` but nothing emits it; S3 uses `call.completed` only.

## Message rules (2026-12-25)
Draft rules from the free-tools research are in `docs/message-rules/README.md` and `crm/src/server/automations/message-rules.ts`, with tests in `crm/tests/unit/message-rules.test.ts` and `crm/tests/integration/message-rules.test.ts`. Wording there is draft until Abdullah approves it.
