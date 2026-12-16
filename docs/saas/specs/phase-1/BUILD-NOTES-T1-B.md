# BUILD-NOTES T1-B (inbox and staff runs screens)

- Route: the inbox lives at `/dashboard/messages` (not a new `(client)/inbox` route) as the spec says: tabs Inbox | Log, the old log is `?view=log`. Staff runs: `/admin/runs` and `/admin/runs/[id]`, linked from Operations.
- Migrations 1125 (inbox: `thread_assignments`, `message_templates`, `message_threads_view`, `messages.client_key`, unique per tenant) and 1126 (SECURITY DEFINER `admin_list_runs`, `admin_get_run` for staff, because runs RLS is tenant-only). 1125 adds `messages.read_at` and `messages.media` with IF NOT EXISTS because T1-A's 1118 adds the same columns; both orders are safe. Expect a trivial merge conflict in `db/schema/baseline.ts` (the `messages` columns) when T1-A lands: keep one copy of `readAt` and `media`.
- Permission names: `tenant_data.read` and `tenant_data.write` from the matrix (the spec's `messaging.*` names do not exist). Sending still goes through `sendContactMessage` and the gate; `gate.ts` untouched.
- Idempotency: client key checked before the send and stamped after; a concurrent twin can still produce two sends in a tiny window (needs the key inside `sendSms`, which is T1-A/T1-D territory). Question for T1-A: accept an optional `clientKey` in `sendSms`.
- Quiet-hours text and the "can't send because" copy come from `getComposeState` and `describeBlock`.
- Not built: MMS media viewing (disabled note shown, OQ-1-07-1), keyboard `r` shortcut and arrow-key row movement (rows are links, Tab works), snooze UI (status supports it), client-facing Runs page (O-6), MCP mapping to the new queries, per-user rate limit of 30 sends a minute.
- Schema drift test now counts base tables only because the view is raw SQL.
- This branch contains a merge of `claude/t1-c-run-recorder` (PR #300) because the runs tables are needed; it becomes a no-op once #300 is on main.

## Follow-up (2026-12-16)
Built: snooze (1 hour, 4 hours, tomorrow, 1 week), arrow keys and `r` shortcuts, 30 sends per user per minute (checked from stored outbound messages). Still open: viewing received pictures, which needs the storage and scanning decision in OQ-1-07-1.
