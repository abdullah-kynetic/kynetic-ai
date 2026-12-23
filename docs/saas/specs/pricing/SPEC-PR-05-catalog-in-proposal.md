# SPEC-PR-05: Catalog inside the audit-to-proposal screen

```
Module: Catalog in proposal screen   Spec id: SPEC-PR-05
Phase: 1                             Status: draft
Checklist step: S2-04                Known issues touched: none
Depends on: S2-01, S1-12, S1-13, S1-15, S1-16   Amends: none
Approved by / date: Abdullah, 2026-12-22 build prompt
```

## 1. Purpose
On a proposal draft, staff pick systems from the catalog and see per-system setup and monthly lines, the effects of founder pricing, extra locations and the contract term, the payment schedule, and the estimate line. No migration, nothing is sent, nothing is stored except the audit rows for overrides.

## 2. Flow
Staff (agency admin) opens `Proposal > Price the systems` -> picks catalog systems, a term and, if needed, a consent confirmation -> `buildCatalogQuote` -> `priceFromAudit` (S1-12, the latest saved audit numbers; extra locations are already in the formula) -> `buildProposalLines` (S1-13, hand overrides need a reason) -> `priceTerm` (S1-15 and S1-16: founder percent from the audit numbers, then the term discount on the monthly fee only) -> `paymentSchedule` (50% at signing, rest at go-live). Overrides are written to the audit log only when staff press "Record overrides".

## 3. Rules
- Catalog row `quote_follow_up` is priced with the `quote_followup` value model (an alias; the catalog key and the model key were spelled differently).
- Rows with no value model price at their anchor.
- Draft prices are shown with a "Draft price" mark.
- Under the lines the estimate line is shown: "Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary."
- The first half of setup is non-refundable and the screen says so.

## 4. Acceptance
| id | Criterion | Test |
|---|---|---|
| A1 | Lines sum to subtotals; founder and term effects apply to setup and monthly as S1-15 defines | unit |
| A2 | A hand override replaces the line, is marked, and needs a reason | unit |
| A3 | The schedule splits the final setup 50/50 and says the first half is non-refundable | unit |
| A4 | Reactivation without consent raises the flag; the estimate line is present | unit |
| A5 | The catalog key `quote_follow_up` uses the quote follow-up value model | integration |
| A6 | The service prices chosen systems from the latest audit version and returns lines, totals and flags | integration |
| A7 | Recording overrides writes one `proposal.price.override` audit row each | integration |
| A8 | The pricing screen has no axe violations at 390 and 1280 px | e2e |
| A9 | The whole flow works with the keyboard only | e2e |

## 5. Rollback
Remove the page and the service. Alias stays harmless.
