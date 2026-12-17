# T3-D build notes: quotes and invoices screens, customer link pages

Built 2026-12-17 on branch `claude/t3-d`, on top of T3-C (PR 334). No migration, no new flag, no provider call.

## What exists

- Customer pages: `/q/[token]` (quote, accept form with name, "I agree" box, total, sticky 44 px button, decline, expired / accepted / void states) and `/i/[token]` (invoice, balance, Pay link or "pay your contractor directly", paid state, and `?return=1` which only shows "Checking your payment…" and polls the new read-only `GET /api/public/invoices/[token]/status` for up to 60 seconds). A bad, expired or switched-off link always shows one plain sentence. Pages carry `noindex`.
- Staff screens under `/dashboard/money`: quotes list, new quote, quote detail (send by email or text, void, payment schedule card or editor), invoices list, new invoice, invoice detail (issue, send, void for owners, record a manual payment, refund with typed-amount confirmation for owners, payments list with "Recorded by you, not verified automatically").
- The send buttons are disabled with a reason when `QUOTES_SEND_ENABLED` or `INVOICES_SEND_ENABLED` is off; refund forms show only when `REFUNDS_ENABLED` is on and the user is the owner. Every button calls the T3-C API, so the outbound gate, permissions and flags are still decided on the server.
- Tests: `tests/e2e/money-pages.spec.ts` (public pages at 390 and 1280 px, 44 px accept and pay controls, return-from-processor never marks paid, axe clean, staff screens axe clean with 44 px controls at 390 px). The e2e server seeds one open quote and one issued invoice with known tokens (`tests/e2e/money-links.ts`).

## Deviations and open items

1. The area navigation (`config/area-nav.ts`) is not changed: the money screens have their own small tab bar at `/dashboard/money`. Linking them from the sidebar is a design decision for the Phase 3 UI pass (T3-E or later).
2. The quote and invoice editors take whole-dollar or cent amounts typed as text; there is no product or price list (DN-19: prices are typed by the owner).
3. Schedules can be created from a quote with percentages; a stage trigger uses the default pipeline's stages only.
4. The accept form's final submit is covered by T3-C integration tests (`quotes.test.ts`); the browser tests stop at the enabled button so e2e never writes an acceptance to the shared test database.

## module_catalog key list (for every later thread that adds a module)

Each module migration rewrites `module_catalog_module_key_check` with a full list. Because the journal order decides which list wins last, a new module migration must:

1. list **every** key already in `drizzle/` (currently: platform, alex_core, quote_followup, after_hours, missed_call_textback, reactivation, opm, followup_bundle, crm, shop_ops, forms, surveys, sites, field_mode, quotes, invoices; check the newest migration that touches `module_catalog` before copying);
2. sit **after** the last migration that rewrites the list, in `meta/_journal.json`;
3. update `MODULE_KEYS` (`src/server/modules/keys.ts`), the catalog labels, the `module_catalog` check in `src/server/db/schema/baseline.ts`, and the counts in `tests/integration/seed.test.ts`;
4. fix the idempotence tests that re-run an older module migration (`shop-ops-module.test.ts`, `field-mode.test.ts`): re-running an older migration narrows the check below rows that exist, so those tests delete the later modules' rows first and restore each later widening in journal order.

Main moves quickly: expect to merge `origin/main` and re-append your migrations at the end of the journal right before opening the PR.
