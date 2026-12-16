# SPEC-1-AUTO: Autonomy settings (AI may text and call a client's own leads)

```
Module: Autonomy settings                 Spec id: SPEC-1-AUTO
Phase: 1                                  Status: draft (settings and gate rules buildable; real sending blocked on DN-09)
PRD ids: F-74, F-78, F-81                 Known issues touched: KI-002
Depends on: SPEC-1-03, 1-06, 1-09, 1-11   Amends: PHASE-1-MESSAGING.md "Autonomy settings"; docs/SECURITY.md 3.9
Approved by / date:
```

Decision source: DN-13 (decided 2026-12-11, boundaries confirmed 2026-12-15): the AI may call and text a client's own consenting leads inside limits the client sets; no cold outreach; Kynetic's own prospecting stays human-dialed; no real sends until counsel answers and Abdullah gives a go-live yes per client.

## 1. Purpose and non-goals
Turn each autonomy limit into a stored per-client setting with a safe default, enforced in `outbound/gate.ts` so neither the AI nor a workflow can bypass it. Non-goals: the AI's conversation logic and scripts (Phase 4), deciding what the AI says (client scripts only), calling consent law (counsel), Kynetic's own outreach.

## 2. Information flow
Today the gate (`checkOutbound`) knows only module, pause (`alex_configs.paused`), global pause, tenant kill switch (`tenant_modules` `platform.config.outbound_kill_switch`), spend cap for calls, approved number, call rate caps (fixed `CONTACT_CALL_CAPS` 3 per day and 6 per week per contact, optional tenant hourly cap), then `canContact` (consent, DNC, quiet hours) [code]. The request type carries `contactId, channel, module, purpose` and no notion of who initiated it. `messages.actor_type` already distinguishes `alex | automation | user | system` and `calls.direction` exists [code]. This spec adds an initiator to the request and the AI-specific checks below. Flow rows touched: A5, C1, C6, D5, E2 (all sends), plus Phase 4 agent steps later.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Settings saved | client owner or staff | `tenant_autonomy_settings` | none | permission | `autonomy.changed` |
| AI attempts a send | automation or agent | `messages` / `calls` | Twilio / voice | gate with `initiator:'ai'` | |
| Gate refuses | gate | `activities`, `contact_decisions` | none | reason code | |
| Human takeover | user | `contacts.ai_paused_at` | none | | `autonomy.contact_paused` |

## 3. Data model
Migration `1120_autonomy_settings.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b).
`tenant_autonomy_settings` (one row per tenant; row absent = all defaults below, everything off):
| Column | Type | Default | Meaning |
|---|---|---|---|
| ai_text_enabled | bool | false | AI may text leads on its own |
| ai_call_enabled | bool | false | AI may call leads on its own |
| eligible_origins | text[] | `{inbound_inquiry,consented_contact}` | which lead origins the AI may contact; never `purchased` or `scraped` (CHECK forbids those values) |
| quiet_start_minute / quiet_end_minute | int | null | narrower hours, from SPEC-1-09 settings; stricter of this and state rules wins |
| max_ai_texts_per_lead_day / _week | int | 2 / 4 | proposed, to confirm (OQ-1-AUTO-1) |
| max_ai_calls_per_lead_day / _week | int | 1 / 3 | proposed; cannot exceed the code constants 3 / 6 (CHECK) |
| max_ai_contacts_per_day | int | 25 | per client per day, texts plus calls |
| clear_refusal_ends_ai_contact | bool | true | free-text refusal stops AI contact (see below) |
| disclose_ai | bool | true | scripts must disclose AI; client cannot turn off until counsel allows [DN-09] |
| handoff_topics | text[] | `{emergency,safety,complaint,legal,medical}` | AI hands off to the owner or human line |
| human_line_e164 | text | null | where handoff goes; required before `ai_call_enabled` |
| allowed_claims | jsonb | `{}` | approved facts and prices the client entered; AI may say only these |
| updated_by, updated_at | | | |
`contacts` gains `ai_paused_at timestamptz NULL` and `ai_contact_stopped_at timestamptz NULL` (set by clear refusal or STOP; kept on merge, see tests), and `lead_origin text NULL` [K: confirm whether `contacts.source` already carries origin; reuse it if so and drop this column]. Rollback: drop table and columns.
Global stays in code: kill switch exists globally (`platform_settings.outbound_paused`) and per tenant [code]; the per-tenant "pause all AI" is `alex_configs.paused` [code].

## 4. Tenant isolation and RLS
Forced tenant RLS. Client role can read and write only through `saveAutonomySettings`, which refuses values wider than the CHECKs. Platform staff can set `ai_*_enabled` only through the go-live action (below). Tests per table.

## 5. API surface
Actions: `getAutonomySettings`, `saveAutonomySettings` (client owner or staff, permission `autonomy.manage`, audited with before and after through `audit()` [code]), `pauseAiForContact(contactId)` and `resumeAiForContact` (any user with `contacts.write`), `pauseAiForTenant` (sets `alex_configs.paused`), `goLiveAutonomy(tenantId)` (platform staff only; sets `ai_text_enabled`/`ai_call_enabled` after checks: approved number, `human_line_e164` set, counsel flag `COUNSEL_CLEARED_AI_OUTREACH` true, named Abdullah approval recorded in an `approvals` row [K: reuse existing approvals if any]). MCP: setter tools are staff only and pass the same checks.

## 6. Events and jobs
`autonomy.changed` v1 `{tenantId, fields[]}`; `autonomy.contact_paused` v1. A queued AI action (`automation.step`, `call.outbound`) re-runs the gate at execution time, so a pause stops queued actions (A4). Opt-out handler (SPEC-1-06) sets `ai_contact_stopped_at` within the same transaction, so effect is immediate rather than "within a minute" (the one-minute budget in the decision is a ceiling).

## 7. Outbound and consent
New fields on `OutboundRequest` (`outbound/types.ts`): `initiator: 'user' | 'ai' | 'system'` (default `'user'`, so existing callers are unchanged), `leadOrigin` is read inside the gate, not passed. New deny reasons in `consent/types.ts` `DenyReason`: `ai_text_off`, `ai_call_off`, `lead_not_eligible`, `ai_paused`, `ai_contact_stopped`, `ai_attempt_cap`, `ai_daily_cap`, `ai_handoff_required`. Order inside `configDecision`, after the existing checks and before `canContact` (the consent check always runs last and stays unchanged): AI-off, contact paused or stopped, eligibility, attempt caps (count messages with `actor_type in ('alex','automation')` and calls with `direction='outbound'` in the rolling day and week), tenant daily cap. Hours: `canContact` uses the stricter window (SPEC-1-09). Consent: stored per-channel consent is always required for AI contact; `replyToInbound` is the only exemption and is never available to `initiator:'ai'` except the STOP and HELP replies. Scripts: the gate cannot read script content; the "approved scripts and facts only" rule is enforced in the send path by requiring `purpose` to name a client-approved template id for AI sends [K: Phase 4 design]. Never a purchased or scraped list: `eligible_origins` CHECK.

## 8. Flags and kill switches
Defaults all off. Env `OUTBOUND_ENABLED=false` still wins. `COUNSEL_CLEARED_AI_OUTREACH` env flag (new, default false) blocks `goLiveAutonomy` until true. Per tenant: `ai_text_enabled`, `ai_call_enabled`, module for the use case, `alex_configs.paused`.

## 9. Provider contract
No provider changes. Voice disclosure and recording interplay: SPEC-1-10.

## 10. UI states
Settings > Automation > AI contact: a toggle per channel (disabled with reason until go-live approval, text: "Switched on by Kynetic when your account is approved"), who the AI may contact (read-only list of allowed origins), hours, attempt limits with plain examples ("At most 2 texts a day to one person"), handoff topics and human line, "Pause AI for everyone" button (confirm), per-contact "Pause AI" on the contact page. Blocked attempts appear in the history tab with the rule (O-2). States: loading, empty (defaults shown), error, no permission (read-only), module off, flag off ("AI contact is not available yet"), phone width. Copy never promises it is live.

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Settings row missing | defaults (everything off) | | | | |
| Gate query fails | send denied (fail closed) | run error | job retry | staff | check db |
| Duplicate attempts race | caps counted inside the gate transaction; second sees first | | | | |
| Worker crash mid-send | message `queued`, reconcile | | | | |
| Tenant over cap | `spend_cap` | | | | |
| Tenant suspended | `tenant_suspended` | | | | |
| Clock or timezone | quiet hours rule (SPEC-1-09), rolling windows use UTC instants | | | | |
| Contact merge | opt-out and AI-stop carry over, consent does not | | | | |

## 12. Security and privacy
Settings are business config, no PII except `human_line_e164`. Audit on every change. `allowed_claims` holds client text only.

## 13. Compliance
TCPA prior express consent for automated and AI-voiced calls and texts, AI disclosure rules, state mini-TCPA laws, DNC [K]. Enforcement point: `checkOutbound` and `canContact`. Counsel (DN-09, KI-002): AI-voice disclosure wording, inquiry-based consent, attempt limits, handoff topics. No Florida or Oklahoma owners in Kynetic's own outbound [CLAUDE.md]; clients' own leads in those states follow the state window table.

## 14. Observability
Every gate refusal is a step in the O-1 run with rule code and rule version, and is shown on the contact's history tab (O-2). Metrics: AI attempts, refusals by reason, opt-outs after AI contact. Alert: any AI send to a contact lacking consent (must be zero; a guard test and a runtime assertion).

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-1-AUTO-A1 | integration | `tests/integration/outbound-gate.test.ts` | an AI text without stored consent is refused and the run shows the rule |
| SPEC-1-AUTO-A2 | integration | same | an opt-out reply stops AI calls and texts within one minute and survives a contact merge |
| SPEC-1-AUTO-A3 | integration | same | outside configured hours nothing is sent and the item is held (SPEC-1-09 held send) |
| SPEC-1-AUTO-A4 | integration | same | pausing the tenant or the contact stops queued AI actions |
| SPEC-1-AUTO-A5 | integration | same | attempts beyond the day or week cap are refused |
| SPEC-1-AUTO-A6 | integration | same | a scraped or purchased contact origin is refused |
| SPEC-1-AUTO-A7 | integration | same | with the setting off, `ai_text_off` is returned and no provider call occurs |
| SPEC-1-AUTO-A8 | unit | `tests/unit/autonomy-settings.test.ts` | settings wider than the CHECKs are rejected |
| SPEC-1-AUTO-A9 | guard | `tests/guards/` | no AI send path calls a provider without `checkOutbound` with `initiator:'ai'` |
| SPEC-1-AUTO-A10 | isolation | `isolation.test.ts` | tenant A cannot read or change B's settings |

## 16. Acceptance
- SPEC-1-AUTO-A1 An AI text to a contact without stored consent is refused by the gate and the run shows the rule.
- SPEC-1-AUTO-A2 An opt-out reply stops AI calls and texts within one minute and survives a contact merge.
- SPEC-1-AUTO-A3 Outside the configured hours nothing is sent and the item is held.
- SPEC-1-AUTO-A4 Pausing stops queued AI actions.
- SPEC-1-AUTO-A5 Attempts beyond the cap are refused.
- SPEC-1-AUTO-A6 A scraped or purchased contact is never contacted by the AI.
- SPEC-1-AUTO-A7 With AI texting off no provider call is made.
- SPEC-1-AUTO-A8 Settings wider than the safe limits cannot be saved.
- SPEC-1-AUTO-A9 No AI send path avoids the gate.
- SPEC-1-AUTO-A10 One client cannot see or change another client's autonomy settings.

## 17. Rollout and rollback
Migration 1120; code ships with every flag false; `goLiveAutonomy` remains unusable until `COUNSEL_CLEARED_AI_OUTREACH` is set by Abdullah. Rollback: revert gate change; table can stay (unused).

## 18. Open questions
OQ-1-AUTO-1 Attempt cap numbers (proposed 2 texts and 1 call per day, 4 and 3 per week) and daily client cap 25. Abdullah. OQ-1-AUTO-2 Counsel: AI disclosure, inquiry-based consent (links DN-09, KI-002). Blocks go-live only. OQ-1-AUTO-3 Does `contacts.source` already hold lead origin? Check in code at build start.
