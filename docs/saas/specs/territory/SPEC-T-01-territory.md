# SPEC-T-01: Territory exclusivity (checklist step S1-17)

```
Module: Territory                      Spec id: SPEC-T-01
Phase: 1 (stage 1, signing)            Status: draft, built to Abdullah's Dec 22 build yes
Migrations: 1445 (range 1445-1454)     Flag: none (staff-only, no sends)
Depends on: nothing                     Source: Offer-and-Sales/Territory (locked Dec 17-18)
```

## 1. Purpose and non-goals

One partner per niche per 60-mile radius, measured from the center of the partner's service area. A partner cancelling reopens the area. Abdullah rules on borderline cases. Non-goals: a map, real geocoding (stub only), pricing of exclusivity (not confirmed), the 6-month minimum term (S1-15).

## 2. Rules

- Distance between two centers is the great-circle (haversine) distance in miles, earth radius 3958.7613 mi.
- `radius_miles` (default 60) and `borderline_margin_miles` (default 5) are settings rows, edited by an admin only.
- Against every active or pending territory of another client in the same niche: distance < radius - margin is a **conflict** (claim refused, nothing written); radius - margin <= distance <= radius + margin is **borderline** (written as `pending_ruling`, Abdullah allows or refuses); distance > radius + margin is **clear** (written `active`).
- A client holds one live territory per niche. Coordinates are entered by staff; the geocoder is behind the stub provider and only suggests coordinates.
- Release: a territory is released when its client is offboarded (`tenants.offboarded_at` set, status offboarded) or moved to the churned or archived stage, or by an admin manually. A released territory no longer blocks anyone.
- Claim and ruling write an audit row.

## 3. Data (migration 1445)

`territories` (platform data, forced RLS, no tenant policy; only the `admin_territory_*` functions read or write it), `territory_settings` (one row). Functions: `territory_distance_miles`, `admin_territory_claim`, `admin_territory_rule`, `admin_territory_release`, `admin_territory_list`, `admin_territory_settings_get`, `admin_territory_settings_set`, plus triggers on `tenants` and `client_lifecycle`.

## 4. Acceptance (each is a test title)

- SPEC-T-01-A1 distance: haversine matches known city-pair distances within 0.5 mi; zero for identical points; symmetric.
- SPEC-T-01-A2 clear: a center well beyond radius + margin is claimed active.
- SPEC-T-01-A3 conflict: a center inside radius - margin is refused and writes nothing; other niches do not conflict.
- SPEC-T-01-A4 borderline band: distances at radius - margin, radius, radius + margin are borderline; just inside and outside the band are conflict and clear.
- SPEC-T-01-A5 borderline ruling: pending rows block others; only an admin rules; allow makes it active, refuse releases it; a VA is refused.
- SPEC-T-01-A6 release: offboarding a tenant, a churned stage, or a manual release reopens the area for the next claim.
- SPEC-T-01-A7 one live territory per client per niche; invalid coordinates and niche are refused.
- SPEC-T-01-A8 settings: radius and margin are editable by admin only and change the outcome.
- SPEC-T-01-A9 isolation: the app role cannot read or write `territories` directly.
- SPEC-T-01-A10 stub geocoder: deterministic, no network, labelled stub.
