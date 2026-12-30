# Review of PR #454: Command Center (KOS-212)

Reviewed head SHA: `ab3d5d7771f4703d3304fa8adff7c2ab7ecf010c` (branch `feature/command-center`, draft, open, not merged, mergeable).
Base compared: `origin/main` at `328852bb` (includes #455). The PR's merge base is `7c9c531d`, so it predates #455 by 9 commits on main. Main changed only `crm/tests/integration/gate-matrix.test.ts` since then.
Scope: all 71 changed files (+5798 / -5) read from the GitHub PR file list and a detached worktree at the PR head. PR history is related to main, so a plain diff works. `git merge-tree` of the PR head with `origin/main` merges cleanly (no conflicts). Nothing was pushed to the PR branch or merged. Read-only review; no flags, env or live systems touched.

## Recommendation

**Ready for Abdullah's decision, with one required step before merge:** renumber the migration (and fix its journal `when`) if any other 1640 migration lands first. Nothing in the code needs changing for the flag-off case. The 3 low findings below are optional.

## 1. The four requested checks

### Admin access: pass
- Pages: `crm/src/app/admin/command-center/caller.ts:5-8` returns 404 when the flag is off, then calls `agencyCaller()` (`app/admin/agency/caller.ts`), which requires `decideAdminAccess` role `admin` and refuses while viewing as a client. `layout.tsx:8` runs it for every child page, and each page and server action calls it again.
- Service layer: `server/command-center/access.ts:27-28` `asAdmin` checks the flag then `kyneticRole === 'admin'` (FORBIDDEN otherwise) before touching data.
- Agents tab and tokens: `agents/page.tsx:7` and `agent-auth.ts:164-168` require `isAdminKeyOwner`, the same gate as admin API keys, so a second admin or VA cannot issue or revoke tokens.
- Database: migration policy `<table>_admin_only` (RESTRICTIVE) allows only `app_role() IN ('admin','system')` in the same tenant. Token insert and update are admin-only with a user id, so an agent token cannot create tokens.
- Sidebar: `admin/layout.tsx` adds the entry only when the flag is on, and `withCommandCenterNav` gives it `access: {role:'admin'}`.
- Evidence: integration test run (section 4) passes 27/27 including permissions and RLS cases. The earlier KOS-102 branch also showed an inverted admin check fails its tests (mutation check, from that branch's report).

### Repeating tasks: pass
- Refill is idempotent: `UNIQUE (template_id, due_on)` (migration) plus `onConflictDoNothing` (`service.ts:~490-500`), rows locked with `FOR UPDATE` (`service.ts:~466`).
- Periods use America/Chicago; unit tests cover DST, month-end clamp, week start, leap year, carry-over and the 12-period catch-up cap.
- Runs on page open, on agent GET, and hourly via `scheduling.ts:57-60` only when the flag is on, so flag-off behaviour of the maintenance job is unchanged except for the `getEnv()` import.
- Daily tasks never backfill missed days (PR states this as a decision). Unfinished copies stay open and show overdue.

### Agent API permissions: pass, with notes (findings F2, F3)
- Token format `kcc_<16hex>_<64hex>`; only sha256 of the secret is stored; compared with `hashesEqual` (`agent-auth.ts:155`). Unknown, malformed, revoked and wrong-scope tokens all return the same 401. Flag off returns 404 before any DB read (`route-auth.ts:74`). The owner's stop-all (`serviceApiEnabled`) also stops agent tokens.
- Scope is the single value `tasks`; the DB CHECK allows nothing else. Agent routes exist only under `/api/command-center/tasks` (list, create, get, patch, complete). No delete, template, token or key-number routes are reachable with an agent token.
- Tenant comes from the token row, never from the request (`access.ts:51-56`). Bodies capped at 10 KB. Per-token rate limit applies after authentication.
- Service/MCP routes (`/api/service/agency/command-center/...`) use the admin key with scopes `tasks:read` / `tasks:write`, `requireAgency`, and `Idempotency-Key` on writes. Four MCP tools were added to `mcp/tools.ts`; the MCP unit tests (`mcp-tools`, `mcp-parity`, `mcp-server`, `mcp-http`) pass.
- `security/origin.ts` adds `/api/command-center/` to the CSRF-exempt machine prefixes. This is correct only because these routes accept a bearer token and never a cookie (confirmed: `withAgentAuth` reads only the `Authorization` header).
- No outbound call or provider call exists in the new code. `PROVIDER_MODE` and `OUTBOUND_ENABLED` are untouched.

### Migration number conflicts: **action needed** (finding F1)
Main's newest migration is `1620_value_models_five_systems`. The PR adds `1640_command_center.sql` and journal idx 158.
Other open branches also claim `1640` (checked against current remote heads in this review):
- `1640_outreach_tracker.sql` on `claude/project-thread-j2tuhw` (#458)
- `1640_problem_scan.sql` and `1641_problem_scan_worker.sql` on `claude/project-thread-tgquuy` and `feature/problem-scan-free-checks` (#462, which is stacked on #457)
Related numbers: `1630` is claimed by `demo_generator` (#457), `message_rules` (`feature/message-rules-flows`) and `lead_sites` (`feature/rank-and-rent-ai-stack`); `1650_catalog_playbook_alignment` and `1660_rank_grid` also exist.
The journal `when` for `1640_command_center` is `1799448002001`, the same value as `1630_demo_generator` and `1630_message_rules`. Drizzle applies by `when`; a migration whose `when` is not newer than the last applied one can be skipped on an already-migrated database. This is the same risk the KOS-95 report (`t3/migration-collision-check`) records.

## 2. Findings

New = found in this review. Previously reported = already in an existing t3 branch, repeated here only for completeness.

| ID | Severity | Status | Where | Finding | Suggested fix |
|---|---|---|---|---|---|
| F1 | Medium (blocks parallel merging, not the code) | Previously reported (KOS-95 `docs/reviews/migration-collision-plan.md`, and the PR packet). New detail: confirmed again against current heads, and the `when` clash | `crm/drizzle/1640_command_center.sql`, `crm/drizzle/meta/_journal.json` idx 158 (`when` 1799448002001) | `1640` is also used by #458 and #462; `when` equals the two `1630_*` migrations. Whoever merges second must renumber. | Merge one migration branch at a time. Before merging this one, rename to the next free number (after whatever has landed), set a strictly larger `when`, and update the journal and `tests/unit/command-center/nav-and-migration.test.ts` if it names the file. |
| F2 | Low | New | `crm/src/server/command-center/types.ts:48,60,71,89` (link schema); `service.ts:~199-204`; `server/command-center/flat.ts` | Link target is not validated: an agent or admin key can attach any UUID and label as a "client" or "lead". The PR lists this as a decision. The label is shown on the admin page (React escapes it, so no injection), but it can mislead. | Accept for now (admin-only data). Optionally verify the id exists in `clients`/`leads` for the agency tenant when the link is set. |
| F3 | Low | New | `crm/src/app/api/command-center/tasks/route.ts` GET handler (calls `refillTemplates`) | A GET with an agent token writes rows (refill) and runs under the `serviceRead` rate limit (120/min) instead of the write limit (60/min). Harmless in practice because the refill is idempotent, but it is a write on a read path. | Leave as is, or drop the refill from agent GET since the hourly job and the page already refill. |
| F4 | Low | New | `crm/src/server/command-center/route-auth.ts:80-83` | Rate limiting applies after token authentication, so a bad-token flood is not limited by this wrapper. 256-bit secrets make guessing impractical and the prefix lookup is one indexed read. Not confirmed whether a global per-IP limit sits in front. | Not confirmed. If no edge limit exists, add a per-IP limit for 401s. Not blocking while the flag is off. |
| F5 | Low | New | `crm/drizzle/meta/_journal.json` | The PR journal has 164 entries; main has 163, so only the one new entry differs. No removed or duplicated entries. (Pre-existing journal quirks on main, 8 duplicate `idx` and 4 backwards `when`, are in the KOS-95 report.) | None. |
| F6 | Info | New | PR body last line | The PR body ends with "Generated by Claude Code", which `CLAUDE.md` says to leave out of PR bodies. | Edit the PR body when convenient; not touched here because the PR must stay unchanged. |
| F7 | Info | Previously reported (KOS-102, `docs/reviews/command-center-offline-tests.md`) | `periods.ts` | A monthly template whose day is before its creation day makes no task for the creation month. Probably intended. | None. |
| F8 | Info | Previously reported (PR's own notes) | `key-numbers.ts` | "Retainers collected" shows "No data" and "Active clients" has no change figure, because the portal lacks the data. | None for this PR; needs a data source later. |

No finding is Critical or High. No new defect in access control, tenant isolation or the agent API was found.

## 3. Files read
All files in the PR file list. Read in full: migration, `access.ts`, `route-auth.ts`, `agent-auth.ts`, `admin-key.ts`, `service.ts`, `flat.ts`, the four route groups, `actions.ts`, `caller.ts`, `layout.tsx`, `page.tsx`, agents and history pages, nav and area config, `scheduling.ts`, `origin.ts`, `env.ts`, flag registry, MCP tool additions. Skimmed only: UI components and CSS (`task-board.tsx`, `panel.tsx`, `fields.tsx`, `command-center.css`, `ds-look.css`), screenshots (binary, not viewed), and the test files (read for what they cover, not line by line).

## 4. Offline tests run
All in a separate detached worktree at the PR head (`/tmp/pr454wt`, removed afterwards), local Postgres 16, synthetic data, stub providers, no network.

| Command (from `crm/`) | Result |
|---|---|
| `bun install --frozen-lockfile` | OK, 388 packages |
| `bunx vitest run tests/unit/command-center tests/unit/mcp` | 8 files, 93 tests passed |
| `bunx vitest run` (full unit) | 207 files, 1387 tests passed (matches the PR's 1387) |
| `bunx tsc --noEmit -p .` | exit 0, no errors |
| `TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres bunx vitest run -c vitest.integration.config.ts tests/integration/command-center.test.ts` | 1 file, 27 tests passed |
| same, `baseline-ops.test.ts isolation.test.ts gate-matrix.test.ts` | 62 passed, 1 failed: `gate-matrix` `ai_daily_cap` (known, clock-dependent; fixed on main by #455) |
| same `gate-matrix.test.ts` after copying main's version of that one file into the temporary worktree | 30/30 passed. Confirms the one failure is the #455 issue, not this PR. (File restored afterwards; worktree discarded.) |
| `git merge-tree --write-tree refs/pr454 origin/main` | clean merge |

## 5. Unverified
- Full integration suite (2146 tests per the PR) and the Playwright e2e specs (`tests/e2e/command-center.spec.ts`, `test:e2e:command-center`) were not run here; the PR reports them passing. Only the command-center, baseline-ops, isolation and gate-matrix integration files were run.
- ESLint and Prettier were not run in this review.
- UI behaviour (drag reorder, light and dark, phone layout) was not exercised in a browser; screenshots were not viewed.
- The deployed environment, whether an edge rate limit exists (F4), and how the live drizzle migrator orders `when` values on the production database were not checked (no live access, by rule).
- Whether any real data exists in the agency tenant that the migration might touch: not checked (the migration is additive, creates tables only).
- Behaviour after another migration branch merges first was reasoned from the files, not simulated.

## 6. Decision for Abdullah
Merge PR #454 with `COMMAND_CENTER_ENABLED` off, after #455 (already merged), once its migration is renumbered if another 1640 has landed first? **Yes (recommended)** / No. A merge still needs Abdullah's explicit yes; this review does not merge anything.
