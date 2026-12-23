# BUILD-NOTES: T4-A2 (T4-A follow-ups)

Branch `claude/project-thread-h4oqgn`, migration `1360_hook_replay`, repo only, not deployed. Provider mode stays stub and outbound stays off; nothing here posts to n8n except the existing per-client push, which still needs a URL and a secret.

## What was built

1. **Emit points (SPEC-4-S1-02 section 6).** `call.missed` is emitted once when an inbound call ends unanswered (`no_answer` or `voicemail`), next to `call.completed`. `appointment.no_show` is emitted when an appointment moves into `no_show`. `appointment.cancelled`, `quote.sent` and `approval.decided` were already emitted (T3-D #349 and earlier); tests now check that each catalog event reaches the client's n8n once.
2. **Replay and failure alert (sections 6, 10, 11).** A failed push keeps its envelope (ids only) so a Kynetic admin can press Replay on the client's Lead webhooks page (`/admin/clients/[id]/webhooks`). Replay re-enqueues the same event id for the same subscriber, once per failed row, and only for the newest attempt. The page shows the last delivery, the last 25 attempts and a banner when more than 3 pushes failed in the last hour. `monitor.check` raises one staff alert listing every client over that line.
3. **Recipe settings screen (SPEC-4-S1-03 section 10).** `/dashboard/settings/automations` now has a settings card per recipe: a form built from the registry schema, the version, who changed it last, and the states the spec lists (defaults, invalid stored settings, module off, waiting on counsel). Owners and Kynetic admins can save; staff see it read-only. Saves go through the same path as the service API (schema, version check, audit row, `recipe.settings_changed` event with `origin: 'portal'`). The "Send a test" button is shown disabled with the reason, because sends stay off in stub mode.

## Reading of the spec

- "Owner" on the n8n connection screen is read as the Kynetic admin (Abdullah), because the n8n URL and secret already live on the admin client page, not in the client's own settings.

## Open questions for Abdullah

1. **`consent.changed` is in the hook catalog but nothing emits it.** The SMS side emits `consent.revoked` and `consent.restored`. Should `consent.changed` be dropped from the catalog, or emitted alongside them? Answered 2026-12-23 (S3-12): emitted alongside them, payload `contactId`, `channel`, `change`.
2. **"Send a test event" (ping) on the n8n connection screen is not built.** It would post to the client's n8n, and the spec's `ping` event is not in the catalog yet. Building it is small once you say a test push from the admin page is fine.
3. **Delivery rows have no retention job.** Failed rows now hold an ids-only envelope. A 30-day clean-up of `event_hook_deliveries` would keep the table small; not built.
4. The three recipe questions already on your list (S12 `project_updates` send type, bid follow-up only on "Quoted", where the S5 setting lives) stay open. The settings screen shows every recipe as the registry defines it today and changes nothing about them.
