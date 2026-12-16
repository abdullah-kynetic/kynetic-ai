# T1-D build notes (missed-call text-back, held sends, autonomy, recording policy)

Branch `claude/t1-d-missed-call`. Stub mode only: no provider calls, no secrets, flags default off.

## Migrations (range 1130 to 1134)
- 1130 `tenant_autonomy_settings`, plus `contacts.lead_origin`, `ai_paused_at`, `ai_contact_stopped_at`. OQ-1-AUTO-3 answer: `contacts.source` is free text, so origin is a new constrained column. A contact with no origin is not eligible for AI contact (fail closed).
- 1131 `tenant_quiet_hours` (narrow only, CHECK 08:00 to 21:00), `held_sends`.
- 1132 `tenant_missed_call_settings`, `missed_call_textbacks`. The spec put the settings on `tenant_messaging_settings` (T1-A, unmerged), so they live in their own table to avoid a dependency. `missed_call_hours_only` is not built (needs the business-hours rule, spec marks it [K]).
- 1133 `tenant_recording_policy` (+ append-only history), `calls.recording_basis`.
- 1134 unused.

## Built
- Gate (`outbound/gate.ts`, `outbound/autonomy.ts`): `initiator` on the request or the gate opts, eight new deny reasons, tenant quiet-hours narrowing, rule version on the decision activity, and each decision recorded as an `outbound.gate` run step (O-1, best effort, never changes a decision, skipped for `audit:false` previews).
- `sendSms` is T1-A's and was not edited: AI callers pass `gate: { initiator: 'ai' }`. Guard test SPEC-1-AUTO-A9 fails any file that sends as `alex` without naming an initiator.
- Opt-out or DNC now sets `contacts.ai_contact_stopped_at` in the same transaction (`consent/record.ts`).
- Held sends (`held-sends/service.ts`, queue `messaging.held_send`, flag `HELD_SENDS_ENABLED` default off). Only a quiet-hours deny with a retry time is held; any other deny on release cancels.
- Missed-call v2 (`missed-call/`, subscriber id `missed-call-textback-v2`, queue `messaging.missed_call`). The old subscriber is replaced, and its F-81 test in `m7-module-acceptance.test.ts` was rewritten for the delayed flow (same two assertions: one text with consent, none without).
- Autonomy settings service, go-live (counsel flag `COUNSEL_CLEARED_AI_OUTREACH`), per-contact and per-client pause.
- Recording policy service and history; call processing stores no recording when a policy row exists with recording off or `RECORDING_ENABLED` false, and prefers the policy disclosure text. A tenant with no policy row keeps today's behaviour (open question below).

## Not built, and why
- Staff and client screens and server actions with permissions (`autonomy.manage`, `messaging.settings`, `calls.recording_policy`): out of scope for a backend thread; services validate role in code.
- SPEC-1-AUTO-A2 survives-merge: merge lives in `contacts/` (outside scope). The stop column is on the contact row; merge must copy it to the survivor.
- `ai_handoff_required` is declared and worded but never returned: handoff topics need conversation content, Phase 4 (4-08).
- SPEC-1-10-A6 (per-tenant retention days in `retention/purge.ts`) and A7 (delete on request): blocked on OQ-1-10-2 (DN-22 changes the purge window).
- Counsel items (DN-09) are all behind flags that default false.

## Questions
1. A tenant with no recording policy row still records today. Should absence mean "no recording" once counsel answers? That would change live behaviour, so it is left for a named yes.
2. `tests/integration/isolation.test.ts` lists the two recording-policy tables as opt-in (not seeded by the shared fixture, because a policy row changes call processing); their isolation is tested in `t1d-messaging-autonomy.test.ts`.
