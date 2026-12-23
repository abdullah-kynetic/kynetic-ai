# SPEC-PR-20: Payback and ROI view per client

```
Module: Value pricing                    Spec id: SPEC-PR-20
Phase: 1                                 Status: draft
Checklist step: S1-20                    Known issues touched: none
Depends on: S1-12 (value formula), S1-18 (phase mapping)   Feeds: S1-13 proposals (same numbers)
Approved by / date: Abdullah, 2026-12-22 build prompt (estimate line wording)
```

## 1. Purpose and non-goals
Show staff, per client, what the client's systems cost and what they are projected to return, using the saved audit numbers. Non-goals: a client-facing page, a proposal or PDF (S1-13), storing any price, any send.

## 2. Information flow
Admin links a client to a saved audit (a deal or a prospect in the agency workspace) -> `admin_client_roi_link_set` writes two columns on `client_engagement_terms` (audited). `getClientRoi` reads that link, the client's build systems, their phases and pause state, and the pricing catalog, then calls `priceFromAudit` (S1-12) for the unpaused systems that exist in the catalog. Result: totals, three scenarios (conservative, expected, optimistic), a line per system, and the owner flag. Page `/admin/clients/[tenantId]/roi`, admin only.

## 3. Rules
- Paused systems are listed and left out of the price. Systems not in the catalog are listed as "No value model: not priced". A system in the catalog without a value model prices at its anchor and says so.
- No link, no audit numbers, or nothing priceable reads as "No audit linked": no numbers are shown.
- The line "Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary." renders under every block of numbers (totals, each scenario, the per-system table). It is a constant, `ESTIMATE_LINE`.
- Below-floor flag from S1-12 is shown to the admin.

## 4. Data model
Migration `1481_client_roi_link.sql`: `client_engagement_terms.audit_deal_id`, `audit_prospect_id` (at most one set), functions `admin_client_roi_link_set` and `admin_client_roi_link_get` (admin only, security definer). No new table.

## 5. Acceptance
| id | Criterion | Test |
|---|---|---|
| A1 | No linked audit reads as not linked | integration |
| A2 | Only an admin links or reads; VA refused | integration |
| A3 | A link needs exactly one of deal or prospect | integration |
| A4 | Prices client systems from the linked audit, three scenarios | integration |
| A5 | Paused system listed, not priced | integration |
| A6 | Link audited; link to an audit with no numbers reads as not linked | integration |
| A7 | Estimate line is exactly Abdullah's wording | unit |
| A8 | Line renders under every number block | unit |
| A9 | Three scenarios, per-system lines, payback months shown | unit |
| A10 | Accessible structure: captioned table, scoped headers, labelled sections | unit |
| A11 | Unpriced system and not-linked states show no price claim | unit |
| A12 | Owner flag shown below the floor | unit |

## 6. Rollback
Drop the two functions and the two columns. Nothing else references them.
