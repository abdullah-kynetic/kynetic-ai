# Catalog pricing and proposal modes: offline tests (KOS-104)

Date: 2026-12-30. Branch: `t3/catalog-proposal-offline-tests`, created from `origin/claude/project-thread-t9w0m6` (`origin/work` is stale and does not hold this code). No price, proposal wording or billing behavior was changed. No application code was edited. Every price here is DRAFT and unapproved.

## What was added

| File | Covers |
|---|---|
| `crm/tests/unit/catalog-pricing-offline.test.ts` | `agency/pricing.ts` (in-memory fake transaction, no database), `catalog-placement.ts`, `catalog-readiness.ts`, and a snapshot of the draft catalog in migration 1650 |
| `crm/tests/unit/proposal-modes-offline.test.ts` | `proposals/modes.ts`, a synthetic one-system proposal through `composeCatalogQuote`, `pricingLines`, `renderProposalPdf`, plus rounding and month boundaries in `contract-terms.ts` |

Network guard: both files replace `fetch` and `net.Socket.prototype.connect` with throwing stubs, and an `afterEach` fails the test if either was touched. Proven by a throwaway probe test that called `fetch`: it failed with "expected vi.fn() to not be called". Limit: it does not intercept `http`/`https` modules or DNS directly. PDF rendering uses pdfkit with standard fonts, no network. No payment provider or PDF delivery service is imported.

## Draft prices recorded (from migration 1650, all `draft`)

| Key | Placement | Setup | Monthly | Needs consent |
|---|---|---|---|---|
| quote_follow_up | core | $2,000 | $400 | no |
| reactivation | core | $1,500 | $300 | yes |
| speed_to_lead | core | $3,000 | $600 | no |
| review_requests | core | $1,000 | $200 | no |
| referral_requests | core | $1,000 | $200 | no |
| full_seo | add_on | $2,500 | $1,000 | no |
| quote_calculator | custom_project | $2,500 | $300 | no |

A test fails if the migration seed drifts from this record, so a price change cannot pass unnoticed.

## Commands and results

Run from `crm/` (after `bun install --frozen-lockfile`):

- `bunx vitest run tests/unit/catalog-pricing-offline.test.ts tests/unit/proposal-modes-offline.test.ts`: 2 files, 41 tests passed.
- Related existing tests (proposal-modes, catalog-readiness, proposal-lines, founder-pricing, pricing-settings, value-pricing, batch-4, plus the two new files): 9 files, 88 tests passed.
- `bunx vitest run` (whole unit suite): 206 files, 1,394 tests passed. The known `ai_daily_cap` failure did not occur.
- `bunx tsc --noEmit`: no errors in the new files. `bunx prettier --check` clean on the new files. ESLint could not run (no `eslint.config.*` in the repo; not a test problem).
- Not run: `tests/integration/catalog-quote.test.ts`, `phase1-catalog.test.ts` and `pricing-settings.test.ts` need a Postgres database.

## Defects and gaps found (reported, not fixed)

1. No half-month or prorated billing exists in the pricing, proposal or contract-term code. A test records its absence. If half-month billing was expected, it is unbuilt. Only month-end clamping (`addMonths`) and the 90-day minimum term exist.
2. `pricingLines` (the proposal PDF pricing section) carries no draft or unapproved wording. Draft status shows only on the quote line (`draft: true`) and on the PDF banner "Draft for internal review". A client-facing version would show a draft price with no marker.
3. `thirtyDayFix` and `founderReactivationRevShare` have no upper cap on cents. Catalog pricing caps at 100,000,000. A fix fee of 100,000,002 is accepted.
4. No "quantity" input exists in these modules. The nearest equivalents (cents, slot number, rev-share bps) are validated; NaN, Infinity, fractions and negatives throw.
5. Rounding is inconsistent by design: discounts round half up (`Math.round`), the rev-share rounds down (floor), and the 50/50 split gives the odd cent to the second payment.
6. Founder and term discounts compound (30% then 10% gives 37,800 on 60,000), not add.

## Questions for Abdullah (yes/no)

1. Should the PDF pricing lines print "Draft, not approved" next to any price whose catalog status is draft? Yes (recommended) / No.
2. Should the 30-day fix and rev-share inputs get the same 100,000,000-cent cap as the catalog? Yes (recommended) / No.
3. Is half-month (prorated first month) billing wanted at all? No, keep it unbuilt for now (recommended) / Yes, write a spec first.
4. Should founder and term discounts compound as they do now? Yes, keep compounding (recommended) / No, add them.
5. Should the rev-share round down to the cent as now (favors the client)? Yes (recommended) / No, round half up.

## Not confirmed

Counsel review of the draft modes, and any live price, are not confirmed. Nothing here checks a live system.
