# T6-D build notes: broadcast screens, upgrade alert, finish estimate, read-only tools (2026-12-17)

Built by the T3-E/T6-D landing thread on top of the broadcast backend in #344. Everything here stays
inside SPEC-6-02; where the spec left a choice, the choice is below. Disagree and it changes.

## What was built

- **SPEC-6-02-A15** `crm/src/server/email/upgrade-alerts.ts`. `email.upgrade_recommended` is a
  staff alert (`record_staff_notification`, kind `ops_alert`, link `/admin/operations`) deduped by
  `email.upgrade_recommended:<reason>:<UTC day>`, so each reason alerts at most once a day. Raised
  from three places: scheduling a broadcast that finishes more than 3 days after it starts, a
  tenant hitting the domain limit, and an hourly worker job `email.upgrade_check` (`5 * * * *`) that
  reads `platformUsageView.upgradeReasons`. The alert names no Resend prices; it points to
  resend.com/pricing and says nothing was bought or changed.
- **Finish estimate** `estimateFinish` and `broadcastDailyCapacity` (throttle x 24, warm-up cap, the
  tenant daily cap and the platform's marketing share, whichever is smallest). A steady-rate upper
  bound: warm-up only grows, so a real run finishes on or before the date shown.
- **Screens (SPEC-6-02-A12)** `crm/src/app/dashboard/email/broadcasts`: list (table, cards at phone
  width, empty, error, loading skeleton, module off, no permission, flag-off banner), builder steps
  Audience, Content, Review and Schedule, and the report (sending progress, sent summary, skipped
  reasons, pause, resume, cancel). Plain server-action forms; nothing on these screens sends to a
  customer. Scheduling hands the broadcast to the worker, which still checks each person through
  the consent and send gate.
- **Service functions for the screens** `listBroadcasts`, `getBroadcast`, `listMarketingSenders`,
  `updateBroadcastDraft`, `reviewBroadcast`; the A7 blockers now come from one `scheduleChecks`
  helper shared by the Review step and `scheduleBroadcast`.
- **Read-only service routes and MCP tools** `GET /api/service/email/broadcasts` (`status`, `limit`)
  and `GET /api/service/email/broadcasts/{id}/stats`, scope `email:broadcasts:read` (its own group,
  "Email broadcasts (read only)"), tools `list_email_broadcasts` and `get_email_broadcast_stats`.
  Counts and dates only, no addresses or body.

## Choices the spec left open

1. **Who can send.** The account owner, and a Kynetic admin working inside the client. Staff see
   "Ask the account owner to send broadcasts." The spec gives the copy but not the role.
2. **Multi-day acceptance is a form check.** When the estimate runs past one day, the Schedule form
   needs a second box ("I understand it takes N days to finish") before the action calls
   `scheduleBroadcast`. The server itself does not refuse a long broadcast; it raises the upgrade
   alert when one runs past 3 days.
3. **The consent box is a form check** in the same way. The gate still checks every recipient.
4. **A content change clears the test send.** Changing the sender, subject, preview text or body
   of a draft clears `test_sent_at`, so the A7 "no test email" blocker comes back until the owner
   sends a fresh test. Changing only the audience keeps it.
5. **Send later is in UTC.** The date field is labelled "(UTC)". The tenant's own time zone is a
   follow-up (the same follow-up as the UTC warm-up days in the backend notes).
6. **Content step is a simple form**: optional heading, paragraphs split on blank lines, one
   optional button. The block editor is SPEC-6-05 (T6-B) and writes the same body shape.
7. **No create or schedule through service tokens** (spec OPEN Q-9). The tools are read only.
8. **A token without the scope gets 401**, like every other service route, not 403.

## Open questions for Abdullah

- **Navigation.** The screens are at `/dashboard/email/broadcasts` but are not in the client
  sidebar yet: the area nav has no module filter, so a tab would show to clients without email
  marketing. Which area should Broadcasts sit under (a new "Email" area, or under Calls & Bookings),
  and should the nav learn to hide module-gated tabs?
- **MCP write access (Q-9).** Should an agent ever be able to draft or schedule a broadcast?
- **Send later time zone.** UTC for now (choice 5).
