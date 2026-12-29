# Portal draft PR review packet (KOS-18)

Written 2026-12-29 from read-only GitHub API reads (PR metadata, file lists, patches, check runs, failing-job logs). Branch base: `origin/main` at 7c9c531d (the old `origin/work` is stale). Nothing here approves, merges or comments on any PR. Every "(recommended)" is a suggestion for Abdullah, not an action taken.

Source of "CI state": check runs on each PR's head commit. "Not confirmed" marks anything I could not verify from the PR itself. I reviewed diffs through file lists and targeted patch reads, not line by line, so the security notes are a first pass for the human reviewer.

## Summary

| PR | Title | State | Flag (default) | CI | Question (recommended) |
|---|---|---|---|---|---|
| #389 | Sample remodeler demo | Ready, clean | none | green | Merge after your A13 name grep? Yes |
| #453 | Twenty look demo | Draft | none (look scope) | red: ai_daily_cap only | Keep unmerged until rollout decision? Yes |
| #454 | Command Center | Draft | `COMMAND_CENTER_ENABLED` off | red: ai_daily_cap only | Merge after #455, flag off? Yes |
| #455 | Fix ai_daily_cap test | Ready, clean | none | green | Merge first? Yes |
| #456 | Kynetic Remodel homepage | Draft | none (site) | no checks | Hold until wording final? Yes |
| #457 | Demo generator | Draft | `DEMO_GENERATOR_ENABLED`, `DEMO_SHARE_LINKS_ENABLED` off | red: ai_daily_cap only | Merge flag-off after review? Yes |
| #458 | Outreach tracker | Draft | `OUTREACH_TRACKER_ENABLED` off | red: ai_daily_cap only | Fix CSV/wording assumptions first? Yes |
| #459 | Service catalog alignment | Draft | none | red: ai_daily_cap only | Check against playbook first? Yes |
| #460 | Managed AI Team view | Draft | `MANAGED_AI_TEAM_VIEW_ENABLED` off | red: ai_daily_cap only | Keep draft until #453? Yes |
| #461 | Demo portal | Draft, base #453 | none (static app) | no checks | Keep unmerged? Yes |
| #462 | Problem scan | Draft, base #457 | `PROBLEM_SCAN_ENABLED` off | red: ai_daily_cap only | Merge after #457? Yes |
| #464 | Problem scan free checks | Draft, base #462 | `PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED` off (plus parent flag) | green | Merge after #462? Yes |
| #466 | Message rules | Draft | none new; sends gated by `OUTBOUND_ENABLED` | red: ai_daily_cap only | Approve draft wording? No (recommended) |

CI note: the one red job in eight PRs is `check`, and in all eight logs the only failing test is `gate-matrix.test.ts > ai_daily_cap: the client-wide limit counts every person` (KI-051). #455 fixes it. The e2e, up and down jobs show "skipped" because `check` failed first.

## Cross-PR risks

1. **Migration number collisions.** `1630`: #457 (`1630_demo_generator`) and #466 (`1630_message_rules`). `1640`: #454 (`command_center`), #458 (`outreach_tracker`) and #462 (`problem_scan`, plus `1641`). #458's body says 1630 but its file is 1640. Main's newest is `1620`. Whoever merges second must renumber and fix the drizzle journal. Do not merge these in parallel.
2. **Stack order.** #464 is based on #462, #462 on #457, #461 on #453. Merging a base PR first retargets the others.
3. **Shared design files.** #454 copies `ds-look.css` and `look-scope.tsx` from #453 byte for byte. #460 is built on main and needs a rebase after #453.
4. **Source docs not reachable by the builders.** #458 and #459 say their spec files were not readable, so CSV columns, message wording and catalog changes are assumptions.

---

## #455 Fix gate-matrix ai_daily_cap test clock
- **Purpose:** Stops a time-of-day flaky test. Rows were parked 60 days before wall-clock, but the gate runs on a fixed clock, so the test flipped around 18:00 UTC.
- **Files touched:** 1 file, `crm/tests/integration/gate-matrix.test.ts` (+5 −2). Test only, no source.
- **Flag:** none.
- **CI:** green (4 checks pass).
- **Security notes:** auth, data and outbound: no change. Assertions unchanged, nothing skipped.
- **Question:** Merge this first so the other PRs go green? Yes (recommended) / No.

## #389 Sample remodeler demo (S1-02 to S1-06)
- **Purpose:** Fake-data demo tenants (`sample-remodeling`, `sample-remodeling-before`), banner, remodel quote follow-up view, reactivation preview, estimate page.
- **Files touched:** 37 files, +3457 −84. Mostly `crm/src/app/dashboard/demo/*`, `crm/src/server` seed code, e2e, integration and unit tests, spec `docs/saas/specs/demo/SPEC-DEMO.md`.
- **Flag:** none, no new migration or table. Demo screens are 404 for other clients (per PR body).
- **CI:** green. The body also says one integration test fails on main (forms-submit SPEC-5-03-A10, daily cap), not in this PR's checks.
- **Security notes:** auth: demo pages use tenant scoping, with a 404 for non-demo clients (not confirmed beyond the PR's description). Data: fake rows only. The A13 real-name check has not been run; it needs your private list. Outbound: seed CLIs refuse non-local databases, `NODE_ENV=production`, and any state where `PROVIDER_MODE` is not `stub` or a send flag is on. Messages show a "Not sent" badge.
- **Question:** After you run the A13 name grep locally, merge? Yes (recommended) / No.

## #453 Twenty look demo (clients board, client detail)
- **Purpose:** Restyles two screens in the Twenty CRM look using our own tokens. Look only.
- **Files touched:** 56 files, +1509 −337. `crm/src/styles/themes/ds-look.css`, `LookScope`, clients pages and components, `docs/design/*`, `THIRD-PARTY-NOTICES.md`, 14 e2e files.
- **Flag:** none. The look is scoped by `html[data-look='ds']` on the clients area only.
- **CI:** red on `ai_daily_cap` only.
- **Security notes:** auth, data, outbound: no change. Licensing: Twenty is AGPL. The PR says no Twenty source or assets were copied, the 18 docs screenshots were removed in a new commit, and an MIT notice was added. Those images remain in earlier commits of this branch's history, and the PR says a lawyer check is still advised before portal-wide rollout.
- **Question:** Keep this unmerged until you decide on portal-wide rollout and the lawyer check? Yes (recommended) / No.

## #454 Command Center (admin tasks, repeating tasks, key numbers, agent API)
- **Purpose:** Admin-only task board with repeating tasks, key numbers and a token-based agent API.
- **Files touched:** 71 files, +5798 −5. `/admin/command-center/*`, `/api/command-center/tasks*`, `/api/service/agency/command-center/tasks*`, `crm/src/server/command-center/*`, migration `1640_command_center.sql`, MCP tools.
- **Flag:** `COMMAND_CENTER_ENABLED`, off by default.
- **CI:** red on `ai_daily_cap` only.
- **Security notes:** auth: agent routes use `withAgentAuth` with one `kcc_` token per agent (sha256 stored, scope `tasks` only), issued and revoked by the owner admin. Service routes use the admin key. Not confirmed: that the admin pages check the flag and role on every action (I did not read each page). Data: additive migration with 4 tenant-RLS tables, no seed rows, an append-only event log. The PR lists open decisions (task link existence is not validated server-side). Retainers collected shows "No data". Outbound: none, 10 KB body cap on agent routes.
- **Question:** Merge after #455 with the flag off, and renumber the migration if another 1640 lands first? Yes (recommended) / No.

## #456 Preview: homepage as Kynetic Remodel
- **Purpose:** Rewrites the public kyneticai.com homepage around the new offer.
- **Files touched:** 8 files, +147 −105, all under `site/` (components, scripts, page, styles, two test files).
- **Flag:** none; static site. Draft only, not for production.
- **CI:** no checks reported on the head commit. The PR says `npm run build`, `npm test` (29/29) and the contrast test pass locally. Not confirmed in CI.
- **Security notes:** auth and data: none. Outbound: the headline CTA is a mailto to the existing public address, and the Cal link is secondary. Public copy claims ("free custom project", one remodeler per 60 miles) need your wording approval. A production deploy needs your yes.
- **Question:** Hold until the final wording and the CTA choice (mailto or form) are settled? Yes (recommended) / No.

## #457 Demo generator (Kynetic Remodel)
- **Purpose:** Builds branded prospect demos from a scan, with public share links, an admin page and a worker.
- **Files touched:** 64 files, +8865 −1. `crm/src/server/demo-generator/*`, `/admin/demo-generator`, `/demo/[shareKey]`, `/api/demo-worker/[action]`, `crm/scripts/demo-worker/`, migration `1630_demo_generator.sql`, sample files in `docs/demo-generator/sample/`.
- **Flags:** `DEMO_GENERATOR_ENABLED` and `DEMO_SHARE_LINKS_ENABLED`, both off.
- **CI:** red on `ai_daily_cap` only.
- **Security notes:** auth: admin pages use `notFound()` gating. The worker API takes a bearer token from the environment (`DEMO_WORKER_TOKEN`). Not confirmed: constant-time compare and behavior when the token is unset. Data exposure: the share link is unauthenticated by design (`/demo/<slug>-<token>`, noindex, 30-day expiry, revoke, view tracking). Anyone with the link sees the demo, so check what a demo includes. Demo clients live in separate platform tables, excluded from real reports and billing. Outbound: no send path. It does a plain HTTP brand pull (`fetch`) and runs Playwright and `claude -p` through `child_process` in the worker, which the PR says is not installed or started. The sample uses a placeholder current-site screenshot.
- **Question:** Merge flag-off after you review the share-link exposure and the worker token handling? Yes (recommended) / No.

## #458 Outreach tracker
- **Purpose:** A to-do list of hand touches per metro in the agency workspace. A person copies each message, does the touch and marks it done.
- **Files touched:** 24 files, +1637 −1. `/admin/prospecting/outreach` and `/import`, `crm/src/server/outreach/*`, migration `1640_outreach_tracker.sql` (4 tenant-RLS tables), flag registry, `docs/saas/OUTREACH-TRACKER.md`.
- **Flag:** `OUTREACH_TRACKER_ENABLED`, off. No sending path enabled; the import test guards against sending.
- **CI:** red on `ai_daily_cap` only.
- **Security notes:** auth: pages gated by flag with `notFound()`. Not confirmed: role check on the server actions. Data: stores owner contact data (names, phones) in tenant tables, which is real prospect PII once used, so keep the flag off until retention is decided. Outbound: none. The CSV import skips FL and OK and toll-free numbers. Not confirmed: whether it also blocks the AM-1 Roofing number (the PR body does not mention it).
- **Open item from the PR:** the tracker spec, owner CSV and message-wording branch were unreachable, so CSV columns and default wording are assumptions (`csv.ts`, `templates.ts`). The body says migration 1630 but the file is 1640.
- **Question:** Check the CSV columns and wording against the real files before any review? Yes (recommended) / No.

## #459 Align service catalog with new playbook
- **Purpose:** Catalog from nine to seven systems, Full SEO as an add-on, Managed AI Team labels, new draft proposal modes (30-day fix paid 50/50, founder 25% rev-share for the first 3).
- **Files touched:** 16 files, +323 −43. Pricing and proposal code under `crm/src/server`, `/admin/agency/pricing`, migration `1650_catalog_playbook_alignment.sql`, `docs/decisions.md`.
- **Flag:** none. All prices unchanged and still draft.
- **CI:** red on `ai_daily_cap` only. The full integration suite did not finish in the builder's session, so the migration is only partly tested.
- **Security notes:** auth: touches the admin pricing actions, with no new endpoint. Data: the migration deletes draft `ai_receptionist` and `estimate_reminders` catalog rows and renames a row only while it has its old seed name. This is the one data-changing step in the set, and it is safe only if no live client references those rows (not confirmed). Outbound: none. Contract wording is not included.
- **Question:** Check against `Strategy/nick-playbook-rebuild.md` and review the migration's deletes before merge? Yes (recommended) / No.

## #460 Managed AI Team client view
- **Purpose:** `/dashboard/ai-team` page with an AI employee roster, outcomes strip and optimization log, using fake data.
- **Files touched:** 8 files, +409. One page, three server files, two unit tests, flag registry and `FLAG-REGISTRY.md`.
- **Flag:** `MANAGED_AI_TEAM_VIEW_ENABLED`, off; off returns 404.
- **CI:** red on `ai_daily_cap` only.
- **Security notes:** auth: client dashboard route behind the flag. Data: hardcoded invented numbers, including a 25% rev-share figure, which would mislead a real client if the flag were turned on (no real-data wiring). Outbound: none, no schema change. The page was not browser-checked.
- **Question:** Keep as draft until #453 lands, then rebase and browser-check? Yes (recommended) / No.

## #461 Demo portal (modular prospect demos)
- **Purpose:** Static app in `demo-portal/` with 10 sample-data modules, `/d/<slug>`, `/site/<slug>` and `/builder`.
- **Files touched:** 39 files, +4800, all under `demo-portal/`. Base is #453's branch.
- **Flag:** none; static, no backend. It shows `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` on screen.
- **CI:** no checks on the head commit. The PR says `npm run check` (82 tests plus build) passed from a fresh clone. Not confirmed in CI. The preview URL on pages.dev was not reachable from the builder's container and is not confirmed.
- **Security notes:** auth: none, a public static preview. Data: two fake prospects; real prospects stay out of the public repo (`prospects-private/` is gitignored). The PR's own warning applies: do not put real prospect data in this repo while it is public. An uploaded photo only gets a tint in the browser and is not sent anywhere. Outbound: none.
- **Question:** Keep unmerged until #453 is decided? Yes (recommended) / No.

## #462 Problem scan (free passive scan)
- **Purpose:** Scans a business's public footprint, scores 14 problem types, and shows a problem card with a hand-off into the demo generator.
- **Files touched:** 53 files, +5336 −11. `crm/src/server/problem-scan/*`, `/admin/problem-scan`, demo-generator pre-fill, migrations `1640_problem_scan.sql` and `1641_problem_scan_worker.sql`, `.env.dev.example`.
- **Flag:** `PROBLEM_SCAN_ENABLED`, off.
- **CI:** red on `ai_daily_cap` only.
- **Security notes:** auth: admin pages gated with `notFound()`; new platform table is staff-only RLS with no tenant id and no hard deletes. Data: stores scan evidence about third-party businesses (public data). Outbound: the PR says `passive.ts` is the only file that calls `fetch`, GET only, private addresses refused, FL, OK and AM-1 Roofing refused before any read, and the Meta ads collector is a stub. This is outbound web reading, not messaging. The PageSpeed key is read from env only and skipped when absent. Not confirmed: whether the 1641 worker migration adds any scheduled job.
- **Question:** Merge after #457 with the flag off? Yes (recommended) / No.

## #464 Problem scan: free site checks
- **Purpose:** Adds PageSpeed field data, site health (HTTPS, headers, robots, sitemap), tech-stack fingerprints and optional whole-site Lighthouse.
- **Files touched:** 35 files, +2394 −24. `crm/src/server/problem-scan/*`, fixtures, tests, `crm/scripts/problem-scan-free-checks.ts`, `.dockerignore`, flag registry, docs and samples.
- **Flag:** `PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED`, off (cap of 10 pages, max 25). The whole feature also sits behind `PROBLEM_SCAN_ENABLED`.
- **CI:** green. The full integration suite was not run end to end by the builder.
- **Security notes:** auth: extends existing admin actions. Data: public data only. Outbound: GET reads through `passive.ts` plus one TLS handshake, no port scans. Unlighthouse runs through `execFile` (npx and Chrome), which is only allowed when its flag is on, so check it stays off on the VPS. The `PROBLEM_SCAN_SKIP_CERT` env option should never be set in production.
- **Open item from the PR:** the demo sample numbers differ (brief says 25/100 and 4.4 s, the Dec 24 sample says 48/100 and 5.5 s). Your Dec 25 note settled on 48/100 and 5.5 s; the detector test still uses the brief's numbers, so check that.
- **Question:** Merge after #462, with Unlighthouse left off? Yes (recommended) / No.

## #466 Message rules for Speed to Lead, quote follow-up, reviews, referrals
- **Purpose:** Draft templates, timing and stop rules (5 to 30 second delay, quiet hours 08:00 to 21:00 lead local time, opt-out and reply stops, line-type handling).
- **Files touched:** 34 files, +1583 −74. `crm/src/server/automations/message-rules.ts`, estimate-reminders, referral-requests and missed-call code, six integration tests, migration `1630_message_rules.sql`, `docs/message-rules/README.md`, phase-1 test docs.
- **Flag:** no new flag. Sending stays gated by `OUTBOUND_ENABLED` and `PROVIDER_MODE=stub`.
- **CI:** red on `ai_daily_cap` only.
- **Security notes:** auth: none new. Data: adds `contacts.phone_line_type`. Nothing fills it yet, so every caller is "unknown" and no missed-call text is planned until it does. Outbound: this edits live send paths (`sendEmailToContact`, `sendSms` in referral and estimate-reminder code). The PR says each still goes through the outbound gate (consent, quiet hours, kill switches), but this is the closest PR to real message sending. It changes defaults (quote steps, referral wait of 0) and reworded templates that counsel (KI-002) has not reviewed. Shop (AA Auto Body) quote steps are pinned by a test.
- **Open items from the PR:** VoIP lines are treated as textable (decide), review click counting and review follow-up sender are not built, all wording is draft.
- **Question:** Approve the draft wording and defaults now? No (recommended): wait for counsel review (KI-002) and the line-type source.

---

## What this packet does not cover
- I did not run any PR's code or tests; CI states come from GitHub's check runs and job logs.
- Line-level security review was not done. Items marked "not confirmed" need a human or a follow-up read.
- No live lookups, scraping, merges, reviews or comments were made. All GitHub access was read-only `gh api` GET calls.
