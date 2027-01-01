# Progress

## SA-08 Documents screen (2027-01-01)

Branch `t3/sa-08-documents`, PR #479 (draft, stacks on #473, merge after it), nothing deployed, `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` untouched, no migration, no new package, no server function, access rule, signing or storage setting changed. `/dashboard/help/documents` now has the Studio Admin file manager look: search by title, one folder per document kind with count and newest date, grid and list views, PDF icon, date added, Download, 24 files per page. Search, folder, view and page live in the address bar. Screenshots: `docs/saas/studio-admin-hq/shots/08-documents/`.

Checks: `verify:e2e` passed (1365 unit, 2120 integration with 2 skipped, 400 browser with 6 skipped); GitHub `check` and `e2e` passed on 04d1d96c. The first push failed `e2e` (a second heading containing "Documents" broke `m9-documents.spec.ts`, plus two mistakes in the new spec); fixed. `test:perf` does not pass on this machine: blocking time on the documents route was 229 to 303 ms against 197 to 315 ms on the #473 base in the same runs (budget 200). LCP, CLS, tap and JavaScript (312 KB, +1.6% on the Part 1 baseline) are inside budget, also with 1,000 documents.

## SA-02 Studio Admin frame (2027-01-01)

Branch `t3/sa-02-shell`, PR #473 (draft), nothing deployed, `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` untouched, no migration, no new package, no server function changed. New frame for admin, VA and client: grouped sidebar (espresso in both themes, cream logo chip, 3 px marker), search moved to the top bar, account menu in the header and sidebar foot. Staff get sidebar collapse and content width, saved in cookies read on the server; clients get neither. `crm/THIRD_PARTY_NOTICES.md` added. Screenshots: `docs/saas/studio-admin-hq/shots/02-shell/`.

## SA-01 theme guard, speed and accessibility (2026-12-31)

Branch `t3/sa-01-theme-guard`, PR #470, nothing deployed, `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` untouched, no migration, no new package. Raw Tailwind color classes 3 to 0; 16 hex values stay, each with a reason in `crm/tests/unit/theme-contract.allow.json`. New `bun run test:perf` (11 routes, phone profile) with a baseline from `main` at `328852b`. Speed: all 11 routes now meet P1 to P4. Blocking time on `/dashboard` 510 to 98 ms, pipeline 259 to 119, appointments 213 to 100, team settings 259 to 117; dashboard JavaScript 418 to 306 KB. Accessibility: 320 px screens no longer scroll sideways on the ones found, touch targets and 16 px fields on phones, one page heading, labelled main navigation, readable link color. Last run before merge: `verify:e2e` all pass (1355 unit, 2119 integration with 2 skipped, 377 browser with 6 skipped), `test:perf` pass, GitHub `check` and `e2e` pass.

## S4-A1 full SEO system (2026-12-23)

Branch `claude/s4-a1-seo`, migration 1560, nothing deployed, `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` untouched. New module key `seo` and flag `SEO_ENABLED` (both off). Per-client checklist (14 template items), tracked keywords, stub rank and directory checks, monthly report that stays a draft until an admin reviews it. Sends nothing; no AI step. Read-only `GET /api/service/seo` with MCP tool `get_seo_overview`; owner screen at Reputation, SEO. `full_seo` is now "existing" in the catalog readiness map. Spec: `docs/saas/specs/seo/SPEC-SEO-full-seo.md`.

## Phase 4 to 6 leftovers (2026-12-17)

#363 merged (Phase 5 tests: survey isolation and invitation gate, keyboard-only completion, reflow and target size; SPEC-5-04-A8, A11, 5-07-A3, A8, A12). #367 merged, migrations 1410 and 1411, nothing deployed, `PROVIDER_MODE` and `OUTBOUND_ENABLED` untouched: landing page image upload (5-05-A5), weekly public page audit behind `PUBLIC_AUDIT_ENABLED` off (5-07-A9, A10), admin check waivers (5-07-A11), landing page browser checks (5-05-A11), a fix so the hero button can link to the form on the same page, the complaint test (6-04-A7), Settings > Email sending with domains and the health card (6-01-A8, 6-06-A8), the client AI runs screens and the admin Recipe quality page. Not done: 6-07-A9 and 6-08-A11 need a real phone; the approved-draft send screen waits on Abdullah. Notes: phase-5 BUILD-NOTES, phase-6 BUILD-NOTES-LEFTOVERS, phase-4 BUILD-NOTES-T4-C2.

## T6-B part 2: email template list and block editor (2026-12-17)

Merged in #366, no migration, nothing deployed, `PROVIDER_MODE` and `OUTBOUND_ENABLED` untouched. Owners and admins get `/dashboard/email/templates` with three starter layouts, and a block editor where blocks can be added, moved and deleted by keyboard, image blocks need a description, button colors warn on low contrast, and the marketing footer stays. A script-free preview redraws at desktop or phone width, light or dark. Staff and VAs see it read only. SPEC-6-05-A10 is tested; the browser test scans the preview email on its own page because axe cannot run inside a script-free frame. Still open: template scopes and MCP tool, click retention job, image upload, a menu entry.

## T6-B part 1: email templates, tracked links and sequence email steps (2026-12-17)

Merged in #360, migration 1380, nothing deployed, `PROVIDER_MODE` and `OUTBOUND_ENABLED` untouched. Email templates are stored as typed blocks and rendered to HTML and plain text; links in sent mail go through signed `/l/` redirects that record clicks. Sequence email steps run from the worker and the send endpoint, and every step goes through the consent and send gate with unsubscribe honored; an unsubscribe or a consent revoke cancels the contact's running sequences. Fixed a bug where any duplicate-key error made a step report "sent". Also fixed the flaky broadcast screens browser test (it now waits for streamed content). Screens and SPEC-6-05-A10 are part 2. Open questions in `docs/saas/specs/phase-6/BUILD-NOTES-T6-B.md`.

## T2-E part 2: calendar, manage link, booking settings and review link screens (2026-12-17)

Same branch, no migration, nothing deployed, `PROVIDER_MODE` and `OUTBOUND_ENABLED` untouched. Staff can drag appointments on the calendar with an overlap check, Undo and a stale-version reload; phones get the day view and agenda; view-as is read only (SPEC-2-04 A2, A4, A6, A7). Customers can reschedule or cancel from their `/b/<token>` link (SPEC-2-03 A6, A7). Owners get Settings > Booking (SPEC-2-01-A8) and a Google review link card on Reviews (SPEC-2-08 A1, A3); saving the link no longer disconnects a connected Google feed. Phase 2 now has only the Google calendar ids pending (KI-051). Details: `docs/saas/specs/phase-2/BUILD-NOTES.md`.

## T2-E part 1: review gaps and Google review feed backend (2026-12-17)

Branch `claude/project-thread-r8h0zv`, migration 1330, nothing deployed, `PROVIDER_MODE` and `OUTBOUND_ENABLED` untouched. A calendar move with an old version is refused (SPEC-2-04-A5). Review requests with no link wait and tell staff once; quiet hours re-queue them; a static test keeps review sends on the outbound gate (SPEC-2-07 A6, A8, A11). Google reviews can be read into `review_items` and shown unfiltered on the Reviews page, behind a fake provider only; the adapter waits on OQ-4 and `GBP_FEED_ENABLED` is off (SPEC-2-08 A2 to A6). Screens are part 2. Details: `docs/saas/specs/phase-2/BUILD-NOTES.md`.

## T3-F: Kynetic billing start, grace job, money replay route (2026-12-17)

Branch `claude/t3-f`, migration 1301, nothing deployed, `PROVIDER_MODE` and `OUTBOUND_ENABLED` untouched, no Stripe key set. Admin-session billing routes (draft plan, start, client state, decide a proposed suspension), a Stripe test-mode start saga that resumes after a failure and refuses live keys (stub provider under `PROVIDER_MODE=stub`), `runBillingDaily` (past_due to grace to suspension_proposed, never suspended without an admin decision), service routes and MCP tools `create_billing_plan_draft` and `replay_money_webhook`. Every SPEC-3-01 and SPEC-3-02 test title now names its id. Still open: `billing.daily` queue and worker registration (OQ-T3A-1), go-live installments, billing events, admin screen, Abdullah's manual A10 run. Details: `docs/saas/specs/phase-3/BUILD-NOTES.md`.

## T4-B2 Composio follow-ups (2026-12-17)

The Composio connect callback (`/api/tools/connections/callback`) is built and off behind `COMPOSIO_CALLBACK_ENABLED`; its secret name `COMPOSIO_CALLBACK_SECRET` is in `env.ts` and the value is Abdullah's to set. An hourly `tools.health` job (migration 1320) flips broken connections to needs reconnect and tells the client. Client Settings has a Connected tools tab. SPEC-COMP-A11 to A13 tested. Stub provider only; nothing deployed.

## T2-D Phase 2 backend gaps: calendar busy time and booking analytics (2026-12-17)

Branch `claude/project-thread-0o9w2d`, migration 1310, nothing deployed, `PROVIDER_MODE` and `OUTBOUND_ENABLED` untouched. SPEC-2-05 busy time: staff Google busy time is copied into `external_busy_blocks` and blocks portal and booking page slots, never becoming an appointment; a revoked sign-in sets `needs_reauth` and notifies staff once. Only an in-memory fake provider exists; the Google adapter waits on OQ-3 and the new flag `GOOGLE_CALENDAR_SYNC_ENABLED` is off. SPEC-2-09: grouped booking report (source, week, service, resource) in the tenant timezone, first contact by outbound message or call, small groups flagged, `GET /api/service/reports/booking` and MCP tool `get_booking_report`. Tests cover SPEC-2-05 A3, A5, A8, A9, I5; SPEC-2-09 A1 to A7; SPEC-2-01-A9; SPEC-2-11 A5 and A8. Details: `docs/saas/specs/phase-2/BUILD-NOTES.md`.

## T0-T: spec trace covers every phase (2026-12-17)

`crm/scripts/spec-trace.ts` now checks Phases 1 to 7 as well as Phase 0. Each phase has a pending list, `docs/saas/specs/phase-<n>/TRACE-PENDING.txt`, one section per spec, one line per untested id with its owner thread. CI fails when an id has no test and is not listed, and when a listed id gains a test. It reads Playwright `*.spec.ts` titles, the `A<k>` shorthand in a title, and bare `| A1 |` spec rows; skipped tests don't count. Back-filled ids into 44 existing Phase 4 test titles (SPEC-4-S1-01 to 04, 4-08, 4-10). Took ids off 9 titles that did not check what their acceptance line says (SPEC-6-02-A10 to A13, 2-09-A1, 2-09-A2, 2-08-A2, 5-03-A1, 5-03-A2); those ids are pending again. Pending on 2026-12-17: Phase 1: 0, 2: 34, 3: 48, 4: 26, 5: 43, 6: 37, 7: 49.

## T1-G Phase 1 leftovers (2026-12-17)

Closed the untested Phase 1 ids: quiet hours by state (1-09-A2), the shared text and call cap (1-11-A2, calls now count text spend too), A2P client wording (1-03-A6), inbound isolation and per-client Twilio signatures (1-04-A2, A5, off behind `TWILIO_SUBACCOUNTS_ENABLED`), delivery order (1-05-A2), recording disclosure, per-client recording retention and delete on request (1-10 A2, A3, A6, A7) with a Call recording settings page, and run ids on messages and calls (O-1 A11, A12). Migration 1300. Stub mode only; nothing deployed. Notes: `docs/saas/specs/phase-1/BUILD-NOTES-T1-G.md`.

## T4-D remodeler recipe SOPs (2026-12-17)

Branch `claude/t4-d`, docs and one unit test only. `docs/saas/recipes/` holds the SOPs for S1, S3, S4, S5, S12 and S20 as ICM stage folders (setup, trigger, gate, act, record, plus test cases), with shared guardrails and a portal contract read from `main`. S1, S3, S4, S5 and S20 describe portal code that already exists; S12 is an n8n SOP that sends nothing until a send module is specified. `crm/tests/unit/recipe-sops.test.ts` is the SOP walk test. No n8n, Retell, ElevenLabs or production change. Open questions (S12 send module, commercial bid follow-up stage, S5 recipe key mismatch) are in `docs/saas/recipes/CONTEXT.md`.

## Coordinator plan and docs truth pass (2026-12-17)

A single coordinator now owns the portal build (Abdullah, 2026-12-16). Added `docs/saas/COORDINATOR-PLAN.md` (audit of 2026-12-17 02:45 UTC, per-phase percent done, the remaining threads and their order). Corrected every status line in `docs/saas/BUILD-EXECUTION.md` against main `d88a10a`: T0-A to T0-D, S1 to S7, T1-A to T1-F, T2-A, T2-C, T3-A, T3-B, T4-A to T4-C, T5-A and T6-A were stale. Rewrote `docs/STATUS.md`, which still said planning only. New rule: every new migration takes a number from 1300 upward. Docs only; nothing deployed.

## T5-A forms backend, consent capture, submissions (2026-12-16)

Hosted lead forms now store one consent record per ticked wording: exact wording text from the pinned version, server time, IP, page URL and form version. Migrations 1220 to 1223, `crm/src/server/forms/`, `POST /api/public/forms/:formId/submit` (off behind `FORMS_PUBLIC_ENABLED`), and `ingestLead` shared with the signed webhook. Uploads, evidence export and screens are next. Details and deviations: `docs/saas/specs/phase-5/BUILD-NOTES.md`.

> **Canonical plan (2026-11-08, precedence restated 2026-11-08 PST; portal line 2026-11-09 PST):** the business roadmap, progress baseline and scorecard live in Twenty: roadmap note `7bfdcb7e`, baseline v1 note `603fe300`, scorecard note `5c44b12e`. GitHub owns technical tracking only (code, PRs, CI, deploy evidence: `docs/audit/2026-11-08-code-evidence.md`). The operating summary, offer, pricing precedence, and the docs-reconciliation journal are in `docs/STATUS.md`. `docs/codex/COMPLETION-PLAN.md` is historical evidence, not a competing roadmap. Do not keep a second editable acceptance list in this repo.

## T6-C: PWA and mobile field mode (2026-12-16)

Branch `claude/t6-c`, migration 1260 (not applied anywhere). SPEC-6-07: manifest, service worker with a kill switch, icons, device cache of today's visits and recent conversations (24 h, minimised, purged on sign-out), install and offline banners. SPEC-6-08: `/field` day list and visit screens (notes, photos, sign-off), upload queue with a device-made id per item, idempotent routes, metadata stripped from photos, voice draft path behind a stub. Flags `PWA_ENABLED`, `FIELD_MODE_ENABLED`, `FIELD_VOICE_ENABLED` and module `field_mode` are all off. Real-phone tests, the transcription provider and the record button are not done; deviations in `docs/saas/specs/phase-6/BUILD-NOTES-T6-C.md`. No server touched, nothing deployed.
## T4-C part 1: human checkpoints (2026-12-16)

Branch `claude/t4-c`, migration 1194, nothing deployed, `PROVIDER_MODE` and `OUTBOUND_ENABLED` untouched. `approvals` table with kinds money, legal, licensed, first_message and other. Money, legal and licensed need the owner to decide; there is no `approvals:decide` service scope, so a connection or agent can request and read but never decide. A pending approval expires after 72 hours (job `approvals.expire`, every 15 minutes) and expiry means no action. An approval authorizes content only; any send that follows still goes through the outbound gate. Routes: `GET /api/approvals`, `POST /api/approvals/{id}/decision`, `GET` and `POST /api/service/approvals`, `GET /api/service/approvals/{id}`. MCP tools `list_approvals` and `get_approval` (read only). Tests: `tests/integration/approvals.test.ts`. Still to come in T4-C: eval gate, agent runtime, MCP parity tools for recipe settings, emit points, hook replay and failure alert, owner settings screen. Q6 (`N8N_HOOK_ENABLED`) stays open.

## T4-A: gated send, hook v2, recipe settings, run log-back (2026-12-16)

Branch `claude/t4-a`, migrations 1190 to 1193, nothing deployed, `PROVIDER_MODE` and `OUTBOUND_ENABLED` untouched. `POST /api/service/messages/send` (scope `messages:send`, client tokens only, idempotent, `dryRun`, returns allow or deny with the gate reason and `GATE_RULES_VERSION`) goes through `sendSms` and `sendEmailToContact`, so the gate decides; texts are sent with initiator `ai`, so a tenant's AI-text settings apply. The `n8n` push now signs `timestamp.body` (`x-kynetic-signature: sha256=...`), keeps the old body-only signature in `x-kynetic-signature-v1` for one release, adds run and correlation headers, writes `event_hook_deliveries` rows (ids only; payloads with phone, email, body or name are skipped) and skips suspended tenants. `GET` and `PUT /api/service/recipes/{key}/settings` read and write versioned settings from `automations.config`; recipes start off, bad stored config turns the recipe off, and `reactivation` stays off until counsel clears it (`COUNSEL_CLEARED`). `POST /api/service/runs` and `/runs/{runId}/report` (scope `runs:write`) record n8n executions as redacted, append-only run steps; the reaper marks a silent n8n run `failed: no_report`. Tests: `service-send`, `recipe-settings`, `run-log-back`, `n8n-hook`, `n8n-cannot-bypass-gate`, plus unit tests. Open: `N8N_HOOK_ENABLED` (Q6) not added, so a tenant with a webhook URL and secret keeps receiving events as before.

## T0-C cloud part: smoke harness, KI-006 status, staging runbook (2026-12-16)

Same branch `claude/t0-c`. P0-10: `crm/scripts/smoke/` (Twilio, voice, Resend, Cal.com), read-only by default, refuse in CI and without `SMOKE_YES`, covered by `tests/unit/smoke-harness.test.ts`, never run. P0-06: per-bullet KI-006 status written from the repo; the MCP key lock and the live checks are Abdullah's. P0-09/P0-13: `docs/runbooks/staging.md` (staging on Oracle from the preview stack on synthetic data, flow run, drill table, uptime check), all unverified until Abdullah runs it. No server touched.

## Authenticator restored for staff (2026-12-16)

T0-C on `claude/t0-c` (P0-07). Removed the `STAFF_EMAIL_LOGIN` bypass: staff sign in with Google plus an authenticator only, and emailed codes are refused for staff. KI-033 resolved in code, takes effect at the next deploy. Decision D-028. No server touched.

## Phase 0 guards, spec trace, flag registry, gate matrix (2026-12-16)

T0-A on `claude/t0-a`. Added `crm/tests/guards/` (gate bypass, unregistered queue, flag default, PII in payload, secret scan, missing RLS, isolation-coverage function, each with a planted fixture that must fail), `crm/scripts/spec-trace.ts` with `docs/saas/TRACE-PENDING.txt` (wired into `verify.sh`), `crm/scripts/flag-registry.ts` generating `docs/saas/FLAG-REGISTRY.md`, and `crm/tests/integration/gate-matrix.test.ts` (one test per refusal reason plus the order). No production code or schema changed. The isolation-coverage guard runs against main in T0-B (P0-05).
## Shop: Away mode removed, Connections under Settings (2026-11-30)

On `release/aa-sidebar-pricing-followups` (PR #280, not merged, not deployed). Away mode is gone from the shop sidebar, `/dashboard/shop/away`, the send-summary action, and the `shop_away` deny in `checkOutbound`. No migration. An existing `presence_items` row titled `Away mode (shop setting)` is left in place and still hidden from Get found. Connections is no longer its own sidebar item. It is a tab on the shop Settings area (`/dashboard/settings/connections`). `/dashboard/shop/connections` redirects there. Flags were not changed. Nothing was deployed.

## Shop follow-up cadence and gated sends (2026-11-30)

Approved deploys of `5149df9` (view-as) and then `59192c74` (migrations 1098 and 1099) were not run. This environment has no SSH key, no `PORTAL_DEPLOY_HOST` / `PORTAL_DEPLOY_USER` / `PORTAL_DEPLOY_SSH_KEY`, and the host name `kynetic-vps` does not resolve. Nothing was deployed and no database dump was taken. Live `/api/health` at the start of the session was still `02a14ceae228d25b273ae40e83769799d074038b`.

Branch `cursor/shop-followup-sends-ab50` (not merged): shop quote follow-up is 1 hour, then day 1, 3, 7 and 14, counted from enrollment. Shop status texts, bring-back email, review asks and the away summary go through `sendSms` / `sendEmailToContact` / `checkOutbound`. Away mode is an extra deny on that gate. `PROVIDER_MODE`, `OUTBOUND_ENABLED` and `REVIEW_REQUESTS_ENABLED` were not changed. Audatex intake PR #277 stays unmerged.

## MCP web transport (2026-11-24)

On `claude/mcp-http-transport`. `mcp/http.ts` and `mcp/http-handler.ts` serve the MCP tools over HTTP (JSON responses, bearer access token separate from the admin key, optional path token, body limit, `/health`). Deploy files and runbook: `mcp/deploy/`, `docs/runbooks/mcp-hosting.md`. 7 unit tests. Not deployed, nothing on the server changed. Claude on the web needs the path-token flag or OAuth (not built). Live check 2026-11-24: portal still on 356487bc, migration 1096 and `SERVICE_API_OWNER_EMAIL` pending.

## MCP server and a tool for every service route (2026-11-23)

PRs #239 to #244 are merged: the MCP server (`mcp/server.ts`, `mcp/stdio.ts`, stdio, no SDK) and tools for contacts, tasks, companies, deals, stages, appointments, calls, conversations, documents, reports and notifications. PRs #245 to #253 are open and stacked, and add the rest: small routes (export, search, referrals, presence), settings, support, the admin-key credential path, agency sales, finance and outreach, and the platform routes. With #253 every `/api/service` route has a tool except `POST /api/service/call-results` and `POST /api/service/contact-decisions`, which `ROUTES_WITHOUT_TOOLS` keeps on purpose. Decision 11-21 (full access as the owner) is in the safety test: no tool name or input key may match PROVIDER_MODE or OUTBOUND_ENABLED. Tools have an `auth` kind: `client` (that client's token, or the admin key when none is registered), `agency` (admin key, `client` names the agency workspace) and `platform` (admin key, no client). The key is read from `KYNETIC_MCP_ADMIN_KEY`. One small portal fix rides in #253: the staff support reply route now accepts `{ "body": "..." }` (it only read a bare string before). Not done: hosting, DNS and Caddy for the server (B2), and a deploy of the portal build; both need a yes. Nothing was deployed and nothing live was touched.

## Website: new Privacy and Terms, booking link, Remodelers hidden (2026-11-20)

Privacy Policy and Terms of Service replaced word for word with Abdullah's files (effective 2026-11-20; PR #207). All booking links and the overlay now use the Cal event type `kynetic-ai-audit-call` (PR #208); both event types return slots, `kynetic-ai-discovery-call` still exists unused. `/remodelers` is no longer built (`INCLUDE_NICHES=1` builds it; PR #180) and unknown URLs get a real 404 page (PR #181). All deployed to www.kyneticai.com from main's build on 2026-11-20. The Terms now publish price ranges ($2,000 to $10,000 setup, $500 to $3,000 monthly) and counsel has still not reviewed them (KI-002).


## Website: new home live on www.kyneticai.com (2026-11-14)

PR #177 merged (merge commit 50fe8c70). Production deploy of `site/dist` to Cloudflare Pages `kyneticai-preview` (branch main), replacing deployment 2472501f (rollback: promote 2472501f, or the older e0eacd86). Home is six short sections (hero, why now, what changes, services map, how it works, final call); FAQ and the free AI Score were tried and removed. Motion rebuilt without libraries (`site/src/scripts/home-motion.ts`), fonts self-hosted, application overlay loads on idle, nav collapse fixed with hysteresis. Home weight about 878 KB to 180 KB. Privacy, Terms and Confirmation rebuilt clean (same legal text); Framer scripts, styles, assets and unused packages deleted. Left: Remodelers still a nine-section draft (noindex, linked from footer), `/roi-calculator` undecided, Terms names Cal slug `kynetic-ai-audit-call` while the button uses `kynetic-ai-discovery-call` (counsel, KI-002). Back end parked as KI-042.


## Phase 2: staff-only archive viewer (2026-11-13)

Branch `claude/project-thread-hhtbv6`, migration `1090_staff_archive`. Four read-only tables (`archive_notes`, `archive_tasks`, `archive_attachments`, `archive_records`) with no tenant id and forced row-level security: only an admin or VA session with no client context can read. A repeatable import (`bun run db:import:archive <docs/roadmap>`, uses `DATABASE_URL_SEED`) loaded the 120 notes, 63 tasks, 5 attachment rows and 5 exported Twenty records in tests, and a second run left the same counts. Admin pages `/admin/archive/notes`, `tasks`, `attachments`, `records` have search and filters. Attachment downloads redirect to a 5 minute signed link. Tests: integration (import, search, download expiry, client and anonymous access), browser (pages, a11y scan, 390 px). Not deployed: the migration and the import still need Abdullah's yes on the server.

## Phase 4 part 2: accessibility, security, load (2026-11-13)

Branch `claude/project-thread-2yekry`, steps P4-S1 to P4-S3 in `docs/phases/phase-4.md`. Nothing deployed and nothing live was touched. No migration.
- P4-S1 (P4-1): new browser spec `phase-4-a11y-all-routes` scans every client, admin, sign-in and staff page in light and dark, desktop and 390 px (WCAG 2.2 A/AA plus sideways scroll). Four findings fixed: Messages table scroll area not keyboard reachable, Notifications tabs overflowing on a phone, admin Imports panel overflowing on a phone, and the branding preview link failing contrast in dark.
- P4-S2 (P4-2): security review in `docs/security-review-phase-4.md`. Fixed: spoofable client IP (first `X-Forwarded-For` entry), one global rate bucket for Twilio and voice webhooks that unsigned traffic could exhaust, service tokens still working for suspended or offboarded clients, and an unbounded lead-webhook body read. Recorded with reasons: KI-033 staff email-code login (decision needed), Caddy settings not checked live, lead intake for suspended clients, no rate limit on service routes, dev lead hook, code-send timing.
- P4-S3 (P4-3): `docs/load-test-phase-4.md`. Contact search p95 at 100 concurrent fell from about 740 ms to 371 to 417 ms (five runs, no CI override) by counting and fetching in one scan. The default list is 501 to 552 ms, recorded as KI-040. Run on a shared 4-vCPU container, not a quiet machine, so a rerun on the server is still open.
- Steps P4-S4 to P4-S7 were done in part 1 (PR #170). P4-S8 (deploy, alert destinations, restore drill, test alert) waits for Abdullah's yes.

## Phase 1: clean, switch and core CRM (2026-11-13)

Branch `claude/project-thread-bq8q2c`, steps P1-S1 to P1-S8 in `docs/phases/phase-1.md`. Nothing deployed and nothing live was touched. No migration.
- Live probe (2026-11-13 01:15 UTC): `/api/health` 200, `/admin` 401, `/dashboard` 307 to `/sign-in`. STATUS, KI-013 and KI-017 corrected.
- `knip`: removed 33 unused files and 11 unused dependencies. Kept `scripts/emergency-reset-staff-totp.ts`, `src/server/worker.ts`, `src/features/custom-fields/custom-fields-section.tsx` (now used) and `src/server/leads/verify-dev-gates-cli.ts` (the retired DEV compose file still names it; it goes with the DEV archive in P1-S9).
- Custom field values (F-12): inputs on the contact panel, the company form and the deal panel; read-only values on the contact and deal pages. Company and deal custom values were stored unchecked before; they now go through the same type and option check as contacts. A save from a tenant with no definitions leaves stored values alone.
- Custom fields for every client: the CRM Full gate is gone from the service, the settings page, the nav item and the pages (P1-4).
- Client import (F-95): owners get `/dashboard/import` and `/api/my-imports`. New permission `import.self` (owner only, contacts only). It reuses the staff import service, dry run, consent rules, undo and audit. The tenant comes from the signed-in membership, never from the request.
- Tests added: custom-field-values, client-import, client-import-tenant-guard (integration); custom-field-inputs, import-mapping (unit); custom-field-values, client-import, phase-1-a11y (browser, desktop and 390 px).
- Not done in this phase run (need Abdullah): P1-S9 (stale PRs #113, #134, #136, #145, #151, #155, archive DEV scripts and `docs/codex/`, deploy) and P1-S10 (remaining Twenty export, contact form to the portal).

## Client growth pages (2026-11-11)

Lane A A1 on branch `lane-a/a1-reviews-referrals-usage`: Reviews, Referrals and Usage pages with migration `1020_client_growth_reviews_referrals`. Review requests queue only and referral rewards are tracked only; the usage page hides dollar cost. Not deployed. See KI-030 to KI-032.

## Agency sales tools (2026-11-10)

Batch 4, merged as PR #150 (`main` `df8b61a651622c5bf0b3d1c1f8a86cb095c66b52`) and deployed to portal.kyneticai.com with migration `1017_agency_sales_tools`. The agency dialer can schedule a callback. Campaign steps are marked done, skipped, or rescheduled by an admin, and those steps do not send anything. Proposal PDFs download without a price. Contracts, expenses, referrals, and case studies are manual records. Admin document delete and replace are soft. `.xlsx` import reads stored cell values. Retell is parked on the Alex settings page. `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` unchanged.

## Portal line (2026-11-09 PST)

One portal line on `main`. The separate DEV environment is retired until after go-live. Production at portal.kyneticai.com is still release `350bf673`; this change does not deploy. Details: `docs/STATUS.md` and the 2026-11-09 decision note in `docs/decisions.md`.

This file is the dated log. On a mismatch with Twenty, flag both values. The GitHub docs pass did not read Twenty and did not change the frozen scorecard weights. The parallel Twenty cleanup is the parent-reported verification in `docs/STATUS.md`.

## Historical marker (2026-11-08 PST)

The headings below through Blockers record older operating orders: Plan 1 at the D-017 price, the five-client gate, Retell as the platform, an open bake-off, auth-last, and n8n-deferred. They are kept. The five-step order in `docs/STATUS.md` supersedes them. Do not execute those sections as the current plan.

## Portal implementation order (2026-11-01, historical)

N8n automations were deferred by Abdullah on this date. The instruction then was to continue portal features with synthetic fixtures and to leave login/auth work last. M16 agency workspace, source tracking, pipeline UI, human dialer/never-dial checks and campaigns were locally verified. M17-01 proposal drafts were also locally verified. The "next" line then was wave 38 won-deal onboarding and price-plan data. That sequencing is not current: portal access protection is part of step 2, and Alex-on-n8n is part of step 3. Activation of a workflow still needs a yes. Live systems were unchanged by that session.

## Audit 2026-11-08 (code and deployment evidence)

Evidence ledger: `docs/audit/2026-11-08-code-evidence.md` (levels: documented, branch, merged, tested, deployed, verified). Twenty remains the business source of truth; this repo holds technical evidence only. Corrections to the lines below:
- "Codex steps 3-6 not done" is true of main only. Branch `dev/codex-setup` (99 commits ahead, unmerged, no PR, no CI run) records steps 3-5 and agency steps 7-12 as done on DEV, plus its own `docs/codex/COMPLETION-PLAN.md` (a technical evidence index, not the business plan). Those are self-reported and not verified here.
- Live portal still returns 200 on `/admin` (checked 2026-11-08); main's sign-in work is merged and CI-green but not deployed.
- Closed as duplicate or superseded (branches kept): #36 (duplicate of #134), #34, #37, #38 (contained in #136), #39 (palette decision). Kept open: #136 (only PR path for the Astro site; live www was built from `feat/positioning-remodelers`, not main), #113 (see KI entry), #134.
- Flag, as written on 2026-11-08: pricing in D-017 conflicts with the live site's pricing (the site branch refers to a D-023 that does not exist in `docs/decisions.md`); the unified-CRM decision of 2026-11-08 is not implemented (module gate and plan fields still model Lite/Full). 2026-11-08 PST reading: do not choose again between D-017 and D-023. Twenty D-023 (2026-10-24) is the pricing authority. The Nov 5 guarantee is separate. Lite/Full stays an internal code flag. See `docs/STATUS.md`.

## Status check 2026-11-08 (read-only review; superseded the October blocker list, and is itself a dated snapshot)

Checked directly: GitHub, repo code (typecheck clean, 468/468 unit tests on main `49019b93`), live HTTP, n8n workflow list, Twenty.
- Not launch-ready. Twenty has 0 opportunities; no Alex workflow is active in n8n (all Retell, 11Labs and DEV Alex workflows are inactive); only the website contact form workflow `WxIh0Hw4lQodY1Xa` is active and it has not been tested.
- Portal access, as written that day: live portal treated as open (KI-013); main's sign-in restore (2026-11-05) treated as not deployed. 2026-11-08 PST reading: the ledger labels HTTP 200 on `/admin` as inference. This docs pass did not probe production and does not confirm a deploy or an exposed admin page.
- Codex build steps 0 to 2 done (dev setup, foundation, Alex on ElevenLabs DEV). Steps 3 to 6 not done: lead-to-booking chain, texts and alerts, onboarding, go-live. "Done" in BUILD_PLAN means built and locally verified, not working end to end.
- A DEV Twilio voice number was bought and assigned to a DEV ElevenLabs agent (2026-11-04); dev portal runs at dev.kyneticai.com on an older revision.
- Website: www.kyneticai.com serves the positioning build (from `feat/positioning-remodelers`, not on main); /remodelers still has red TODO boxes (guarantee wording, video, add-ons, testimonials).
- Twilio A2P campaign CJUDEQY was recorded as verified 2026-10-28; text wording and SMS tool not restored yet (D-025 item 4). That record is not permission for cold SMS, and this pass did not re-check Twilio.
- Open PRs: #136 (brand revamp, likely stale vs. the live site), #134 (lead pipeline, supersedes #36), #113 (M1-08, stacked on a closed base), #34/#37/#38/#39 (old site stack), #36. Abdullah decides closures.
- Full report: project file handoff/launch-readiness-2026-11-08.md. Twenty tasks were refreshed the same day (1.3 and 3.10 marked done; four launch-blocker tasks added).

## Historical plan (superseded 2026-11-08 PST)
Plan 1 only: the outbound speed-to-lead agent at the D-017 price (first 3 clients $4,675, clients 4 and up $8,500, three Stripe invoices at 50/25/25). Gate of 5 paying clients before Plan 2 (D-013). Task titles in Twenty carried [P1]/[P2]; Emily inbound and all upsell systems were [P2]. Do not quote this price. Twenty D-023 (2026-10-24) is the later pricing authority. The five-client gate is not the operating order.

## Historical phase (superseded 2026-11-08 PST)
Phase 3, outbound speed-to-lead build only (D-010). Lane B, the build lane. This section's "Retell is the platform" line is historical. D-025 moved Alex to ElevenLabs. Vapi stays parked (D-018). Files in `retell/builds/outbound-speed-to-lead/` are the parked spec. The CRM portal is technical work in this repo and is not a second business roadmap.

## Done
- 2026-11-03: replaced the 13 pitch-client workspaces on the live portal (portal.kyneticai.com) with the agreed set from PR #127 (5 Houston-area roofers, 3 pool builders, 2 window/door, 3 remodelers). The wrong 10 roofers and the 3 earlier remodeler rows were removed with `db:remove:tenants` (PRs #130, #132); the 4 `audit_log` rows for them were kept on purpose. Live is on `350bf67`. Backups in `/var/backups` (`portal-new-pre-replace2-20261103T060432Z.dump` is the pre-swap one). No calls, leads, reviews or revenue were loaded.
- PR #2 merged: Emily handoff, tools/retell.py, KYNETIC_CONTEXT.md.
- PRs #3-#7 merged: docs memory files, Retell permission rule, repo cleanup (two rounds), build-log docs step.
- PR #11 merged: outbound speed-to-lead prep (prompt, config, specs, Kynetic Roofing demo).
- 1.1 Cal.com key rotated and confirmed on Emily's two Cal tools (event type 7025524). See docs/known-issues.md KI-001.
- 1.2 Emily's voice kept as 11labs-Cimo. See docs/decisions.md D-008.
- Decisions D-009 through D-018 are in docs/decisions.md. D-017 is the signed-off price. D-018 parks Vapi and records the two Retell workspaces.
- Twenty fields for the outbound lead flow added (14 on endCustomer, 3 on customerInteraction). Cal.com Roof Inspection event type 7404470 created.
- n8n workflow "Outbound Speed to Lead" (`m2YJwZ1l8DTzyEkw`) built. Read-only check on 2026-10-17: it is active and has 38 nodes (3 sticky notes and 2 disabled draft-SMS nodes included). See KI-009.
- 2026-10-15 end-to-end smoke test of "Outbound Speed to Lead" (found in Twenty on 2026-10-17): one test lead (Abdullah) submitted the form at 19:36 UTC, the Alex call was placed (`secondsToFirstRing` 13.8), the lead ended `BOOKED`, and the call was logged as a `SPEED_TO_LEAD` interaction. It is the only lead on record.
- PR #14 merged: documented the move to self-hosted Twenty at https://crm.kyneticai.com.
- PR #15 merged: client portal at https://portal.kyneticai.com (code in `portal/`, deployed on the OVH VPS). DNS A record was not set at the time (set since, see KI-006); no real client data until the must-fixes are done. See the Portal section of KYNETIC_CONTEXT.md and KI-006 to KI-008.
- PR #16 merged: Claude sessions commit as `abdullah-kynetic` (`.claude/settings.json`, CLAUDE.md).
- CRM portal M10-01 local security gate completed 2026-10-29 with no open high findings. Evidence and medium production-verification items are in `docs/security-review-M10-01.md`; this does not claim production sign-off.

## In progress (historical)
- 3.5 outbound build. Prep is in the repo. On 2026-10-17 a read-only check found `m2YJwZ1l8DTzyEkw` active with the Alex agent ID (`agent_71e3cfc8384aa38a910a506b53`) set in Call Settings and Retry Call Settings and the "Retell API (outbound)" credential attached. Go-live approved by Abdullah on 2026-10-18 (KI-009). Alex prompt v1.2.3 is on branch `claude/alex-demo-live-test`, not merged or published. Blocked on Abdullah; see Blockers.
- Voice provider bake-off (Retell vs Bland vs ElevenLabs) for Alex. **Testing, no decision: Retell stays (D-018) unless a challenger clearly wins on the shared scorecard.** Control is Retell Alex Lab. ElevenLabs is furthest along; Bland has a test track and no results yet. Both live on unmerged branches (`claude/provider-test-elevenlabs`, `claude/provider-test-bland`), not on main. Current state, agent IDs and rules: the "Voice provider bake-off" section of KYNETIC_CONTEXT.md; running log: `providers/elevenlabs/RESULTS.md` on the branch and the Twenty note "VOICE PROVIDER BAKE-OFF". Twenty has no task for it yet.

- Lead engine (Lane A, tasks 2.1/2.2/2.4/2.5): Run B, the Apify DFW pilot, a Treg test and a Firecrawl-only script are done and audited; nothing is built in Modal/n8n. Full state, results and a start prompt for a new session: `docs/lead-engine-handoff.md` (branch `claude/modest-thompson-h9atoy`; Twenty note "LEAD ENGINE: Run B + pilots handoff (Oct 19-20, 2026)"). Next: add a geography filter and AI-receptionist detector to `tools/lead_enrich.py`, run the remaining ~17 roofers, scale the Treg test. Dialing is planned for Tue Oct 20 and needs about 3,000 owner-gated numbers; the lead pool is not there yet (7.1 launch gate).

## Paused (historical; D-010, Oct 6, 2026 — inbound is near-done, left alone until a client demo needs it)
- 3.1 Repoint Emily's 4 tool webhooks and post-call webhook, greeting says Emily. Approved, URL only.
- 3.2 Swap Emily's 13 Notion nodes for Twenty nodes. Needs approval of the node-by-node plan.
- 3.3 Publish the Retell agent (Emily build copy). Was blocked on voice; no longer blocked, but not current work.
- 3.4 Test 3 call paths. Blocked on 3.3 and 1.3.

## Next (historical; not the active focus)
- 3.5 Finish the outbound agent. Decisions 2 and 3 are resolved in D-014 (n8n form, two endpoints, light pre-call gate). Nothing left to confirm there. The n8n workflow exists (38 nodes, active as of the Oct 17 read; see KI-009). What is left is confirming go-live, the KYC check, and a test. See Blockers.
- 3.6 Compliance for the outbound workflow: SMS opt-out, Contact relation, webhook auth (KI-005).
- 1.3 Twilio A2P registration for +16692660586 (manual). Voice goes first (D-004).
- 1.4 TCPA emergency branch opt-out gap, counsel sign-off (manual). Counsel email is drafted in docs/counsel-email.md.
- Outreach target, once the launch gate is actually met: 75 manual owner dials a day (Q4 plan). Start moved to Tuesday Oct 20, and it could be moved up to Monday Oct 19 (Twenty updated Oct 17). With 24 working days to Nov 20, 75 a day only just covers the base case for 5 clients (about 90 a day for 6); the plan and the checkpoint (now about Oct 28) were recomputed in the Twenty note "Q4 Revenue Plan". Task 7.1 still has open prerequisites.

- 3.10 Self-hosting n8n on the VPS: planning only (Twenty task 3.10; see the 2026-10-18 log entry). Step 1 is a read-only export and size check of the cloud workflows; step 2 is a written plan. No n8n change without Abdullah's yes on that specific change.

## Blockers (historical, as of 2026-10-18)
Updated 2026-10-18 (go-live approved); earlier read-only check of n8n 2026-10-17. Confirm against Twenty task 3.5. The Oct 15 end-to-end call (see Done) suggests items 2 and 3 below are already cleared; Abdullah to confirm.
All on Abdullah, for 3.5:
1. ~~Confirm the go-live state of `m2YJwZ1l8DTzyEkw`~~ Approved live by Abdullah on 2026-10-18 (KI-009 resolved). Nothing changed in n8n.
2. Check Retell identity verification for outbound (KYC via Persona). Blocks the real phone test only.
3. Confirm the caller ID (+16692660586 must not be Nora's live line).
Then: confirm the post-call webhook URL is set on the agent, web-call test Alex, phone test last.
Also open: counsel reply (1.4); post-call webhook has no header auth (KI-005 / 3.6); Twenty filter syntax in the duplicate check and sweeper is unverified until a test run.

## Log
### 2026-11-10 — admin pause, usage, offboarding, and emails that stay off

Batch 3, merged as PR #149 (`main` `416b165617577e0468de03fabcfb383d220b584d`) and deployed to portal.kyneticai.com with migration `1018_admin_ops_safety`. `PROVIDER_MODE` and `OUTBOUND_ENABLED` are unchanged. New flags `ADMIN_ALERT_EMAIL_ENABLED` and `CLIENT_EMAIL_ENABLED` default to false and are unset in production.

- Operations can pause every call and text. The pause only tightens. The env switch still wins.
- `/admin/usage` shows per-client minutes, messages, provider cost, the stored fee, margin, and cap status, with a CSV export. A spend cap blocks new calls and notifies admins once a month. Clients see none of this (KI-022). Message cost stays unknown (KI-023).
- Offboarding types the slug, suspends the client, stops automations, revokes service tokens, and queues a zip of records. Deletion stays manual (KI-025, `docs/runbooks/offboarding.md`).
- Failed jobs and the 08:00 Pacific admin digest are in-app. Email for those is off unless the new flag is on.
- Weekly client email and the monthly report link use the same dashboard numbers and stay off unless the server flag and the per-client toggle are both on.
- Expired rate-limit rows are purged hourly. The dev lead hook, the component gallery, and `/open` refuse in production unless the gallery flag is explicitly set. The gallery "Add a lead" control is a disabled "Demo only" button.
- Twenty summary push was not built (KI-024).

### 2026-11-10 — client workspace: dashboard range, appointments, support threads, terms gate

Batch 2 on `cursor/batch-2-client-workspace-2302`, rebased onto `main` after PR #149. Not merged and not deployed. Migration renumbered to `1019_support_threads_category` because `1018` is the admin ops safety migration from PR #149. It adds support replies and a request category. The dashboard date range, speed-to-lead, and booking rate match the monthly report for the same month. The guarantee bar is unchanged. Appointments gained month, week, and day views plus a contact search. Automation history is read-only. Pipeline owner and source filters were already present. Support is a thread for the client and for Kynetic, with in-app alerts only. Alex settings can request a change. The terms gate is built and defaults off. Left blocked: calendar sync (KI-027), automation editing (KI-028), final terms text (KI-026), and support email (KI-029).


### 2026-11-10 — portal systems, templates, remodeling, 30-day guarantee

Built on `cursor/portal-systems-library-a5c5`, rebased onto `main` after PR #146. Admin client overview, per-client system settings (module toggles plus the automations already specified for each module), template library, client My systems with an audited "Request this" (no payment), remodeling industry template with editable default stages, and the dashboard guarantee changed from a 60-day booking count to 20% more booked appointments than last month over 30 days. `tenants.guarantee_baseline_bookings` is the admin override. `guarantee_target_bookings` stays in the database and is no longer the tracker target. Plan 2 names (Reputation Engine, inbound receptionist, lead recovery and nurture) are coming-soon cards with no invented modules, stages, or automations. Migration renumbered to `1016_systems_templates_guarantee` because `1015` is the schedules/retention migration from PR #146.

### 2026-11-10 — portal schedules, tokens, billing drafts, merge consent, retention

Merged as PR #146 (`main` `ac0192af`) and deployed to portal.kyneticai.com with migration `1015_schedules_retention_settings`. `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` unchanged.

- Daily metrics and the monthly report are enqueued for onboarding and active tenants. Suspended and offboarded tenants are skipped. The report day is 1–28 in the tenant timezone, default 1, edited from the admin client reports page and shown on the client reports page.
- Admins can issue, list, and revoke per-tenant service tokens. The token is shown once. The hash is what is stored. Each action is audited.
- The n8n push URL is an admin form. The signing secret is encrypted with `APP_ENCRYPTION_KEY` and is not rendered back. Plaintext in module config is stripped and is not used to sign.
- Agency deal terms, invoice drafts, reminder drafts, and gate checks save when `PROVIDER_MODE` is live. A live-mode Stripe event is refused with an explicit message. Nothing on those screens charges or sends.
- Contact merge no longer copies consent grants. Opt-outs, DNC rows, and the earlier do-not-call mark carry. The audit row records both contacts' consent state.
- Excel import stays refused (KI-018). CSV remains the upload path.
- A daily retention purge clears call recordings and transcripts after `purge_after`, messages after 24 months, revoked consents after 5 years, raw import files 30 days after commit, and webhook payloads after 30 days. Audit rows are not deleted (KI-019).


### 2026-11-09 — portal sign-in: email codes, QR authenticator, separate sign-up

Abdullah asked for four auth changes on `crm/`. Built on `cursor/portal-auth-otp-qr-2f76`. After PR #143, `main` (`5efc6c0f`) holds the portal line and this branch was merged onto that `main`. Not deployed.

1. Staff TOTP enrolment shows a QR code. Backup codes are not returned, stored as an empty list, or accepted. "Can't scan the code?" reveals the key.
2. Clients type a one-time email code. It is sent only for an active membership or a live invitation, and not for staff. Other addresses get the same message and no email. Codes expire in 10 minutes, lock after five misses, and are rate limited. Audit rows store an address hash, not the code. Outbound email stays off unless Resend is configured; tests capture the sender.
3. `/sign-up` is invite activation (code, then name). `/sign-in` is log-in. Uninvited sign-up creates no account.
4. `/sign-in/help` resends a client code and explains staff recovery. An admin resets another staff authenticator from Users (audited). The sole admin uses `crm/scripts/emergency-reset-staff-totp.ts`. No passwords.

The earlier schema-list, schema-drift, and isolation failures were fixed on `main` in the consolidation (agency tables declared in the Drizzle schema). They pass on this branch. The duplicate open KI-015 for that drift was dropped; KI-015 on `main` is the resolved completion-plan note.

Anonymous browser visits to `/admin` and its pages redirect to `/sign-in` with a `next` return path. API requests still get 401. A staff session that still needs TOTP is sent to `/staff/2fa` with the same return path. Signed-in clients stay forbidden.

### 2026-11-09 (single portal line)
- Abdullah decided to stop the second portal line. The portal code from `dev/codex-setup` is consolidated onto a branch for merge into `main` (merge commit, history kept). `main` becomes the production build for portal.kyneticai.com. The separate DEV environment is retired until after go-live. `scripts/deploy-dev.sh`, `scripts/deploy-dev-server.sh`, `scripts/fix-dev-runtime.sh`, and `scripts/checks/mac-dev-runtime.sh` now refuse to run. No GitHub workflow was deploying that branch on push. No VPS, DNS, or live service was touched. Production remains release `350bf673`.
- The first CI check on that pull request failed because migrations `1008`–`1013` created agency tables that were not in the Drizzle schema or the integration allow-lists. Those tables were declared and excluded from the two-tenant seed, same as the earlier agency tables. Auth code was not changed. The end-to-end job then failed because the synthetic browser server left `PROVIDER_MODE` at its live default, so the agency compose preview refused to run. That server now forces stub mode and outbound off.

### 2026-10-29 (CRM portal M10-01 security review)
- Fixed the contacts phone-fragment GIN index to lead with `tenant_id` (`b7b8e57`) and wired shared PostgreSQL auth IP/email limits (`8256212`). Focused auth/rate-limit tests (19), baseline CRM test (13), header tests (3), and webhook/service-token test suites passed. Typecheck passed.
- Initial M10-01 review state: authenticated API/search/export-import rate limits were not wired, exact Bun-lock audit and restore evidence were pending, and CI secret scanning/log-redaction plus production edge configuration were open. Details and subsequent resolution are recorded in `docs/security-review-M10-01.md`.
- Post-fix verification: affected search/export/import/rate-limit integration suites passed 34 tests, `withApi` unit tests passed 5, and M10 accessibility/security plus M9 search/export browser suites passed 10/10 without rate-limit errors. Typecheck passed.

### 2026-10-29 (CRM portal M10-04 accessibility review)
- Expanded the axe matrix to 24 synthetic routes across light/dark and desktop/390px mobile, covering sign-in, pending terms, owner and admin pages. WCAG 2.0/2.1/2.2 A and AA tags were enabled; all 96 page-state scans are clean after fixes.
- Initial valid findings: two low-contrast audit summaries, two non-focusable mobile table scroll regions, and an invalid Kanban `aria-orientation`; fixed in `d25d682` and `720b81f`. Updated the branding preview to use active-theme-derived text in `246d35d`.
- `m10-a11y-security.spec.ts` plus `shell.spec.ts`: 21/21 passed, including keyboard/focus checks; typecheck and build passed; branding color unit suite 17/17 passed. Test coverage/fixture changes are `d96feeb`.
- Manual screen-reader review: not verified, needs a human screen-reader pass. M10-04 remains blocked until completed.

### 2026-10-29 (CRM portal M10-01 gate update)
- Closed the high rate-limit findings in `430da61` with integration coverage in `4ffce62`. Per supervisor evidence, production dependency audit is clean (366 checked), one moderate dev-only esbuild advisory remains low, and M8b restore passes 5/5 against matching PostgreSQL 17.10 tools. M10-01 is done; production edge/header/secret-scanner verification remains open and is not represented as production sign-off.

### 2026-10-29 (portal Resend startup wiring)
- Added idempotent Node app/worker boot wiring for the existing Resend adapter and Better Auth magic-link callback. Missing `RESEND_API_KEY` leaves both registries unset; configured mode logs only the provider name. The magic-link URL is HTML-escaped, excluded from logs and hashed for the Resend idempotency key.
- Verified by fake-fetch unit tests only; no real Resend network call or email send was made. Focused tests and typecheck passed; implementation and test commits are on local `work` only (not pushed).

### 2026-10-25 (Alex go-live thread: ElevenLabs chosen; D-025)
- Verdict: ElevenLabs wins, v1 strict `agent_8201m5afn2rbeb7v29xfkhh1pjef` goes live (D-025). Free tier, demos only until the first client signs; Abdullah declined a paid plan for now. Retell go-live parked, nothing was activated.
- 2026-10-22: edited the live v1 prompt (ElevenLabs API, prompt only; model and both Cal.com tools unchanged) to drop the "you'll get a text" promise. Before/after in `providers/elevenlabs/golive/`. Restore the text wording when the Twilio A2P campaign is approved (pre-approved by Abdullah).
- Read-only findings: n8n workflow `xlmyRd5jBBBu8LX7` is not on the VPS (only the Retell one `tXJwNTkNgKGnp0Ab` is); VPS lacks the Twenty and Gmail credentials; Twilio +16692660586 is not Nora's line. Plan: `docs/plans/ALEX-ELEVENLABS-GOLIVE.md`.
- Twenty: task 3.9 and the decision notes updated to match; mismatch between Twenty D-023 (offer) and repo D-023 (site) / D-024 (offer) flagged in D-025.

### 2026-10-22 (Twenty fields for the lead engine; Abdullah approved on the decision card)
- Created on Twenty `companies` (self-hosted, crm.kyneticai.com): Engine status (select DIAL_READY/HOLD), Meta Page ID (text), Facebook Page (links), Live ads, Oldest ad (days), New ads (30d), Est. ad spend/mo low and high (numbers, a rough proxy not real spend), Engine reason (text), State (text). That is 10 fields; the card said 9 but listed 10, all 10 were created.
- Added niche options Bath Remodel, Kitchen Remodel, Windows & Doors, Siding, Fence, Concrete to the existing Niche field (all existing options kept with their ids).
- No records were created or changed, and no views were changed. `lead_engine.py twenty-payload` still only writes a dry-run JSON; the import (and list-view column order) need a separate yes.

### 2026-10-21 (Treg-only pipeline test)
- Treg balance is spent: the $1 is gone ($0.54 for the US roofing census, the rest on endpoint tests). Treg now refuses calls (`insufficient_balance`), so nothing past this point was run. Top up at https://treg.to/app#billing.
- US roofing census through Treg (`lead_engine.py`, 252 searches, 40 states, FL/OK excluded): 5,735 ads, 2,032 advertisers, 958 with 2+ active ads, $0.54. The same period on Apify cost about $0.93 for 520 ads (about 17x more per ad). One Apify run (GA) failed with HTTP 400, cause not investigated.
- Treg-only enrichment pilot on 10 known DFW roofers, $0.16 total: Google Maps match and phone 9 of 10, LinkedIn company page 6 of 10, an owner-titled person 6 of 10, but only about 3 of those 6 were the right business (wrong-company and non-owner matches filtered by a title check added in `enrich_treg`). Owner direct-dial lookup returned a number for 1 of 2 tries at $0.0005 and $0 on a miss. The `enrich_treg` path inside the script has not completed a clean run because the balance ran out.
- Docs and a user decision still needed: owner direct-dial use depends on the counsel answer (task 1.4); Abdullah said Treg is cleared, Twenty not yet updated.

### 2026-10-21 (national lead database)
- New `tools/lead_engine.py`: one entry point for census (Treg Meta Ad Library keyword search, about $0.0011 per ~30 ads, roughly 20x cheaper per ad than the Apify actor), a SQLite store (`leads.db`, resumable, dedupes by Page ID), enrichment through `tools/lead_enrich.py`, CSV export, a "called" flag, and a Modal wrapper (untested, not deployed). Apify is an optional second census source (`--source apify|both`).
- `docs/lead-engine-niche-audit.md`: Meta-ad density for 20 niches (Dallas, Houston, $0.044). Recommends adding kitchen to the main list, testing fence and concrete, holding HVAC, generators, solar and pools, and treating restoration as a non-Meta source. Needs Abdullah's decision.
- Treg phone finder: Abdullah said Treg is "cleared and confirmed fine" on 2026-10-21; counsel task 1.4 status in Twenty not yet updated. Flagged, not assumed.
- No Twenty, n8n, Retell or Modal changes made.

### 2026-10-21 (lead engine: remaining roofers run)
- Apify (`APIFY_API_TOKEN`) and Firecrawl keys work in the new environment. Re-pulled dataset `odgk84u6wM8rrsd73` (343 ads, no new Apify spend) and added `tools/lead_census.py` (free filter: 2+ ads, Texas signal, non-roofers dropped). 18 roofers remained after excluding the 12 already done.
- `tools/lead_enrich.py` on the 18: 103 Firecrawl credits, about 9 minutes. 10 DIAL_READY, 8 HOLD, 1 AI answering flagged (Fort Tex, Alivo). Output in `docs/lead-engine-code-run/remaining-18-2026-10-21/`. Statuses are unaudited.
- Treg not used. No live-system changes.

### 2026-10-20 (lead engine pilots: Apify census, Treg test, Firecrawl-only script)
- Research and tooling only. Nothing changed in n8n or Retell. Twenty updated with Abdullah's yes (see below).
- Run B (Arlington roofing) audited: Claude+Firecrawl and Muse agree on the same 2 dial-ready businesses and phones; Muse reaches form-gated records (Comptroller, permit portal), Firecrawl is cheaper and leaves direct ad links. Muse's "no ads found" DROPs are unreliable. `docs/lead-engine-run-b-audit.md`.
- Apify actor `solidcode/meta-ads-library-scraper`: 343 DFW roofing ads for $0.31 -> 93 advertisers -> about 27 real roofers. Apify account is Free with a $5 cap, not $30. Muse enriched the top 10; audited statuses in `docs/lead-engine-pilot-apify.md`.
- Treg tested on 3 owners (email find, verify, phone find): about $0.049 of the $1; works but sample too small; phone finder not cleared for use (counsel 1.4).
- Added `tools/lead_enrich.py`: Firecrawl-only owner/phone enrichment (Texas open data, Comptroller page, BBB, site). On the same 10 businesses: 53 credits, 4 minutes, owner names matched Muse on 7 of 7, phone conflicts flagged not guessed. Results in `docs/lead-engine-code-run/`.
- Proposed (not approved or built): Modal job called from n8n, results logged to Twenty. Described in the handoff.
- Handoff doc for a new session: `docs/lead-engine-handoff.md`.
- Twenty updated (Abdullah said to mark all updates): new handoff note, dated lines on tasks 2.1, 2.2, 2.5, and a mismatch line on the Lane A note.

### 2026-10-19 (lead engine research: owner/phone sourcing, Firecrawl unblocked, Run B prompt)
- Research and docs only. Nothing changed in n8n, Retell or Twenty.
- Firecrawl returned HTTP 403 in the cloud session. Cause: the environment's network policy denied `api.firecrawl.dev:443` (proxy log), not the Firecrawl account. After Abdullah added allowed domains it worked: a search call (2 credits) and a scrape of the live Meta Ad Library page (`q=roof replacement`, US, active) returned 29 ads, about 25 roofing, with Library ID, start date, ad copy, advertiser name and Page link. Some ad copy names the owner. One page load gives about 30 ads, so more needs scrolling (untested through Firecrawl). The official Ad Library API does not cover US commercial ads, so the web page is the source.
- Read-only review of Twenty for the existing lead-engine work: notes "Search List + How Searches Ran" (5,539-query list across 15 metros, 191 cities), "MUSE PROMPT: Wave 1 North DFW census", "Lead Engine: research, ICP and method (Lane A)", "Qualifying Checks + Oct 13 Scraping (Superseded Demo)" and "Kynetic Prospecting Plan"; tasks 2.1, 2.2, 2.4, 2.5. The Oct 13 runs produced 54 dial-ready rows (31 Meta-ads tier 1, 23 quote-form tier 2); searching has been paused since Oct 13. Lane A notes say no people-search or data-broker sites but record no reason; Apollo and ownerphones.com are allowed for gaps after a quote.
- Added `docs/lead-engine-run-b-prompt.md`: one prompt for Claude (Firecrawl) and Muse, run separately and audited against each other. Sample is one city and one trade (Arlington TX roofing), caps 25 advertisers censused and 10 enriched (first 4 are a calibration set that runs every source), owner-name and phone source ladders (Texas Comptroller, county DBA, BBB, city permit portals and others), source scorecard and blocked log. Not yet run.
- Next: Abdullah runs the prompt in a separate Claude chat (Firecrawl) and in Muse, brings both outputs back, and Claude audits them (links, fabrication, owner and phone hit rates, cost and time). Allow the listed domains in that environment first.

### 2026-10-18 (portal login changes, Google on, VPS cleanup, n8n self-hosting decision)
- PRs #21-#25 merged as merge commits. #21 fixed the stale DNS/Resend statements (KI-006, context). #22 recorded D-022 (single deploy path is server-side `portal-deploy`; the `bob-box-ovh-vps` key keeps full root; KI-010 closed). #23 recorded Abdullah's approval of "Outbound Speed to Lead" staying live (KI-009 closed; no n8n change). #24 added the two-step admin login and "Remember this device for 30 days" (admin only, signed cookie, skips only the authenticator code; revoked by a password change or authenticator re-enrolment). #25 signs a new user straight in after accepting an invite; password resets still end at the sign-in page; a new admin must set up an authenticator before any admin page.
- Deployed with `portal-deploy`: `7cd69cc` (#24) and `bdc4afe` (#25), both "deploy OK", `/api/health` ok.
- Google sign-in is ON for invited clients (OAuth client created by Abdullah; the id and secret were set on the VPS through `/opt/portal/set-secrets.sh`, whose server copy was out of date and was replaced from main). Admins stay on password + authenticator by design (D-021).
- VPS cleanup (Abdullah approved): Bookstack and Docmost (two earlier portal trials) removed with their data, plus the 6.6 GB build cache. Disk went from 19 GB to 9.8 GB used of 72 GB (14%); memory about 4.7 GB available; load near zero. Portal, portal DB and the four Twenty containers stayed healthy. Unused leftovers not removed: `postgres:18`, `redis:8`, `hello-world`.
- Decision in progress: Abdullah wants to start self-hosting n8n on the OVH VPS to avoid n8n cloud execution limits and cost. Planning only. No migration has been done and no n8n change is approved. Rough sizing: about 1.5-2 GB at first, 2-3 GB after months (execution history is the only thing that grows; prune it); about 0.3-1 GB of memory. Risks to plan for: off-server backups, the lead-form and Retell post-call webhook URLs, credentials, HTTPS, and everything sitting on one server.
- Abdullah's to-do: generate admin recovery codes, run the invite, forgot-password and Google tests with the two test addresses, and the client A/B isolation test (KI-006).
- Twenty updated to match (with Abdullah's approval): note "Portal status: 2026-10-18" (`9b9ff979-88a2-4908-a445-eee3a33252f6`), note "READ FIRST — Session Handoff (2026-10-18, portal + n8n self-hosting)" (`c19135dc-464b-4635-82f6-7868f1c9f3e0`), and new task "[P1] 3.10 Plan self-hosted n8n on the OVH VPS (planning only)" (`074ff440-8eb3-40d2-9b3d-78858f0afc5f`, TODO, phase 3, lane B). Also logged: PR #26 (`653f9e0`) merged the docs for this day.

### 2026-10-17 (portal: invite-only sign-in hardening, Google sign-in, admin user tools)
- Branch `portal-auth-phase1` (separate worktree; opened as a PR, not deployed). Built: breached-password screen on invite/reset/change; admin one-time recovery codes (new `recovery_codes` table with RLS, migration 0002); security notice emails (password changed, MFA on, recovery code used, email changed); Users tab actions (cancel invite, send reset link, change email, remove user) plus invite-expiry display; invite-only Google sign-in for clients, off until `AUTH_GOOGLE_ID`/`AUTH_GOOGLE_SECRET` are set (D-021).
- Portal tests: `vitest run` is 13 files / 84 tests, all passing; lint and typecheck clean; `npm audit --omit=dev` 0 findings.
- Read-only facts checked on 2026-10-17: `portal.kyneticai.com` resolves to 40.160.150.91 and `/api/health` answers ok (so the DNS A record IS set); Resend and R2 keys are set on the VPS and a live upload and a real reset email both worked; `/usr/local/sbin/portal-deploy` and `portal-deploy-entry` are installed (identical to PR #19), a `deploy` user exists with a forced-command key labelled `github-actions-portal-deploy`, and the ubuntu account also has a `bob-box-ovh-vps` key (see KI-010).
- MISMATCH TO FIX (not changed here): KYNETIC_CONTEXT.md Portal section and KI-006 still say the DNS record is not set and Resend is unset. Both are wrong today. Waiting on Abdullah's yes (handoff Part C).
- Admin email on the live portal changed to abdullah@kyneticai.com (database update, same password and authenticator).

### 2026-10-17 (status check across n8n, Twenty and GitHub)
- Read-only check. n8n `m2YJwZ1l8DTzyEkw`: active, 561 executions, the latest 20 all successful on the 5-minute retry sweeper. Twenty: exactly one lead and one interaction on record, from the Oct 15 smoke test (now in Done). That closes the "smoke test still open" line in the 2026-10-15 entry.
- The voice provider bake-off was tracked only in a Twenty note (last edited Oct 16) and on the unmerged provider branches. Added it to In progress here and to KYNETIC_CONTEXT.md so a session that reads only the four context files knows it exists.
- Twenty updated to match: the bake-off note rewritten, a new task 3.9 for the bake-off, task 3.5 status refreshed (the Oct 8 text kept as history), and the dialing task moved to Tuesday Oct 20 with a note that it could move up to Monday Oct 19.
- Decided (D-020): the retry cadence and calling window stay as built. The Twenty D-012 note is annotated and a Twenty D-020 note was added.
- Dialing start moved to Tue Oct 20 across Twenty: the Start dialing task, the checkpoint (now Oct 28), the Quentin confirmation (now Oct 19), the 7.1/4.5/4.6 task notes, START HERE, READ FIRST, D-003 and D-017 update lines, and the Q4 Revenue Plan (math recomputed).
- `retell/builds/outbound-speed-to-lead/BUILD_PLAN.md` brought up to date (Current state rewritten; the original plan kept and marked historical).
- From Abdullah's Oct 17 summary (not yet logged on the branch): the ElevenLabs agent now runs the real Alex prompt; a Cal.com test event 7520336 (phone required) exists but the tools still point at 7404470; a text-confirmation change is planned and depends on A2P (KI-003).

### 2026-10-17 (repo reorganized around the four context files)
- Branch `chore/repo-reorg`. Legacy material removed from main (`archive/`, the duplicate `Claude Skills/brand-profile-generator`, generic `deep-research` and `frontend-design`); recoverable via tag `archive/pre-reorg-2026-10-17` (97bb382). No separate archive repo (D-019).
- `Claude Skills/` folded into `.claude/skills/`. `CLAUDE.md` now opens with the four-file session protocol. `portal/REPORT.md` became `portal/docs/build-report-2026-10-16.md`.
- Read-only n8n check: `m2YJwZ1l8DTzyEkw` is active with 38 nodes and the Alex agent ID set. The earlier 37 and 27 counts were stale. Nothing in n8n was changed. See KI-009.
- Alex prompt v1.2.3 is on `claude/alex-demo-live-test` (a247264), not merged or published.
- Portal open gaps and the dev-password check recorded as KI-006 to KI-008.
- Portal tests: `vitest run` passes 8 files / 56 tests (expected 51; the suite has grown since). Run from a copy of `portal/` as a non-root user because embedded Postgres refuses to start as root.
- `.env.example`: removed the Notion and Apify names, added `TWENTY_API_KEY` and `TWENTY_BASE_URL` (names inferred, not read from n8n or the connector).

### 2026-10-15 (Twenty moved to self-hosted)
- Twenty moved from Twenty Cloud to self-hosted v2.46.0 at https://crm.kyneticai.com. All 171 records (original ids), the custom schema, the Plan 1 dashboard and 20 saved views were copied and checked field by field.
- n8n credential "Twenty account" (`41C04qbmnbi0GI2P`) and the claude.ai Twenty connector now point at the self-hosted instance. Retell never called Twenty directly.
- Twenty Cloud stays untouched as the rollback copy until about 2026-10-29. Then: revoke its 3 API keys and decide whether to keep or cancel the workspace.
- KYNETIC_CONTEXT.md updated: self-hosted host, dashboard id and tabs, current custom objects (scrape_runs gone; invoices and expenses listed), current opportunity stages.
- Smoke test still open: the first real lead through "Outbound Speed to Lead" (`m2YJwZ1l8DTzyEkw`) should create the endCustomer record in self-hosted Twenty.

### 2026-10-13 (repo cleanup, docs caught up with Twenty)
- Removed the dead `platform/crm` mock (SeldonFrame / Vercel era; Twenty is the CRM, D-006). Moved `BUILD_LOG.md`, `automations/lead-scrape`, and `automations/retell-trade-receptionist` to `archive/`. Removed empty skill folders and the duplicate `Claude Skills/_kynetic` copy. Skills that stay live are in `.claude/skills/`.
- Parked Vapi (D-018): `VAPI_BUILDER_PROMPT.md` moved to `archive/vapi/`. Vapi workflows were renamed and deactivated.
- Folded the still-valid part of PR #12: D-014 is two endpoints and one secret, and progress no longer says "None active" or that Decisions 2 and 3 are open.
- Docs now run through D-018. D-017 is the price Quentin signed off: first 3 clients $4,675, clients 4 and up $8,500, three Stripe invoices at 50/25/25. `m2YJwZ1l8DTzyEkw` is 27 nodes (calling-hours gate and a fallback normalize step). Two Retell workspaces: abdullahblitz (new builds, Alex) and kyneticai (Nora and Emily).
- Context files consolidated to `KYNETIC_CONTEXT.md` plus `CLAUDE.md`. `AGENTS.md` points at `CLAUDE.md`. Kynetic Restoration (Demo) and Nora's files were not edited.

### 2026-10-12 (docs catch-up that PR #12 had started)
- Read-only check had found Twenty task 3.5 IN_PROGRESS, `m2YJwZ1l8DTzyEkw` built and inactive, and no outbound Retell agent. PR #11 later landed the Oct 7-9 prep on main. The Oct 12 doc sync (two-endpoint correction, progress, context) is included in the Oct 13 cleanup because PR #12 conflicted after the squash merge.

### 2026-10-09 (session 3b: walkthrough, Vapi side experiment, knowledge base)
- Wrote docs/plan1-walkthrough.md (also a Twenty note): we are in stage 1; first signature is several stages away; slow parts are counsel, the owner list and the sales kit.
- Retell outbound identity verification = KYC via Persona; still unchecked by Abdullah; blocks real outbound calls only.
- Vapi side experiment, later parked by D-018: VAPI_BUILDER_PROMPT.md written (now `archive/vapi/`). Abdullah pasted it into Vapi's AI builder. The workflows from that experiment were renamed and deactivated. Retell is the platform.
- Merged two research runs into demo-business/knowledge-base/kynetic-roofing-kb.md + MERGE_REPORT.md (license 108796 listed as "the website lists", not state-board verified; "inspection is free" is the demo offer, not an AM-1 claim).
- At the time, the next session was a Vapi review. That experiment was later parked (D-018). The Retell track still waits on Abdullah (KYC, create-outbound --apply, n8n credential).

### 2026-10-08 (session 3: confirmations and demo data)
- Spoken name confirmed: "Kynetic Roofing". Retell identity verification for outbound: Abdullah has NOT checked it yet (blocker for the phone test only). Retell agent and n8n workflow still not created; nothing dialed. n8n checked read-only: only the imported template `KYQIVtxwDcXVKmk3` exists, unchanged (still Google Sheets/Vapi/Azure); the new Twenty/Retell workflow is not built.
- Twenty audit: one demo roofing business (Kynetic Roofing (Demo) as company plus client account), AM-1 Roofing Inc as a separate prospect record, no stray "KyneticAI Roofing" or "Summit Ridge" records or text. Kept both the company and the client account (the workflow links leads to the client account).
- D-016 amended: copy everything from AM-1 onto the demo, only the name changes (close friend's business). Company record now has phone, address, rating 4.6 from 88; new Twenty note "BUSINESS PROFILE: Kynetic Roofing (Demo)" (id 2079cce2-1c48-44f1-b47e-934effff5034) attached to the company and client account. Website field left empty (Twenty blocks a duplicate domain). D-016 and DEMO BRIEFING rewritten in Twenty; repo PROFILE.md, BUILD_PLAN.md, N8N_MAPPING.md and decisions.md updated.
- n8n: built the new workflow "Outbound Speed to Lead" (`m2YJwZ1l8DTzyEkw`), then 25 nodes, validated, INACTIVE, never executed. Template `KYQIVtxwDcXVKmk3` left untouched. Needs the Retell credential and two placeholders (agent ID, caller ID) before any test. Oct 12 brought it to 27 nodes (calling-hours gate and a fallback normalize step); see the 2026-10-13 log.
- Next: Abdullah checks Retell verification, runs `create-outbound --apply`, creates the n8n credential "Retell API (outbound)". Then Claude builds the n8n workflow inactive and web-call tests Alex.

### 2026-10-03
- Read the Oct 1 plan notes and roadmap. Merged PR #2. Added the Retell permission rule. Started docs setup.

### 2026-10-04
- Repo cleanup finished (two rounds): removed unused skill folders, claude-mem, empty placeholders; trimmed CLAUDE.md and skills-breakdown.md.
- build-log skill updated to also refresh the docs/ files at session end.
- Resolved KI-001: confirmed the leaked Cal.com key was live on Abdullah's own account, rotated it, updated Emily's two Cal tools (check_availability_cal, book_appointment_cal), confirmed both validate against event type 7025524.

### 2026-10-05
- 1.2 closed: checked retell/builds/_inflate-original/agent.json, confirmed Emily's current voice (11labs-Cimo) is the same one Inflate's original build used, not an unexamined default. Decided to keep it rather than spend time picking a new one. See D-008.
- D-009: full voice-agent build declared redone from scratch after reviewing 9 YouTube transcripts and 6 build artifacts. Saved all 15 as SOURCE TRANSCRIPT/SOURCE TEMPLATE notes in Twenty and wrote the synthesis into "ACTIVE BUILD PLAN: Emily Rebuild + Speed-to-Lead Outbound."

### 2026-10-08 (later: D-016)
- Chose option B: Kynetic Roofing is built on AM-1 Roofing Inc's (Bend, OR) real profile. Merged two external LLM research runs into demo-business/PROFILE.md (confidence levels, conflicts). PROMPT.md facts, Cal timezone (America/Los_Angeles) and BUILD_PLAN updated. Twenty: new prospect record "AM-1 Roofing Inc" (contact data lives only there), demo company updated, D-016 note, DEMO BRIEFING rewritten. Open: confirm spoken name ("Kynetic Roofing" vs "KyneticAI Roofing"); AM-1 owner gate unchecked, no calls to AM-1; rating, Facebook, Meta ads, free estimate unverified. Retell and n8n still on hold.

### 2026-10-08
- Demo business renamed to **Kynetic Roofing** everywhere (was Summit Ridge Roofing; D-015 amended). Repo prompt/config/specs, Cal.com event description, and in Twenty the company, client account, D-015, demo briefing note and task 3.5 all updated. Created the demo company in `companies` (it had only been in client_accounts) and linked the briefing note to both. Retell agent creation is ON HOLD until Abdullah checks Retell; n8n workflow not built.
- Demo build prep: model business research (retell/builds/outbound-speed-to-lead/demo-business/PROFILE.md, AM-1 Roofing as the model, Kynetic Roofing stays the fictional skin), FORM_SPEC.md, N8N_MAPPING.md (Template 05 -> Twenty/Retell/OpenRouter abdublitz), prompt v1.1 (business facts, property address, form answers), agent.config.json, and `tools/retell.py create-outbound` (dry run works). Retell create was BLOCKED by the permission checker; Abdullah must run it. Twenty: 14 endCustomer fields, 3 customerInteraction fields, client account Kynetic Roofing (Demo). n8n workflow not built yet (needs agent ID and Retell credential).
- Cal.com Roof Inspection event type created through the API: ID 7404470, 30 min, attendee address. CAL_API_KEY in the cloud environment verified working (HTTP 200, not the old leaked key). Remaining Step 2: Retell identity verification check.
- Wrote the counsel outreach email (docs/counsel-email.md) and marked it done. Task 1.4 set to IN_PROGRESS, not done: it needs counsel's sign-off. Reordered Step 2: Twilio trunk, n8n Retell credential and test phone moved to the end because dialogue testing needs no phone number. Still open: Cal.com Roof Inspection event type ID and Retell identity verification check.

### 2026-10-07
- Decided D-014 (n8n form, two endpoints, light gate), corrected after finding Emily's Cal tools are native Retell tools. Labeled the last 9 tasks [P1]. Drafted retell/PROMPTING_STYLE.md, retell/builds/outbound-speed-to-lead/PROMPT.md and BUILD_PLAN.md.

### 2026-10-06 (audit session)
- Read-only audit of Twenty (50 tasks, 66 notes, 0 opportunities). Synced D-011 and D-012 into docs/decisions.md. Found Twenty task statuses stale: 1.1 and 1.2 still TODO though done, 3.5 not marked IN_PROGRESS. Then recorded D-013 (two plans) in Twenty: new BUSINESS MODEL: Two Plans and D-013 notes, banners on Package Menu, Offer Definition, MASTER PLAN and Lane B handoff, [P1]/[P2] prefixes on 41 of 50 tasks, 1.1 and 1.2 marked DONE. Left unlabeled pending Abdullah: 1.3, 3.7, 5.5 to 5.8, standard pricing, prospect follow up automation, remaining Claude skills.

### 2026-10-06
- D-010: resolved the one-agent-vs-two-agents question from the ACTIVE BUILD PLAN note as two separate Retell agents. Inbound (Emily) paused — near-done, left alone until a client demo needs it. Outbound speed-to-lead is now the sole active build target. Updated the ACTIVE BUILD PLAN note and docs/progress.md, docs/decisions.md to match.

### 2026-10-31 — M12–M20 audit, local wave 30

On `work`, fast-forwarded the stale checkout to merged main `3ff1685` (PR #122); no main change. Drafted `docs/portal-n8n-contract.md`, audited all waves in `docs/audit-M12-M20.md`, and fixed F-33 booking stage lookup to Estimate Booked with a tenant/replay regression. Typecheck and 392 unit tests pass. Focused integration could not start without TEST_DATABASE_ADMIN_URL/PostgreSQL; baseline lint and format remain failing. M12-01 awaits review, M13-06 awaits database verification, M18-05 is blocked on explicit deletion approval and M10-07 legacy ingest fate. Next: regression verification/review, then eligible wave 31 tasks. No real provider calls, secrets, n8n activation, deploy, push or main merge. No new business decision or live issue was established; docs/decisions.md and docs/known-issues.md are unchanged.

### 2026-11-01 — login/auth sequencing

Abdullah requested login/auth last. Updated BUILD_PLAN and DECISIONS: remaining user-facing login/auth work follows feature implementation and precedes go-live. Existing access controls stay enforced; feature tests use synthetic authenticated fixtures. Documentation-only change; no runtime changes or tests run.

### 2026-11-01 — wave 31 local implementation

Completed the pending M13-06 regression against disposable PostgreSQL 16 (6/6). Technically reviewed M12-01 for local build; locked-decision supersedes and go-live remain separate gates. Built M12-03 evidence-only contact-decision API (atomic tenant-isolated immutable ledger + timeline), M12-05 admin webhook status/one-time secret issue/rotate screen with role/view-as protection, and M13-02 explicit ElevenLabs live opt-in defaulting off. Only synthetic encryption keys/tokens/records were used. Login/auth feature work remains last; existing controls are reused.

Verification: typecheck passed; full unit suite 401/401, then final provider/alert guard tests 8/8; six integration suites 45/45. Targeted lint has no errors (three fixture warnings), formatting passes. CI/build/browser/live behavior not run; baseline whole-repo lint/format failures remain. M15-04 safe alert formatter/fake delivery tests are drafted, but n8n SDK reference/node schemas return internal errors, so the importable workflow is blocked. M12-02 supersede confirmation remains pending; no decision IDs guessed. Next: resolve those two gates, then wave 32's policy/kill-state/result relay work. Test database removed at session end. No real secret access/issuance, provider calls, workflow writes/activation, deploy, push or main merge.

### 2026-11-01 — wave 32 portal readers and result relay

On work, added tenant-scoped send-state/contact-policy readers and the normalized call-result relay. Policy snapshots expose minimal status/rule/count inputs, fail closed on bad platform config and explicitly report migrationGatePassed=false. The relay checks scoped auth/module/contact/agent ownership, accepts only tenant recording keys, stores immutable receipt migration 1002 and reuses native disclosure/DNC/retention/timeline/completion persistence with concurrency locks. Unexpected relay failures omit transcript-bearing database error objects.

Verified: typecheck; 402 unit tests; 107 integration tests across nine suites. Final relay failure-log regression passed 10/10 afterward. Scoped lint has no errors; scoped formatting passes. No CI/build/browser/n8n/live verification. M12-04, M12-06 and M13-03 remain in-progress where acceptance requires actual n8n graphs/parity or recording ingestion. M12-02 supersede confirmations remain pending. The n8n reference tool retry still fails; official npm SDK 0.38.4 reference/license inspected in temporary storage as a possible offline fallback, with no repo dependency added. FL/OK block-vs-window parity difference is documented for review. Next: construct/validate inactive n8n graphs using verified node schemas, test the shared contact rules/parity, and establish recording ingestion before advancing dependent flows. Local test database removed. No real secrets/provider calls, workflow writes/activation, deploy, push or main merge; login/auth work stays last.

### 2026-11-01 — portal-first M16 agency workspace

Abdullah directed us to skip n8n automations and continue the rest of the portal. Updated the synthetic-only dependency order and built M16-01/02/05: isolated registry/setup (migration 1003), admin agency workspace UI, manual source-classified leads, source filters/counts, seven agency stages, stage renaming and logged deal moves. Existing contact/deal/stage services and auth guards are reused. Setup leaves outbound disabled, Alex paused and no invites/memberships/credentials; no real agency tenant was created. Real data migration remains separate. Existing client pipelines and demo seeds are preserved.

Verified: production build, typecheck, 406 unit tests, 27 integration tests and one browser flow including mobile axe with zero violations. A seed regression was fixed before the final passing run. Scoped lint has no errors (one axe import warning); scoped formatting passes. CI/deployed behavior not verified. No n8n/connector work, login/auth feature work, provider calls, real secrets, deploy, push or main merge. Local test database removed. Next: M16 human dialer together with never-dial/DNC safeguards, then campaigns and proposal drafts.

### 2026-11-01 — M16 manual dialer and campaigns

Built M16-03/04/06 on work. New pages /admin/agency/dialer and /admin/agency/campaigns expose a guarded first-pass synthetic queue, reviewed draft script, manual outcome/history, separate DNC marking, campaign creation/assignment, queue filters and member outcome summaries. Migration 1004 owns the tenant-scoped campaign/membership/immutable manual-history tables. Existing contact entry now optionally accepts fictional 555-01xx phones and known state codes. One rule guards both selection and logging: AM-1 identity/known protected number, FL/OK, unknown/conflicting state, DNC/phone opt-outs, unsafe numbers, closed/already-logged leads are excluded. No provider/call job or AI calls record is created. Callback is a recorded outcome with no schedule. All existing admin/view-as and module controls remain; login/auth feature work stays last.

Verified: production build/typecheck, 425 unit tests, 63 integration tests and two browser flows with zero mobile axe violations. Scoped lint has no errors and scoped formatting passes. CI/live behavior not verified. No n8n/connector work, VPS access, actual call/message, real secrets, deploy, push or main merge. Local test database removed. Next: M17 proposal draft builder; n8n work remains parked.

### 2026-11-01 — M17 proposal drafts

Built M17-01 on work: migration 1005, one internal draft per agency deal, four editable sections, persisted preview, partial drafts and revision conflict protection. Controlled editor fields retain unsaved text after a conflict. Existing admin/module/view-as checks remain enforced. No send/public link, stage move, price calculation or invoice is created.

Verified: production build with TypeScript, 430 unit tests, 9 focused PostgreSQL integration tests and one Chromium browser flow, including mobile editor/preview axe scans with zero violations after navigation finishes. Browser harness corrections wait for lead creation, target the conflict alert specifically and wait for the existing transient navigation indicator to disappear before axe. Scoped lint/format pass. CI, deployed/VPS and live integrations remain unverified; earlier global lint/format baseline issues remain. Test database removed at session end. No n8n, provider calls, real secrets, deploy, push or main merge. Next: wave 38 won-deal onboarding; price-plan work must respect the pending pricing decision gate. Login/auth stays last. No new business decision or live issue established; lowercase decisions/known-issues unchanged.

### 2026-11-01 — preview deployment approved; access pending

Abdullah approved deployment of the separate synthetic work preview for visual review, superseding the earlier no-deploy restriction for this scope. Corrected preview auth database configuration and explicit stub provider selection. Shell syntax and YAML/config checks pass. Actual deployment has not run: current managed environment reports no credentials/identities/VPS capabilities, no TCP access grants, and GitHub CLI reports invalid authentication. Need a configured preview VPS connection (or working GitHub Actions access with the existing PREVIEW_SSH_* setup). Production, n8n and providers unchanged. No URL is claimed live.

### 2026-11-02 — M20-06 client support requests

Merged PR #123 to main first (CI green after fixing lint, formatting, integration, compose-check and e2e setup issues). Then built M20-06 on `claude/project-thread-qyeivs`: migration 1006 `support_requests` (tenant RLS, app role insert/select only), staff rollup functions `admin_list_support_requests` and `admin_set_support_request_status` (admin and VA, refused in view-as/read-only, audited), service `src/server/support`, client page `/dashboard/support`, staff queue `/admin/support`, `support.manage` permission. Nothing is sent or queued; Abdullah sees requests in the queue (email alerts would be an n8n task later).

Verified: typecheck, lint, format, build, 431 unit tests, 6 new integration tests plus the existing suites (isolation, schema list). The browser pages were compiled but not exercised in a browser here. Not verified: CI on this branch.

### 2026-11-02 — authentication and sign-in removed (open mode)

Abdullah asked to delete all authentication and sign-in until the end (DC-TBD-15). Done on `claude/project-thread-qyeivs`: `getSessionUser` and `requireUser` now return an existing user chosen by the `kynetic_open_as` cookie (admin by default; `/open/<persona>` and the account menu switch it); no sessions, magic links, Google sign-in, TOTP or terms gate. Deleted the sign-in, accept-terms and staff 2FA pages, the Better-Auth route and client, create-auth, two-factor, gate, lifetimes and the auth rate limiter, the magic-link email wiring, the `better-auth` package, and the tests for them. The database tables (sessions, accounts, terms) are untouched. RLS, the permissions matrix, view-as and audit still apply. `bun run demo` now just starts the synthetic server on port 3000.

Verified locally: typecheck, 431 unit tests, all integration tests pass except the p95 speed test, which also fails on current main on this machine (CI limit is 5000 ms), 38 browser tests pass. Not verified: CI on this branch. Not deployed. Live portal.kyneticai.com still runs the Oct 29 build; see KI-013 before deploying this one. `BETTER_AUTH_SECRET` is still a required env var; harmless, to be dropped when auth is rebuilt.

### 2026-11-08 PST — documentation authority reconciliation

Docs only, on `cursor/docs-authority-reconcile-1883`. No application code, schema, workflow, Twenty write, deploy, or live probe. Journal and readiness table: `docs/STATUS.md`.

Entry instructions now start at that file. Historical operating orders (Retell as Alex's platform, the open bake-off, D-017 as the price to quote, the five-client gate, build-everything-first, auth-last, n8n-deferred, the AI commit trailer, `TWENTY_API_KEY`, and the lowest-unchecked Codex step) are marked historical. Their original text stays. Twenty D-023 remains the pricing authority over D-017. The Nov 5 remodeler guarantee is recorded separately. The Nov 6 price proposal is recorded as not approved. No new D-number was assigned, because Twenty's sequence already diverges from this file.

`dev/codex-setup` `docs/codex/COMPLETION-PLAN.md` (`81496f99`) still calls itself the one active checklist. This pass did not edit that branch. Frozen scorecard weights and the 23/53/24 snapshot were not changed. `scripts/checks/checks.py` still reads the dead Twenty key name.

Follow-up the same evening, still docs only: the parent verified a parallel Twenty cleanup (11 notes and 23 tasks updated, readback of all 34, all 63 tasks mapped, missing Step 2 tag fixed, baseline `603fe300` unchanged, 88 notes and 63 tasks at 52 TODO / 4 IN_PROGRESS / 7 DONE). Direction, provider, one CRM, and the guarantee were reconciled there, with history kept. Stale due dates, schema, customer records, live systems, and Claude-only files were left untouched. This repo pass did not read Twenty. The counts are the parent's verification.



### 2026-11-12 — phase protocol and verify command

Repo only, on `claude/project-thread-sjodi0`. Nothing deployed, changed on a server, or sent. Added `docs/phases/` (README, protocol, report template, `phase-0.md` to `phase-6.md`) from the Nov 12 audit and build plan, reordered by Abdullah so automations, n8n and the AI layer come last. Added `crm/scripts/verify.sh` with `bun run verify`, `verify:quick` and `verify:e2e`: it runs what CI runs, prints a pass/fail table, and counts a step that could not run (no Postgres) as not passed. Added `.github/workflows/tools-ci.yml` so the Python tool tests run in CI.

Audit facts recorded in the phase files: nightly backups fail (Postgres 15 client against Postgres 16, KI-034 in PR #162); `/api/health` hardcodes the queue check and reports no commit; core CRM gaps are custom field values on records (F-12, unused detail component, gated to the retired CRM Full level), no client-side import, no compose or two-way inbox, no outside calendar sync. Local run on a fresh clone: `bun run verify` passed every step (typecheck, lint, format, 577 unit tests, integration tests, deploy-script rehearsal, build). Without `LOAD_P95_MS=5000` the p95 search benchmark fails on a shared machine, as noted on 2026-11-02; CI and `verify.sh` set it.

### 2026-11-13 — phase 0: safety net (code)

Repo only, on `claude/project-thread-jojc56`. Nothing deployed, changed on a server, or sent. PR #162 (Postgres 16 client in the worker image) was already merged. Added `better-call` as a direct dependency. `/api/health` now reports the build commit (`BUILD_COMMIT_SHA`, or a `build-commit` file the Dockerfile writes from the build arg or the `.commit` file `portal-new-deploy` already puts in the build context, `unknown` otherwise) and the worker heartbeat, and returns 503 when the heartbeat is missing or older than 180 s. The worker writes the heartbeat every 30 s into the new `worker_heartbeats` table (migration `1050`, database clock, read-only for the app role, no grant for the auth role). The worker now skips a provider's webhook processor when its key is missing instead of crashing at boot, so backups, reports and digests keep running; calls stay fail-closed because `getVoiceProvider` keeps throwing per attempt (new integration test). The e2e fixture inserts a heartbeat because no worker runs there.

Effect on deploys: `portal-new-deploy` health-checks `/api/health`, so a deploy now also needs the new worker to beat within its 90 s retry window, and it rolls back if not. The app container's Docker healthcheck also reads `/api/health`, so it shows unhealthy while the worker is down. Not verified here: the Docker image build (no Docker daemon; CI builds it), anything on the VPS.

### 2026-11-13 — phase 4 part 1: runbooks, monitoring, onboarding (code)

Repo only, on `claude/project-thread-hw2jk6`. Nothing deployed, changed on a server, or sent. Runbooks in `docs/runbooks/`: deploy, rollback, restore from backup, incident, client onboarding, monitoring (offboarding already existed), indexed in its README; `crm/scripts/decrypt-backup.ts` turns a downloaded `.dump.enc` into a plain dump for the restore drill. Monitoring: `crm/src/server/monitoring/` holds the six alert rules (dead worker, failed jobs, queue age, failed backup, stale backup, disk) as one tested function; the worker runs them every five minutes as `monitor.check`, and `crm/deploy/portal-new/monitor/portal-monitor` runs the same code from the host so a dead worker still alerts. Notices are in-app (`ops_alert`, migration `1060_ops_alert_kind`) with email only when `ADMIN_ALERT_EMAIL_ENABLED` is on. The existing onboarding form already creates client, invite draft and defaults in one transaction; this step added the browser test (`phase-4-onboarding.spec.ts`) and the day-one runbook. Phase 4 part 2 (accessibility, security review, load test) is not started.

Still needs Abdullah's yes (P4-S8): deploy this commit, install `portal-monitor` and its cron line, choose whether alert email goes on, the restore drill, and a test alert for a dead worker. Not verified: anything on the server, the Docker image build (CI), a real onboarding to a signed-in owner.


### 2026-11-13 — phase 3: client features (code)

Repo only, on `claude/project-thread-v0uvd9`. Nothing deployed, turned on, or sent. Contact page has a Messages card: conversation view plus a compose box for text and email (`sendContactMessage`, new `sendEmailToContact`). Every send passes the outbound gate; a blocked send is explained in plain words (`describeBlock`), and the preview writes no activity rows. Manual messages use module `crm`. Queued review requests now send through the gate when `REVIEW_REQUESTS_ENABLED` is on (queue `review.send`, review link from the `opm` module config `review_url`); consent loss cancels and logs, quiet hours and off switches hold. A support reply emails the client only when `SUPPORT_ALERT_EMAIL_ENABLED` and the person's own setting are both on. Migrations: `1070` lets the app and worker roles update only `status` and `completed_at` on `review_requests`; `1071` fixes the notification preference kind check (it rejected mention and support kinds). If Phase 4 also added migrations, the second to merge renumbers. Usage page cost stays hidden (tests fix the shape). Polish: documents list (empty state, readable type), contacts search placeholder, review count plural, dashboard activity time. Tests: `p3-contact-messages`, `p3-review-requests`, `p3-support-alert-email`, a unit test, and `phase-3-messages.spec.ts` (accessibility scan at 390 px and desktop on dashboard, pipeline, contacts, a contact, documents, usage, reviews; screenshots reviewed). Not verified: Docker image build, anything on the VPS, any real provider.

One commit (`Send text or email from a contact`) carries the author name `Abdullah Ahmed` because the session environment set it before the rule was applied; later commits use `abdullah-kynetic`. History was not rewritten.

## KI-036 consent guard (2026-11-13)
Repo only. Per Abdullah's yes, import commit (client and staff) no longer saves consent for opted-out or DNC people; see KI-036. Test: `tests/integration/import-consent-optout.test.ts` (fails without the fix). Nothing deployed.

### 2026-11-13 — phase 5: AI layer through OpenRouter (code)

Repo only, on `claude/project-thread-ajhhbz`. Nothing deployed, turned on, or sent; no key added; no real model or client data used. `adapters/llm/` has the interface, a fake (the only client in tests) and the OpenRouter adapter (zero-retention routing for `no_retention`, cost read from the response). `LLM_ENABLED=false` by default, and boot refuses it on without a key outside stub mode. `server/llm` is the one door: master switch, model per task (`config/llm-models.ts`, override with `LLM_MODELS`; none chosen yet), monthly cap per client (`tenants.llm_monthly_cap_cents`, default `LLM_DEFAULT_MONTHLY_CAP_CENTS`=500; set on the client page; staff notice on reaching it), usage rows (`llm_usage`, append-only, rolled up into `usage_daily.llm_cost_micros` and shown as AI cost and AI cap on `/admin/usage`), and the audit (`llm_audit`: prompt, output, subject, requester, approval). Migrations `1080` to `1082`. Features: call summaries and outcome tags (saved beside the call, never over the provider's fields; `asked_to_stop` is a label only), message drafts (pending until a person approves, then `sendContactMessage` through the gate; blocked drafts stay with the reason), lead research brief (quote must appear word for word to be applied, else a suggestion). UI cards on the call and contact pages show only while the switch is on or records exist. Eval sets and `bun run llm:eval` exist; only the dry run was done. Tests: unit (adapter, OpenRouter with mocked transport, parsers, eval harness, compliance boundary), integration `p5-llm-metering`, `p5-llm-audit`, `p5-llm-features`.

Needs Abdullah's yes: deploy, the OpenRouter key, `LLM_ENABLED` on, any real client data to a model, choosing models from a live eval run, and the default monthly cap. Not verified: anything against a real model, the Docker build (CI), anything on the server.


### 2026-11-13 — phase 6: Alex lead-to-booking chain and automations (code)

Repo only, on `claude/project-thread-06h1cw`. Nothing deployed, turned on, or sent; no real call or message; live Alex, n8n, Nora, Emily untouched. Demo-client end-to-end and webhook-signature tests; follow-up gating test (consent, DNC, quiet hours hold at send time). Removed synthetic lead handling. One-way Cal.com sync (`adapters/calendar`, `appointments/calendar-sync.ts`, fake in tests), off by default. Editable automations with version history and admin approval (migration `1083`). Onboarding provisioning (`admin/onboarding-automation.ts`: default sequences plus booking service token). n8n workflow drafts exported as JSON in `n8n/drafts/alex-lead-to-booking/` for a later yes, not imported or activated. Not verified: real Cal.com, n8n import, Docker build, VPS, any real provider. See KI-027, KI-028, KI-037.


## Phase 1 leftovers: S9 and the portal side of S10 (2026-11-13)
Repo only. Nothing deployed, no live change. Abdullah delegated approval to the coordinator.
- Stale PRs: #155 (n8n audit docs) and #145 (archived client n8n workflows) merged; #134 (lead pipeline writing to Twenty) and #151 (old portal docs, conflicts, superseded by M18-05) closed; #136 closed after the live site source (`site/`, `brand/` from `feat/positioning-remodelers` be91ac49, which contains it) was added to main. Branches `feat/brand-revamp` and `feat/positioning-remodelers` are kept. Tag pushes failed through the cloud proxy, so no archive tags exist. #113 (contact merge, F-07) stays open: the feature is not on main (needs a port; conflicts, 534 commits behind).
- Retired DEV scripts and `docs/codex/` moved to `archive/dev-retired/`; active instruction files point to the new paths.
- Website form to portal: the portal lead endpoint already existed (F-76). Added `n8n/code/website-form-to-portal-lead.js` (signing Code node) with `crm/tests/unit/website-form-lead.test.ts`, and the backup of workflow WxIh0Hw4lQodY1Xa (`n8n/workflows/active/`, added to the manifest). Not switched live: it needs a signing secret issued from the server (the admin screen is not built) and the n8n environment changed. Both are in the Mac Codex prompt.

### 2026-11-14: portal deploy, demo data, backups (server, via Abdullah's Codex)
Abdullah's yes covered four changes. (1) Deployed `0d531d8` (PR #178: staff sign-in to `/admin`, Client portals page at `/admin/portals`, roadmap archive trimmed to 48 notes); no migrations; health 200, pre-deploy dump saved. (2) Demo data was already seeded: 14 workspaces (13 clients plus `demo-kynetic-agency`) with ledger rows, CRM and OPM modules on, 0 unsafe calls. (3) Backups: bucket switched to `kynetic-portal-files`, alert on, three manual backups ok, restore drill passed (KI-034 fixed). (4) A fresh Twenty backup (db, files, config) landed in R2 through the existing `twenty-backup.sh` cron job. `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` unchanged. Twenty was not removed; its five attachments were read and judged old, so they were not copied. Runbook fixes: metrics column is `estimates_booked`; over ssh, quote so variables expand in the container; the host has no `pg_restore`; the restore drill needs a scratch-only grant for the isolation check.
### 2026-11-15 — phase 7: admin side cleanup

Repo only, on `phase-7-admin-cleanup`. Regrouped the admin menu without widening VA access; made `/admin/clients` the single client list while preserving the existing View as client start form and audit/reason rules; added client tabs; added a server-role-aware Today page; renamed the two operations pages; moved Agency alerts into admin Today; and hid, without deleting, the Agency DEV blocks. Added old-address coverage and responsive screenshots for admin Today, VA Today, the client list, and client tabs at 390 px and 1280 px. No database migration, provider flag change, live record change, deploy, server access, or real provider action. Required quick verification passed after each step; the full e2e gate was run and its exact failures are recorded in the handoff until CI completes.

### 2026-11-16 — phase 7 admin-cleanup follow-up

Repo only, on `phase-7-followup`. Today now reuses the Human dialer queue for next leads and due callbacks and displays the full agency digest with its in-app-only note. The staff menu exposes read-only Usage and Jobs/integrations to VAs, and removes only the View as client menu entry; the route, existing start form, write-mode rule, audit logging, and VA reason requirement remain. Agency operations DEV blocks stay hidden in the DOM while their routes, data, and integration coverage remain. Browser assertions use unique exact locators. No database migration, provider flag change, live record change, deploy, server access, or real provider action. `bun run verify:quick` printed `AUTOMATED CHECKS PASSED (quick)` after each follow-up item; the full e2e gate is run before the pull request.

### 2026-11-20 — unslop design pass and deploy

Branch `t3/design-finish`, deployed to production at `1d02d4d23f835ff1ae21cf82d63c19ffb169ee39` (previous image `337a1b2`). Visual pass only across every area: one stat tile, accent only on the key figure, ranked lists, ticket-stub meta, quiet nav, one type scale, named transitions. Details in `docs/coordinator/unslop-audit.md` and `design-completion.md`. The branch also carried migrations 1092 and 1093, applied on deploy. Pre-deploy dump `portal-new-pre-deploy-1d02d4d-20261120T171223Z.dump`; health 200 with database and worker ok. Not merged to main yet. A first attempt with a short sha was rejected with `bad sha`, and an unneeded rollback briefly put production on `337a1b2`.

### 2026-11-20 — codebase map and cleanup

Repo only, on `chore/ponytail-cleanup`. Built a Graphify code graph (13,091 nodes, 714 communities; AST only, no LLM); the report is `docs/map/graphify-report.md`, the graph itself stays local (`graphify-out/` is ignored, rebuild with `graphify update .`). Behavior-preserving cleanup in `crm/`: removed unused helpers, types and the data-table filter code behind them, the unused infobar and info button (about 800 lines), unused imports, and four copies of `pgCode` (now `server/db/pg-error.ts`). Verify: unit, typecheck, lint, format, build pass; integration fails only the known retention purge test (KI-043); e2e fails only the Cmd+K phone search spec, which also fails on main. Left alone on purpose: three `normalizePhone` copies that differ in what they accept, unused `signedTenantExportUrl` and `ModuleGate`.

### 2026-12-16 — T3-A: money webhook ingest, ledger, Kynetic billing tables

Branch `claude/t3-a-ledger`, repo only, nothing deployed, flags off, Stripe test mode only. Migrations 1160, 1162, 1163. New `crm/src/server/billing/` files for signature check, append-only ledger (database triggers refuse update, delete and truncate for every role), reconciliation, verified-first webhook ingest and processing, and Kynetic billing rules (no default amounts, no automatic suspension, live keys refused). Route `/api/webhooks/pay/stripe-platform` stays 404 until `PAYMENTS_WEBHOOKS_ENABLED`. Stripe API calls, the start saga, UI and worker registration wait on SPEC-3-03 (T3-B); list in `docs/saas/specs/phase-3/BUILD-NOTES.md`.
### 2026-12-16 — T2-A booking backend (Phase 2)

Branch `claude/t2-a-booking-backend`, migrations 1140 to 1143, repo only. Availability engine with services, resources, rules, exceptions, notice, horizon and buffers; a database exclusion constraint so one resource can never be double booked; confirmations, reminders, manage links and no-show follow-up (planning and sending through the existing outbound gate, flag `BOOKING_REMINDERS_ENABLED` off); hostname to tenant mapping and the Caddy ask endpoint (flag `CUSTOM_DOMAINS_ENABLED` off, no Caddy or DNS change). Notes and open items: `docs/saas/specs/phase-2/BUILD-NOTES.md`. No deploy, no provider call, no secret.
## 2026-12-16: T1-C run recorder foundation
Migrations 1110 to 1112, `crm/src/server/runs/` (withRun, redact, kind registry), job and webhook instrumentation, correlation id on enqueue and webhook_events. Tests SPEC-O1-A1, A2, A4, A5, A6, A7, A8, A9, A10, A11, A12. Gate instrumentation and screens are later threads.
## 2026-12-16 T0-B
- Flow registry and conformance suite added (`crm/tests/flow/`): 51 client rows plus L1 to L14 each PROVEN, BROKEN with KI or OFF with flag; map statuses updated. New KI-048 (not built) and KI-049 (no test).
- Isolation test now proves every `tenant_id` table (87) is checked (P0-A3). PHASE-0-PLAN count corrected from 109 to 87.
- Remodeler path gap list: `docs/saas/REMODELER-PATH-GAPS.md`.
## 2026-12-16: T1-C run recorder foundation
Migrations 1110 to 1112, `crm/src/server/runs/` (withRun, redact, kind registry), job and webhook instrumentation, correlation id on enqueue and webhook_events. Tests SPEC-O1-A1, A2, A4, A5, A6, A7, A8, A9, A10, A11, A12. Gate instrumentation and screens are later threads.

## 2026-12-16: T1-E history tab and safe data viewer
Migrations 1135 to 1137 (indexes, `audit_entity_history`, `data_viewer_views`). `crm/src/server/history/` merges activities, audit (staff only), contact decisions, message errors and runs; History card on the contact page. `crm/src/server/data-viewer/` registry with a build-failing guard for undecided tables, keyset paging, row drawer, saved views, audited capped CSV; screens `/admin/data` and `/dashboard/data`. Specs: `specs/phase-1/O-3-data-viewer.md`, notes in `BUILD-NOTES-T1-E.md`.

## 2026-12-16 T1-F
- Agency Today scoreboard on `/admin`: signed this week, calls to audit booked, audit to proposal, proposal to signed, MRR, cash collected this month, clients at risk (DN-17). No migration. Definitions and open points: `docs/saas/specs/phase-1/BUILD-NOTES-T1-F.md`.
- Flow row L6 now PROVEN (`tests/integration/agency-today-kpis.test.ts`); KI-049 list updated.

## 2026-12-16 T1-A messaging core
Migrations 1115 to 1120, stub-mode messaging core (subaccounts, numbers, A2P state, inbound match states, receipts, START, templates, cost helpers). Not built: 1-04-A5, gate cap wiring (T1-D), 1-05-A6, 1-06-A8. See specs/phase-1/BUILD-NOTES.md.

### 2026-12-16 — T2-A follow-up: booking settings and MCP tools

Branch `claude/t2-a2-booking-settings`, repo only, no migration. Settings functions and `/api/service/booking/*` routes for services, resources, weekly hours, days off and reminder or follow-up settings, plus 12 new MCP tools and optional `serviceId` and `resourceId` on the availability and booking tools. No flag, Caddy or deploy change.
- T1-F SPEC-2-11 agency wiring: audit booking moves the deal to Audit pending, no reminders to DNC prospects, Today tile counts real audit bookings, staff close-call link button. Notes in `docs/saas/specs/phase-2/BUILD-NOTES.md`.

## 2026-12-16 T4-B Composio per-client connections
- Added `crm/src/server/tool-connections/` (stub provider, allow-list, send-class block, daily cap with injectable clock, redaction), migration 1205, routes under `/api/tools`, settings page `/dashboard/settings/tools`. Tests SPEC-COMP-A1..A10. Real Composio adapter waits for Abdullah's key.

### 2026-12-16 — T3-C quotes, invoices, deposits and milestones backend (Phase 3)

Branch `claude/t3-c`, migrations 1175 to 1177, repo only. Quotes (versioned, accepted with evidence, terms hash), invoices (gapless numbers, append-only ledger postings, manual and verified payments, owner-only refund and void), deposits and milestone schedules (stage, date or acceptance triggered; a due milestone only drafts an invoice, never sends). Every customer send goes through the outbound gate; flags `QUOTES_SEND_ENABLED`, `INVOICES_SEND_ENABLED`, `REFUNDS_ENABLED` default off. Hourly `money.sweep` job. Deviations and questions: `docs/saas/specs/phase-3/BUILD-NOTES-T3-C.md`. No deploy, no provider call, no secret.

### 2026-12-17 — T3-D quotes and invoices screens and customer link pages (Phase 3)

Branch `claude/t3-d`, no migration, repo only. Public quote and invoice pages (accept form, pay link, return-from-processor check that only reads), staff quote, invoice and payment-schedule screens under `/dashboard/money`. Browser tests: 44 px controls and axe at 390 and 1280 px. Notes: `docs/saas/specs/phase-3/BUILD-NOTES-T3-D.md`. No deploy, no provider call, no secret.

### 2026-12-17: T4-A2 hook replay, failure alert, recipe settings screen, emit points (Phase 4)

Branch `claude/project-thread-h4oqgn`, migration 1360, repo only. `call.missed` and `appointment.no_show` now emit; failed n8n pushes keep an ids-only envelope and can be replayed from the admin Lead webhooks page; `monitor.check` alerts when a client has more than 3 failed pushes in an hour; `/dashboard/settings/automations` has a recipe settings form per recipe (owner save, staff read-only, test send disabled in stub mode). Notes and questions: `docs/saas/specs/phase-4/BUILD-NOTES-T4-A2.md`.

### 2026-12-17: T3-E usage rebilling, collections, tax (#358) and T6-D broadcast screens (#361)

Landing thread, branch `claude/project-thread-17qa25`, repo only, not deployed. #358: migrations 1370 to 1372 (renumbered above main's 1360), usage rebilling preview and approval, collections drafts with owner approval and gate-checked sends, tax settings and tax reversal on refunds; flags `USAGE_REBILL_ENABLED` and `COLLECTIONS_SEND_ENABLED` off. Also fixed the primary button hover colour (it now uses the tenant's contrast-checked `--primary-hover`), which was the cause of the red review-link axe test on main. #361: broadcast list, builder (audience, content, review) and report screens, `email.upgrade_recommended` alert, finish estimate, read-only broadcast routes and MCP tools; no migration. Notes: `docs/saas/specs/phase-3/BUILD-NOTES-T3-E.md`, `docs/saas/specs/phase-6/BUILD-NOTES-T6-D.md`.

### 2026-12-17: T7-A custom domains (Phase 7, SPEC-7-05)

Branch `claude/project-thread-6qnts1`, migration 1381, repo only, not deployed, flag `CUSTOM_DOMAINS_ENABLED` off. DNS verification (TXT token, CNAME or our own address, private-address and CAA checks) with stub DNS and TLS, certificate probe, verify, probe and sweep jobs, custom-host routing in `proxy.ts` (own public pages only, same 404 otherwise, no cookies, 308 to the primary host), ask endpoint rate limit, and the Settings > Domains screen with every section 10 state. Tests SPEC-7-05-A1 to A15. Caddy, firewall and DNS steps for Abdullah and open questions: `docs/saas/specs/phase-7/BUILD-NOTES-T7-A.md`; runbook `docs/runbooks/custom-domains.md`.

### 2026-12-17: T7-B platform admin part 1 (Phase 7, SPEC-7-08)

Branch `claude/project-thread-mupdvh`, migration 1400, repo only, not deployed, flag `PLATFORM_SIZE_SNAPSHOT_ENABLED` off. Client health cards (usage against caps, last good backup, outbound stop, failed jobs and webhooks, web addresses, database size), DB size report with CSV, admin-only suspend and resume by typed slug, nightly size job and a stale-snapshot monitoring rule. Tests SPEC-7-08 A1 to A6, A13 to A16, I1 to I3. Questions: `docs/saas/specs/phase-7/BUILD-NOTES-T7-B.md`.

### 2026-12-17: T7-B client deletion, part 2 (Phase 7, SPEC-7-08)

Branch `claude/project-thread-mupdvh`, migration 1401, repo only, not deployed, flag `TENANT_DELETE_ENABLED` off. Guarded client deletion: every check (protected clients, legal hold, offboarded and past the date, recordings note, good backup after offboarding, export downloaded, no open request, no queued jobs), typed `DELETE <slug>`, a resumable job that removes the file prefix then each client table in schema order, and the request row kept as the deletion certificate. Tests SPEC-7-08 A7 to A12 and A17 on the test database only. Questions 6 to 8: `docs/saas/specs/phase-7/BUILD-NOTES-T7-B.md`.

### 2026-12-17: T7-B scale and cost review, part 3 (Phase 7, SPEC-7-10)

Branch `claude/project-thread-mupdvh`, migration 1402, repo only, not deployed, nothing run against staging or production. Load-test CLI `bun run scale:test` with a guard (allow-listed hosts, stub providers, outbound off), deterministic synthetic clients, `dashboard_read` and `lead_intake` scenarios, a provider audit, a run log and cleanup through the deletion job. Per-client cost report (API, CSV, `bun run cost:report`, Cost tab). Tests SPEC-7-10 A1 to A3, A6 to A10, A13, I1; A4, A5, A11, A12 deferred to staging. Runbook `docs/runbooks/load-test.md`; questions 9 to 13 in `docs/saas/specs/phase-7/BUILD-NOTES-T7-B.md`.


### 2026-12-23: S4-A2 AI receptionist, inbound only (SPEC-S4-A2)

Branch `claude/s4-a2`, migration 1570, repo only, not deployed, flag `AI_RECEPTIONIST_ENABLED` off, module `ai_receptionist` added and switched on for no client. Settings (answer mode, greeting, what it may say, handoff number, escalation words), call log and ordered transcript through a stub voice provider with one inbound-only method. Escalation hands off or asks for a callback; price questions always become a callback and never get a number. A "needs a person" list keeps every handed-off call until staff review it. A test reads the module source and the provider to prove it cannot place a call. No Retell or ElevenLabs write. Spec: `docs/saas/specs/stage4/SPEC-S4-A2-ai-receptionist.md`.
