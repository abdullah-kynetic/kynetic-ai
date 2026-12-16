# SPEC-7-08: Platform admin

```
Module: Platform admin                Spec id: SPEC-7-08
Phase: 7                              Status: draft (decisions recorded, see section 18)
PRD ids: F-xx (staff operations, to map at approval)   Known issues touched: KI-034 (backups), DB size report open item in DECISIONS-NEEDED.md
Depends on: SPEC-7-05 (Domains tab), OBSERVABILITY-AND-DATA-VIEWER-SPEC.md (what staff may see), SPEC-7-10 (size and cost snapshots)
Amends: PHASE-7-PRODUCTIZE.md SPEC-7-08 row; docs/runbooks/offboarding.md (adds a deletion step, not run by this spec)
Approved by / date: Abdullah, 2026-12-15 (PT) on OQ-7-01, 08, 10, 13 as written below; remaining blockers listed in section 18
```

Tags: [code] read in the repo, [proposal] my recommendation.

## 1. Purpose and non-goals

One staff-only area, `/admin/platform`, that answers four questions about every client account without opening SQL: is it healthy, what does it cost and use, how big is it, and what state is its lifecycle in. It also holds the guarded actions staff already have (suspend, resume, outbound pause, caps, offboard and export) in one place and adds a guarded, flagged tenant deletion that is never automatic.

Today these pieces are spread over `/admin/clients`, `/admin/usage`, `/admin/operations`, `/admin/backups`, `/admin/audit` and `/admin/view-as` [code: `src/app/admin`]. This spec does not rebuild them. It adds a per-tenant platform view that links to them, plus what is missing.

Non-goals:
- No plan and entitlement logic. SPEC-7-03 is parked by DN-25. The `plan` value is shown as stored [code: `tenants.plan`, `set_client_plan`], and pricing is not set (DN-19).
- No client-facing screens. Clients never see this area.
- No contact personal data. The area shows counts, sizes, statuses and ids, never names, phone numbers, emails or message bodies. Partners see masked contact data elsewhere (12-15 decision); here there is nothing to mask.
- No billing or invoicing (Phase 3 and the agency money screens own that).
- No automatic deletion on the date `deletion_due_on` arrives.

## 2. Information flow

Reads only, except for the actions in the last four rows. Rows of `INFORMATION-FLOW-MAP.md` that change: the offboarding row (adds the deletion step) and the monitoring row (adds the health panel).

| Step | Writer | Table or source | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Health panel read | page (staff) | `tenants`, `tenant_modules`, `jobs` (failed counts by tenant), `webhook_events` (failed), `usage_*` via `admin_usage_month` [code], `tenant_hosts`, `backups` | none | staff admin guard [code: `decideAdminAccess`] | none |
| Size snapshot | job `platform.size_snapshot` (worker, nightly) | writes `tenant_size_snapshots` | none | `PLATFORM_SIZE_SNAPSHOT_ENABLED` | `platform.size_snapshot_done` |
| Suspend and resume | staff action | `tenants.status`, audit | none | typed slug | `tenant.suspended`, `tenant.resumed` [code: lifecycle in `client-lifecycle.ts`] |
| Pause outbound, spend cap, LLM cap | staff action | existing `platform-controls.ts` [code] | none | existing | existing audit rows |
| Offboard and export | staff action | existing `tenant-admin.ts`, `tenant-export.ts` [code] | R2 (zip) | typed slug | `tenant.offboard`, `tenant.export` [code] |
| Delete tenant | staff admin action, then job `tenant.delete` | all tenant rows, R2 prefix | R2 | `TENANT_DELETE_ENABLED` (default false), pre-conditions in section 5 | `tenant.delete_requested`, `tenant.deleted` |

## 3. Data model

Migration: next free number after the last on main (`1100` at the time of writing, or later if SPEC-7-05 lands first), file `NNNN_platform_admin.sql`. Both tables carry `tenant_id` as the tenant they describe.

`tenant_size_snapshots`

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | pk |
| tenant_id | uuid | no | | fk tenants, on delete restrict |
| taken_at | timestamptz | no | now() | |
| table_name | text | no | | one row per table counted, plus a total row named `_total` |
| row_count | bigint | no | | |
| approx_bytes | bigint | no | | `sum(pg_column_size(t.*))` for the tenant's rows [proposal; approximates, ignores index and toast overhead] |
| storage_bytes | bigint | yes | | files under the tenant's R2 prefix, only on the `_total` row |
| method | text | no | `column_size_sum` | |

Index `(tenant_id, taken_at desc)`. Unique `(tenant_id, taken_at, table_name)`. Retention: 13 months, then purged by the retention job.

`tenant_deletion_requests`

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | pk |
| tenant_id | uuid | no | | **no foreign key** so the row survives the tenant (stored as plain uuid with the slug and name copied below) |
| tenant_slug | text | no | | |
| tenant_name | text | no | | |
| requested_by | uuid | no | | staff user |
| requested_at | timestamptz | no | now() | |
| backup_run_id | uuid | no | | the backup taken for this request; must be a good run |
| export_ready_at | timestamptz | no | | export zip existed and was downloaded at least once |
| recordings_waiver_noted_at | timestamptz | no | | when staff recorded the client's written confirmation |
| recordings_waiver_note | text | no | | who confirmed and how, no personal data beyond a name and date |
| status | text | no | `requested` | check in (`requested`,`running`,`done`,`failed`,`cancelled`) |
| finished_at | timestamptz | yes | | |
| row_counts | jsonb | yes | | counts deleted per table, written at the end (no row content) |
| error_code | text | yes | | |

Because the row outlives the tenant, it is the deletion certificate. It holds no personal data beyond the business name and slug.

Backfill: none. Rollback: drop both tables (data lost: size history, deletion certificates; the down path refuses if any deletion request is `running`).

## 4. Tenant isolation and RLS

- Both tables: RLS enabled and forced. No client role has any policy, so the app role acting as a tenant reads and writes nothing. Only the platform context (`withPlatform`) and the worker role through a `security definer` function can write [code: pattern used by `admin_usage_month`].
- Isolation tests: `SPEC-7-08-I1` a tenant context reads zero rows from both tables; `SPEC-7-08-I2` a tenant context cannot insert; `SPEC-7-08-I3` a non-staff user and a client user get 403 on every `/api/admin/platform/**` route and no data through the page route.
- The size snapshot function reads every tenant's rows and therefore runs under the owner-level worker connection (`getWorkerDb`) [code], never through a tenant context. The function takes the tenant id as input and returns counts only.

## 5. API surface

All routes are staff-only under `/admin/**` and `/api/admin/**`, which `proxy.ts` already guards with a verified staff session and second factor [code]. Mutating actions require the admin role, not partner or support roles (the existing role model [code: `kyneticRole`, `set_staff_role`]).

| Route or action | Method | Input | Output | Errors | Rate limit | Idempotency |
|---|---|---|---|---|---|---|
| `/api/admin/platform/tenants` | GET | filters: status, module, over-cap, health | list of health cards (no PII) | 401, 403 | `apiUser` | read |
| `/api/admin/platform/tenants/{id}` | GET | none | detail: lifecycle, plan label, modules, caps and usage, outbound state, hosts, last backup, failed jobs 24 h, failed webhooks 24 h, last size snapshot | 404 | `apiUser` | read |
| `/api/admin/platform/storage` | GET | `asOf` optional | DB size per client report, latest snapshot per tenant, table breakdown | | `apiUser` | read |
| `/api/admin/platform/storage/export` | GET | none | CSV of the report, audited | | `exportImportTenant` [code] | read |
| Action `runSizeSnapshot` | POST | `tenantId` or all | queued | `ALREADY_RUNNING` | 4 per hour | one queued job per tenant |
| Action `suspendTenant`, `resumeTenant` | POST | `tenantId`, typed slug | status | `NOT_FOUND`, `SLUG_MISMATCH` | existing | repeating returns the current state |
| Action `offboardTenant` | POST | `tenantId`, typed slug | existing behavior [code] | existing | existing | existing (dates do not move) |
| Action `requestTenantDeletion` | POST | `tenantId`, typed slug, typed phrase `DELETE <slug>` | request row | `NOT_OFFBOARDED`, `DUE_DATE_NOT_REACHED`, `RECORDINGS_WAIVER_MISSING`, `NO_GOOD_BACKUP`, `EXPORT_NOT_DOWNLOADED`, `FLAG_OFF`, `ACTIVE_JOBS` | 2 per day | one open request per tenant |
| Action `cancelTenantDeletion` | POST | `requestId` | status `cancelled` | `ALREADY_RUNNING` | none | repeat safe |

Deletion pre-conditions, all checked in one transaction (each is an error code above): tenant is offboarded; `deletion_due_on` has passed; a backup run finished good after the offboarding; an export zip exists and a signed URL for it was issued at least once; no queued or running jobs for the tenant; `TENANT_DELETE_ENABLED=true`; the caller is admin; the tenant is not tenant zero (Kynetic's own agency workspace), is not AA Auto Body, and is not one of the protected demo or no-touch records [DECISIONS: standing hard rules]. Executing the request requires Abdullah's explicit yes at the time, as `docs/runbooks/offboarding.md` already says; the flag is the technical form of that yes.

New scopes in `service-auth/scopes.ts`: none. **MCP:** read tools only are proposed (`get_platform_client`, `list_platform_clients`, `get_platform_usage` exist [code, MCP tool list]); a `get_platform_storage` tool is added; no delete tool is exposed over MCP (OQ-7-09).

## 6. Events and jobs

Events (ids only, version 1, same transaction as the change): `tenant.suspended`, `tenant.resumed` (exist [code], verify names at build), `platform.size_snapshot_done`, `tenant.delete_requested`, `tenant.deleted`, `tenant.delete_failed`.

Queues:
- `platform.size_snapshot`: nightly 03:15 UTC after the nightly backup at 02:00 UTC [code: in-app backup, per memory], payload `{tenantId}` fan-out like `schedules/fanout.ts` [code]. Retry 3. On exhaustion: staff notice, the report shows "stale since <date>". Idempotency: unique `(tenant_id, taken_at, table_name)`; the job uses the UTC date as `taken_at` day key, so a duplicate run for the same day overwrites rather than adds.
- `tenant.delete`: payload `{requestId}`. Steps in one resumable order: delete R2 prefix, then rows table by table in dependency order, then the tenant row last. Each step records progress; a crash resumes from the last step. Exhausted retries: status `failed`, staff notice, **no automatic retry after 3**; a person decides.

## 7. Outbound and consent

This module sends nothing to customers. Suspend and offboard act as stops on sending [code: kill switch]. The deletion job cancels any scheduled outbound for the tenant by virtue of the "no queued jobs" pre-condition. Staff alert emails (`emailAdmins` [code]) stay governed by `ADMIN_ALERT_EMAIL_ENABLED`, default off. Gate checks: not applicable because no contact is reached.

## 8. Flags and kill switches

| Flag | Where | Default | Effect | Who turns it on |
|---|---|---|---|---|
| `PLATFORM_SIZE_SNAPSHOT_ENABLED` | env | `false` | Nightly size job runs | Abdullah (server env change, a named yes) |
| `TENANT_DELETE_ENABLED` | env | `false` | `requestTenantDeletion` and the job work | Abdullah, per deletion, then turned off again |
| `platform_admin` | `tenant_modules` | not applicable | Staff-only; no tenant module key. Not applicable because clients have no access | |

Kill switch: setting `TENANT_DELETE_ENABLED=false` makes the job stop before its next step and mark the request `failed` with `FLAG_OFF`.

## 9. Provider contract

- R2 adapter (existing storage adapter [code]): methods used `listPrefix`, `sizeOfPrefix`, `deletePrefix`. Stub: in-memory bucket for tests. Real timeouts 10 s per call; a delete is paged 1,000 keys per call. Error mapping: not found is success for delete; 5xx retries; access denied is `R2_DENIED`, stops the job. No webhooks, so no signature or replay rule: not applicable.
- No other provider.

## 10. UI states

Screens under `/admin/platform`: (A) **Clients** health list, (B) **Client detail**, (C) **Storage** report, (D) **Domains** (SPEC-7-05 view), (E) **Lifecycle** (suspend, offboard, delete). Tokens from `docs/DESIGN_SYSTEM.md`; Frappe CRM style; WCAG 2.2 AA; phone width supported (staff use phones) with the list as cards.

| State | Copy and behavior |
|---|---|
| Loading | Skeleton cards, no copy |
| Empty (no clients) | "No client accounts yet." Link to onboarding |
| Error | "Could not load this. Nothing was changed." Retry |
| Partial | A card with missing data shows "unknown" in that cell and a small "stale since <date>" note, never zero |
| Success | Cards show: name, lifecycle stage, health dot (green, amber, red) with reason, usage versus cap bar, last backup age, outbound state |
| No permission | 403 page; partner and support staff see read-only screens A to D, not E |
| Module off | Not applicable (staff area) |
| Flag off (snapshots) | Storage report shows "Size snapshots are off. Turn on PLATFORM_SIZE_SNAPSHOT_ENABLED." and the last known snapshot if any |
| Flag off (delete) | Delete button disabled with "Deletion is switched off." |
| Delete dialog | Lists each pre-condition with a tick or cross; the confirm field needs `DELETE <slug>`; text "This cannot be undone. A backup was taken at <time>." |

Health dot rules [proposal]: red if outbound is paused by a spend cap, any `failed_jobs` or `queue_age` alert for the tenant is open, or the last good backup is older than 26 hours; amber if usage is above 80% of any cap or a host is in `cert_failed` or `dns_lost`; else green.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alerted | Manual repair |
|---|---|---|---|---|---|
| Size job fails for one tenant | that tenant "stale since" | queue, tenant id, error code | 3 | exhausted-job notice | run `runSizeSnapshot` |
| Size job slow (large tenant) | stale until done | duration | none | notice if more than 10 minutes | check indexes |
| Provider (R2) down during delete | request `failed`, step named | step, `R2_DENIED` or timeout | 3 then stop | staff notice | person decides to resume |
| Duplicate action click | one action only | none | none | none | none |
| Worker crash mid-delete | status `running` until resumed | last step | resumes on restart | notice after 15 minutes without progress | cancel or resume |
| Tenant over cap | red dot, outbound paused [code] | existing | none | existing | raise cap |
| Tenant suspended | grey "Suspended" label | audit | none | none | resume |
| Bad input (wrong slug) | "Slug does not match" | none | none | none | retype |
| Clock edge | snapshots keyed by UTC day | none | none | none | none |
| A table missing from the delete order | delete fails with a foreign key error | table name | none | notice | add table to order; `SPEC-7-08-A9` guards this |

## 12. Security and privacy

- Data classes: counts and sizes (no PII). The deletion certificate stores business name and slug only.
- Access: staff with second factor [code]. Mutations: admin role only. Every mutation and every CSV export writes an audit row [code: `audit-viewer.ts`].
- Never logged: row contents, contact fields, the R2 keys of individual files, the typed confirmation phrase beyond success or failure.
- Retention: snapshots 13 months; deletion certificates kept indefinitely (no personal data).
- Deletion path for personal data in a tenant is the deletion job itself; call recordings and transcripts, which are not in the export zip [code: offboarding runbook], are deleted with the R2 prefix. Decided 2026-12-15 (OQ-7-08, option b): the delete dialog requires a stored written confirmation from the client that they do not need their recordings and transcripts (a note with date and who confirmed, field `recordings_waiver_noted_at` plus `recordings_waiver_note` on the deletion request), and states in plain words that recordings and transcripts are deleted with everything else. Counsel review of the wording stays open under DN-09 and KI-002. Pre-condition `RECORDINGS_WAIVER_MISSING` is added to the list in section 5, and test SPEC-7-08-A17 asserts that deletion is refused without it.
- Secrets: none new. R2 credentials are existing runtime env.

## 13. Compliance

- Retention and deletion on request (12-15 observability decision) are implemented by the offboard-then-delete path. State rules for call-recording retention differ; counsel list under DN-09 and KI-002. Until counsel answers, the default is: keep 30 days after offboarding, as the runbook says [code].
- Legal hold: the retention purge has a known gap, "legal-hold skip is a follow-up" (project memory). The deletion action therefore refuses when a legal hold is set. Decided 2026-12-15 (OQ-7-10): add the nullable column `tenants.legal_hold_at` in the same migration.
- No TCPA or 10DLC aspect.

## 14. Observability

Metrics: tenants by status, tenants red or amber, snapshot job age, deletion requests by status. Log events: `platform.size_snapshot`, `tenant.delete.step`. New monitoring rule `size_snapshot_stale` (no good snapshot in 36 hours while the flag is on) in `monitoring/rules.ts` [code]. The health panel itself is the admin screen; the existing `/admin/operations` keeps the alert notices [code].

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-7-08-A1 | integration | `tests/integration/platform-admin.test.ts` | List endpoint returns every tenant with health fields and no contact fields (response keys checked against an allow-list) |
| SPEC-7-08-A2 | unit | `tests/unit/platform-health.test.ts` | Each health rule in section 10 gives the stated color, including boundaries at 80% and 26 hours |
| SPEC-7-08-A3 | integration | same | Partial data shows "unknown" and never zero when a source query fails |
| SPEC-7-08-A4 | integration | `tests/integration/platform-size.test.ts` | Size snapshot of a seeded tenant counts rows exactly and sums bytes within a stated tolerance; other tenants' rows are not counted |
| SPEC-7-08-A5 | integration | same | Running the snapshot twice on one day leaves one set of rows |
| SPEC-7-08-A6 | integration | `tests/integration/platform-admin.test.ts` | Suspend then resume restores the prior status; repeating either is a no-op |
| SPEC-7-08-A7 | integration | `tests/integration/platform-delete.test.ts` | Each pre-condition missing gives its own error code and deletes nothing |
| SPEC-7-08-A8 | integration | same | With all pre-conditions met and the flag on, the tenant's rows and R2 prefix are gone, a second tenant is untouched, and the certificate row exists with counts |
| SPEC-7-08-A9 | integration | same | Every table that has a `tenant_id` column is either in the delete order or on an explicit keep-list (test reads the schema) |
| SPEC-7-08-A10 | integration | same | Tenant zero, AA Auto Body and protected demo records are refused |
| SPEC-7-08-A11 | integration | same | A crash after step N resumes at step N+1 and finishes |
| SPEC-7-08-A12 | integration | same | `legal_hold_at` set refuses deletion |
| SPEC-7-08-A13 | integration | `tests/integration/platform-admin.test.ts` | Storage CSV export writes an audit row and is rate limited |
| SPEC-7-08-A14 | integration | same | Partner role can read screens A to D and gets 403 on every mutating action |
| SPEC-7-08-A15 | e2e | `tests/e2e/platform-admin.spec.ts` | Staff opens the Clients list and a detail page on desktop and phone width; no console errors |
| SPEC-7-08-A17 | integration | `tests/integration/platform-delete.test.ts` | Deletion is refused with `RECORDINGS_WAIVER_MISSING` until the written confirmation is stored |
| SPEC-7-08-A16 | unit | `tests/unit/platform-copy.test.ts` | Every state in section 10 has copy (a missing key fails) |
| SPEC-7-08-I1 to I3 | isolation | `tests/integration/isolation.test.ts` | Section 4 |
| SPEC-7-08-M1 | manual, named approval | none | One deletion of a throwaway tenant on staging, never on production first |

## 16. Acceptance

1. Staff see health, usage versus caps, hosts, backup age and failures per client without SQL (A1, A2, A15).
2. The DB size per client report exists, is read only, and is exported with an audit row (A4, A5, A13).
3. Suspend and resume work and are safe to repeat (A6).
4. Offboarding and export keep behaving as in `docs/runbooks/offboarding.md` (existing tests plus A6).
5. Deletion happens only when every pre-condition holds and the flag is on, never on a date alone (A7, A8, A12).
6. Deletion removes one tenant and nothing else, covers every table with a tenant id, and leaves a certificate (A8, A9).
7. Protected tenants cannot be deleted (A10).
8. A failure mid-delete is resumable and never silent (A11).
9. No contact personal data appears in any platform admin response (A1).
10. Clients and non-staff cannot reach any platform admin route (I3, A14).
11. All UI states exist and were looked at on desktop and phone width (A15, A16, manual note).
12. One deletion of a throwaway tenant is rehearsed on staging under a named approval (M1).

## 17. Rollout and rollback

Order: (1) migration, with `legal_hold_at` and both tables; (2) deploy with both flags off; screens A to E appear, snapshots off, delete off; (3) Abdullah turns on `PLATFORM_SIZE_SNAPSHOT_ENABLED` (server env, named yes); (4) first snapshot run reviewed against a manual row count; (5) staging rehearsal M1 of deletion; (6) production deletion is never rolled out as a standing capability: the flag is turned on per request and off again.

Runbooks: `docs/runbooks/deploy.md`; `docs/runbooks/offboarding.md` gets a new "Deletion" section written by the build thread, after Abdullah approves this spec. This spec thread did not edit it.

Rollback: flags off, redeploy previous image. Loses nothing from before; snapshot history from the failed period is missing. A completed deletion is not reversible except by restoring the backup named in its certificate (`docs/runbooks/restore.md`).

## 18. Open questions

In `OPEN-QUESTIONS.md`. Answered 2026-12-15: OQ-7-08 (written client confirmation, option b), OQ-7-10 (add `legal_hold_at`). Not blocking: OQ-7-09 and the health thresholds in section 10 (marked [proposal]).
