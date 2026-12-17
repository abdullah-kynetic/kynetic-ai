# T7-B build notes: platform admin (SPEC-7-08) and scale and cost review (SPEC-7-10)

Build thread T7-B, 2026-12-17. Repo only, not deployed. Every new flag is off.

## PR 1: client health, database size, suspend and resume

- Migration `1400_platform_admin.sql`: `tenants.legal_hold_at` (OQ-7-10) and `tenants.suspended_prior_status`, tables `tenant_size_snapshots` and `tenant_deletion_requests` (staff only, RLS on, no app or worker access), and `SECURITY DEFINER` functions owned by `kynetic_rollup` for the cross-client reads, the nightly size write and suspend or resume.
- Screens under Clients: **Health** (`/admin/clients/health`, a card per client), the client detail (`/admin/clients/health/<id>`, with web addresses and admin-only suspend or resume by typed slug) and **DB size** (`/admin/clients/db-size`, as-of date and CSV download).
- Routes: `GET /api/admin/platform/tenants`, `.../tenants/<id>`, `.../storage`, `.../storage/export` (CSV, 5 per hour per person, audited).
- Nightly size job `platform.size_snapshot` at 03:15 UTC behind `PLATFORM_SIZE_SNAPSHOT_ENABLED` (off). Monitoring rule `size_snapshot_stale` fires after 36 hours without a snapshot, only while the flag is on.
- Tests: SPEC-7-08 A1 to A6, A13 to A16, I1 to I3.

## PR 2: client deletion

- Migration `1401_tenant_delete.sql`. Deletion runs only when an admin asks on the client page, every check holds, the typed slug and `DELETE <slug>` match, a recordings note is stored, and `TENANT_DELETE_ENABLED` is on (off by default, two requests a day per person).
- Checks, in order: not protected (tenant zero, AA Auto Body, the Kynetic Restoration demo, seeded demo workspaces), no legal hold, offboarded, deletion date reached, recordings note, a good nightly or manual backup finished after offboarding, the export built and downloaded, no open request, no queued or running jobs for the client.
- The job `tenant.delete` removes the client's file prefix first, then one table per step (tables that point at each other go together in one step), then the client row. A crash resumes at the next step. Turning the flag off stops it before its next step and marks it stopped; a person resumes or leaves it. After 3 failed tries it stops and posts a staff notice.
- The order is worked out from the database schema each time, so a new table cannot be skipped. Test A9 fails if a new client table has no delete grant.
- The request row stays as the deletion certificate (name, slug, rows removed per table, files removed, the backup it relies on). `audit_log` rows for the client are kept.
- Tests: SPEC-7-08 A7 to A12 and A17, against the test database only. Nothing has been deleted anywhere real.

## Questions for Abdullah

1. **Turn on size snapshots?** `PLATFORM_SIZE_SNAPSHOT_ENABLED` is off. It reads every client's tables once a night (counts and approximate bytes, no contents). My default: turn it on with the next deploy.
2. **Health thresholds.** Red when spend is at or over the cap, any job failed in the last 24 hours, or no good backup in 26 hours. Amber at 80% of a cap (same line as the Usage page) or a web address with a problem. OK, or different numbers?
3. **VA access.** I treated `va` as the read-only partner and support role: VAs can open Health and DB size but not suspend, resume or export. OK?
4. **MCP read tool `get_platform_storage` (OQ-7-09).** Not built in PR 1. Say if you want it.
5. **"Run snapshot now" button.** Not built; the nightly job only. Say if you want it (it would be 4 per hour).
6. **Audit log kept after deletion.** I keep the client's `audit_log` rows, because that log is append-only evidence of what staff did. Some rows hold before and after values that can include contact details. OK to keep, or should deletion also clear the `before` and `after` fields for that client?
7. **Recordings note wording.** The delete form says recordings and transcripts are deleted with everything else, and asks for a note on who confirmed the client does not need them. Counsel review of that wording is still open (DN-09, KI-002).
8. **First real deletion.** The spec asks for a rehearsal on staging first (M1). That and turning `TENANT_DELETE_ENABLED` on are yours. My default: rehearse on a restored copy, then turn the flag on for one deletion and off again.
