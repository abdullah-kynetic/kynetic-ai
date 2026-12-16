# SPEC-3-06: Deposits and milestone payments

```
Module: Deposits and milestones        Spec id: SPEC-3-06
Phase: 3                               Status: draft
PRD ids: none yet                      Known issues touched: none
Depends on: SPEC-3-04, SPEC-3-05, SPEC-3-07   Amends: NICHE-SYSTEMS-SPEC S8, S18; REMODELERS-NICHE-SPEC
Approved by / date:
```

Shared conventions: `INDEX.md`. Residential remodelers first (DN-08, 2026-12-15).

## 1. Purpose and non-goals

Let a client define a payment schedule for an accepted quote or job: a deposit, then milestone payments tied to job stages, and have each due payment turn into an invoice (SPEC-3-05) at the right time, with the owner's human click before anything is sent. Non-goals: no default percentages (the owner types the schedule per job; Kynetic suggests none, DN-19); no automatic charge of a stored card; no commercial retainage or pay applications (later extension); no scheduling of the job itself (Phase 2/4 job stages are read, not written, here); no state-law validation of maximum deposit amounts (some states cap residential deposits, counsel, OQ-3-05; the schedule editor shows a client-set warning threshold only).

## 2. Information flow

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Owner defines schedule on accepted quote | staff | `payment_schedules`, `schedule_milestones` | none | module `invoices` | `schedule.created` |
| Quote accepted creates deposit request | service (draft only) | `invoices(kind=deposit, draft)` | none | none | `schedule.deposit_drafted` |
| Owner issues and sends deposit | staff click | via SPEC-3-05 | adapter | gate | `invoice.*` |
| Job stage changes (S18 trigger) | deal or job stage service (exists) | `schedule_milestones.status=due` | none | none | `schedule.milestone_due` |
| Draft milestone invoice appears; owner reviews and sends | worker then staff click | `invoices(kind=milestone, draft)` | adapter after click | gate | `invoice.*` |
| Paid | SPEC-3-01 | `schedule_milestones.status=paid` | | | `schedule.milestone_paid` |

## 3. Data model

Migration `1166_payment_schedules.sql`.

`payment_schedules`: `id`; `tenant_id`; `quote_id null`; `deal_id null`; `contact_id`; `total_minor bigint not null` (contract total at creation); `currency` USD; `status` (`draft`,`active`,`completed`,`canceled`); `created_by`; timestamps. Constraint: milestones sum equals `total_minor` when status leaves `draft` (checked by trigger function `schedule_sum_ok`).

`schedule_milestones`: `id`; `tenant_id`; `schedule_id`; `position int`; `label text not null` (for example "Deposit", "Materials delivered"; owner-typed); `amount_minor bigint not null check > 0` (the owner may enter a percentage in the UI, the stored value is always the computed integer; rounding remainder goes to the last milestone); `trigger_kind text not null` check in (`on_accept`,`on_stage`,`on_date`,`manual`); `trigger_stage_key text null` (a job stage key from the tenant's pipeline, validated against existing stages); `due_on date null`; `status text not null default 'pending'` check in (`pending`,`due`,`invoiced`,`paid`,`canceled`); `invoice_id uuid null`; `became_due_at timestamptz null`. Unique `(schedule_id, position)`.

Backfill none. Rollback: drop both tables; invoices reference milestone via `schedule_milestone_id` nullable and must be cleared first by the rollback script.

## 4. Tenant isolation and RLS

By `tenant_id`; client users with `invoices` permission; staff roles per existing permission. Tests: tenant A cannot read or write B schedules; a milestone cannot reference another tenant's invoice or stage (composite foreign keys on `(tenant_id, id)`).

## 5. API surface

| Route | Auth | Notes |
|---|---|---|
| `POST /api/schedules` | client user, scope `schedules:write` (draft) | `{quote_id|deal_id, milestones:[{label, amount_minor|percent, trigger_kind, trigger_stage_key?, due_on?}]}`; 400 sum mismatch |
| `PATCH /api/schedules/[id]` | client user | only while `draft` or for `pending` milestones; changing a milestone with an issued invoice refused |
| `POST /api/schedules/[id]/activate` | owner session | freezes sum |
| `POST /api/schedules/[id]/milestones/[mid]/mark-due` | client user | manual trigger; idempotent |
| `POST /api/schedules/[id]/cancel` | owner | open invoices are not auto voided; the dialog lists them |
| `GET /api/schedules`, `GET /api/schedules/[id]` | user, `schedules:read` | |
| MCP `get_schedule`, `list_schedules` | read | no write tools |

## 6. Events and jobs

Events v1: `schedule.created|activated|milestone_due|milestone_invoiced|milestone_paid|completed|canceled`. Subscribers: (1) stage-change subscriber on the existing deal or job stage event (`deal.stage_changed`): for each `pending` milestone with matching `trigger_stage_key`, set `due`, create a draft invoice, notify the owner "Milestone X is due: review and send" (idempotent by `(milestone id, 'due')`); (2) invoice paid subscriber sets milestone `paid` and completes the schedule when all paid or canceled; (3) daily job `schedule.date_triggers` marks date-triggered milestones due. Nothing is sent automatically: the invoice stays a draft until the owner clicks send (human checkpoint for every money-asking message). Retry `retrying`; exhaustion notifies the owner and admin.

## 7. Outbound and consent

This module only creates drafts and internal notifications; any customer message happens through SPEC-3-05 send, which passes `outbound/gate.ts`. Owner notifications are internal notices. No automatic customer message, so no consent question arises here beyond SPEC-3-05's.

## 8. Flags and kill switches

Tenant module `invoices` (shared), setting `schedules.auto_draft` default on (drafts only), `schedules.auto_send` does not exist in v1 by design. `PAYMENTS_ENABLED`. Turn-on: Abdullah per client with the module.

## 9. Provider contract

None directly; invoice and link creation are SPEC-3-05 and SPEC-3-03. Stub equals those.

## 10. UI states

Screens: Schedule editor on a quote or job, Schedule card on the job page.

| State | Copy |
|---|---|
| loading | skeleton |
| empty | "No payment schedule. Add a deposit and milestones." |
| error | "Could not save the schedule. Your entries are kept." |
| partial | invoice status loading: chips show "Checking" |
| success | timeline of milestones: label, amount, trigger, status chip (Pending, Due, Invoiced, Paid) |
| no permission | read-only |
| module off, flag off | "Payments are not switched on." |
| validation | live sum bar: "Milestones total $X of $Y" turning red when different; save disabled |
| phone width | vertical timeline; amounts as cards |

Warning (not block) when the deposit exceeds a threshold the owner set in Settings (default none, OQ-3-05). WCAG 2.2 AA.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Stage event delivered twice | one draft invoice | idempotent | | | |
| Stage moved backward | nothing reverts; due milestones stay due | | | | owner cancels milestone |
| Stage key removed from pipeline | milestone flagged "trigger stage missing" | warn | | owner notified | edit trigger |
| Worker crash after marking due before drafting | next run creates draft | | queue | | |
| Customer pays out of order | any milestone can be paid; status per milestone | | | | |
| Quote total changes after activation | blocked; owner creates a change-order quote and a new schedule | | | | |
| Rounding | remainder to last milestone | | | | |
| Timezone | `due_on` date in tenant timezone | | | | |
| Tenant suspended | schedule readable; no new drafts | | | | |
| Provider down | invoice draft exists, link created at issue time | | | | |

## 12. Security and privacy

Data classes: contract amount and schedule (commercially sensitive), contact link. No card data. Retention as financial records (OQ-3-07). Never logged with contact names.

## 13. Compliance

Home-improvement deposit caps, cancellation rights and payment-schedule rules vary by state (for example some states limit the first payment) [K, to verify]. The portal does not enforce them; the client sets and is responsible; counsel question OQ-3-05 asks whether to ship a per-state warning. Texting and email rules via SPEC-3-05.

## 14. Observability

Metrics: schedules active, milestones due and unsent for more than 2 days, time from due to paid. Alert `milestone_due_unsent` to the owner at 2 days (internal notice). Screen: client Money, Upcoming payments.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-3-06-A1 | unit | `crm/tests/unit/money/schedule-split.test.ts` | percent to integer split sums exactly, remainder to last |
| SPEC-3-06-A2 | integration | `crm/tests/integration/money/schedules.test.ts` | activation refused when sum differs from total |
| SPEC-3-06-A3 | flow | `crm/tests/flow/milestone-on-stage.test.ts` | stage change makes milestone due and creates one draft invoice; second event creates none; nothing sent |
| SPEC-3-06-A4 | flow | same | paying all milestone invoices completes the schedule |
| SPEC-3-06-A5 | integration | schedules.test.ts | milestone with an issued invoice cannot be edited |
| SPEC-3-06-A6 | integration | schedules.test.ts | date trigger job marks due once |
| SPEC-3-06-A7 | integration | `isolation.test.ts` | cross-tenant schedule, milestone, stage references refused |
| SPEC-3-06-A8 | guard | `crm/tests/guards/no-auto-send.test.ts` | no code path from schedule subscribers calls send |
| SPEC-3-06-A9 | integration | schedules.test.ts | missing trigger stage is flagged and does not throw |

## 16. Acceptance

1. Milestones always sum to the contract total (A1, A2). 2. A stage change creates exactly one draft and sends nothing (A3, A8). 3. Completion follows payment (A4). 4. Issued milestones are immutable (A5). 5. Date triggers fire once (A6). 6. Isolation holds (A7).

## 17. Rollout and rollback

Order: migration 1166 after 1165; enable with tenant zero demo; then first remodeler client with their own schedule. Runbook `docs/runbooks/deploy.md`. Rollback: module off; draft invoices remain; tables dropped only before real use. Later extension: commercial retainage and pay applications as a separate spec.

## 18. Open questions

OQ-3-05 (state deposit caps, warnings), OQ-3-09 (first remodeler's typical schedule shape, to test the editor against), DN-19.
