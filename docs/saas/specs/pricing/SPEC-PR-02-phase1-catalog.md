# SPEC-PR-02: Phase 1 catalog seed (S2-01)

```
Module: Phase 1 catalog seed            Spec id: SPEC-PR-02
Phase: 1                                Status: draft
Checklist step: S2-01                   Known issues touched: none
Depends on: SPEC-PR-01                  Amends: DN-19 (still OPEN)
Approved by / date: Abdullah, 2026-12-22 (build prompt: "build it so prices are editable settings")
```

DN-19 is open, so every price is an editable setting row. Migration 1495 adds `seed_phase1_catalog(tenant)` and runs it for existing agency workspaces; the pricing screen calls `ensurePhase1Catalog` so a new workspace gets the rows on first open. Existing rows are never overwritten. Prices live only in that migration.

Nine systems, integer cents: quote follow-up 2000 + 400/mo (draft); reactivation 1500 + 300/mo (draft, needs documented consent); speed to lead with missed-call text-back 3000 + 600/mo (draft); review requests 1000 + 200/mo (draft); full SEO 2500 + 1000/mo (draft); AI receptionist, inbound only 2000 + 500/mo (draft); estimate reminders 500 + 100/mo (draft); referral requests 1000 + 200/mo (draft); instant quote calculator 2500 + 300/mo (draft). S4-F2 (2026-12-23): all nine are draft (migration 1610); no list price was ever approved. Prices are value-based from the audit and list prices are only starting points, so the catalog and proposal screens say so. Abdullah can approve any row.

## 5. Acceptance

| id | Criterion | Test |
|---|---|---|
| A1 | Nine rows are seeded with the exact prices and draft marks | integration |
| A2 | Only reactivation needs documented consent | integration |
| A3 | A second run adds nothing and keeps an edited price | integration |
| A4 | Every seeded row is editable and a draft can be approved | integration |
| A5 | The seed writes one audit row | integration |

## 6. Rollback

drop the function and delete the nine keys.
