# SPEC-ER-01: Estimate reminders

```
Module: Estimate reminders           Spec id: SPEC-ER-01
Phase: 1                             Status: built
Checklist step: S4-A3                Known issues touched: none
Depends on: SPEC-2-03 (booking reminders), S2-01 (catalog)   Amends: none
Approved by / date: Abdullah, 2026-12-23 build prompt (build the five unbuilt Phase 1 systems, flags off)
```

## 1. Purpose and non-goals
A remodeler who books a free estimate visit loses the job when the homeowner forgets and nobody is home. This system texts or emails the homeowner before the visit, with a prep note ("please clear the area around the kitchen"), and a link to change or cancel. It sends nothing until Kynetic turns it on for a client after a named yes.

Non-goals: no new booking page, no marketing, no review or follow-up message after the visit (other systems), no calls, no AI step (fixed wording with whitelisted variables, so there is nothing to evaluate).

## 2. How it works
- A client picks which of its services are **estimate visits** (settings `service_ids`). A visit for any other service is untouched.
- When a visit for a listed service is booked, moved, cancelled or marked no-show or completed, the planner (event driven, idempotent) writes one `estimate_reminders` row per offset before the start (default 24 hours and 2 hours, between 30 minutes and 7 days, at most 3).
- A worker sweep (`estimate.reminders`, every 5 minutes) sends due rows through `appointments/reminders.ts` `deliver()`, which only calls `sendSms` and `sendEmailToContact`, so every send passes the outbound gate (stored consent, DNC, opt-out, quiet hours, kill switches).
- A covered visit does **not** also get the generic booking `reminder` rows (no double texting). The booking confirmation is unchanged.
- The text carries the manage link of SPEC-2-03 (GET shows, POST cancels).

## 3. Data model (migration 1580, tenant RLS, `GRANT SELECT, DELETE` to `kynetic_rollup`)
`estimate_reminder_settings`: tenant_id pk, `enabled` (default false), `service_ids uuid[]` (default empty, max 20), `offsets_minutes int[]` (default 1440 and 120), `channel_preference` (default sms_then_email), `prep_note` (max 200 chars, optional), `updated_at`.
`estimate_reminders`: id, tenant_id, appointment_id (FK, cascade), `due_at`, `status` (pending, sent, skipped, failed, cancelled), `skip_reason`, `channel`, `message_id`, `attempts`, `sent_at`; unique `(appointment_id, due_at)`.
Both tables are hidden in the data viewer. Rollback: drop both tables and the flag.

## 4. Flags
`ESTIMATE_REMINDERS_ENABLED` (env, default false) and the per-client `enabled` setting (default false) and `OUTBOUND_ENABLED`. With the env flag off the sweep is not scheduled and a manual run marks due rows `skipped` with reason `disabled`. Stub providers only until a client goes live.

Decision: no new module key. The per-client setting is the switch, so this PR does not touch `modules/keys.ts`, the module catalog check constraint or the seed count. If Abdullah wants a module toggle in the staff screen, it is a small follow-up.

## 5. Acceptance
| id | Criterion | Test |
|---|---|---|
| A1 | A booked visit for a listed service plans one pending row per offset, none already past | integration |
| A2 | A visit for a service not listed, or a tenant with the setting off, plans nothing | integration |
| A3 | A covered visit gets no generic booking reminder rows; its confirmation is still planned | integration |
| A4 | A duplicate event plans once | integration |
| A5 | Moving the visit replaces pending rows; cancel, no-show or completed cancels them | integration |
| A6 | A due reminder sends one text through the gate and is never sent twice | integration |
| A7 | No stored text consent falls back to email; no consent at all sends nothing and records why | integration |
| A8 | Quiet hours: the row moves to when the window opens; if the visit starts first it is skipped `quiet_hours_missed` | integration |
| A9 | Stale (over 30 minutes late) and past-start rows are skipped, never sent | integration |
| A10 | `ESTIMATE_REMINDERS_ENABLED` off or the setting off sends nothing and calls no provider | integration |
| A11 | The text fills only whitelisted variables and includes the prep note and a manage link | unit |
| A12 | Tenant B cannot read tenant A's settings or rows | integration |
| A13 | The env flag defaults to off and is in the flag registry | unit |

## 6. Failure modes
Provider down: the row fails after the channel fallback and staff get an "estimate reminder could not be sent" notification. Visit moved after planning: handler re-reads the live appointment, so an old row sends nothing. Worker down: rows stay pending, and a row more than 30 minutes late is skipped, not sent late.

## 7. Open items for Abdullah
Default offsets (24 hours and 2 hours) and the default wording are drafts. The readiness map (SPEC-PR-03) still lists `estimate_reminders` as catalog only; flip it to existing when the first client turns this on, with its test (A2 of SPEC-PR-03 counts four existing and five catalog only).
