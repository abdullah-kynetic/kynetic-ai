# Problem scan: offline tests for scoring, jobs and storage (KOS-109)

Date: 2026-12-30. Branch `t3/problem-scan-jobs-offline-tests`, created from `origin/claude/project-thread-tgquuy` (origin/work is stale and does not hold this code). PR #462 code. No application code, flag default or migration was changed; only files under `crm/tests/unit/problem-scan-offline/` and this note were added.

## What was added

| File | Covers |
|---|---|
| `support.ts` | Synthetic business builder, fake `PassiveFetcher`, and `forbidNetwork()`: any real `fetch` throws and the test then fails. |
| `score-leads.test.ts` | `score.ts` (problem score, main/second, rank, batch, fit gate, fit score, hard exclusions) and `leads.ts` (CSV aliases, address parse). Also `run.ts` + `card.ts`: a business with no reviews. |
| `jobs.test.ts` | `jobs.ts` (office-role postings collector): own careers page, search fallback, blocked search = unknown, challenge pages, cross-domain links. |
| `store-run.test.ts` | `store.ts` and `run.ts` on an in-memory fake Tx and fake job queue: create/get/list/pool, `singletonKey` dedupe, duplicate worker delivery, failure and rollback, flag off, rank, tenant isolation. |

## Done-means evidence

- No-reviews business (reviewCount 0, rating null, fake fetcher serving the slow-site fixture): main problem P8 Strong, score 6 (3 x 1.0 x 2); second P7; business score 6.5; fit gate fails with `review_count < 15` and `rating < 4.2`. `demoPrefill` returns name, website, metro, P8 and "Room Remodel Preview Site" with an `/admin/demo-generator?scan=...` link.
- Duplicate job: two `enqueueScan` calls make one queued job (singletonKey = scan id) and one row. A second `runQueuedScan` for the same scan makes zero further reads and leaves one `done` row.
- Disabled flag: with `PROBLEM_SCAN_ENABLED` false and no injected deps, `runQueuedScan` makes no fetcher call and the row stays `queued` with no `scannedAt`.
- Tenant isolation: under a tenant-user role every service function (`getScan`, `listScans`, `latestForProspect`, `cardWithRank`, `competitorPool`) returns nothing, and `createScan` / `executeScan` throw. The offline tests run against a fake Tx that applies the RLS rule (staff and system only), and also read migrations 1640 and 1641 and assert FORCE RLS, staff-only policies, `kynetic_auth` revoked and no `tenant_id` column. The real-Postgres proof was then run (see below) and passed.
- Network guard: proven to work by a throwaway test that called `fetch`; it failed with "a test attempted an unmocked network call" (file deleted afterwards).

## Commands and results

```
cd crm && bun install --frozen-lockfile
bunx vitest run tests/unit/problem-scan-offline   -> 3 files, 33 tests passed
bunx vitest run                                    -> 216 files, 1544 tests passed (includes the 5 existing problem-scan unit files)
```

`ai_daily_cap` did not fail in the unit run.

Real Postgres (local throwaway cluster, Postgres 16, synthetic data only, test databases created and dropped by the helper):

```
TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres \
  bunx vitest run --config vitest.integration.config.ts tests/integration/problem-scan
-> 2 files, 13 tests passed
```

This includes the existing `problem-scan.test.ts` row-level-security test (a client tenant and a signed-out connection see no scans, no hard deletes, no `tenant_id` column) and `problem-scan-queue.test.ts` (one pg-boss job per scan id, worker finishes it, failed scan marked failed). The rest of the integration suite was not run.

## Defects and observations (reported, not fixed)

1. **Prefill ignores the fit gate.** A business that fails the fit gate (here no reviews) still gets a non-null `demoPrefill` and `toDemoCard`, because both look only at the primary problem. If the intent is that only fit-passing businesses lead a demo, this is a gap. Intent not confirmed.
2. **Short pages read as challenges.** `isChallenge` treats any 200 page under 300 characters as blocked, so a tiny real careers page is `unknown`, not a posting. Minor.
3. **Flag-off job is acknowledged silently.** The worker handler returns without error when the flag is off, so the pg-boss job completes and the scan stays `queued` with no retry. Re-enqueue is needed after enabling the flag. Possibly intended.
4. **competitorPool dedupes case-insensitively** and keeps only the newest same-name row; a rename that differs only by case drops the older review count.
