# Load test and cost report (SPEC-7-10)

Written 2026-12-17 by build thread T7-B. **Nothing here has been run against staging.** Staging bring-up is Abdullah's (`staging.md`), so the staging steps below are unverified until he or a thread he approves runs them. The integration tests in `bun run verify` cover the guard, seeding, the two scenarios, cleanup and the cost report against a throwaway test database.

## 1. What it is

- `bun run scale:test` seeds synthetic clients (`loadtest-NNN`, names ending "(synthetic)", phones 512-555-01xx style, `@example.test` emails, Alex paused on the fake provider), runs scenarios in the same process, records one row per scenario in `scale_test_runs`, then deletes the synthetic clients with the SPEC-7-08 deletion job.
- `bun run cost:report --month YYYY-MM` prints the per-client cost table for a month as CSV and Markdown. The same table is on **Admin > Clients > Cost** (`/admin/clients/cost`) with a CSV download, staff only, every read audited.

## 2. The guard (never production)

The load test refuses to start, and checks again before each scenario, unless all of these hold:

1. `SCALE_TEST_ALLOWED_HOSTS` is set (comma separated, for example `localhost,127.0.0.1` or the staging database host). Empty means no run.
2. Every database URL that is set (`DATABASE_URL`, `DATABASE_URL_WORKER`, `DATABASE_URL_SEED`) points at a host on that list.
3. `PROVIDER_MODE=stub`.
4. `OUTBOUND_ENABLED=false` exactly.

Never put the production database host on `SCALE_TEST_ALLOWED_HOSTS`. The error text never prints a URL or password. The run log table only accepts `staging` or `local` as the environment.

After each scenario the run counts rows in the synthetic clients with a real provider value and any outbound messages or calls. Any such row fails the run.

## 3. Run it locally

Against a local Postgres with the migrations applied and the roles from `deploy/`:

```
cd crm
export SCALE_TEST_ALLOWED_HOSTS=localhost,127.0.0.1
export PROVIDER_MODE=stub OUTBOUND_ENABLED=false
# DATABASE_URL, DATABASE_URL_WORKER and DATABASE_URL_SEED point at the local database
bun run scale:test --tenants 5 --scenario all --memo-dir /tmp/scale
```

Flags: `--tenants` (up to 200, default 5), `--contacts` per client (up to 100, default 20), `--rounds` for `dashboard_read` (default 3), `--per-tenant` leads for `lead_intake` (default 5), `--scenario all|dashboard_read|lead_intake`, `--keep` (skip cleanup, local only), `--memo-dir` (write the trigger memo), `--notes` (stored on the run row).

## 4. Run it on staging (Abdullah's yes first)

Only after staging exists and he says yes to this exact run:

1. On the staging box, set the four guard values above with the staging database host on the allow list.
2. Run 5, then 25, then 50 clients: `bun run scale:test --tenants 25 --scenario all --memo-dir /mnt/project-files/saas/scale`.
3. Copy the result lines and the memo into the PR or the decision card. Each run is also listed under the cost table on the Cost page.
4. If a run is stopped halfway, run it again with the same `--tenants`: seeding skips clients that exist, and cleanup removes every `loadtest-` client it seeded.

## 5. What is not built yet

- Scenarios `inbound_messages`, `queue_fanout`, `nightly_window`, `month_rollover` and `soak` (spec section 15). Only `dashboard_read` and `lead_intake` exist.
- Connection-wait and oldest-job-age sampling (SPEC-7-10-A4 and A5), the 50-client headroom run (A11) and the 60-minute soak (A12). They need the staging host and are marked deferred in `docs/saas/specs/phase-7/TRACE-PENDING.txt`.
- The memo answers trigger 3 (dashboard p95) only. Triggers 1, 2, 4 and 5 need the restore drill, host history, `pg_stat_activity` sampling and host disk numbers.

## 6. Cost report rules

- Calls, texts, emails and AI spend come from `usage_daily` for the month (UTC days). Total = call cost + message cost + AI spend rounded up to whole cents.
- When a month has a missing price or usage source (`cost_unknown`), or no usage rows at all, the cost cells read "unknown", never 0.
- Database and file sizes are the latest nightly size snapshot inside the month (SPEC-7-08). With snapshots off they read "unknown".
- The report is computed on every read; nothing is cached (OQ-7-11).
