# SPEC-3-08: Usage rebilling

```
Module: Usage rebilling                Spec id: SPEC-3-08
Phase: 3                               Status: draft (blocked for approval by DN-11)
PRD ids: none yet                      Known issues touched: none
Depends on: SPEC-3-02, SPEC-3-07, DN-11   Amends: PHASE-3-MONEY.md SPEC-3-08 row
Approved by / date:
```

Shared conventions: `INDEX.md`. DN-11 (plans and pricing for resold accounts) is parked and DN-19 (pricing) is open. This spec therefore builds the **mechanism and the preview**, with **no markup, price, allowance or unit rate assumed anywhere**: every number is typed by Abdullah per client. Nothing is charged until he turns it on per client.

## 1. Purpose and non-goals

Turn each client's measured usage (calls and minutes, SMS, email, LLM cost) from `usage_daily` into billable line items on Kynetic's invoice to that client, with a visible rule (cost, markup, result) so a client or Abdullah can see how a number was made. Also produce the per-client cost report DN-11 says Phase 3 should produce, so pricing can be decided from real cost data.

Non-goals: no price list or default markup; no charge to a client without Abdullah's per-client switch and a human approval of each month's usage invoice; no real-time metering or prepaid balances; no client-facing provider cost beyond what the rule shows (existing rule P-A2: the client usage page is quantity only, so rebill display is a separate, opt-in statement); no billing from rows with unknown cost.

## 2. Information flow

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Daily usage rollup (exists) | `metrics`/`usage` job | `usage_daily` | Twilio, ElevenLabs, OpenRouter reports | existing | none |
| Month close preview | worker on the 2nd of the month 04:00 UTC | `rebill_runs(preview)`, `rebill_lines` | none | `USAGE_REBILL_ENABLED` and per-client rule active | `rebill.preview_ready` |
| Admin reviews and approves | admin click | `rebill_runs(approved)` | Stripe invoice items on the client's subscription (test mode) | human checkpoint | `rebill.approved` |
| Stripe invoice paid | SPEC-3-01 | ledger | | | `billing.invoice.paid` |
| Cost report (read-only) | admin screen | none | | | none |

## 3. Data model

Migration `1167_usage_rebill.sql`.

`rebill_rules`: `id`; `tenant_id` (client); `meter text not null` check in (`voice_minutes`,`sms`,`email`,`llm`); `mode text not null` check in (`pass_through`,`markup_pct`,`per_unit`,`included_then_overage`); `markup_bps integer null check >= 0` (basis points, 1 percent = 100, avoids floats); `unit_price_micros bigint null check >= 0` (price per unit in millionths of a dollar); `included_units bigint null check >= 0`; `minimum_charge_minor bigint null`; `effective_from date not null`; `effective_to date null`; `active boolean not null default false`; `created_by`; `note text`. No seed rows. An overlap constraint (exclusion on `(tenant_id, meter, daterange)` where active) prevents two active rules for one meter. A rule needs the fields its mode needs (check constraint).

`rebill_runs`: `id`; `tenant_id`; `period text not null` (`YYYY-MM`, tenant-zero timezone America/Chicago boundaries are not used: periods are UTC calendar months, stated in the statement; OQ-3-14); `status` (`preview`,`approved`,`invoiced`,`skipped`,`void`); `total_minor bigint`; `cost_total_minor bigint`; `has_unknown_cost boolean`; `approved_by null`; `approved_at null`; `stripe_invoice_item_ids jsonb null`; `created_at`. Unique `(tenant_id, period)`.

`rebill_lines`: `id`; `run_id`; `tenant_id`; `meter`; `units bigint`; `cost_micros bigint` (our provider cost); `billed_minor bigint`; `rule_id`; `explanation text` (generated: "1,240 minutes, cost 11.9 cents each, markup rule X, result Y"; built from numbers only, no PII). Rounding: sum cost in micros for the whole month first, then convert to cents once with round half up, so per-day rounding never accumulates.

Source columns used from `usage_daily`: `call_seconds` (minutes = ceil of month total seconds / 60 per the carrier-billing convention, stated in the statement, OQ-3-14), `sms_count`, `email_count`, `llm_cost_micros`, `call_cost_cents`, `message_cost_cents`, `cost_unknown`. **Gap found in code:** `usage_daily` stores SMS count, not SMS segments, so an SMS over 160 characters is under-counted; T3-A or the Phase 1 thread must add `sms_segments` before `per_unit` SMS billing is enabled. Until then SMS may only be `pass_through` of `message_cost_cents`. Backfill none. Rollback: drop tables.

## 4. Tenant isolation and RLS

Admin only for rules, runs and lines (same rule as SPEC-3-02). A client sees nothing from these tables until an invoice exists; the invoice shows totals per meter. Tests: client owner gets 403 and zero rows; admin only writes rules.

## 5. API surface

| Route | Auth | Notes |
|---|---|---|
| `GET/POST /api/admin/rebill/rules` | admin session; MCP draft only | create inactive; activate is a separate session-only call |
| `POST /api/admin/rebill/rules/[id]/activate` | admin session | requires typed confirmation of the rule text |
| `GET /api/admin/rebill/runs?tenant&period` | admin | preview with lines and explanations |
| `POST /api/admin/rebill/runs/[id]/approve` | admin session only | `{confirmTotalMinor}` must equal run total; refuses when `has_unknown_cost` unless `acknowledgeUnknown:true` and then bills known lines only |
| `POST /api/admin/rebill/runs/[id]/skip` | admin | |
| `GET /api/admin/rebill/cost-report?period` | admin | per client: units, our cost, margin if a rule is active; CSV audited |
| MCP `get_usage_cost_report` | `billing:read` | read only |

Idempotency: approve is idempotent (Stripe idempotency key `rebill-<run id>`).

## 6. Events and jobs

Queue `rebill.close` (payload `{period}`) creates previews for all tenants with an active rule; idempotent on `(tenant_id, period)`. Events v1: `rebill.preview_ready` (notifies admin), `rebill.approved`, `rebill.invoiced`. Retry `retrying`; exhaustion alerts admin. A preview is recalculated, not mutated, if usage rows change before approval (`status='preview'` only; approved runs are frozen and later usage corrections become next month's adjustment line, never an edit).

## 7. Outbound and consent

None from this module. The statement text on the client's Stripe invoice is a line description. Any message to the client about the invoice is SPEC-3-02 or SPEC-3-09 and goes through the gate.

## 8. Flags and kill switches

`USAGE_REBILL_ENABLED` default false; per-rule `active` default false; per-client switch is the active rule. `STRIPE_MODE=test` guard as SPEC-3-02. Turn-on: Abdullah, per client, after DN-11.

## 9. Provider contract

Stripe (platform mode): create invoice items attached to the next subscription invoice or a one-off invoice; read invoice; test mode only. Stub: fixtures. Errors as SPEC-3-02. Provider cost data comes from existing usage collectors; `cost_unknown` rows (cost not stored) are never billed silently.

## 10. UI states

Admin screens: Rules (per client), Month preview, Cost report.

| State | Copy |
|---|---|
| loading | skeleton |
| empty | "No usage rules. Nothing is billed for usage." |
| error | "Could not load usage." |
| partial | "Some days have unknown cost" yellow banner listing days |
| success | table per meter: units, cost, billed, explanation sentence; total; Approve button needs typed total |
| no permission | 403 |
| module or flag off | "Usage billing is off." |
| phone width | admin is desktop first; readable stacked cards |

WCAG 2.2 AA.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Unknown cost days | banner, approve needs acknowledgement | `rebill.unknown_cost` | | admin | backfill costs, recalc preview |
| Close job runs twice | one run | idempotent | | | |
| Stripe fails on approve | run stays `approved`, not `invoiced`, resume | | resume | admin | resume |
| Usage corrected after approval | adjustment next month | | | | |
| Rule overlap | save refused | | | | |
| Tenant suspended or cap reached | still billable | | | | |
| Timezone | periods are UTC months, stated on statement | | | | |
| Worker crash | job redelivered | | queue | | |

## 12. Security and privacy

Data classes: aggregate counts and costs only; no message content or recording data. Cost and margin are admin-only (client usage page remains quantity only, P-A2). CSV exports audited. Retention follows ledger.

## 13. Compliance

Pass-through and markup disclosure is a contract matter: the client's agreement must say usage is billed and how (counsel, OQ-3-05). Carrier or provider terms on resale: confirm Twilio and ElevenLabs allow resale at markup under Kynetic's account [K, to verify before enabling].

## 14. Observability

Metrics: cost per client per meter per month, margin per client, unknown-cost days, previews pending approval. Alert `rebill_preview_waiting` 3 days after close.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-3-08-A1 | unit | `crm/tests/unit/money/rebill-math.test.ts` | each mode (pass-through, markup bps, per unit, included then overage) exact in integer micros; month-level single rounding |
| SPEC-3-08-A2 | integration | `crm/tests/integration/money/rebill.test.ts` | no rules means no runs; no seed rows exist |
| SPEC-3-08-A3 | integration | same | unknown-cost days block approval unless acknowledged and then excluded |
| SPEC-3-08-A4 | integration | same | close job twice yields one run per tenant and period |
| SPEC-3-08-A5 | integration | same | approve needs matching total and an admin session; service token refused |
| SPEC-3-08-A6 | flow | `crm/tests/flow/rebill-month.test.ts` | seeded month of usage yields the explained lines, invoice items (stub), ledger entries |
| SPEC-3-08-A7 | integration | `isolation.test.ts` | client cannot read rules, runs, lines |
| SPEC-3-08-A8 | integration | rebill.test.ts | approved run is immutable; later usage creates an adjustment |
| SPEC-3-08-A9 | integration | rebill.test.ts | SMS per-unit rule refused while `sms_segments` is absent |
| SPEC-3-08-A10 | unit | `crm/tests/unit/money/billing-screens.test.ts` | rebilling screen offers approve only for a preview with the flag on; unknown-cost days need an acknowledgement |

## 16. Acceptance

1. Arithmetic is exact and explained (A1). 2. Nothing is billed by default (A2). 3. Unknown costs are never billed silently (A3). 4. One run per month (A4). 5. Only an admin human approves (A5). 6. Approved runs are immutable (A8). 7. Clients cannot see cost or margin (A7).

## 17. Rollout and rollback

Order: migration 1167, flags off; cost report first (read-only, useful for DN-11 before any rule exists); then a test-mode rule for tenant zero; live only with a named yes. Rollback: flag off, drop tables if no approved run exists; otherwise keep tables, void runs.

## 18. Open questions

DN-11 (blocks approval), DN-19, OQ-3-14 (period boundaries and minute rounding), OQ-3-05 (contract language, provider resale terms), OQ-3-11 (sms_segments owner: Phase 1 thread or T3-A).
