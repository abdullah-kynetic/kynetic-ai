# SPEC-PR-14: Fee-free cancel and early-cancel terms

```
Module: Cancel terms (crm/src/server/agency/cancel-terms.ts)   Spec id: SPEC-PR-14
Phase: 1     Status: draft     Checklist steps: S1-14, S4-F1
Approved by / date: Abdullah, 2026-12-23 (answer 1)
```

## 1. Rule

- A client may cancel with **no early-cancel fee only when** the cancel date is 60 or more calendar days after the client's **target go-live date** and the client is **not live** (no go-live date on or before the cancel date).
- A handoff date does **not** count, in either direction. It is not an input.
- Otherwise an early cancel owes the rest of the term: remaining whole months x monthly fee. A partial month never counts as elapsed. Missing term data returns null owed, never zero.
- No target date means no fee-free path.

## 2. Acceptance

| id            | Criterion                                                 | Test |
| ------------- | --------------------------------------------------------- | ---- |
| S1-14-A1      | 59 days past target owes the rest of the term             | unit |
| S1-14-A2      | exactly 60 days past target is fee-free                   | unit |
| S1-14-A3      | 61 days past target is fee-free                           | unit |
| S4-F1-A1      | a handoff date alone never makes a cancel fee-free        | unit |
| S4-F1-A2      | past target and not live is fee-free with no handoff date | unit |
| S4-F1-A3      | cancelling before the target owes the rest of the term    | unit |
| S1-14-A6      | a client already live is not fee-free                     | unit |
| S1-14-A7      | no target date is never fee-free                          | unit |
| S1-14-A8..A12 | term math and date validation                             | unit |
