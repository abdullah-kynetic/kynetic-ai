# Portal hand-off status (2026-12-17)

Written for the coordinator that picks up the portal build from main. Facts only, read on 2026-12-17 at about 22:10 UTC.

## Main

- Main is at `fa3d3d91` (merge of #375), plus this file. The last fully checked commit is `84f35e1b` (merge of #373): crm-ci passed every job there (check: typecheck, lint, format, unit, integration, build, image and deploy script rehearsal; e2e: 320 browser tests). The crm-ci run for `fa3d3d91` was still going when this file was written; check it first.
- Production still runs `9574f06a`. Main is 59 merged PRs and 68 new migration files ahead of it. A deploy needs Abdullah's explicit yes (CLAUDE.md).
- Spec-trace passes on main (`cd crm && bun scripts/spec-trace.ts`).

## Merged since production (by PR number)

- #304: T6-A: email suppression scope, unsubscribe and bounce handling (SPEC-6-04)
- #305: T3-A: money webhook ingest, ledger and Kynetic billing tables
- #315: T1-D: missed-call text-back v2, autonomy limits, held sends, recording policy
- #316: T1-E: History tab and safe data viewer
- #317: Add two-way inbox and staff runs screens (T1-B)
- #320: Booking settings, service API and MCP tools (T2-A follow-up)
- #321: T2-B: public booking page and API (SPEC-2-02)
- #322: Gate refusals record the rule version; fix duplicate import in worker.ts
- #323: T1-D: carry AI-stop flag across contact merge
- #324: Inbox follow-up: snooze, shortcuts, send rate limit
- #325: T2-B: booking page browser tests and close-call link (SPEC-2-02, SPEC-2-11)
- #326: Record T2-B status in BUILD-EXECUTION
- #327: SPEC-2-11 agency booking wiring (T1-F)
- #328: Per-client Composio tool connections (T4-B)
- #329: Forms backend: consent record per submission (T5-A)
- #330: T4-A: gated send, hook v2, recipe settings, run log-back
- #331: T6-A: public unsubscribe routes (SPEC-6-04)
- #332: T6-C: PWA and mobile field mode
- #333: T4-C part 1: human approval checkpoints (SPEC-4-08)
- #334: T3-C: quotes, invoices, deposits and milestones backend
- #335: T5-B: surveys, landing pages and public surface checks
- #336: T6-A: sending domains and senders (SPEC-6-01)
- #337: T6-A: platform email budget and deliverability monitor (SPEC-6-02, 6-06)
- #338: ci: pull base images from ECR Public mirror (Docker Hub 429s)
- #339: docs: coordinator plan and status truth pass (Dec 17)
- #340: ci: stop the last Docker Hub pulls (Dockerfile syntax line, Oracle trial builds)
- #341: T4-D: remodeler recipe SOPs as ICM stage folders
- #342: T3-F: Kynetic billing start in Stripe test mode, grace job, money replay route
- #343: T0-T: spec trace covers phases 1 to 7
- #344: Email broadcasts: gated sender, segments, jobs and webhook feed (SPEC-6-02)
- #345: T6-C: status line after merge
- #346: T1-G: close Phase 1 texting and calls gaps
- #347: T2-D: staff calendar busy time and booking analytics (SPEC-2-05, 2-09, 2-11)
- #348: T4-B2: Composio callback route (flag off), tools.health job, Connected tools tab
- #349: T3-D: quotes and invoices screens and customer link pages
- #350: ci: raise crm-ci check job timeout to 35 minutes
- #351: Fix the flaky History 390 px and pipeline drag browser tests
- #352: T2-E: calendar moves, manage link page, booking settings, review link and Google review feed backend
- #353: T5-C part 1: form submission pipeline, consent evidence, embed origins
- #354: T5-C part 2: form file uploads behind a flag (SPEC-5-06)
- #355: Agent runtime and evaluation (SPEC-4-07, 4-09), T4-C2 part 1
- #356: Coordinator plan: record the flaky test fixes from #351
- #357: T4-A2: hook replay and failure alert, recipe settings screen, call.missed and no-show events
- #358: T3-E: usage rebilling, collections and tax notes (Phase 3)
- #359: MCP and API parity for Phase 4 (SPEC-4-10), T4-C2 part 2
- #360: T6-B part 1: email templates, tracked links and gated sequence email steps
- #361: T6-D: email broadcast screens, upgrade alert and read-only tools
- #362: docs: T3-E and T6-D build log
- #363: Phase 5 tests: survey isolation and invitation gate, keyboard completion, reflow clipping and target width
- #364: T7-A: custom domains, DNS verification, certificate probe and Domains screen (SPEC-7-05)
- #365: docs: T6-B part 1 status line and progress entry
- #366: T6-B part 2: email template list and block editor (SPEC-6-05-A10)
- #368: T7-B part 1: client health, database size, suspend and resume
- #369: docs: T6-B part 2 status line and progress entry
- #370: docs: D-2 triage of open PRs #275, #277, #276, #265, #113
- #371: Phase 6 email follow-ups: template list scope and MCP tool, 13-month click retention
- #373: T5-C part 3: Forms tab screens and hosted form browser checks
- #374: T7-B part 2: guarded client deletion (SPEC-7-08 A7-A12, A17)
- #375: T7-B part 3: load test guard and per-client cost report (SPEC-7-10)

## Open PRs and why they are open

- #367 Phase 4 to 6 leftovers (page images, weekly audit, waivers, Email sending settings, AI runs and Recipe quality screens). Its own thread is still working it: it was fully green twice, then each merge to main gave it new conflicts, which the thread cleared. After #375 merged at about 22:00 UTC it had conflicts with main again. Merge it once the latest commit is fully green with no conflicts.
- #113, #265, #276, #277: older PRs that wait on Abdullah (see the last section). Leave them alone.
- Closed: #372, a duplicate booking test fix, because #354 already carried it.

## TRACE-PENDING (acceptance ids with no test yet, on main)

| Phase | Ids | Tested | Pending | List |
|---|---|---|---|---|
| 0 | see `docs/saas/TRACE-PENDING.txt` | | 7 | `docs/saas/TRACE-PENDING.txt` |
| 1 | 112 | 112 | 0 | `docs/saas/specs/phase-1/TRACE-PENDING.txt` |
| 2 | 102 | 95 | 7 | `docs/saas/specs/phase-2/TRACE-PENDING.txt` |
| 3 | 95 | 85 | 10 | `docs/saas/specs/phase-3/TRACE-PENDING.txt` |
| 4 | 76 | 73 | 3 | `docs/saas/specs/phase-4/TRACE-PENDING.txt` |
| 5 | 88 | 83 | 5 | `docs/saas/specs/phase-5/TRACE-PENDING.txt` |
| 6 | 83 | 78 | 5 | `docs/saas/specs/phase-6/TRACE-PENDING.txt` |
| 7 | 49 | 41 | 8 | `docs/saas/specs/phase-7/TRACE-PENDING.txt` |

## Flags still off (each needs Abdullah's yes to turn on)

- `GOOGLE_CALENDAR_SYNC_ENABLED`: waits on the Google OAuth app (OQ-3, KI-051).
- `USAGE_REBILL_ENABLED`: waits on rebill prices (DN-11, DN-19).
- `COLLECTIONS_SEND_ENABLED`: waits on collections wording (OQ-3-05, lawyer).
- `AGENTS_ENABLED`: waits on model choice, a passing eval and a recipe approval (T4-C2 questions).
- `CUSTOM_DOMAINS_ENABLED`: waits on the Caddy on-demand TLS block, `HOST_ASK_SECRET` and DNS steps (T7-A).
- `FORM_UPLOADS_ENABLED` (new in #354) `PLATFORM_SIZE_SNAPSHOT_ENABLED` (new in #368) and `TENANT_DELETE_ENABLED` (new in #374; turn on only while one approved deletion runs) also ship off.
- Full list with owners: `docs/saas/FLAG-REGISTRY.md`.

## Where Abdullah's open questions are

Each file below has a "Questions" or "Open questions" section unless noted.

- Phase 1: `docs/saas/specs/phase-1/BUILD-NOTES.md` (T1-A), `BUILD-NOTES-T1-D.md`, `BUILD-NOTES-T1-E.md`, `BUILD-NOTES-T1-G.md` (OQ-1-04-1 default and the three recipe questions: S12 send type, bid follow-up on Quoted, S5 setting placement).
- Phase 2: `docs/saas/specs/phase-2/BUILD-NOTES.md` (Open questions; OQ-3 Google calendar KI-051, OQ-4 Google reviews KI-052).
- Phase 3: `docs/saas/specs/phase-3/BUILD-NOTES-T3-C.md`, `BUILD-NOTES-T3-E.md` (rebill prices DN-11/DN-19, OQ-3-05 collections wording, OQ-3-11, OQ-3-12, OQ-3-14, tax cap 3000 vs 2500, Broadcasts menu spot, Q-9), `BUILD-NOTES.md` (T3-A "Still open"; OQ-T3A-1 tenant zero; SPEC-3-02-A10 manual Stripe test).
- Phase 4: `docs/saas/specs/phase-4/BUILD-NOTES-T4-A2.md` (consent.changed, test push to client n8n, 30-day delivery cleanup), `BUILD-NOTES-T4-C2.md` (model and paid eval, AI disclosure wording, one-press send, MCP send tool, staff-only writes, quality bar).
- Phase 5: `docs/saas/specs/phase-5/BUILD-NOTES.md` (questions under T5-A, T5-C part 1 and T5-C part 3; part 3 asks whether Forms belongs under Leads or in its own sidebar area).
- Phase 6: `docs/saas/specs/phase-6/BUILD-NOTES-T6-B.md` (Q-13 marketing sequence switch, template delete notice, text opt-out stopping email, staff editing templates, agent writes to templates), `BUILD-NOTES-T6-C.md` ("Not done (needs Abdullah or later work)"), `BUILD-NOTES-T6-D.md`.
- Phase 7: `docs/saas/specs/phase-7/BUILD-NOTES-T7-A.md` (Caddy, firewall and DNS steps plus questions), `BUILD-NOTES-T7-B.md` (13 questions; SPEC-7-10 A4, A5, A11 and A12 wait for staging load runs).
- Cross-phase: `docs/saas/DECISIONS-NEEDED.md` (DN list), Composio callback secret (`docs/STATUS.md` item 12).

## Other things the next coordinator should know

- The repo is public. A likely real Cal.com key sits in git history (Phase 0 audit, `docs/saas/specs/phase-0/secrets-scan-report.md`); rotating it is Abdullah's step.
- `deploy/prod/verify-deploy.sh` does not exist; deploy verification is manual.
- Old PRs #113, #265, #276, #277 wait on Abdullah (close #113 as superseded; #276 holds prospect numbers and pricing in a public repo; copy two lines from #265 then close; keep #277 until he decides). Nobody deleted branches.
- The booking axe test SPEC-2-02-A11 failed main CI between about noon and 3 PM Chicago because it used today's slots; #354 fixed it.
- Flaky browser tests to watch: SPEC-6-08-A1; SPEC-2-04-A6 (calendar at 390 px, strict mode finds two "Week view needs a wider screen." texts); SPEC-6-02-A12 (broadcast report axe aria-roles at 1280 px). The last two failed main CI on 917ad771 and passed on the same code in #373 and on 84f35e1b.
