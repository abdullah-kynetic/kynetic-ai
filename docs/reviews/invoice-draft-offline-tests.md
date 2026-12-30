# Offline tests: draft invoices from accepted quotes (KOS-166)

Branch `t3/invoice-draft-offline-tests`. Only a test file and this doc changed. No application code, flag defaults or migrations were touched.

New file: `crm/tests/integration/money/invoice-draft-offline.test.ts` (15 tests). Synthetic tenants A and B, `FakeEmailProvider`, `FakeSmsProvider`, `StubProcessor`. `fetch` is replaced per test and any call fails the test. `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED` unset (false), `INVOICES_SEND_ENABLED` default false.

## Commands (from `crm/`, local Postgres 16)

```
export TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres
bunx vitest run --config vitest.integration.config.ts tests/integration/money/invoice-draft-offline.test.ts
bunx vitest run --config vitest.integration.config.ts tests/integration/money/invoices.test.ts tests/flow/quote-to-invoice.test.ts tests/flow/invoice-payment.test.ts tests/integration/money/invoice-draft-offline.test.ts
bunx vitest run tests/guards/no-auto-send.test.ts tests/guards/gate-only.test.ts
```

## Results

- New file: 15 passed, 0 failed.
- New + 3 related integration/flow files: 4 files, 29 tests passed.
- Guards (`no-auto-send`, `gate-only`): 2 files, 9 tests passed.
- `bunx tsc --noEmit`: no errors mentioning the new file. ESLint could not be run (the repo's eslint config fails to load in this environment), so lint is unverified.

## Coverage by source file

- `from-quote.ts`: accept twice gives one draft; totals (optional line excluded, tax, equals quote total); `auto_convert=false`; invoices module off; non-accepted quote refused; tenant B refused.
- `config.ts`: per-tenant config, empty object for missing row or JSON array.
- `ledger-post.ts`: legs balance (invoice, deposit, zero tax); a draft posts nothing; issue posts once; `postIssued` is idempotent; void nets receivable to zero; `postVoid` on a never-issued invoice returns null.
- `send.ts`: flag off for `sendInvoice`, `sendReceipt`, `sendFirstReminder`; flag on but default outbound gate closed gives `blocked`, links revoked, two delivery rows; draft cannot be sent; other tenant, system role and bad channel refused; control test shows the counters do move when the gate is explicitly opened.

## Mutation checks (reverted, `git status` shows no source change)

1. Removed the `if (existing) return ...` line in `convertQuoteTx`: the accept-twice test failed.
2. Removed the `flag_off` early return in `sendInvoice`: the flag-off test failed.

## Defects and observations (not fixed, by design)

1. Comment drift: the header of `from-quote.ts` says auto-convert is "default off", but the code (`cfg.auto_convert !== false`) makes it default on. This matches the existing flow test comment "on by default since 2026-12-23", so the header is stale.
2. `convertAcceptedQuote` on a quote that is not accepted throws `CONFLICT` (from `convertQuoteTx`) rather than doing nothing. Fine when called from the accept transaction, worth knowing for other callers. Pinned by a test.
3. Tenant B's `convertQuote` returns `MODULE_DISABLED` if its quotes module is off, and `NOT_FOUND` only once modules are on. Both refuse; the test turns B's modules on to prove row-level isolation.

## Unverified

- Real Resend, Twilio and payment processor behavior (never called).
- `sendReceipt` and `sendFirstReminder` success paths with the gate open are covered by existing tests, not these.
- Lint.
