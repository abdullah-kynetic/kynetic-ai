# SPEC-PR-13: Proposal lines and payment schedule

```
Module: Proposal lines and payment schedule   Spec id: SPEC-PR-13
Phase: 1                                 Status: draft
Checklist step: S1-13            Known issues touched: none
Depends on: S1-10, S1-12
Approved by / date: Abdullah, 2026-12-22 build prompt
```

## 1. Purpose and non-goals
Turn S1-12 priced lines into proposal lines with logged overrides, split setup 50/50. No migration.

## 3. Lines and schedule
- Lines come from S1-12; a hand override of setup or monthly needs a reason and is written to the audit log (`proposal.price.override`). An unknown system key is refused.
- Setup is paid 50% at signing and the rest at go-live. The first half is non-refundable and the PDF says so. An odd cent goes to the go-live half.
- Every projection carries the line: "Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary."

## 4. Acceptance
| id | Criterion | Test |
|---|---|---|
| A1 | Lines sum to totals | unit |
| A2 | Schedule is 50/50 and the first half is non-refundable | unit |
| A3 | Override replaces the formula price and is marked; unknown key and missing reason refused | unit |
| A4 | PDF text has the estimate line and the non-refundable wording | unit |
| A5 | Override is audited | integration |
