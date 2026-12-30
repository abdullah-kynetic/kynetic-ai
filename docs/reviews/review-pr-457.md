# Review of PR #457 (Demo generator, Kynetic Remodel) — KOS-213

- **Reviewed head SHA:** `c8cdd2c203abf6fab59c036dda0518b65650a3b3` (branch `feature/demo-generator`, draft, open, unmerged).
- **Compared against:** `origin/main` `328852bb` (includes #455). PR base is `7c9c531d`; history is related, so the GitHub PR diff and the local `git diff` agree: 64 files, +8,865 / −1. A trial `git merge-tree` of main and the PR gives a clean tree with no conflicts (nothing was merged).
- **Date:** 2026-12-30. Review only. The PR was not changed or merged.
- **Scope covered:** every file in the PR file list. Read in full: migration, flags and env, share, worker API and route, share page, admin actions, store (lookup, completion, revoke, expiry), brand pull, claude runner, output guardrails, estimate and brief sources, demo view. Test files, fixtures and docs samples were read for what they assert, and run.

## Recommendation: needs changes

Safe to keep merging flag-off in principle, but fix findings 1 to 3 first. Nothing in the PR can send a message, and the flags default off. The blockers are about what the brand pull will fetch and whom it may be pointed at, not about the off switch.

## Required checks

| Check | Result | Evidence |
|---|---|---|
| Generation flag defaults off | Verified | `src/server/env.ts` adds `DEMO_GENERATOR_ENABLED: booleanString.default(false)`. Worker API returns 404 when off (`worker-api.ts` `handleWorker`). Admin actions throw NOT_FOUND when off (`actions.ts` `staff()`). |
| Share flag defaults off | Verified | `DEMO_SHARE_LINKS_ENABLED` defaults false; `app/demo/[shareKey]/page.tsx` calls `notFound()` unless both flags are on. Both flags are in `scripts/flag-registry.ts` and `docs/saas/FLAG-REGISTRY.md`. The earlier branch `t3/demo-generator-gate-tests` (KOS-98) covers these paths with 62 tests; I re-read the code, not those tests. |
| Worker token | Verified | `DEMO_WORKER_TOKEN` is optional and min 32 chars. Unset means every worker call is refused. Compare uses `timingSafeEqual` (length check first, so only length leaks). This closes the "not confirmed" item in `portal-pr-review-packet`. |
| Share links restricted | Verified, with notes | Link is `/demo/<slug>-<32 hex token>` (128 bits, `randomBytes`). Token compared with `timingSafeEqual`. Unknown slug and wrong token both give 404. Expiry (default 30 days), revoke and archive give an "ended" view. `robots: noindex`, `Cache-Control: no-store` on worker routes. External links use `rel="noreferrer noopener"`, and the global policy is `strict-origin-when-cross-origin`, so the token path does not leak. Page shows only the demo's own stored outputs. Bots are not counted as views. See finding 6 and 7 for gaps. |
| Tables not reachable by tenants | Verified | Migration 1630 revokes `kynetic_auth`, enables and forces RLS, staff-only policy needs `app_tenant_id() IS NULL`, system role for share page and worker, hard DELETE revoked. Four tables added as hidden in the data-viewer registry. |
| No outbound messaging path | Verified by reading | No SMS, email or call code in the PR. The only network use is the brand pull (`fetch`, GET) and the worker `claude -p` child process (not installed or started by the PR). `PROVIDER_MODE` and `OUTBOUND_ENABLED` are not referenced and were not changed. |
| Generated content: no unsupported claims | Partly verified | Guardrails exist (`checkOutputs` in `outputs.ts`): exact "Not a guarantee" disclaimer, labelled estimate, no figure when "not confirmed", no named assistants, no stray dollar figures, no "guarantee" in the script. Gaps in findings 4 and 5. Cited statistics are not confirmed (see Unverified). |

## Findings

Severity: High = fix before any real use. Medium = fix before merge. Low = note. All are new findings unless marked.

**1. Medium (security): brand pull follows redirects after the public-address check.**
`crm/src/server/demo-generator/brand-pull.ts:413-416` (also logo fetch at `:462-465`). `assertPublicUrl` is called once on the first URL, then `fetch(..., { redirect: 'follow' })`. A prospect site (or an attacker-supplied website in the manual form or an imported scan) can redirect to `http://169.254.x.x`, `10.x`, or `localhost`, and the server will fetch it. The DNS lookup is also checked separately from the connection, so DNS rebinding also gets past it. The response body is parsed into brand colours and name, and the logo path stores returned image bytes in the demo, so a reachable internal image could be exposed on the share page. Evidence: reading the code; I did not run a live redirect test (needs network). Fix: use `redirect: 'manual'`, re-run `assertPublicUrl` on each hop (max 3), and pin the resolved IP for the connection.

**2. Medium (rule compliance): Florida and Oklahoma exclusion is skipped on the manual path, and the fetch happens before any exclusion check.**
`crm/src/server/demo-generator/problem-card.ts:316` (`manualCard` sets `state: ''`) and `store.ts:68` (`exclusionReason({ name, state: card.state })`, no address or metro). A manual demo for a business in FL or OK passes. Also `actions.ts` `createFromCard` calls `pullBrand` (an outbound fetch to the prospect's site) before `createDemo` runs the exclusion check, so even an excluded name is fetched before it is refused. AM-1 Roofing is caught by name only. Fix: run `exclusionReason` first, include `metro` and `address` in the test, parse a state from the metro field in the manual form (or make it a required field), and move the check before `pullBrand`.

**3. Medium (resource use): brand pull reads the whole response before cutting it.**
`brand-pull.ts:422` `await res.arrayBuffer()` then `buf.slice(0, 2_000_000)`; logo at `:469` checks size after download. A large or endless response uses memory in the web process (batch import loops over up to 5 sites in one request). Fix: stream with a byte cap and abort, and check `content-length`.

**4. Low (guardrail gap): the "no unsupported claims" check only looks for dollar figures and the word "guarantee".**
`outputs.ts:580-595`. Percent claims, rankings, "licensed", "#1", review counts or "rated" values written by `claude -p` pass the check if the shape validates. Cited benchmarks in `estimate.ts` are also printed to the prospect. Fix: add checks for percentages outside the sourced list, "licensed", "insured", "best", "#1", "award", and require every number in outputs to appear in the audit input or the source table.

**5. Low (data validity): output schema accepts any string for images.**
`outputs.ts:57` (`screenshot: z.string().nullable()`) and `custom-values.ts:16` (`logo_data_uri: z.string().max(450_000)`). The worker (trusted by token) could store an external URL, which the share page would load from `<img src>` in the visitor's browser, breaking the "nothing loads from the prospect's site" intent in `demo-view.tsx:180` and `:388`. Fix: require `^data:image/(png|jpeg|webp|gif);base64,` (SVG is not needed).

**6. Low (privacy design): share tokens are stored in plain text.**
`1630_demo_generator.sql` `share_token text`. Anyone with database read access sees working links. Fix (optional): store a SHA-256 of the token and compare hashes.

**7. Low (spec gap): view tracking counts every non-bot page load, with no rate limit on the public route.**
`app/demo/[shareKey]/page.tsx` writes a `demo_views` row per hit. Invalid keys are cheap to reject (regex), but valid links are unlimited. Fix: cap rows per demo per hour.

**8. Low (docs): sample data names a real business.**
`docs/demo-generator/sample/*` (Kangaroo Contractors, real URL, PageSpeed numbers) is committed to a public repo and the two sample screenshots are binary. The PR notes say the sample uses a placeholder current-site screenshot. Confirm Abdullah is happy with a real business name and measured numbers in public docs. Fix if not: replace with "Example Remodeling".

**9. Low (hygiene): prettier fails on 16 files under `src/server/demo-generator` (`prettier --check`), and oxlint warns once at `brand-pull.ts:88` (`Array#sort` mutates).** `bun run check` would fail format. Fix: run `bun run format`.

### Previously reported, status now

| Earlier item | Source | Status |
|---|---|---|
| Migration number 1630 collides with #466 (`1630_message_rules`) | `t3/portal-pr-review-packet` | **Still true.** #466 is open and also uses 1630 and edits `_journal.json`. Main's newest file is 1620, so #457 is clean against main today. Whoever merges second must renumber. |
| Worker token: constant-time compare and unset behaviour "not confirmed" | `t3/portal-pr-review-packet` | **Resolved**, both fine (see table). |
| CI red on `ai_daily_cap` only | `t3/portal-pr-review-packet` | **Probably resolved by #455, not re-checked on the PR head** (the PR is based before #455). |
| Tenant isolation by slug plus token only; real SQL queue paths untested offline | `t3/demo-share-link-offline-tests` (KOS-116) | **Still true.** Slug is globally unique, so acceptable; real SQL is covered only by the integration test I could not run. |
| Gate tests: no access defect | `t3/demo-generator-gate-tests` (KOS-98) | **Agrees.** Not re-run (those tests live on that branch). |
| Missing eslint config | KOS-116 | **Not reproduced**: the repo uses oxlint, which ran. |

## Offline test commands and results

Run in a detached temporary worktree at the PR head (`/tmp/pr457-wt`, removed afterwards), `bun install --frozen-lockfile`, `PROVIDER_MODE=stub OUTBOUND_ENABLED=false`, synthetic fixtures, no provider or network calls.

| Command (from `crm/`) | Result |
|---|---|
| `npx vitest run tests/unit/demo-generator` | 5 files, 92 of 92 passed |
| `npx vitest run tests/unit` | 199 files, 1,296 of 1,296 passed |
| `npx tsc --noEmit -p .` | no errors |
| `npx oxlint src/server/demo-generator src/app/admin/demo-generator src/app/demo src/components/demo-generator` | 1 warning (finding 9), no errors |
| `npx prettier --check src/server/demo-generator` | fails: 16 files need formatting (finding 9) |
| `git merge-tree --write-tree origin/main pr/457` | clean, no conflicts |

## Unverified

- Integration tests (`tests/integration/demo-generator.test.ts`, 524 lines) and the Playwright spec: they need Postgres and a running server, so they were not run. The RLS policies and queue SQL (one running job, one open job per demo) are reviewed by reading only.
- Redirect and rebinding behaviour of finding 1 was not exercised live.
- Statistics printed to prospects (HBR 2011 23%, Clockwork 2026 38%, BrightLocal 2026 97%, the 1.3% Texas case, close-rate ranges in `estimate.ts`) were not checked against their sources: not confirmed.
- The `claude -p` worker and `scripts/demo-worker/worker.ts` were not run (the PR does not install them).
- CI status on the PR head after #455 was not re-checked.
- The 62-test gate suite from KOS-98 was not re-run; it lives on another branch.

## Question for Abdullah

Should the author fix findings 1 to 3 (and 9) on the PR branch before you decide on merging flag-off? Yes (recommended) / No.
