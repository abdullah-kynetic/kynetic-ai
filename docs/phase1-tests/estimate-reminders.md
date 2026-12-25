# Estimate reminders (rides the booking module; no module key of its own)

Job: reminders for booked estimate visits, through the outbound gate. Spec: `docs/saas/specs/estimate-reminders/SPEC-ER-01-estimate-reminders.md`. Flag `ESTIMATE_REMINDERS_ENABLED` (off) plus the per-client `enabled` setting. Fixed wording with whitelisted variables, so no AI step.

| Row | Must get right | Launch-blocking bar | Good enough bar | Stub check |
|---|---|---|---|---|
| estimate-R1 | Plans the right rows | A booked visit for a listed service plans one pending row per offset, none already past (A1) | Visit for an unlisted service, or setting off, plans nothing (A2) | exists: `tests/integration/estimate-reminders.test.ts` |
| estimate-R2 | No double reminders | A covered visit gets no generic booking reminder but keeps its confirmation (A3); a duplicate event plans once (A4) | Covered and uncovered visits side by side behave | exists: `tests/integration/estimate-reminders.test.ts` |
| estimate-R3 | Follows the visit | Moving the visit replaces pending rows; cancel, no-show or completed cancels them (A5) | Cancelled rows keep their reason | exists: `tests/integration/estimate-reminders.test.ts` |
| estimate-R4 | Sends once through the gate | A due reminder sends one text and never twice (A6) | Text carries prep note and manage link (A11) | exists: `tests/integration/estimate-reminders.test.ts`; good: `tests/integration/estimate-reminders.test.ts` |
| estimate-R5 | Consent | No text consent falls back to email; no consent at all sends nothing and records why (A7) | Reason shown on the visit | exists: `tests/integration/estimate-reminders.test.ts` |
| estimate-R6 | Quiet hours | Row moves to when the window opens; skipped `quiet_hours_missed` if the visit starts first (A8) | Moved row fires within 5 min of opening | exists: `tests/integration/estimate-reminders.test.ts` |
| estimate-R7 | Stale rows never send | Over 30 minutes late or past start: skipped, not sent (A9) | Skip reason recorded | exists: `tests/integration/estimate-reminders.test.ts` |
| estimate-R8 | Off switches | Env flag off or setting off sends nothing and calls no provider; kill switch stops a send (A10) | Env flag defaults off and is in the registry (A13) | exists: `tests/integration/estimate-reminders.test.ts` |
| estimate-R9 | Isolation | Tenant B cannot read tenant A's settings or rows (A12) | Data viewer lists tables hidden | exists: `tests/integration/estimate-reminders.test.ts` |

## Open points
- No module key: the per-client setting is the switch. Readiness map shows it as existing with no module key (see SPEC-PR-03).

## Message rules (2026-12-25)
Draft rules from the free-tools research are in `docs/message-rules/README.md` and `crm/src/server/automations/message-rules.ts`, with tests in `crm/tests/unit/message-rules.test.ts` and `crm/tests/integration/message-rules.test.ts`. Wording there is draft until Abdullah approves it.
