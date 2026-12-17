---
id: S12
name: Project status and change orders
niche: remodelers
runs_in: n8n
built: no
recipe_key: none
module: none
trigger_events: [deal.stage_changed, approval.decided]
send_modules: []
agent: false
---
# S12 Project status and change orders

One job: customers hear where their job stands at each stage without calling the owner, and every change order is approved by the owner and signed by the customer before it is billed. Read `../_shared/guardrails.md` and `../_shared/portal-contract.md` first.

Status: SOP only. Not built in the portal or in n8n. Writing or activating the n8n workflow needs Abdullah's named yes, and the send step stays blocked until open question 1 in `../CONTEXT.md` (no send module) is answered.

## Trigger
A signed `deal.stage_changed` hook when a job moves between the client's job stages (for example Scheduled, In progress, Punch list, Final payment, Complete). `approval.decided` when the owner decides on a drafted update or a change order.

## Perception inputs
From the portal service API only: the deal, its stage and segment, the contact and consent rows, the recipe settings (stages that send an update, one template per stage), the customer status link when Phase 3 adds it. No photos, no notes text and no prices in the hook payload: ids only.

## Reasoning step
None in v1: one fixed template per stage. Agent drafting (SPEC-4-07) may be added later only with an evaluation set that passes (SPEC-4-09) and the owner approving every draft (SPEC-4-08).

## Actions and tool allow-list
- Read: `GET /api/service/recipes/{key}/settings`, deal and contact reads.
- Send: `POST /api/service/messages/send` only, with an `Idempotency-Key` built from the event id, after a `dryRun: true` check. No module is allowed for this today, so v1 stops before sending.
- Ask: `POST /api/service/approvals` for any change-order notice.
- Record: `POST /api/service/runs/{runId}/report`.
- Not allowed: creating, pricing or sending a quote or change order; any provider call; any database write; any call or voicemail.

## Feedback and error handling
A bad signature or a timestamp older than 300 seconds is rejected and recorded. A settings read that fails or returns `enabled:false` ends the run before any send. A denied send is recorded with its reason and not retried; a provider failure is retried only with the same `Idempotency-Key`. A stage the client did not choose sends nothing. Every run reports back; a run with no report is marked `failed: no_report` by the portal.

## Human checkpoint
The owner approves each stage template at setup. Every change order is a quote the owner approves before it goes out and the customer signs before work on it is billed (`SPEC-3-04`: a change order is a new quote linked to the original; not in quotes v1). A connection may ask for an approval and read it, never decide it.

## Consent basis
The customer is in an open job with the business and gave their contact details for it. Updates are transactional: no offers, no marketing. The gate still applies consent, opt-out, DNC and quiet hours.

## Evaluation set
`cases.md` S12-C1 to S12-C8. None has a test yet; they become flow tests when the workflow is built.

## KPIs
Updates sent per job, inbound "where are we" calls and texts per job before and after, change orders approved and signed, change-order value billed.

## What we may tell a client
Nothing as live yet. Once built and approved: "Your customers get a text when their job moves to each stage you choose, and every change order goes out only after you approve it and is signed by the customer."

## Remodeler notes
Residential: homeowners call most during In progress and Punch list; start with those two stages. Commercial: updates go to the property or facility contact; change orders follow the contract's process and often need the general contractor's sign-off, so keep the owner as the approver and do not send change orders by text.

## Stages
`01_setup/` then `02_trigger/`, `03_gate/`, `04_act/`, `05_record/`. Test cases: `cases.md`.
