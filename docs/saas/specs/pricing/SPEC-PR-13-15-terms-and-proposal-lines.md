# SPEC-PR-13 and SPEC-PR-15: Contract terms and proposal lines

```
Module: Contract terms, proposal lines   Spec id: SPEC-PR-13 (proposal lines, payment schedule), SPEC-PR-15 (terms)
Phase: 1                                 Status: draft
Checklist steps: S1-13, S1-15            Known issues touched: none
Depends on: S1-10 (settings), S1-12 (value pricing), S1-16 (founder percent)   Feeds: S2-04, S1-20
Approved by / date: Abdullah, 2026-12-22 build prompt (terms, 50/50 setup, non-refundable first half)
```

## 1. Purpose and non-goals
Turn the S1-12 priced lines into proposal lines with logged hand overrides, split setup 50/50, and price the chosen contract term. Non-goals: a proposal screen (S2-04), storing a signed contract, any send. No migration: every percent comes from `pricing_settings`.

## 2. Terms (SPEC-PR-15)
- `minimum`: minimum term is setup plus 90 days counted from go-live, then month-to-month at the full monthly fee (founder discount still applies).
- `6`: six months from go-live at the 6-month discount (setting, default 10%) off the monthly fee only.
- `12`: twelve months from go-live at the 12-month discount (setting, default 15%) off the monthly fee only.
- Order: founder discount first, then term discount, each taken off the previous result and rounded to whole cents. They stack multiplicatively (30% then 10% is 37% off, not 40%). Setup gets the founder discount only.
- No go-live date yet: term end is null (the term starts at go-live).

## 3. Proposal lines and schedule (SPEC-PR-13)
- Lines come from S1-12; a hand override of setup or monthly needs a reason and is written to the audit log (`proposal.price.override`). An unknown system key is refused.
- Setup is paid 50% at signing and the rest at go-live. The first half is non-refundable and the PDF says so. An odd cent goes to the go-live half.
- Every projection carries the line: "Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary."

## 4. Acceptance
| id | Criterion | Test |
|---|---|---|
| PR-15-A1 | Founder then term discount stack multiplicatively, rounded to cents | unit |
| PR-15-A2 | Term discount never touches setup | unit |
| PR-15-A3 | Term starts at go-live; minimum term ends 90 days later; no go-live gives null | unit |
| PR-15-A4 | Minimum term is full price month to month; 6 and 12 use the settings percents | unit |
| PR-15-A5 | No percent or price constant in the code | unit |
| PR-13-A1 | Lines sum to totals | unit |
| PR-13-A2 | Schedule is 50/50 and the first half is non-refundable | unit |
| PR-13-A3 | Override replaces the formula price and is marked; unknown key and missing reason refused | unit |
| PR-13-A4 | PDF text has the estimate line and the non-refundable wording | unit |
| PR-13-A5 | Override is audited | integration |
