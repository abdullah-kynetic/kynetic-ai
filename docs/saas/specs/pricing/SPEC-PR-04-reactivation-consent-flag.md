# SPEC-PR-04: Reactivation consent flag

```
Module: Reactivation consent flag    Spec id: SPEC-PR-04
Phase: 1                             Status: draft
Checklist step: S2-03                Known issues touched: none
Depends on: S2-01 (SPEC-PR-02)       Amends: none
Approved by / date: Abdullah, 2026-12-22 build prompt (reactivation needs documented consent)
```

## 1. Purpose
Reactivation contacts old leads, so it needs documented consent. The catalog and the proposal screen show "Needs documented consent" for it. Choosing reactivation without consent on file raises a visible flag. The flag never blocks the proposal.

## 2. Rule
- A catalog row with `needs_consent` set is flagged when it is selected and consent is not on file. Today that is only reactivation.
- "Consent on file" is a staff confirmation on the proposal screen ("Documented consent for the past leads is on file"). It starts unticked. The portal cannot look into a prospect's own records before they are a client, so the flag asks for the confirmation instead of guessing.
- The flag says what is missing and that nothing is blocked. It never sends anything.

## 3. Acceptance
| id | Criterion | Test |
|---|---|---|
| A1 | Reactivation selected with no consent on file is flagged | unit |
| A2 | Reactivation selected with consent on file is not flagged | unit |
| A3 | A system that does not need consent is never flagged; nothing selected gives no flag | unit |
| A4 | The catalog screen labels reactivation "Needs documented consent" | unit |

## 4. Rollback
Remove the flag from the proposal screen. No data changes.
