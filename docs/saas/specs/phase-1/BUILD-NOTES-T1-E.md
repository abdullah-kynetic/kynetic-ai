# T1-E build notes

Questions and gaps for the owners of files T1-E may not edit.

1. `crm/src/server/outbound/gate.ts` (P0-22): the gate's blocked-send activity meta has no `ruleVersion`. The History tab shows `unversioned` until the gate writes `meta.ruleVersion` (or an `eventId` that matches a `contact_decisions` row, which the composer already merges). Please add `ruleVersion` to `logBlocked` meta.
2. `crm/src/config/area-nav.ts`: no link to `/admin/data` or `/dashboard/data` yet. Add "Data viewer" under the admin Operations area and "Your data" for clients.
3. The History tab is a card on the contact page with link filters. Message and call drawers (SPEC-O2 section 10) reuse `HistoryList` and `getHistory({ entityType: 'message' | 'call' })`, which is built and tested at the server level; the drawers themselves wait for the SPEC-1-07 inbox UI (T1-A) to avoid editing its files.
4. "Open run" is shown as a run id for staff only; there is no run detail screen until O-6.
5. `audit_entity_history` (migration 1135) is staff only. Clients never see raw audit rows in History.
6. Run `messages.run_id` / `calls.run_id` were deferred by T1-C, so message and call runs are found through `run_links` and `runs.entity_id` only.
