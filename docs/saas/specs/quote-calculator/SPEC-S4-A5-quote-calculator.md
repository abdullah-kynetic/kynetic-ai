# SPEC-S4-A5 Instant quote calculator

```
Module: quote_calculator           Spec id: SPEC-S4-A5
Phase: Stage 4 (Phase 1 system)    Status: draft, flag off
Migration: 1600_quote_calculator.sql
Flag: QUOTE_CALCULATOR_PUBLIC_ENABLED (default false)
Approved by / date:
```

## 1. Purpose and non-goals

A homeowner on the client's own website picks a project type, a size and a finish level and sees an
estimate range at once, then can leave contact details. The lead enters the one intake path (`ingestLead`).

Non-goals: no sending of any kind; no price the owner did not type in (the system ships with no default
prices and no sample numbers); no consent grant (the page asks for none, so the lead carries no marketing
consent and every later contact still goes through the gate); no script on the page (same no-JS surface as
forms); no staff screen in this step (config is saved by owner or admin server functions; the screen is a
later step).

## 2. Data

`quote_calculators` (tenant-scoped, RLS): slug, name, status (`draft`, `published`, `archived`), `config`
jsonb (project types, finish levels, rounding), `disclaimer`, `allowed_embed_origins`, `success_message`.
`quote_calculator_leads` (tenant-scoped, RLS, no DELETE for app or worker): one row per accepted lead with
the inputs, the estimate shown, idempotency key, IP and user agent. Both tables grant SELECT and DELETE to
`kynetic_rollup` (retention) and are hidden in the data viewer. Public reads go only through
`public_quote_calculator()`.

## 3. Estimate rule

For a project type with `lowPerUnit` and `highPerUnit` (whole dollars) and a finish multiplier `m`:
`low = max(minTotal, size * lowPerUnit * m)`, `high = max(low, size * highPerUnit * m)`, both rounded to the
nearest `rounding` (default 100). `flat` project types ignore size. The server recomputes the estimate on
every request; a client-sent estimate is never read.

## 4. Public surface

Page `GET /calc/:tenantSlug/:slug`, estimate `POST /calc/:tenantSlug/:slug/estimate`, lead `POST /calc/:tenantSlug/:slug/lead`,
JSON `POST /api/public/quote-calculator/:tenantSlug/:slug/estimate` and `/lead`. Unknown, draft, archived,
module-off and suspended answer the same 404. Flag off answers 503. Every result shows the line
"Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary."
or the owner's own wording; the saved wording must contain "not a guarantee" (case ignored). Frame
ancestors come from `allowed_embed_origins` (none means `'none'`). Honeypot, signed render token and
per-IP limits as forms.

## 5. Acceptance (each id appears in a test title)

- A1 Estimate math: range, multiplier, minimum total, rounding, flat type, never `high < low`.
- A2 Bad input (unknown type or finish, size out of range, non-number) is refused with field errors.
- A3 Config schema refuses a disclaimer without "not a guarantee", and `high < low` pricing.
- A4 Flag off: page and API answer 503 and store nothing.
- A5 Unknown, draft, archived and module-off calculators answer the same 404.
- A6 The estimate page and the saved estimate show the disclaimer text.
- A7 Embed: frame-ancestors lists only the owner's origins; none gives `'none'`; invalid origins refused on save.
- A8 A lead is stored once (repeat key is a duplicate), reaches the intake path with source `calc-<slug>`, and
  needs a phone or email.
- A9 Honeypot and stale or forged render token store nothing.
- A10 Tenant isolation: tenant B cannot read tenant A calculators or leads; public role cannot be used to read leads.
- A11 The server ignores a client-sent estimate.
- A12 Accessibility: axe finds no violations on the page and the result at 390 and 1280 px.
- A13 The module cannot send: no import of a sender, provider or gate (guard test).
- A14 Flag is registered in `FLAG-REGISTRY.md` with default false.
