# SPEC-PR-12: Value formula and audit-to-proposal per-system pricing

```
Module: Value pricing                    Spec id: SPEC-PR-12
Phase: 1                                 Status: draft
Checklist step: S1-12                    Known issues touched: none
Depends on: S1-10 (settings, catalog), S1-11 (audit inputs)   Feeds: S1-13, S1-15, S1-16, S1-20
Approved by / date: Abdullah, 2026-12-22 build prompt (50% floor, no cap, 10x six-month check with a flag)
```

## 1. Purpose and non-goals
Turn a prospect's or deal's latest saved audit numbers into a setup and monthly line per chosen system, with three scenarios. Non-goals: proposals and PDFs (S1-13), founder discount (S1-16), term discounts (S1-15), the ROI screen (S1-20), any send. DN-19 is open, so every number is a setting row.

## 2. Information flow
Staff (agency admin) -> `priceFromAudit` -> reads `agency_audit_inputs` (latest version), `pricing_settings`, `pricing_catalog_items` (anchor prices), `pricing_value_assumptions` -> pure `computeValuePricing` -> result. A result below the floor writes one audit row `pricing.value.flag` (the flag for Abdullah). Nothing is stored as a price and nothing is sent.

## 3. The formula
1. Per system, six-month conservative lift = extra jobs x average job revenue (full job revenue, not profit). Extra jobs by system key:
   - `speed_to_lead`: leads x lead-to-job rate x speed uplift x 6
   - `missed_call_textback`: missed calls x recovery rate x lead-to-job rate x 6
   - `speed_to_lead_bundle`: both of the above (the catalog's bundled row; S2-01 must use these keys)
   - `quote_followup`: quotes x (1 - close rate) x recovery rate x 6
   - `reactivation`: past contacts x reactivation rate (one-off, spread evenly over the six months)
   - `review_requests`: leads x lead-to-job rate x review uplift x 6
   - `full_seo`: leads x SEO lead uplift x lead-to-job rate x SEO effective months (3 of the 6, since SEO ramps slowly)
   - `ai_receptionist`: missed calls x receptionist recovery rate x lead-to-job rate x 6
   - `estimate_reminders`: quotes x no-show rate x reminder cut x close rate x 6 (about one estimate visit per quote)
   - `referral_requests`: leads x lead-to-job rate x referral uplift x 6
   - `quote_calculator`: leads x calculator lead uplift x lead-to-job rate x 6
   The catalog key `speed_to_lead` is the bundled row (speed with missed-call text-back) and is priced on `speed_to_lead_bundle`. No double counting in the lift (prices still use each system's own value): text-back chosen alongside the bundle adds nothing, and the receptionist adds only what the text-back systems do not already recover. All rates are settings (migration 1620) and drafts.
   A system with no model prices at its anchor with ratio 1 and adds no lift.
2. Ratio = the client's lift / the typical remodeler's lift for the same system. Price = anchor x ratio, raised to the **floor** (50%) and, only if the ratio-cap setting is set, limited by it. Default is **no cap**. Rounded to whole dollars.
3. Extra locations: each adds the extra-location setup and monthly percent to every line (25 and 30).
4. **10x check:** conservative six-month lift must be at least the ten-times multiple x six-month cost (setup + 6 x monthly) **of the price the client actually pays, after the founder and term discounts** (S4-F3, 2026-12-23; `paidBps` input, derived in the service from the founder flag and the chosen term). If not, every price is scaled down by the same factor (rounded down to whole dollars) until it is. When a scaled price is below its floor price, the result carries a **flag for Abdullah** (`below_floor_after_ten_x_check`) and one audit row is written.
5. Scenarios: conservative (1x), expected (1.5x) and optimistic (2x) of the same lift, each with six-month cost, multiple and payback months (setup / (monthly lift - monthly fee)).

Because the ratio is relative to the typical profile, the multiple stays near the typical figure while prices follow value; the scale-down only bites once the floor holds a price above its value. Typical remodeler (one location, all five systems: speed to lead, missed-call text-back, quote follow-up, reactivation, review requests) = $8,000 + $1,600/mo, about 18.8x conservative.

## 4. Data model
Migration `1421_pricing_value_assumptions.sql`: `pricing_value_assumptions(tenant_id, key, value integer, updated_by, updated_at)`, agency tenant RLS. Rows are created from `pricing_value_seed(tenant)`, whose defaults (rates in basis points, the typical profile, scenario multiples) are the only place the numbers live. `updateValueAssumption` is admin-only and audited. No edit screen in this step (the numbers are editable through the service); a screen is a follow-up.

## 5. Open question for Abdullah
Which scenario the 10x check uses. Built on the conservative scenario (the stricter one; typical = 18.8x). Abdullah confirmed 2026-12-23: yes, conservative, run after founder and term discounts. Tests SPEC S4-F3-A1..A4. The default rates are draft calibrations chosen to reproduce the typical $8,000 + $1,600 and 18.8x; edit them once real audit data exists.

## 6. Acceptance
| id | Criterion | Test |
|---|---|---|
| A1 | Typical remodeler gives $8,000 setup and $1,600/mo for all five | unit |
| A2 | Typical is about 18.8x conservative | unit |
| A3 | Small shop prices at the 50% floor | unit |
| A4 | Large shop is uncapped, per-system ratios | unit |
| A5 | Ratio cap setting limits when set | unit |
| A6 | Low-value client scaled to 10x and flagged below floor | unit |
| A7 | Floor-priced client that clears 10x has no scale-down or flag | unit |
| A8 | Scenarios 1x / 1.5x / 2x with payback | unit |
| A9 | Extra locations add 25% setup and 30% monthly | unit |
| A10 | Only chosen systems priced; no-model system stays at anchor | unit |
| A11 | No price or percentage constant in the engine or service | unit |
| A12 | Service prices from the latest saved audit version and catalog anchors | integration |
| A13 | Below-floor result raises the flag and one audit row | integration |
| A14 | Editing an assumption or setting changes the next price; audited | integration |
| A15 | Non-admin refused; no audit numbers is not found; unknown assumption key not found | integration |
| A16 | Each of the five new systems has a golden six-month value for the typical remodeler | unit |
| A17 | All nine systems have a value model; typical numbers price at list | unit |
| A18 | The five new systems move off list when the audit numbers differ | unit |
| A19 | The bundle value is the speed value plus the missed-call value | unit |
| A20 | A separate text-back row next to the bundle adds no lift | unit |
| A21 | The receptionist only adds what text-back does not already recover | unit |
| A22 | The catalog speed-to-lead row is priced on the bundle, so missed calls count | integration |
| A23 | The five new catalog systems have a value model and price from the audit | integration |

## 7. Rollback
Drop `pricing_value_assumptions` and `pricing_value_seed`. Nothing else references them.
