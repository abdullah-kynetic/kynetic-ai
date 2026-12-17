# T7-B build notes: platform admin (SPEC-7-08) and scale and cost review (SPEC-7-10)

Build thread T7-B, 2026-12-17. Repo only, not deployed. Every new flag is off.

## PR 1: client health, database size, suspend and resume

- Migration `1400_platform_admin.sql`: `tenants.legal_hold_at` (OQ-7-10) and `tenants.suspended_prior_status`, tables `tenant_size_snapshots` and `tenant_deletion_requests` (staff only, RLS on, no app or worker access), and `SECURITY DEFINER` functions owned by `kynetic_rollup` for the cross-client reads, the nightly size write and suspend or resume.
- Screens under Clients: **Health** (`/admin/clients/health`, a card per client), the client detail (`/admin/clients/health/<id>`, with web addresses and admin-only suspend or resume by typed slug) and **DB size** (`/admin/clients/db-size`, as-of date and CSV download).
- Routes: `GET /api/admin/platform/tenants`, `.../tenants/<id>`, `.../storage`, `.../storage/export` (CSV, 5 per hour per person, audited).
- Nightly size job `platform.size_snapshot` at 03:15 UTC behind `PLATFORM_SIZE_SNAPSHOT_ENABLED` (off). Monitoring rule `size_snapshot_stale` fires after 36 hours without a snapshot, only while the flag is on.
- Tests: SPEC-7-08 A1 to A6, A13 to A16, I1 to I3.

## Questions for Abdullah

1. **Turn on size snapshots?** `PLATFORM_SIZE_SNAPSHOT_ENABLED` is off. It reads every client's tables once a night (counts and approximate bytes, no contents). My default: turn it on with the next deploy.
2. **Health thresholds.** Red when spend is at or over the cap, any job failed in the last 24 hours, or no good backup in 26 hours. Amber at 80% of a cap (same line as the Usage page) or a web address with a problem. OK, or different numbers?
3. **VA access.** I treated `va` as the read-only partner and support role: VAs can open Health and DB size but not suspend, resume or export. OK?
4. **MCP read tool `get_platform_storage` (OQ-7-09).** Not built in PR 1. Say if you want it.
5. **"Run snapshot now" button.** Not built; the nightly job only. Say if you want it (it would be 4 per hour).
