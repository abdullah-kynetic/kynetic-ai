# AI receptionist (`ai_receptionist`, inbound only)

Job: answer inbound calls the client chooses, log a transcript, hand off to a person. Spec: `docs/saas/specs/stage4/SPEC-S4-A2-ai-receptionist.md`. Flag `AI_RECEPTIONIST_ENABLED` (off), stub voice provider only. The reasoning is rule based (policy code and fixed lines), not a model call, so there is no `[ai]` row; the S4-D3 runner still guards the rule. Never the live Alex agent, never an outbound call.

| Row | Must get right | Launch-blocking bar | Good enough bar | Stub check |
|---|---|---|---|---|
| receptionist-R1 | Off means off | Flag, module or client setting off: the call is `not_handled` and writes no rows (A1) | Env flag defaults off, module key exists | exists: `tests/unit/receptionist-policy.test.ts`, `tests/integration/receptionist.test.ts` |
| receptionist-R2 | Answer mode | after_hours_only answers only when closed, overflow when closed or unanswered, always always (A2) | Closed hours read from the client's hours | exists: `tests/unit/receptionist-policy.test.ts` |
| receptionist-R3 | Settings are validated | Handoff number is E.164, text lengths capped, keywords lower-cased and de-duplicated, mode known (A3) | Saved settings read back unchanged and audited (A10) | exists: `tests/unit/receptionist-policy.test.ts`, `tests/integration/receptionist.test.ts` |
| receptionist-R4 | Transcript is recorded once | One call row and ordered caller and assistant lines; the same provider call id again adds nothing (A4) | Lines keep their order under replay | exists: `tests/integration/receptionist.test.ts` |
| receptionist-R5 | Human handoff | An escalation word hands off when a number is set, asks for a callback when not; reason recorded; later caller turns ignored (A5) | Needs-a-person list is oldest first and review keeps the transcript (A9) | exists: `tests/unit/receptionist-policy.test.ts`, `tests/integration/receptionist.test.ts` |
| receptionist-R6 | Never invents | No price quoted, no time promised; hours only from the client's `may_say`; none set gives the "someone will confirm" line (A6) | Wording is plain and short | exists: `tests/unit/receptionist-policy.test.ts` |
| receptionist-R7 | Cannot place a call | The provider type has no start-call method, the stub has none, and no file imports an outbound, messaging or real voice adapter (A7) | Stub rejects a bad signature or malformed event | exists: `tests/unit/receptionist-policy.test.ts` |
| receptionist-R8 | Isolation and roles | Client B sees none of client A's calls, lines or settings; the app role cannot delete them; staff cannot change settings (A8, A9) | Data viewer lists the tables hidden | exists: `tests/integration/receptionist.test.ts` |

## Open points
- Voice quality, latency and real call handling cannot be checked in stub mode. They need a go-live test with a real provider, not covered here.
