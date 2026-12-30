# Review of PR #458: Outreach tracker (KOS-210)

- PR: https://github.com/abdullah-kynetic/kynetic-ai/pull/458 (draft, open, unmerged, unchanged by this review)
- Reviewed head SHA: `56c5cf8769e16486619399ab46609b08059d063c` (branch `claude/project-thread-j2tuhw`)
- Base compared: `origin/main` at `328852bb` (includes PR #455). Merge base `7c9c531d` is an ancestor of main, so history is related.
- Scope: full diff, 24 files, +1637 −1, read via `git diff origin/main...refs/pull/458/head`.
- Reviewer: Claude (review only). Date: 2026-12-30.

## Recommendation

**Needs changes** before Abdullah decides to merge. Nothing here looks unsafe to leave off. The three requested properties hold (off by default, cannot send, tenant data isolated). The changes needed are: do not skip the existing do-not-call and never-dial checks, fix the unranked-owner batch hole, and settle the migration number against other open PRs. None of this needs a deploy or any live-system write. Merging still needs Abdullah's explicit yes.

## Requested checks

### 1. Off by default: VERIFIED
- `crm/src/server/env.ts`: `OUTREACH_TRACKER_ENABLED: booleanString.default(false)`.
- Both pages (`outreach/page.tsx:12`, `outreach/import/page.tsx:11`) call `notFound()` when the flag is off.
- Every exported function in `crm/src/server/outreach/service.ts` (import, list, mark, set status, set batches, list metros) calls `requireOutreachEnabled()` first (throws `NOT_FOUND`). The server actions go through those functions, so they also fail closed when the flag is off.
- Flag is registered in `crm/scripts/flag-registry.ts` and `docs/saas/FLAG-REGISTRY.md`. No change to `PROVIDER_MODE` or `OUTBOUND_ENABLED`.
- The nav entry in `area-nav.ts` is shown whether or not the flag is on (see finding F6).

### 2. Cannot send messages: VERIFIED
- `grep` of `src/server/outreach` and `src/app/admin/prospecting/outreach` for messaging, SMS, email, fetch, adapter, Twilio and Resend finds only a comment in `service.ts:18`.
- The UI offers Copy, Mark done, Skip, stop-owner and import. Contacts are shown as plain text, with no `tel:` or `mailto:` links.
- `markTouch` only updates status rows. The KOS-83 safety tests (branch `t3/outreach-tracker-safety-tests`) mock the sender and fetch with traps and show zero calls.

### 3. Isolates tenant data: VERIFIED with a gap in test depth
- Migration `1640_outreach_tracker.sql`: all four tables have `tenant_id` with an FK to `agency_workspaces`, composite `(tenant_id, id)` FKs between tables, and `app_enable_tenant_rls(...)`.
- Reads and writes run through `inAgency` → `withTenant` with the agency tenant, and require the `crm` module. The page-level caller requires the admin role and refuses "view as".
- `isolation.test.ts` gains the four tables, and passes.
- Gap: no test creates a second tenant, writes outreach rows, and proves they are invisible. Queries in `service.ts` carry no `tenant_id` filter and rely entirely on RLS. See F7.

## Findings

Severity scale: High (blocks merge), Medium (fix before merge), Low (fix or accept). Status: **NEW** means not reported before, **PRIOR** means already in the packet `docs/reviews/portal-pr-review-packet.md` or the KOS-83 notes.

| # | Severity | Status | Where | Finding |
|---|---|---|---|---|
| F1 | Medium | NEW | `service.ts:102-262` (import), `service.ts:298-370` (today list) | The tracker does not use the existing outbound-call rules in `crm/src/server/agency/dialer-policy.ts` (active DNC set, `NEVER_DIAL_NUMBERS`, the `am1roofing` identity check). Only FL/OK and toll-free are filtered. The project rule says never dial the AM-1 Roofing number, and a DNC scrub is required before outreach. A listed number that is on the DNC list or is the AM-1 number would show up as a "Call" touch with a ready script. The packet marked AM-1 as "not confirmed"; it is confirmed absent. Evidence: no reference to DNC or AM-1 in `src/server/outreach/` or `docs/saas/OUTREACH-TRACKER.md`. Fix: on import (preview and real) and again when listing today's touches, check each phone against `NEVER_DIAL_NUMBERS` and the agency DNC set, skip with a visible reason, and add a unit test. |
| F2 | Medium | NEW | `service.ts:51-53`, `service.ts:336-339` | Owners with no `rank` (or no metro) always pass the batch filter. `batchOf(null, …)` returns 1 and a null metro skips the check, so an import without a `rank` column puts every owner's touch 1 in "today", ignoring "batches of 5". Fix: treat unranked owners as the last batch, or reject unranked rows for metro imports, and test with a rankless CSV. |
| F3 | Medium | PRIOR (expanded) | `csv.ts`, `templates.ts` | The CSV columns and message wording are assumptions: the spec, the DFW CSV and the outreach-kit branch were unreachable to the builder. Not confirmed here either, since the source files are not in this checkout. Fix: compare against the real files before merge. |
| F4 | Low | NEW | `crm/drizzle/1640_outreach_tracker.sql`, PR body | The PR body says migration `1630_outreach_tracker.sql`; the file is `1640`. Main's newest is `1620`. Per the packet, `1640` is also used by #454 and #462, so whoever merges second must renumber and fix `_journal.json`. A clean merge-tree against main gives no text conflict today (verified), but the numbering clash will only show up later. |
| F5 | Low | PRIOR | `service.ts:169-173` | An invalid or toll-free phone is dropped without a skip reason. A short CSV row is accepted with blank fields. |
| F6 | Low | NEW | `crm/src/config/area-nav.ts` | The "Outreach" nav link shows with the flag off and leads to a 404. Fix: hide it when the flag is off, or accept. |
| F7 | Low | NEW | `crm/tests/integration/outreach-tracker.test.ts` | No cross-tenant test (see check 3). Add one with `seedTwoTenants`. |
| F8 | Low | NEW | `service.ts:213-231`, `outreach_owners_dedupe_idx` | The duplicate check is read-then-insert. Two concurrent imports can raise a unique-violation error that surfaces as the generic "That did not work". One user, so unlikely. |
| F9 | Low | NEW | `service.ts:182-186`, `service.ts:322-334` | Touch 2 (day 1) can appear before touch 1 (the call) is done, since only due date gates it. Fine if intended; the doc does not say. |
| F10 | Info | PRIOR | `outreach_contacts` | Stores owner names, personal numbers and emails (real prospect PII once used). No retention rule is set. Keep the flag off until retention is decided. The purge grant is included in the migration. |

Calling-hours: the touches are hand calls, but the tracker shows no time-zone or quiet-hours hint. The project rule requires quiet hours. Related to F1; suggest a hint, not a block.

## Offline test commands and results

Run in a detached temporary worktree at the PR head (`/tmp/pr458-wt`, removed afterwards), local Postgres 16, synthetic data only, `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`. Dependencies came from `bun install --frozen-lockfile`.

| Command (from `crm/`) | Result |
|---|---|
| `bunx vitest run tests/unit/outreach.test.ts` | 1 file, 8 tests passed |
| `bunx vitest run --config vitest.integration.config.ts tests/integration/outreach-tracker.test.ts tests/integration/isolation.test.ts` | 2 files, 24 tests passed |
| KOS-83 files copied in from `origin/t3/outreach-tracker-safety-tests` (not committed): `bunx vitest run tests/unit/outreach-safety.test.ts` | 19 tests passed |
| Same, integration: `tests/integration/outreach-tracker-safety.test.ts` | 7 tests passed |
| `bunx tsc --noEmit` | no output (no type errors) |
| `git merge-tree --write-tree origin/main refs/pull/458/head` | clean, no conflicts |

## Unverified

- Full `bun run check` and full integration suite (PR says 1356 unit tests pass; not re-run here). The earlier CI red was `ai_daily_cap`, fixed by #455, which is now merged; current CI on the PR head was not re-read.
- Browser behavior (Copy button, import preview, layout, accessibility). No page was rendered.
- Whether the real spec, CSV and wording match (F3).
- Real migration apply on staging or production. Not run, and not allowed without Abdullah's yes.
- Other open PRs' migration numbers, taken from the packet, not rechecked live.

## Question for Abdullah

Ask the builder to fix F1 and F2 (and confirm F3) before this goes to merge? **Yes (recommended)** / No.
