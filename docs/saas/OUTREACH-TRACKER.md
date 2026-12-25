# Outreach tracker (agency workspace)

Status: built on a branch, flag off, never deployed. Added 2026-12-25.

Tracks Kynetic's own hand outreach to remodeler owners, by metro. It sends nothing. A person does each touch (call, LinkedIn or Instagram message) and marks it done by hand.

## Flag

`OUTREACH_TRACKER_ENABLED` (default `false`). Off, the pages return 404 and every service function refuses. Turn on in local or staging first.

## Tables (migration `1630_outreach_tracker.sql`)

All four are agency workspace tables with tenant row level security.

| Table | Holds |
|---|---|
| `outreach_metros` | Metro name, rank order, batch size (5), `active_batches` (how many batches are open) |
| `outreach_owners` | Business, owner, city, state (never FL or OK), rank in metro, main problem, second problem, custom project and Loom links, status |
| `outreach_contacts` | One row per way to reach an owner: `owner_cell`, `business_phone`, `email`, `linkedin`, `instagram` |
| `outreach_touches` | Scheduled touches: sequence number, channel (`call`, `linkedin`, `instagram`, `other`), due date, message template, status (`pending`, `done`, `skipped`), who and when |

## Rules built in

- Top down in batches of 5 per metro. Only owners in an open batch show in today's view. "Open next batch" raises `active_batches`.
- Default plan per owner: call on day 0, LinkedIn day 1, Instagram day 3, call day 7. A touch is only scheduled if the owner has a contact for that channel.
- Messages lead with the main problem. The second problem is not in any default message (Loom only).
- Setting an owner to replied, booked, declined or do not contact cancels their pending touches.
- Toll free numbers and FL or OK rows are skipped on import. Every skip is listed with its line number.
- No send path: a unit test fails if anything under the tracker imports an adapter, messaging, outbound or email module.

## Where

- Today's hand touches: `/admin/prospecting/outreach` (copy button, outcome note, Mark done, Skip, stop-owner buttons).
- Import: `/admin/prospecting/outreach/import` (Preview first, then Import).
- Code: `crm/src/server/outreach/`, `crm/src/app/admin/prospecting/outreach/`.

## CSV columns

Header names are matched loosely (for example `Company` reads as `business_name`, `Owner Cell` as `owner_phone`). Unknown columns are listed and ignored, not guessed.

`business_name` (required), `owner_name`, `owner_phone`, `business_phone`, `email`, `website`, `linkedin`, `instagram`, `city`, `state`, `metro`, `rank`, `main_problem`, `second_problem`, `custom_project_url`, `loom_url`, `source`, `notes`.

**Not confirmed:** `Outreach/Tracker-Spec.md`, `Leads/dfw-top30-owner-enrichment.csv` (kynetic-brain) and the `remodel/outreach-kit-drafts` branch were not reachable from the build session. The columns above are an assumption. If the real file differs, add its header names to `ALIASES` in `crm/src/server/outreach/csv.ts`.
