# SPEC-PR-01: Pricing settings and Phase 1 catalog schema

```
Module: Pricing settings                Spec id: SPEC-PR-01
Phase: 1                                Status: draft
Checklist step: S1-10                   Known issues touched: none
Depends on: none                        Amends: DN-19 (still OPEN)
Approved by / date: Abdullah, 2026-12-22 (build prompt: "build it so prices are editable settings")
```

Shared conventions: `docs/saas/specs/phase-1/INDEX.md`. DN-19 (pricing source of truth) stays open, so every number here is an editable draft, stored as a settings row. No price or percentage is a code constant. The only place a value appears outside the database is the seed default in the migration. Steps S1-12 (value formula), S1-16 (founder pricing), S1-18 (phase mapping) and S2-01 (catalog seed) read these rows; this step does not compute any price.

## 1. Purpose and non-goals

Give Abdullah one owner-only screen in the agency workspace where every pricing number is a setting, with an audit trail. Non-goals: the value formula, proposals reading the settings, the nine Phase 1 catalog rows (S2-01 seeds them), founder counters, any provider call, any send.

## 2. Information flow

| Step | Writer | Table | Provider | Gate | Event |
|---|---|---|---|---|---|
| Open the screen | admin | `pricing_settings` (row created from DB defaults on first read) | none | admin only | none |
| Edit a setting | admin | `pricing_settings` | none | admin only | audit `pricing.settings.update` |
| Add or edit a catalog system | admin | `pricing_catalog_items` | none | admin only | audit `pricing.catalog.create`, `pricing.catalog.update` |
| Approve or return to draft | admin | `pricing_catalog_items.status` | none | admin only | audit `pricing.catalog.status` |

## 3. Data model

Migration `1420_pricing_settings.sql`, both tables in the agency workspace tenant, RLS through `app_enable_tenant_rls`.

`pricing_settings`: one row per agency workspace. Columns and seed defaults (database defaults, the only place the numbers live): `floor_percent` 50; `ratio_cap_percent` null (null means no cap); `founder_percent` 30; `founder_slots` 3; `extra_location_setup_percent` 25; `extra_location_monthly_percent` 30; `term_discount_6_percent` 10; `term_discount_12_percent` 15; `ten_x_multiple` 10; `updated_by` (null until first edit), `updated_at`.

`pricing_catalog_items`: `id`, `tenant_id`, `key` (slug, unique per tenant), `name`, `phase` (1 to 3), `setup_cents`, `monthly_cents`, `anchor_setup_cents` and `anchor_monthly_cents` (the typical remodeler anchor, nullable), `needs_consent` boolean, `status` (`draft` or `approved`, default `draft`), `sort_order`, `updated_by`, `updated_at`. Integer cents, USD only.

## 4. Tenant isolation and access

Both tables are tenant-scoped to the agency workspace. The service refuses any caller whose Kynetic role is not `admin` (VA and client users get FORBIDDEN). A client tenant can never read these rows (RLS).

## 5. Acceptance

| id | Criterion | Test |
|---|---|---|
| A1 | Defaults load: the first read creates the settings row with floor 50, no ratio cap, founder 30 percent for 3 slots, extra location 25 and 30, term discounts 10 and 15, ten-times multiple 10 | integration |
| A2 | An edit changes the row, records who and when, and writes one audit row with before and after | integration |
| A3 | A non-admin caller (VA, none) is refused on read and write, and a client tenant sees no pricing rows | integration |
| A4 | Out-of-range values are rejected (floor over 100, negative cents, unknown keys) and change nothing | integration |
| A5 | A catalog system can be created, edited, approved and returned to draft; new systems start as draft; each change is audited; duplicate keys conflict | integration |
| A6 | No price or percentage constant exists in the service or the screen: source scan finds none outside the migration seed | unit |
| A7 | The owner-only screen renders every setting and system as an editable field, and its save actions call the service | unit |

## 6. Rollback

Drop `pricing_catalog_items` and `pricing_settings`. Nothing else references them yet.
