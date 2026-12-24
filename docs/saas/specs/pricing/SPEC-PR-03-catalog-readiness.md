# SPEC-PR-03: Catalog readiness map

```
Module: Catalog readiness            Spec id: SPEC-PR-03
Phase: 1                             Status: draft
Checklist step: S2-02                Known issues touched: none
Depends on: S2-01 (SPEC-PR-02)       Amends: none
Approved by / date: Abdullah, 2026-12-22 build prompt (readiness map of the nine systems)
```

## 1. Purpose
Say, for each of the nine Phase 1 catalog systems, whether the portal already has a recipe or module for it or whether it is a catalog line only. Staff see this beside the price so nobody sells a system as if it were switched on when it is not. No migration: the map is a code table keyed by catalog key, with no price in it.

## 2. The map
| Catalog key | Readiness | What exists |
|---|---|---|
| `speed_to_lead` | existing | `alex_core` (speed to lead) with `missed_call_textback` bundled |
| `quote_follow_up` | existing | `quote_followup` module |
| `reactivation` | existing | `reactivation` module (needs documented consent) |
| `review_requests` | existing | `surveys` module, review link on every survey |
| `full_seo` | existing | `seo` module (flag off) |
| `ai_receptionist` | existing | `ai_receptionist` module, inbound calls only (flag off) |
| `estimate_reminders` | existing | rides on booking; no module key of its own, per-client setting (flag off) |
| `referral_requests` | existing | `referral_requests` module (flag off) |
| `quote_calculator` | existing | `quote_calculator` module (flag off) |

A catalog row staff add by hand shows "Not mapped yet" until it is added here.

## 3. Acceptance
| id | Criterion | Test |
|---|---|---|
| A1 | Each of the nine seeded keys has a readiness value | unit |
| A2 | All nine are existing, none is catalog only; every existing one names a real module key except `estimate_reminders`, which has none | unit |
| A3 | An unknown key has no readiness | unit |
| A4 | After the seed every catalog row the service lists carries a readiness value | integration |

## 4. Rollback
Remove the table and the column on the pricing screen.
