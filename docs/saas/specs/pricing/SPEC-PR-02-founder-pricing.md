# SPEC-PR-02: Founder pricing

```
Module: Pricing settings                Spec id: SPEC-PR-02
Phase: 1                                Status: draft
Checklist step: S1-16                   Known issues touched: none
Depends on: SPEC-PR-01 (S1-10)          Amends: DN-19 (still OPEN)
Approved by / date: Abdullah, 2026-12-22 (build prompt: founder pricing, 30% off for the first 3 clients, locked while they stay a partner)
```

Shared conventions: `docs/saas/specs/phase-1/INDEX.md`. The percentage and the number of slots are the S1-10 settings (`founder_percent`, `founder_slots`); no number lives in code.

## 1. Purpose and non-goals

Track which clients hold a founder slot, give the founder discount to the first clients up to the slot count, keep the discount on every system the client adds later, and release the lock when the client cancels. Non-goals: the value formula and term discounts (S1-12 stacks them on top), the proposal screen, any send.

## 2. Information flow

| Step | Writer | Table | Provider | Gate | Event |
|---|---|---|---|---|---|
| Claim a slot for a client (at signing) | admin | `founder_clients` (row only if a slot is free) | none | admin only | audit `founder.claim` |
| Price a system for a client | admin | none (read) | none | admin only | none |
| Client cancels | admin | `founder_clients.released_at` | none | admin only | audit `founder.release` |

## 3. Data model

Migration `1440_founder_pricing.sql`. `founder_clients`: `id`, `tenant_id` (agency workspace), `client_tenant_id` (the client, `ON DELETE SET NULL` so deleting a client never un-spends a slot), `claimed_at`, `claimed_by`, `released_at`, `released_by`. One row per client. RLS through `app_enable_tenant_rls`. New setting column `pricing_settings.founder_slot_returns_on_cancel` boolean, default false: Abdullah's call whether a cancelled founder's slot goes back to the pool (default: it does not).

Rules: slots used = all rows (released ones still count) unless the setting is on, then only unreleased rows. The discount applies to both setup and monthly of every system for as long as the row is unreleased. A released client does not get a second slot.

## 4. Tenant isolation and access

Agency workspace tenant only, admin only (VA and client users get FORBIDDEN). A client tenant sees no rows.

## 5. Acceptance

| id | Criterion | Test |
|---|---|---|
| A1 | The first claims up to the slot count get founder status; the 4th client gets none and no row | integration |
| A2 | Claiming twice for the same client is idempotent: one row, same slot | integration |
| A3 | A founder keeps the discount on a system added later; a non-founder pays the full price | integration |
| A4 | Release marks the lock released and the client pays full price afterwards; the slot is not returned to the pool by default | integration |
| A5 | With `founder_slot_returns_on_cancel` on, a released slot can be claimed by the next client | integration |
| A6 | A VA is refused; a client tenant sees no founder rows; an unknown client id is NOT_FOUND | integration |
| A7 | Changing `founder_percent` or `founder_slots` in settings changes the next result; discount math rounds to whole cents | unit + integration |
| A8 | No percentage or slot constant exists in the service source | unit |

## 6. Rollback

Drop `founder_clients` and the added column. Nothing else references them yet.
