# SPEC-S4-A2: AI receptionist, inbound calls only (checklist step S4-A2)

```
Module: AI receptionist (key ai_receptionist)   Spec id: SPEC-S4-A2
Phase: Stage 4, Phase 1 system             Status: built (stub only)
Migrations: 1570 (range 1570-1579)         Flag: AI_RECEPTIONIST_ENABLED (default off)
Depends on: S2-01 (catalog)                Source: Abdullah, 2026-12-23 (new work A)
```

## 1. Purpose and non-goals

When a caller reaches a client's business line and nobody picks up, an AI receptionist answers, says only what the client allowed, logs the whole call as a transcript, and hands the call to a human when the situation needs one. This step builds the settings, the decision rules, the transcript log and the human handoff list, all behind a **stub** voice provider.

Non-goals: no Retell or ElevenLabs write, no call to any live agent (Alex, Nora, Emily and the demo stay untouched), **no outbound call of any kind**, no texts or emails (a callback is a task for a person, not a send), no recording storage, no real provider. A real provider is a later step that needs Abdullah's yes.

## 2. Rules

- The module is **inbound only**. The provider interface has one method, `parseInboundCall`. It has no way to start a call, and the module imports nothing from `calls/outbound`, the SMS or email senders, or the Retell and ElevenLabs adapters.
- Three switches must all be on before a call is answered: env flag `AI_RECEPTIONIST_ENABLED`, the `ai_receptionist` module on the tenant, and `receptionist_settings.enabled`. Any one off returns `not_handled` and writes nothing (the call rings through to the normal path).
- Answer mode (`receptionist_settings.answer_mode`): `after_hours_only` (default) answers only when the business is closed; `overflow` answers when closed or when the office did not pick up; `always` answers every call.
- What it may say: a greeting, the client's own `may_say` text (hours, address, service area, 1000 characters) used only for questions about hours, address or area, and fixed lines for everything else. It never quotes a price, promises a time, books a visit or gives advice. A price or quote question becomes a callback request.
- Escalation: a caller turn that contains an escalation keyword (default list: emergency, flooding, fire, gas, injury, hurt, 911, lawyer, sue) ends the call flow with a handoff. With a handoff number set, the call outcome is `handed_off` and the line says it is connecting the caller. With no number it is `needs_callback` and the line says someone will call back. A caller who asks for a person, or asks about price, also gets `needs_callback`.
- Human in the loop: every `handed_off` or `needs_callback` call appears on the "needs a person" list until staff mark it reviewed. Marking it reviewed stamps who and when and never deletes the transcript.
- Every call and every transcript line is tenant data under forced RLS. The app role cannot delete either.
- Settings are written by the owner or a Kynetic admin only; each change is audited as `receptionist.settings_changed`.
- Duplicate delivery of the same provider call id records nothing new.

## 3. Data (migration 1570)

`receptionist_settings` (tenant_id pk, enabled, answer_mode, greeting, may_say, handoff_number_e164, escalation_keywords, updated_by, updated_at). `receptionist_calls` (id, tenant_id, provider_call_id unique per tenant, caller_e164, contact_id, started_at, ended_at, outcome, handoff_reason, reviewed_at, reviewed_by). `receptionist_transcript_lines` (id, tenant_id, call_id, seq unique per call, speaker caller/assistant/system, body). Adds `ai_receptionist` to `module_catalog` (not switched on for any tenant).

## 4. Acceptance (each is a test title)

| Id | Test | Acceptance |
|---|---|---|
| SPEC-S4-A2-A1 | unit `receptionist-policy.test.ts`, integration `receptionist.test.ts` | The env flag defaults to off, the module key exists, and with any of the three switches off an inbound call is `not_handled` and writes no rows. |
| SPEC-S4-A2-A2 | unit | Answer mode decides: after_hours_only answers only when closed, overflow answers when closed or unanswered, always answers always. |
| SPEC-S4-A2-A3 | unit | Settings validation: handoff number must be E.164, text lengths are capped, keywords are lower-cased and de-duplicated, answer mode must be known. |
| SPEC-S4-A2-A4 | integration | An answered call writes one call row and ordered transcript lines (caller and assistant), and the same provider call id again writes nothing new. |
| SPEC-S4-A2-A5 | unit, integration | An escalation keyword hands off when a number is set and asks for a callback when it is not; the reason is recorded; later caller turns are not processed. |
| SPEC-S4-A2-A6 | unit | The assistant never quotes a price, promises a time or invents facts: a price question gets the fixed no-price line and a callback; hours questions use only the client's `may_say` text; with no `may_say` the line says someone will confirm. |
| SPEC-S4-A2-A7 | unit | The module cannot place an outbound call: the provider type has no start-call method, the stub has none, and no file in the module imports an outbound, messaging or real voice adapter. |
| SPEC-S4-A2-A8 | integration | Client A's calls, lines and settings are invisible to client B, and the app role cannot delete calls or lines. |
| SPEC-S4-A2-A9 | integration | The needs-a-person list shows handed-off and callback calls oldest first; marking one reviewed stamps who and when, removes it from the list, keeps the transcript, and a staff (non-owner) user cannot change settings. |
| SPEC-S4-A2-A10 | integration | Settings changes are audited, and the settings screen data reads back what was saved. |
