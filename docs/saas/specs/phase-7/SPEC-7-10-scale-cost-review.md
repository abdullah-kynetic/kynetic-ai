# SPEC-7-10: Scale and cost review

```
Module: Scale and cost review         Spec id: SPEC-7-10
Phase: 7                              Status: draft (decisions recorded, see section 18)
PRD ids: F-xx (to map at approval)    Known issues touched: KI-034 (backups), none new
Depends on: SPEC-7-08 (size snapshots), Phase 0 staging on the Oracle host (P0 staging task), Phase 3 per-client cost report
Amends: none (adds docs/saas/runbooks/load-test.md at build)
Approved by / date: Abdullah, 2026-12-15 (PT) on OQ-7-01, 08, 10, 13 as written below; remaining blockers listed in section 18
```

Tags: [code] read in the repo, [proposal] my recommendation, [unknown] a fact I could not read from the repo and that the build thread must measure.

## 1. Purpose and non-goals

Answer two questions with measurements, not guesses: (1) does the current single-VPS setup carry 25 and then 50 client accounts with headroom, and what breaks first; (2) what does one client cost to run per month, so DN-11 and DN-19 pricing can be decided from data. Also write down, as testable triggers, when to move Postgres to a managed service (the 2026-12-08 decision says: stay on the VPS now, revisit when real client data volume or uptime need justifies it).

This spec produces a repeatable load test, a cost report, and a decision memo input. It does not change production.

Non-goals:
- No move to managed Postgres, Neon, Supabase or any container host. DB decision of 2026-12-09 stands.
- No load test against production. Staging (Oracle host, fake data) only.
- No real providers, real messages, real client data. `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`.
- No pricing. Pricing is not set (DN-19). The cost report states costs, not prices.
- No autoscaling or multi-node design. If the test shows one node is not enough, the memo says so and a new spec is written.

## 2. Information flow

Not a product flow, so the flow map rows do not change. The load test drives existing flows against synthetic tenants: lead intake (flow A), inbound message webhook (stubbed), job queue fan-out, dashboard reads, calendar and booking reads (Phase 2), admin usage rollup. The cost report reads existing usage tables [code: `admin_usage_month`, `usage_daily`, LLM spend rows] and the size snapshots of SPEC-7-08. Writer for the new tables: the load-test CLI and the nightly cost job. Provider: none (stubs). Gate: `OUTBOUND_ENABLED=false` is asserted at the start of every run and the run aborts if it is true.

## 3. Data model

One table for results so runs can be compared over time (his stated wish for a running log of cost and quality, 12-10, applied to the platform).

`scale_test_runs`

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | pk |
| run_at | timestamptz | no | now() | |
| git_sha | text | no | | build under test |
| environment | text | no | | check in (`staging`,`local`); never `production` |
| tenant_count | integer | no | | |
| scenario | text | no | | scenario name from section 15 |
| duration_seconds | integer | no | | |
| results | jsonb | no | | metrics map: latency percentiles, error counts, queue age, connection counts, CPU, memory, disk |
| passed | boolean | no | | against thresholds in section 16 |
| notes | text | yes | | |

No `tenant_id` column because the table holds platform data about runs and no client data. RLS: enabled, forced, no tenant policy, platform context only. [Protocol rule says every table has `tenant_id`; this exception is flagged in OQ-7-12.]

Cost report: no new table in v1. A read-only view `platform_tenant_cost_month(p_month)` built as a `security definer` function in the style of `admin_usage_month` [code, migration `1018_admin_ops_safety.sql`] that joins usage rows, LLM spend rows and size snapshots. Migration `1273_scale_cost.sql` (Phase 7 range 1270 to 1289, `BUILD-EXECUTION.md` section 1b). Backfill: none. Rollback: drop the table and function.

## 4. Tenant isolation and RLS

- `scale_test_runs`: platform only (policy above). Test `SPEC-7-10-I1`: a tenant context sees zero rows and cannot insert.
- The cost function checks the caller role the same way `rollup_require_role` does [code] and writes an audit row on each read.
- The load test's synthetic tenants are created with the normal tenant seed helpers and a name prefix `loadtest-`. Test `SPEC-7-10-I2` (run inside the load test itself): after the run, a sample of 200 reads as tenant A each return only tenant A rows, under concurrent load. This catches connection-pool context leaks (a tenant id left on a pooled connection) which only appear under concurrency.

## 5. API surface

No public routes. Internal tools:

- CLI `bun run scale:test --tenants N --scenario NAME --env staging` in `crm/scripts/`. Refuses to run unless `DATABASE_URL` host is on the staging allow-list, `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false`. Output: JSON result and a row in `scale_test_runs`.
- CLI `bun run cost:report --month YYYY-MM` prints the per-client cost table as CSV and Markdown.
- Admin API `GET /api/admin/platform/cost?month=` (staff admin, `apiUser` rate limit, audited) returns the same table for the SPEC-7-08 screen. Read only, idempotent.
- MCP: `get_platform_usage` already exists [code]; no new tool in v1.

New scopes: none.

## 6. Events and jobs

- Job `platform.cost_snapshot`: nightly 03:30 UTC after `platform.size_snapshot`, writes nothing new in v1 (the report is computed on read) and exists only if OQ-7-11 says to cache. Not built unless that question is answered yes.
- The load test registers no events. It uses the real queues with stub providers.
- Exhausted retries on the load test jobs are counted as results, not alerted.

## 7. Outbound and consent

No outbound. The load test uses stub providers and asserts `OUTBOUND_ENABLED=false` before and after. A test that finds any `outbound_attempts` row with a real provider id fails the run (`SPEC-7-10-A3`). Gate checks: not applicable because no contact is made.

## 8. Flags and kill switches

| Flag | Default | Effect |
|---|---|---|
| none new for production | not applicable | The tools are CLIs run by a person on staging; there is nothing to turn on in production |
| `SCALE_TEST_ALLOWED_HOSTS` | empty | Env allow-list of database hosts the CLI may touch. Empty means the CLI refuses to run |

Per-tenant module key: not applicable (platform tooling). Kill switch: not applicable because nothing runs unless a person starts it; the CLI honors Ctrl-C and cleans up synthetic tenants.

## 9. Provider contract

Stub adapters only, the existing ones [code: `adapters/`, `PROVIDER_MODE=stub`]. The stubs get a configurable latency (default 150 ms, jitter 50 ms) and a configurable failure rate (default 2%) so the retry and failure paths are loaded too. Webhook signature checks stay on (the load test signs its own requests with test secrets). Replay: the test sends 5% duplicate deliveries and asserts no duplicate rows (`SPEC-7-10-A6`).

## 10. UI states

One screen: **Admin > Platform > Cost and scale** inside SPEC-7-08, read only. States:

| State | Copy |
|---|---|
| Loading | Skeleton table |
| Empty | "No usage recorded for this month yet." |
| Error | "Could not load costs. Nothing was changed." |
| Partial | Cost cells that depend on a missing source show "unknown" with a tooltip naming the source; they are never shown as zero. The report sets `cost_unknown` like `admin_usage_month` does [code] |
| Success | Table: client, calls and minutes, texts, emails, AI spend, storage, DB size, total, versus cap. Month picker. Download CSV |
| No permission | 403 |
| Flag off, module off | Not applicable |
| Phone width | Cards instead of table |

The last 10 load-test runs are listed under the table with pass or fail and a link to the result JSON.

## 11. Failure modes

| What fails | What the run or report shows | Logged | Notes |
|---|---|---|---|
| Connection pool exhausted (`getDb` max 10, `getWorkerDb` max 5, `getAuthDb` max 5, pg-boss owner pool max 2 [code]) | requests queue then time out; the run records the concurrency at which this first happens | pool wait times | The main expected limit; see section 14 |
| Postgres `max_connections` reached | connection errors | error codes | [unknown] value on the VPS; the build measures it with `show max_connections` on staging |
| Worker falls behind | queue age grows; run fails the queue-age threshold | queue age by queue | |
| Disk fills during the run | run aborts at 85% | disk | The CLI checks free space first |
| Stub provider failure injection | retries counted | retry counts | Expected |
| Duplicate webhook | no duplicate row | | A6 |
| Run started against production | CLI refuses | | A1 |
| Tenant over cap mid-run | counted as expected refusal | | |
| Clock edge | scenario "month rollover" runs usage rollup across a month boundary with a frozen clock | | A9 |
| Cost source missing | cell "unknown" | source name | A8 |

## 12. Security and privacy

- Synthetic data only, generated with a fixed seed, no real names, numbers or emails (use clearly fake values and reserved example domains and the 555-01xx phone range). No production dump is ever restored into staging for this test.
- Results contain metrics only, no row contents.
- The staging host and credentials are in the Oracle host's env, never in git. This spec does not touch secrets.
- Synthetic tenants are deleted after each run by the same code path as SPEC-7-08's deletion job, which doubles as a deletion rehearsal (`SPEC-7-10-A10`).

## 13. Compliance

Not applicable to the load test. Cost report: not a financial record; invoices from providers remain the source of truth for bookkeeping. Anything needing counsel: none.

## 14. Observability and the managed-Postgres trigger

Metrics captured per run: request latency p50, p95, p99 per scenario; error rate; DB connections in use and waiting; Postgres CPU and memory; slow queries (over 200 ms) from `pg_stat_statements` [unknown whether enabled; the build thread enables it on staging only]; queue depth and oldest job age; worker CPU; disk I/O; RLS overhead measured by running the same read with RLS forced versus a baseline query.

**Trigger memo** (a Markdown report written after each run, `docs/saas/specs/phase-7/` is not its home; it goes to `/mnt/project-files/saas/scale/` with the run id). It lists, as yes or no, each condition below. Moving to managed Postgres is recommended to Abdullah (a decision card, DN needed) when **any one** holds, and the first two together are enough on their own. All numbers are [proposal] and are his to change:

1. Real client data is on the portal AND the restore drill (`docs/runbooks/restore.md`) fails or takes longer than 4 hours (working value from OQ-7-13).
2. Real client data is on the portal AND the host has had an unplanned outage that lost more than 24 hours of data (the nightly backup interval) or lasted over 4 hours (working values from OQ-7-13).
3. p95 of the dashboard read scenario exceeds 800 ms at the target tenant count after index fixes.
4. DB connection waits above 5% of requests at the target tenant count after pool tuning.
5. Disk use above 70% with a growth rate that fills it within 90 days.
6. Client count reaches 25 (his stated scale goal) and any of 3 to 5 is within 20% of its limit.

## 15. Test plan

Scenarios (the load test), run at 5, 25 and 50 synthetic tenants (25 is his goal; 50 is headroom) [proposal]:

| Scenario | Shape |
|---|---|
| `dashboard_read` | N staff users each loading the dashboard and the contacts list every 10 s |
| `lead_intake` | webhook leads at 1 per tenant per minute with a 10x burst for 60 s |
| `inbound_messages` | stub inbound message webhooks, 5% duplicates |
| `queue_fanout` | scheduled fan-out for every tenant at the same minute (reminders, reports) |
| `nightly_window` | backup, size snapshot and usage rollup running while `dashboard_read` continues |
| `month_rollover` | frozen clock across a month boundary, usage rollup and spend caps |
| `soak` | `dashboard_read` plus `lead_intake` at 1x for 60 minutes; watches memory growth and connection leaks |

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-7-10-A1 | unit | `tests/unit/scale-guard.test.ts` | CLI refuses when host not allow-listed, when `PROVIDER_MODE` is not stub, or when `OUTBOUND_ENABLED` is true |
| SPEC-7-10-A2 | integration | `tests/integration/scale-seed.test.ts` | Seeding N synthetic tenants is deterministic (same seed, same counts) and every row has fake values |
| SPEC-7-10-A3 | integration | same | A run leaves zero rows with a real provider id and zero outbound attempts beyond stubs |
| SPEC-7-10-A4 | flow/load | `scripts/scale/` run on staging | 25 tenants: dashboard p95 under 800 ms, error rate under 0.5%, no connection waits above 5% |
| SPEC-7-10-A5 | flow/load | same | 25 tenants: oldest job age stays under 120 s in `lead_intake` and `queue_fanout` |
| SPEC-7-10-A6 | integration | `tests/integration/scale-seed.test.ts` | Duplicate webhooks create no duplicate rows |
| SPEC-7-10-A7 | integration | `tests/integration/cost-report.test.ts` | Cost function sums usage, AI spend and storage per tenant exactly for a seeded month |
| SPEC-7-10-A8 | integration | same | A missing source gives "unknown", not zero |
| SPEC-7-10-A9 | integration | same | Month boundary rows fall in the right month under a frozen clock |
| SPEC-7-10-A10 | integration | same | Synthetic tenants are fully deleted at the end of a run (row counts zero, R2 prefix empty) |
| SPEC-7-10-A11 | flow/load | staging | 50 tenants: result recorded; pass or fail is reported, not required to pass (headroom information) |
| SPEC-7-10-A12 | flow/load | staging | Soak 60 minutes: memory growth under 10% and connections in use return to baseline |
| SPEC-7-10-A13 | integration | `tests/integration/cost-report.test.ts` | Report endpoint is staff only and audited; client user gets 403 |
| SPEC-7-10-I1, I2 | isolation | `tests/integration/isolation.test.ts` and the load run | Section 4 |
| SPEC-7-10-M1 | manual, named approval | none | The trigger memo is read by Abdullah, who decides the thresholds in section 14 |

A4, A5, A11 and A12 are load tests run by a person or thread on staging, not part of `bun run verify`; their results are recorded in `scale_test_runs` and the PR description. A1 to A3, A6 to A10 and A13 run in `bun run verify`.

## 16. Acceptance

1. The load test cannot run against production or with real providers (A1, A3).
2. Synthetic data is deterministic and clearly fake (A2).
3. At 25 tenants the platform meets the thresholds in A4 and A5 on staging, or the memo says exactly which limit failed first and at what concurrency.
4. At 50 tenants the result is recorded (A11).
5. A 60-minute soak shows no leak (A12).
6. Cross-tenant reads stay correct under concurrency (I2).
7. Duplicate deliveries create no duplicate rows under load (A6).
8. The per-client cost report is exact for seeded data and never shows a missing source as zero (A7, A8, A9).
9. Synthetic tenants are removed after each run (A10).
10. The managed-Postgres trigger memo is produced per run with each condition answered yes or no, and the thresholds are confirmed or changed by Abdullah (M1).

Thresholds in A4, A5, A12 are [proposal] and are confirmed or changed in M1; until then they are the working values.

## 17. Rollout and rollback

Order: (1) migration (table and function); (2) deploy to production with no flag (nothing runs); (3) staging host must exist (Phase 0 P0 staging task) and `SCALE_TEST_ALLOWED_HOSTS` set there; (4) run the scenarios at 5, then 25, then 50 tenants; (5) write the memo; (6) Abdullah reads it. Runbook: `docs/saas/runbooks/load-test.md`, written by the build thread. Rollback: drop the table and function; nothing else depends on them. Data lost: the history of runs.

Any production measurement (for example the read-only `show max_connections` or database size query) is a read on the live server and needs his named yes first.

## 18. Open questions

In `OPEN-QUESTIONS.md`. Answered 2026-12-15 (OQ-7-13): Abdullah accepted my recommendation, which was a plain-words answer such as "a few hours of downtime, at most one day of data". I recorded that example as the working values: accepted downtime up to 4 hours, accepted data loss up to 24 hours (the nightly backup interval). They are written into section 14 triggers 1 and 2 and he can change them at any time. Nothing blocks approval. Not blocking: OQ-7-11 (cache the cost report), OQ-7-12 (platform table exception to the tenant id rule), and the numbers marked [proposal].
