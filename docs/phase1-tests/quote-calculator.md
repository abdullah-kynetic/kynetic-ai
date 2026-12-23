# Instant quote calculator (`quote_calculator`)

Job: an embeddable public estimate page on the client's site that gives a range, captures the lead, and says plainly it is not a guarantee. Spec: `docs/saas/specs/quote-calculator/SPEC-S4-A5-quote-calculator.md`. Flag off; the module cannot send. The estimate is plain arithmetic, so no AI step.

| Row | Must get right | Launch-blocking bar | Good enough bar | Stub check |
|---|---|---|---|---|
| calc-R1 | Estimate math | Range from size, per-unit prices and finish; minimum total and rounding applied; flat type ignores size; `high` never below `low` (A1) | Same result for repeated runs | exists: `tests/unit/quote-calculator.test.ts` |
| calc-R2 | Bad input refused | Unknown type or finish, size out of range or non-number gives field errors and no estimate (A2) | Page re-renders with the entries kept | exists: `tests/unit/quote-calculator.test.ts`, `tests/integration/quote-calculator.test.ts` |
| calc-R3 | Config cannot lie | A disclaimer without "not a guarantee" or `high` below `low` is refused on save (A3); only owner or admin can save | Default wording is the approved line (A6) | exists: `tests/unit/quote-calculator.test.ts`, `tests/integration/quote-calculator.test.ts` |
| calc-R4 | Disclaimer is always shown | The page and the saved estimate both show the disclaimer text (A6) | Wording adapts but keeps the not-a-guarantee text | exists: `tests/integration/quote-calculator.test.ts` |
| calc-R5 | Flag and visibility | Flag off: page and API answer 503 and store nothing (A4); unknown, draft, archived and module-off all answer the same 404 (A5) | Flag registered, default false (A14) | exists: `tests/integration/quote-calculator.test.ts`; good: `tests/unit/quote-calculator.test.ts` |
| calc-R6 | Embed allow-list | `frame-ancestors` lists only the owner's origins, none gives `'none'`, invalid origins refused on save (A7) | Origins normalized | exists: `tests/integration/quote-calculator.test.ts` |
| calc-R7 | Lead capture | A lead is stored once, reaches the intake path with source `calc-<slug>`, needs a phone or email (A8) | Repeat key reported as duplicate | exists: `tests/integration/quote-calculator.test.ts` |
| calc-R8 | Abuse resistance | Honeypot, forged or stale render token store nothing (A9); the server ignores a client-sent estimate (A11) | Clear message for stale tokens | exists: `tests/integration/quote-calculator.test.ts` |
| calc-R9 | Isolation | Tenant B cannot read tenant A calculators or leads; the public role cannot read leads (A10) | Data viewer lists tables hidden | exists: `tests/integration/quote-calculator.test.ts` |
| calc-R10 | Cannot send, accessible | No import of a sender, provider or gate (A13); axe finds nothing at 390 and 1280 px on page and result (A12) | Keyboard-only run works | exists: `tests/unit/quote-calculator.test.ts`; axe run is `tests/e2e/quote-calculator-a11y.spec.ts` (Playwright, not run by this runner) |
