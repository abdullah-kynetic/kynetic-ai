# Estimate intake offline tests (KOS-141, PR #277)

Date: 2026-12-30. Branch `t3/estimate-intake-offline-tests`, created from `origin/claude/project-thread-coe5pu` (tip `ef831287`, "Add Audatex estimate intake for the shop module, behind a flag"). Only tests and this doc changed. No application code, flag defaults, migrations or workflows were touched. All data is synthetic (555-01xx phones, `Sample Mutual`).

## What was added

| File | Covers |
|---|---|
| `crm/tests/unit/estimate-intake-flag-and-schema.test.ts` | `ESTIMATE_INTAKE_ENABLED` defaults to false (and only literal `true` turns it on); `OUTBOUND_ENABLED` defaults false; payment type `Cash`/`CASH`/`cash`/` cash ` refused; bad totals, unknown status, unknown vehicle key refused; status/source defaults; key normalization (`schema.ts`) |
| `crm/tests/integration/estimate-intake-offline.test.ts` | Real throwaway Postgres. `ingest.ts`: same estimate twice updates one job; tenant A estimate creates nothing in tenant B; same number in B is a separate job; `Cash` refused with nothing stored; no flag override means refused. `webhook.ts`: unsigned, bad secret, tampered body, stale timestamp, empty signature, non-UUID key, A's signature against B, `Cash` payload, invalid JSON, oversize body all store nothing; a signed A request creates then updates one job and touches nothing in B; correctly signed request with the flag at its default answers NOT_FOUND. |

Network guard: every integration test stubs `fetch` and `http/https.request` to throw and asserts afterwards that no call was attempted. Fake outbound counters (sms/email/call) are asserted at zero, and `messages`/`calls` row counts per tenant are asserted unchanged from the seeded baseline. Note: the shared fixture seeds one message and one call per tenant, so the check is "no change", not "zero rows".

## Commands and results

```
cd crm && bun install --frozen-lockfile
service postgresql start   # local Postgres 16, throwaway DBs only
export TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres
bun run vitest run tests/unit/estimate-intake-flag-and-schema.test.ts tests/unit/estimate-schema.test.ts
  -> 2 files passed, 15 tests passed
bun run vitest run --config vitest.integration.config.ts tests/integration/estimate-intake-offline.test.ts tests/integration/estimate-intake.test.ts
  -> 2 files passed, 25 tests passed (16 new + 9 existing)
bunx tsc --noEmit -p .   # no errors mentioning the new files
bunx prettier --check    # new files formatted
```

Existing tests (`estimate-schema`, `estimate-intake`) pass unchanged.

## Defects and observations

No defects in the estimate intake code were found. Observations, none changed:

1. `PROVIDER_MODE` defaults to `live` in `env.ts` (not `stub`). Outbound is still blocked by `OUTBOUND_ENABLED=false`, and the env refinement rejects `stub` plus outbound on. Not an estimate-intake issue; my test therefore asserts only `OUTBOUND_ENABLED`.
2. Webhook rate limit: each request is counted per IP; tests use random `x-forwarded-for` values. Not exercised as a limit test.
3. Not tested: the Next.js route file `api/hooks/estimates/[tenantKey]/route.ts` (only the handler it calls), the manual `/dashboard/shop/quotes/new` form, and the per-tenant field definitions when a tenant lacks the auto body fields (custom fields are silently skipped by design).
4. Real Audatex/Qapter file parsing is not implemented, so nothing here tests real exports.

## How this branch differs from current main

`origin/main` (`7c9c531d`) and `origin/claude/project-thread-coe5pu` have **no merge base** (unrelated histories; 328 commits only on main, 1548 only on the branch). On main, `crm/src/server/shop/estimates/`, `docs/audatex-estimate-intake.md` and `ESTIMATE_INTAKE_ENABLED` do **not exist**; the tested code exists only on this branch line. Main has other `crm/src/server/shop/*` files (calendar, calls, custom-fields, customers, demo) and an unrelated `estimate-reminders` module and migration `1580`. So the code under test was not replaced on main; it was never brought into it, and merging PR #277 would need a deliberate reconciliation, not a plain merge. Not confirmed: whether main's shop module has the same shape these tests rely on (`shopRun`, `moveDeal` origin, `app_tenant_id()`).
