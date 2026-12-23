# Recipe SOPs (ICM workspace)

One job: hold the written SOP for every sellable system (S-ids from `../NICHE-SYSTEMS-SPEC.md`) before any workflow is built or switched on for a client. Stage 1 rule 2 in `../PHASE-4-WORKFLOWS-AGENTS.md`: no workflow without a written SOP and test cases. The per-system rule in `NICHE-SYSTEMS-SPEC.md` (no recipe, no sale as live) points here.

Written first for the remodeler niche (`../REMODELERS-NICHE-SPEC.md`, thread T4-D, 2026-12-17). Docs only: nothing here changes n8n, Retell, ElevenLabs or production data, and nothing here is live.

## Where to go

| Task | Read |
|---|---|
| Rules every recipe follows | `_shared/guardrails.md` |
| Portal endpoints, events and flags a recipe may use | `_shared/portal-contract.md` |
| Start a new recipe | copy `_templates/recipe/` to `S<n>-<name>/` |
| One recipe | its folder `CONTEXT.md`, then the stage folder you are working in |

## Recipes

| Folder | System | Runs in | Built | Live |
|---|---|---|---|---|
| `S1-instant-lead-response/` | Instant lead response | portal | yes | no |
| `S3-missed-call-text-back/` | Missed-call text-back | portal | yes | no |
| `S4-quote-follow-up/` | Quote follow-up | portal | yes (residential) | no |
| `S5-booking-and-reminders/` | Booking and reminders | portal | yes | no |
| `S12-project-status-and-change-orders/` | Project status and change orders | n8n (Stage 1) | no | no |
| `S20-review-requests/` | Reviews with no star filtering | portal | yes | no |

"Live" changes only after Abdullah names a deploy and a per-client go-live. Built means merged to `main` with tests, not deployed.

## How a recipe folder works

Each recipe folder is a pipeline for one run of the system for one client:

| Stage | Job |
|---|---|
| `CONTEXT.md` | The recipe contract: the ten fields the per-system rule asks for, plus front matter the walk test checks against the code |
| `01_setup/` | What Kynetic staff do once per client before the recipe may run |
| `02_trigger/` | What starts one run |
| `03_gate/` | What decides whether anything may go out |
| `04_act/` | What the run does or sends |
| `05_record/` | Where the run is recorded, what is measured, what a human reviews |
| `cases.md` | Test cases and the evaluation set |

Status is read from the front matter of each recipe `CONTEXT.md`. A run's own output lives in the portal Runs viewer, not in this folder.

## Open questions found while writing (for Abdullah or the coordinator)

1. S12 has no send module: `SEND_MODULES` in `crm/src/server/service-api/messages-send.ts` allows `quote_followup`, `after_hours`, `missed_call_textback`, `reactivation`, `followup_bundle`. Customer status updates fit none of them. Proposal: a new module `project_updates` in its own spec. Until then S12 sends nothing.
2. S4 for commercial work: the portal enrolls a contact in quote follow-up only when a deal moves to a stage named "Quoted". The commercial stage "Bid submitted" does not enroll. Proposal: a per-tenant list of stages that enroll.
3. Emit points: `call.missed`, `quote.sent`, `appointment.no_show`, `appointment.cancelled` and `approval.decided` are emitted and reach a client's n8n (T4-A2). `consent.changed` is emitted next to `consent.revoked` and `consent.restored` (S3-12; payload `contactId`, `channel`, `change`).
4. Recipe key mismatch for S5: the registry key `appointment_reminders` points at module `alex_core`, while the SPEC-2-03 reminder path gates its sends with module `crm` and keeps its own `booking_reminder_settings`. Both are recorded; nothing is changed here.
5. n8n license: ask n8n in writing before a third client runs on our instance (`../PHASE-4-WORKFLOWS-AGENTS.md`, Stage 1).
