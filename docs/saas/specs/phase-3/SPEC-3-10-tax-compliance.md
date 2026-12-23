# SPEC-3-10: Tax and compliance notes

```
Module: Tax and compliance notes       Spec id: SPEC-3-10
Phase: 3                               Status: draft
PRD ids: none yet                      Known issues touched: KI-002 (counsel review of Terms)
Depends on: SPEC-3-04, SPEC-3-05       Amends: PHASE-3-MONEY.md SPEC-3-10 row, Terms (counsel)
Approved by / date:
```

Shared conventions: `INDEX.md`.

## 1. Purpose and non-goals

Decide, document and enforce in the product how sales tax and money-compliance questions are handled so nobody believes the portal does something it does not. v1 position (from PHASE-3): **sales tax is the client's responsibility.** The portal lets the client type a tax label and rate per quote or invoice and shows the tax line; it does not determine taxability, rates, nexus or filings. Non-goals: no tax engine, no Stripe Tax adoption in v1 (decision deferred, OQ-3-13), no 1099 or filing support, no tax advice text, no collecting tax on Kynetic's own services without an accountant's answer.

## 2. Information flow

Tax values flow only from the client's typed input on quotes (SPEC-3-04) and invoices (SPEC-3-05) into `tax_minor` and ledger account `tax_collected` (credit on invoice, so the client can see how much tax they hold and owe someone). The ledger never remits or files anything.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Owner sets business defaults (label, default rate, tax id text) | owner | `tenant_tax_settings` | none | module `invoices` | `tax.settings_changed` |
| Quote or invoice line `taxable` flag and rate | staff | quote and invoice rows | none | | none |
| Invoice issued | service | ledger `tax_collected` | none | | `ledger.posted` |
| Month summary | read | none | none | | none |

## 3. Data model

Migration `1169_tax_settings.sql`.

`tenant_tax_settings`: `tenant_id pk fk`; `tax_label text null` (for example "Sales tax"); `default_rate_bps integer null check between 0 and 3000` (basis points, no float; no default value, null until the owner types it); `tax_registration_text text null` (free text the owner wants printed, such as a licence or tax id, never validated); `show_tax_line boolean not null default true`; `disclaimer_acknowledged_at timestamptz null`; `disclaimer_acknowledged_by uuid null`; `updated_at`. Rows are created lazily. No state or jurisdiction table exists (the portal makes no rate claim). Rollback: drop table; quote and invoice `tax_minor` stay.

The ledger account `tax_collected` is already in SPEC-3-07.

## 4. Tenant isolation and RLS

By `tenant_id`; owner writes, staff read. Test: cross-tenant refused.

## 5. API surface

| Route | Auth | Notes |
|---|---|---|
| `GET/PUT /api/settings/tax` | owner (read for staff) | `PUT` requires `acknowledge:true` the first time (disclaimer text version recorded) |
| `GET /api/ledger/summary?period` | exists in SPEC-3-07 | includes `tax_collected` total |
| MCP read tool only | `ledger:read` | |

## 6. Events and jobs

Event `tax.settings_changed` (v1). No jobs.

## 7. Outbound and consent

None. Printed text on quotes and invoices is the owner's own fields.

## 8. Flags and kill switches

Module `invoices` governs. No separate flag. The disclaimer acknowledgement is required before the first quote or invoice with a non-zero tax line can be issued (not before drafting).

## 9. Provider contract

Not applicable because no tax provider is used in v1. If Stripe Tax is adopted later (OQ-3-13), it becomes an optional adapter capability `taxCalc` with its own spec; quotes and invoices already carry integer `tax_minor` and a `tax_label`, so the data model does not change.

## 10. UI states

Screen: Settings, Tax. Text shown (fixed copy, counsel to review): "The portal adds the tax amount you type. It does not decide what is taxable, which rate applies, or file or pay tax for you. Ask your accountant." On quotes and invoices, the tax row shows label and amount; empty rate shows "No tax added".

| State | Copy |
|---|---|
| loading | skeleton |
| empty | "No tax settings. Quotes and invoices will show no tax unless you add it." |
| error | "Could not save." |
| partial | n/a |
| success | saved toast; acknowledged date shown |
| no permission | read-only for staff |
| module off, flag off | "Invoices are not switched on." |
| phone width | single column |

WCAG 2.2 AA.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Rate typed out of range | field error | | | | |
| Tax added without acknowledgement | issue blocked with explanation | | | | acknowledge |
| Customer or client assumes tax is filed | prevented by copy, not by code | | | | |
| Rounding differences vs the client's accountant | totals follow SPEC-3-04 rule (per-quote, half up) and the rule is shown | | | | adjust rate or lines |
| Currency non-USD | rejected (SPEC-3-07) | | | | |
| Tax on a refund | refund reverses tax pro rata, rounding remainder on the last refund | | | | |
| Timezone | not applicable, dates unaffected | | | | |
| Provider down | not applicable, no provider | | | | |

## 12. Security and privacy

Data: tax registration text may contain a tax id; treated as business data, not logged. Retention: with tenant settings.

## 13. Compliance

This module is mostly a documented limitation. Items for counsel or an accountant, tracked as OQ-3-05 (KI-002) and OQ-3-13: (a) whether Terms must state that sales tax is the client's responsibility; (b) whether Kynetic's own monthly fee and setup are taxable in the states where clients are (affects SPEC-3-02, accountant); (c) marketplace-facilitator or payment-facilitator tax duties if Kynetic ever touches funds (it does not); (d) retainage and contractor tax rules for the later commercial extension; (e) state-specific labor-versus-material taxability for remodelers (client's accountant). Enforcement point: the disclaimer gate and fixed copy only.

## 14. Observability

Metrics: tenants with tax settings, invoices with non-zero tax, tax_collected per month (client-visible summary). No alerts.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-3-10-A1 | unit | `crm/tests/unit/money/tax-math.test.ts` | basis-point tax rounds half up per quote; refund pro rata reverses with remainder rule |
| SPEC-3-10-A2 | integration | `crm/tests/integration/money/tax-settings.test.ts` | no default rate exists; issue with tax needs acknowledgement |
| SPEC-3-10-A3 | integration | same | invoice tax posts to `tax_collected`; refund reverses |
| SPEC-3-10-A4 | integration | `isolation.test.ts` | cross-tenant refused |
| SPEC-3-10-A5 | guard | `crm/tests/guards/no-tax-claims.test.ts` | no source string claims to "calculate", "file" or "remit" tax (grep) |
| SPEC-3-10-A6 | integration | tax-settings.test.ts | rate above 3000 bps or negative refused |
| SPEC-3-10-A7 | unit | `crm/tests/unit/money/billing-screens.test.ts` | tax settings screen: percent to basis points, above 30 refused |

## 16. Acceptance

1. No tax rate is assumed anywhere (A2). 2. Typed tax is exact and reversible on refund (A1, A3). 3. The limitation is shown and acknowledged before tax is billed (A2). 4. The product never claims to compute or file tax (A5).

## 17. Rollout and rollback

Ships with SPEC-3-04 and 3-05 (migration 1169 before them is acceptable because the table is independent). Rollback: drop table; quotes and invoices keep their tax columns. Text change of the disclaimer bumps a version and re-prompts owners.

## 18. Open questions

OQ-3-05 (counsel, KI-002), OQ-3-13 (Stripe Tax later, accountant for Kynetic's own taxability).
