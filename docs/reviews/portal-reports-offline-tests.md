# Portal reports: offline tests (KOS-154)

Date: 2026-12-30. Branch `t3/portal-reports-offline-tests`, created from `origin/main` (the stale `origin/work` was not used). Only tests and this doc changed. No application code, flag defaults or migrations changed.

## Files

- `crm/tests/unit/reports-offline.test.ts` (6 tests, no DB): `content.ts` schema, period rule, `weekly-email.ts` gating and copy.
- `crm/tests/integration/reports-offline.test.ts` (25 tests, throwaway local Postgres 16): `service.ts`, `worker.ts`, `reader.ts`, `ready-email.ts`, `weekly-email.ts`.

Everything is synthetic (`@example.test` addresses, fixture tenants A and B). Storage is `FakeStorage`, email is `FakeEmailProvider`. `globalThis.fetch` is replaced with a function that throws, and `afterAll` asserts it was called 0 times.

## Commands and results

```
cd crm && bun install --frozen-lockfile
service postgresql start   # local, throwaway
export TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres
bunx vitest run tests/unit/reports-offline.test.ts
  -> 6 passed
bunx vitest run --config vitest.integration.config.ts tests/integration/reports-offline.test.ts
  -> 23 passed, 2 expected fail (the two defects below)
bunx vitest run                      # full unit suite
  -> 204 files, 1354 tests passed
bunx vitest run --config vitest.integration.config.ts \
  tests/integration/batch-3-ops.test.ts tests/integration/service-api-reports.test.ts \
  tests/integration/service-api-reports-usage.test.ts tests/integration/reports-offline.test.ts
  -> 4 files, 38 passed, 2 expected fail
```

`tsc --noEmit` printed no errors for the new files. ESLint could not run (the repo's eslint config is not found by the installed version), so lint is not confirmed.

## What is covered

- Tenant isolation: a tenant A reader gets tenant A's report, gets `null` for tenant B's report id, `listReports` returns only A rows, and a tenant B object in storage is never read for A.
- Missing metrics: a month with no `metrics_daily` rows gives zero totals and null rates; stored artifacts missing optional sections are filled from daily metrics; a missing or null storage adapter falls back to computed content; period mismatch and corrupt artifacts throw.
- Duplicate worker runs: two `deliverMonthlyReport` runs leave one `reports` row, one storage object, status `sent`. Two `generateMonthlyReport` runs keep one row.
- Month boundaries: only the requested month is summed.
- Email suppression: with `OUTBOUND_ENABLED=false` and `CLIENT_EMAIL_ENABLED=false` (no overrides), both emails send 0 and the provider records 0 messages; tenant flag off with env on sends 0; a suppressed owner address (own tenant) is skipped for both emails; another tenant's suppression does not leak; repeated delivery does not double send (idempotency key).
- Escaping: weekly HTML escapes `<` and `&`.

## Defects (reported, not fixed)

- **D-1 (medium):** `ready-email.ts` puts `periodStart` and `reportId` from the `report.ready` event payload into the HTML body and link without escaping or validation. Payloads are produced internally from validated values, so exploitation needs a bad event, but the sink is unsafe. Captured by an `it.fails` test.
- **D-2 (low):** `weekly-email.ts` HTML escaping handles only `&` and `<`, not `>` or quotes. `APP_BASE_URL` with a quote appears raw in the HTML (config-sourced). Captured by an `it.fails` test.

Both `it.fails` tests will start failing the suite once the code is fixed; flip them to plain `it` then.

## Observations

- Report emails are gated by `CLIENT_EMAIL_ENABLED` and the tenant flags, not by `OUTBOUND_ENABLED`. The "counters stay at zero" check is therefore proven through the email flags and the fake provider's sent list, not through the outbound gate.
- `deliverReportReadyEmail` returns `sent` counts on a repeated call even though the provider dedupes by key, so the return value can overstate real sends.
- `weekly-email.ts` checks the `report_ready` notification preference rather than a weekly-specific one.

## Not verified

Lint; real Resend or storage behaviour (all faked); CI run on the branch.
