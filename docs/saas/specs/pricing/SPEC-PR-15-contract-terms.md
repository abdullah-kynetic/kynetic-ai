# SPEC-PR-15: Contract terms

```
Module: Contract terms   Spec id: SPEC-PR-15
Phase: 1                                 Status: draft
Checklist step: S1-15            Known issues touched: none
Depends on: S1-10, S1-12, S1-16
Approved by / date: Abdullah, 2026-12-22 build prompt
```

## 1. Purpose and non-goals
Price the chosen contract term from settings. Pure functions, no migration.

## 2. Terms
- `minimum`: minimum term is setup plus 90 days counted from go-live, then month-to-month at the full monthly fee (founder discount still applies).
- `6`: six months from go-live at the 6-month discount (setting, default 10%) off the monthly fee only.
- `12`: twelve months from go-live at the 12-month discount (setting, default 15%) off the monthly fee only.
- Order: founder discount first, then term discount, each taken off the previous result and rounded to whole cents. They stack multiplicatively (30% then 10% is 37% off, not 40%). Setup gets the founder discount only.
- No go-live date yet: term end is null (the term starts at go-live).

## 4. Acceptance
| id | Criterion | Test |
|---|---|---|
| A1 | Founder then term discount stack multiplicatively, rounded to cents | unit |
| A2 | Term discount never touches setup | unit |
| A3 | Term starts at go-live; minimum term ends 90 days later; no go-live gives null | unit |
| A4 | Minimum term is full price month to month; 6 and 12 use the settings percents | unit |
| A5 | No percent or price constant in the code | unit |
