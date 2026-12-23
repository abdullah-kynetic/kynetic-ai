# Portal contract for recipes

Factory file. Read from `main` on 2026-12-17. If the code changes, the code wins; update this file in the same change.

## Endpoints (client service token only; the owner admin key may not send)

| Purpose | Call | Scope |
|---|---|---|
| Read one client's settings for a recipe | `GET /api/service/recipes/{key}/settings` | `settings:read` |
| Change them (portal and owner only) | `PUT /api/service/recipes/{key}/settings` with `ifMatchVersion` | `automation:write` |
| Send a text or email through the gate | `POST /api/service/messages/send` with an `Idempotency-Key` | `messages:send` |
| Check without sending | the same call with `dryRun: true` | `messages:send` |
| Open a run when no portal event started it | `POST /api/service/runs` | `runs:write` |
| Report a run's steps | `POST /api/service/runs/{runId}/report` | `runs:write` |
| Ask for an owner approval | `POST /api/service/approvals` | `approvals:write` (a connection can ask and read, never decide) |

Send modules allowed through the send endpoint: `quote_followup`, `after_hours`, `missed_call_textback`, `reactivation`, `followup_bundle` (`SEND_MODULES`). Never `crm` or `alex_core`.

Recipe keys in the registry today: `speed_to_lead`, `reactivation`, `quote_followup`, `appointment_reminders`, `no_show_recovery`, `missed_call_textback` (`RECIPES`).

## Events n8n may subscribe to (`HOOK_EVENTS`)

`lead.created`, `deal.stage_changed`, `call.completed`, `call.missed`, `message.received`, `consent.revoked`, `consent.changed`, `appointment.booked`, `appointment.cancelled`, `appointment.no_show`, `quote.sent`, `task.completed`, `approval.decided`.

All of these are emitted today; `consent.changed` goes out alongside `consent.revoked` and `consent.restored` with a `change` of `revoked` or `restored`. `call.missed` fires once for an unanswered inbound call (`no_answer` or `voicemail`); `appointment.no_show` fires when a visit is marked no-show. A failed delivery can be replayed by a Kynetic admin with the same event id, so a receiver must keep deduping on `x-kynetic-event-id`.

Payloads carry ids only. Each delivery is signed: `x-kynetic-signature` is `sha256=` HMAC over `timestamp.body`, with `x-kynetic-timestamp`, `x-kynetic-event-id`, `x-kynetic-event-name`, `x-kynetic-correlation-id` and, when present, `x-kynetic-run-id`. A receiver rejects a timestamp older than 300 seconds.

## Flags that keep things off

`OUTBOUND_ENABLED` (wins always), `PROVIDER_MODE=stub`, `BOOKING_REMINDERS_ENABLED`, `REVIEW_REQUESTS_ENABLED`, portal pause, tenant kill switch, the module toggle per tenant, the recipe `enabled` flag (default off), `COUNSEL_CLEARED` for recipes marked `needsCounsel`.
