# Review: PR #460 Managed AI Team client view (KOS-214)

Date: 2026-12-30. Reviewer: Claude (review only; nothing merged, PR untouched).

- PR: https://github.com/abdullah-kynetic/kynetic-ai/pull/460 (draft, open, base `main`)
- **Reviewed head SHA: `8bdb4f6f8494dd3ef6b1eb62245f95d86ddc28e0`** (branch `claude/project-thread-3x3ppf`)
- Merge base with main: `7c9c531d`. Main is now `328852bb`, 2 commits ahead of the PR (#455, the ai_daily_cap clock fix). `git merge-tree` of main with the PR head merges cleanly (no conflicts). The PR history is related to main, so the full GitHub diff was used.
- Diff covered: all 8 files, +409 / -0: `crm/scripts/flag-registry.ts`, `crm/src/app/dashboard/ai-team/page.tsx`, `crm/src/server/ai-team/{README.md,demo.ts}`, `crm/src/server/env.ts`, `crm/tests/unit/{ai-team-page,ai-team-view}.test.ts`, `docs/saas/FLAG-REGISTRY.md`.

## Recommendation: **Ready for Abdullah's decision** (as a demo-only, flag-off draft), with two small changes suggested first (F1, F2). It must not be wired to real client data in this form (F3, F4).

## Findings
Severity: M = medium, L = low, I = info. "Previously reported" means it appears in the KOS-103 review on `origin/t3/ai-team-view-offline-tests` (`docs/reviews/ai-team-view-offline-tests.md`).

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F1 | M | `crm/src/app/dashboard/ai-team/page.tsx:60` (note built from `FOUNDER_REV_SHARE_PERCENT`), `demo.ts:306-313` | A client-facing page shows "Founder rev-share at 25%: $4,650". The PR's own README ("Still open") says the rev-share wording needs counsel review before any client sees a dollar figure. The flag is the only barrier, and the figure is not labelled as demo next to it. Evidence: page test asserts '25%' and '$4,650' appear. Fix: drop the rev-share line from the tile until counsel signs off, or tag it "(demo)". | **New** |
| F2 | L | `page.tsx:56` | The header text says "Kynetic Remodel, by Kynetic AI" but the business line is "Demo Remodeling Co. (fake data)" (`demo.ts:41`). Two different names on one screen, and "Demo data only." is in the small description only. Fix: use one name and show a visible "Demo" pill near the tiles. | **New** |
| F3 | M | `page.tsx:48-52`, `demo.ts:324-333` | No per-client data path: the page never reads the session or client id and `buildDemoView()` takes no argument, so every signed-in user gets identical output. Tenant isolation is therefore not tested by anything real; any isolation tests pass trivially. Fix before real numbers: take `clientId` from the session context, query through the tenant-scoped db layer, and add a two-tenant integration test. | Previously reported (KOS-103 defect 1) |
| F4 | M | `page.tsx` (no auth or module check); `dashboard/layout.tsx` is the only gate | With the flag on, any signed-in role reaches the page. No role or module gate (compare other dashboard pages' module gating). Fine for fake data, not for real data. Fix: gate on client role plus a module key, and keep flag-off = 404. | Previously reported (KOS-103 defect 2) |
| F5 | L | `crm/tests/unit/ai-team-page.test.ts` | PR tests mock `getEnv` and the page container only, assert no 404-for-wrong-role or isolation behaviour. The stronger offline tests (isolation, offline guard, source guard against db/provider imports) live on `origin/t3/ai-team-view-offline-tests`, not in the PR. Fix: merge that test set in with the PR, or accept the gap. | Partly previously reported |
| F6 | I | `page.tsx:28` | `getEnv().MANAGED_AI_TEAM_VIEW_ENABLED` is read at request time and the page is `force-dynamic`, so flipping the flag does not need a rebuild. Good. | New (positive) |
| F7 | I | PR vs main | Behind main by 2 commits; the `ai_daily_cap` gate-matrix test is fixed on main by #455, so a rebase or merge-commit after approval is expected to be clean. | New |
| F8 | I | `README.md` | No nav entry (`crm/src/config` has none), so the page is reachable only by URL even with the flag on. README states this. | Known, documented |
| F9 | I | commits | The prior KOS-103 review noted the environment forced the author name "Abdullah Ahmed" on two earlier test commits. Not a PR #460 issue; not rewritten. | Previously reported |

## Required checks
- **Client access:** gated only by the flag and the dashboard layout's sign-in. No role/module gate (F4). With the flag off, `notFound()` at `page.tsx:28` is the first statement, before any data is built.
- **Tenant isolation:** none to speak of, because there is no tenant data: one static demo view for everyone (F3). Safe today only because the data is invented.
- **Default-off flags:** `MANAGED_AI_TEAM_VIEW_ENABLED` is `booleanString.default(false)` (`env.ts:152`), listed in `flag-registry.ts` and `docs/saas/FLAG-REGISTRY.md` as `false`. Registry check passes. `PROVIDER_MODE` and `OUTBOUND_ENABLED` are not touched by the diff. The page and `demo.ts` import no db, provider, outbound or network code (read in the diff).
- **Demo data:** all figures in `demo.ts` are invented and contain no email, phone or URL. Business is labelled "(fake data)". See F1 and F2 for labelling gaps.

## Offline commands and results (detached temporary worktree at `8bdb4f6f`, `bun install --frozen-lockfile`, no network calls by the code under test, no env secrets)
| Command (in `crm/`) | Result |
|---|---|
| `bunx vitest run tests/unit/ai-team` | 2 files, 10 tests passed |
| `bunx vitest run tests/unit` | all unit tests passed: 1214 tests |
| `bun run typecheck` | exit 0 |
| `bun scripts/flag-registry.ts --check` | exit 0 (registry file matches) |
The temporary worktree was removed afterwards; no tracked file changed in it.

## Not verified
- `bun run lint` / format were not run.
- The page was not rendered in a browser or with a real session; only server-rendered markup via the PR's own test.
- Integration tests, e2e and the CI result on GitHub for the PR were not run or checked.
- Behaviour after merging main (clean per `merge-tree`, but tests were not run on the merged result).
- Any counsel position on the rev-share wording (F1).
