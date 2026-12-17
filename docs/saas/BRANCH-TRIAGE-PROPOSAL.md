# Branch triage proposal (read-only)

Date: 2026-12-15. Nothing was deleted, moved or changed. 248 remote branches are not contained in `origin/main`. Counts and categories come from git and the GitHub pull request list (280 PRs read).

## Summary

| Category | Count | Proposed action (needs Abdullah's yes) |
|---|---|---|
| A: PR merged (content likely in main; confirm by diff before any cleanup) | 104 | Verify the branch diff against main is empty or superseded, tag the tip as `archive/<name>`, then delete the branch |
| B: open PR (keep) | 7 | Keep |
| C: release or archive line (keep, decide with DN-12) | 1 | Keep; resolve with the production line decision (DN-12) |
| D: PR closed without merge (review, then archive tag) | 84 | Read the PR reason; archive tag, then delete |
| E: no PR, older than Nov 2026 (review for archive) | 31 | Read each; archive tag, then delete the ones with no value |
| F: no PR, recent (keep until reviewed) | 21 | Keep until a person has looked |

How to do cleanup safely (when approved): never rewrite `main`; make an annotated tag `archive/<branch>` at the tip first so nothing is lost; delete in small batches; keep a CSV of name, tip sha and tag.


## A: PR merged (content likely in main; confirm by diff before any cleanup) (104)

| Branch | Last commit | Author | Ahead of main | PR | Last subject |
|---|---|---|---|---|---|
| claude/b1-mcp-server | 2026-11-21 | Abdullah Ahmed | 1 | #239 merged | Add write and delete MCP tools for contacts and tasks |
| chore/ponytail-cleanup | 2026-11-20 | abdullah-kynetic | 1343 | #211 merged | Merge remote-tracking branch 'origin/main' into chore/ponytail-cleanup |
| claude/project-thread-6qyb8t | 2026-11-20 | abdullah-kynetic | 1256 | #209 merged, #208 merged, #207 merged, #181 merged, #180 merged, #179 merged, #177 merged | Docs: log the new legal pages, booking link and hidden Remodelers page |
| claude/project-thread-nhv7o3 | 2026-11-20 | Abdullah Ahmed | 1340 | #210 merged | Merge remote-tracking branch 'origin/main' into claude/project-thread- |
| fix/retention-test-clock | 2026-11-20 | abdullah-kynetic | 1336 | #212 merged | Update stale Cmd+K selector in F-37 e2e test |
| claude/fix-service-test-flakes | 2026-11-17 | abdullah-kynetic | 1237 | #193 merged | Tests: seed service metrics with the tenant-local date, widen the lead |
| claude/mcp-tool-definitions | 2026-11-17 | abdullah-kynetic | 1248 | #204 merged | Add MCP tool definitions for every service API route |
| claude/nextjs-security-upgrade | 2026-11-17 | abdullah-kynetic | 1240 | #196 merged | Upgrade Next.js 16.4.2 to 16.4.6 (GHSA-mfr8-8qww-v76h) |
| claude/redesign-admin-today | 2026-11-17 | abdullah-kynetic | 1247 | #195 merged | Admin Today: plain-English headline, four numbers, one button per bloc |
| claude/redesign-clients | 2026-11-17 | Abdullah Ahmed | 1248 | #197 merged | Merge remote-tracking branch 'origin/main' into claude/redesign-client |
| claude/redesign-money | 2026-11-17 | abdullah-kynetic | 1247 | #205 merged | Restyle Money pages: usage totals, finance KPIs and tabs, tokenized ch |
| claude/redesign-prospecting | 2026-11-17 | abdullah-kynetic | 1245 | #201 merged | Prospecting: agency workspace overview and tab bar restyled with the d |
| claude/redesign-sales | 2026-11-17 | abdullah-kynetic | 1248 | #203 merged | Make the sales redesign spec tolerate leads created by other specs |
| claude/service-api-call-log | 2026-11-17 | abdullah-kynetic | 1240 | #198 merged | Service API: POST call-log (records a human-dialed call outcome on the |
| claude/service-api-deal-stage | 2026-11-17 | abdullah-kynetic | 1245 | #200 merged | Add service API deal stage move (POST /api/service/deals/{id}/stage) |
| claude/service-api-notes | 2026-11-17 | abdullah-kynetic | 1247 | #199 merged | Merge remote-tracking branch 'origin/main' into claude/service-api-not |
| claude/service-api-pr3 | 2026-11-17 | abdullah-kynetic | 1239 | #194 merged | Service API: tasks, calls and appointments reads |
| claude/service-api-tasks-write | 2026-11-17 | abdullah-kynetic | 1247 | #202 merged | Add service API task create and update (POST /api/service/tasks, PATCH |
| codex/fix-build-7ff2a53 | 2026-11-17 | abdullah-kynetic | 1251 | #206 merged | Fix crm-only production build context after MCP tests |
| work | 2026-11-17 | abdullah-kynetic | 1251 | #123 merged, #122 merged, #121 merged | Fix crm-only production build context after MCP tests (#206) |
| claude/redesign-design-system | 2026-11-16 | abdullah-kynetic | 1243 | #191 merged | Merge main into redesign stack (keep tasks:read and calls:read scopes  |
| claude/redesign-shell-switcher | 2026-11-16 | abdullah-kynetic | 1247 | #192 merged | Admin Today: plain-English headline, four numbers, one button per bloc |
| claude/service-api-pr2 | 2026-11-16 | abdullah-kynetic | 1236 | #190 merged | Service API: contacts list, contact activities, pipelines and deals re |
| docs/playbook-icp | 2026-11-16 | abdullah-kynetic | 1236 | #189 merged | docs: add Kynetic ICP (approved 2026-11-16) |
| phase-7-followup | 2026-11-16 | abdullah-kynetic | 1230 | #186 merged | Fix Today summary dark-mode contrast |
| claude/project-thread-njdyib | 2026-11-15 | abdullah-kynetic | 1212 | #184 merged, #183 merged, #182 merged, #178 merged | Add phase 7: admin side cleanup |
| phase-7-admin-cleanup | 2026-11-15 | abdullah-kynetic | 1222 | #185 merged | Match the agency gate test to the current block reason |
| phase-7-usage-admin-only | 2026-11-15 | abdullah-kynetic | 1232 | #187 merged | Keep Usage in the admin-only menu |
| claude/project-thread-06h1cw | 2026-11-13 | abdullah-kynetic | 1001 | #174 merged | Cover automation_versions in the table list and isolation fixture |
| claude/project-thread-2yekry | 2026-11-13 | abdullah-kynetic | 980 | #172 merged | Record phase 4 part 2 in the build log |
| claude/project-thread-ajhhbz | 2026-11-13 | abdullah-kynetic | 990 | #173 merged | Add AI help to the call and contact pages, fixtures and build log |
| claude/project-thread-bq8q2c | 2026-11-13 | abdullah-kynetic | 1016 | #176 merged, #169 merged, #168 merged | Back up the website form workflow and add the portal lead signing node |
| claude/project-thread-hhtbv6 | 2026-11-13 | abdullah-kynetic | 1014 | #175 merged, #167 merged | Document how to run the archive import on the server |
| claude/project-thread-hw2jk6 | 2026-11-13 | abdullah-kynetic | 963 | #170 merged | Merge main into phase 4 part 1 |
| claude/project-thread-jojc56 | 2026-11-13 | abdullah-kynetic | 944 | #166 merged | List worker_heartbeats in the schema table test |
| claude/project-thread-sjodi0 | 2026-11-13 | abdullah-kynetic | 939 | #165 merged, #164 merged | Add the two-thread run schedule to the phase README |
| claude/project-thread-v0uvd9 | 2026-11-13 | Abdullah Ahmed | 975 | #171 merged | Merge main into phase 3, renumber migrations to 1070 and 1071 |
| claude/project-thread-10bzts | 2026-11-12 | abdullah-kynetic | 933 | #162 merged | Make the portal the source of truth and remove the Twenty step-3 scrip |
| claude/project-thread-bv3a0b | 2026-11-12 | abdullah-kynetic | 929 | #161 merged | Add STAFF_EMAIL_LOGIN: staff sign in by emailed code with a 30 day ses |
| claude/project-thread-tpfrfv | 2026-11-11 | abdullah-kynetic | 917 | #155 merged | n8n audit: add Twenty as back-end CRM addendum |
| feat/industry-templates | 2026-11-11 | Abdullah Ahmed | 915 | #153 merged | Fix industry template e2e assertion |
| fix/client-page-gaps | 2026-11-11 | Abdullah Ahmed | 913 | #152 merged | Fix client page data gaps |
| lane-a/a1-reviews-referrals-usage | 2026-11-11 | abdullah-kynetic | 927 | #159 merged | Merge main into lane-a/a1-reviews-referrals-usage |
| lane-b/admin-gap-charts | 2026-11-11 | abdullah-kynetic | 919 | #158 merged | Finish admin gap batch 2: fix attempt fixtures, format, mark audit row |
| lane-b/admin-gap-reaudit | 2026-11-11 | abdullah-kynetic | 921 | #160 merged | Record Lane B batch 3 re-audit: all Spec 02 rows done, parked decision |
| cursor/admin-ops-safety-123d | 2026-11-10 | abdullah-kynetic | 909 | #149 merged | Add admin pause, usage, and offboarding. |
| cursor/agency-sales-tools-6066 | 2026-11-10 | abdullah-kynetic | 907 | #150 merged | Refresh batch 4 screenshots after the rebase onto main. |
| cursor/batch-2-client-workspace-2302 | 2026-11-10 | abdullah-kynetic | 911 | #148 merged | Add the client workspace pages for dashboard, appointments, and suppor |
| cursor/portal-ops-fixes-45f8 | 2026-11-10 | abdullah-kynetic | 901 | #146 merged | Record the portal ops fixes in status and known issues. |
| cursor/portal-systems-library-a5c5 | 2026-11-10 | abdullah-kynetic | 903 | #147 merged | Add per-client systems, a template library, and the 30-day guarantee. |
| archive/n8n-clients-2026-11-09 | 2026-11-09 | abdullah-kynetic | 896 | #145 merged | Archive Seekers Youth and Porchlight Card n8n workflows |
| claude/project-thread-u651f6 | 2026-11-09 | Abdullah Ahmed | 780 | #139 merged | docs: add STATUS entry point, mark old plan docs superseded |
| cursor/docs-authority-reconcile-1883 | 2026-11-09 | abdullah-kynetic | 785 | #140 merged | docs: date this reconciliation Nov 8 PST |
| cursor/portal-auth-otp-qr-2f76 | 2026-11-09 | abdullah-kynetic | 898 | #144 merged | Redirect anonymous admin page visits to sign-in. |
| cursor/single-portal-line-3d91 | 2026-11-09 | abdullah-kynetic | 894 | #143 merged | Run the synthetic browser server in stub mode |
| docs/mark-completion-plan-historical | 2026-11-09 | abdullah-kynetic | 873 | #142 merged | docs: mark COMPLETION-PLAN historical, not the operating plan |
| fix/twenty-key-crm-tier-labels | 2026-11-09 | Abdullah Ahmed | 788 | #141 merged | style: format relabelled admin screens with oxfmt |
| claude/project-thread-h4glus | 2026-11-08 | abdullah-kynetic | 777 | #138 merged | docs: link the canonical Twenty roadmap from progress and build plan |
| claude/project-thread-rt9a7y | 2026-11-08 | Abdullah Ahmed | 775 | #137 merged | Record 2026-11-08 status check: live portal still open, Alex not live, |
| claude/project-thread-bo1kyr | 2026-11-03 | abdullah-kynetic | 745 | #133 merged, #132 merged, #130 merged | docs: log pitch-client replacement and VPS deploy gotcha |
| claude/project-thread-dki7kp | 2026-11-03 | abdullah-kynetic | 751 | #135 merged | Let the super admin start view-as without a typed reason |
| claude/project-thread-hw79tb | 2026-11-03 | abdullah-kynetic | 741 | #131 merged | fix(portal): show guidance instead of 404/500 on staff and agency sub- |
| claude/portal-new-deploy-tooling | 2026-11-02 | abdullah-kynetic | 733 | #129 merged | fix(deploy): sudoers rule uses 'deploy *' (this sudo rejects char-clas |
| claude/project-thread-qyeivs | 2026-11-02 | abdullah-kynetic | 729 | #127 merged, #126 merged, #125 merged, #124 merged | Add seed for 13 real-business client workspaces (public facts only) |
| claude/remove-old-portal | 2026-11-02 | abdullah-kynetic | 730 | #128 merged | Record DC-TBD-16 and point to the last commit holding portal/ |
| docs/alex-elevenlabs-config | 2026-10-28 | abdullah-kynetic | 567 | #120 merged | providers: refresh Alex ElevenLabs snapshot after 2026-10-28 fixes |
| m0/app-from-starter | 2026-10-26 | abdullah-kynetic | 187 | #45 merged | docs: mark M0-01 done in BUILD_PLAN |
| m0/gate | 2026-10-26 | Abdullah Ahmed | 263 | #72 merged | M0-28: gate fixes, TESTING statuses and resume notes |
| claude/project-thread-i6rpsu | 2026-10-25 | abdullah-kynetic | 161 | #40 merged | docs: README decision range D-025; add providers/CONTEXT.md |
| docs/approve-gap-pricing | 2026-10-25 | abdullah-kynetic | 182 | #43 merged | docs: unblock M6-01/M6-02 and update review summary and build plan |
| docs/can-contact-signature | 2026-10-25 | abdullah-kynetic | 177 | #42 merged | docs: Twenty push is Later; metric definitions reopened as UNRESOLVED; |
| docs/crm-portal-build-docs | 2026-10-25 | abdullah-kynetic | 174 | #41 merged | docs: point to docs/source; record spec re-check |
| docs/final-consistency-check | 2026-10-25 | abdullah-kynetic | 184 | #44 merged | docs: drop stale 'proposals' wording from BUILD_PLAN open items |
| chore/icm-system-map | 2026-10-22 | abdullah-kynetic | 137 | #35 merged | tools: header on the copyable workflow file |
| claude/project-thread-w58kqu | 2026-10-22 | Abdullah Ahmed | 137 | #33 merged | lead_engine: drop ad spend columns from export and Twenty payload |
| claude/modest-thompson-h9atoy | 2026-10-21 | Abdullah Ahmed | 131 | #32 merged | Add census filter and run lead_enrich on the remaining 18 DFW roofers |
| chore/portal-bot-deploy | 2026-10-18 | abdullah-kynetic | 66 | #19 merged | portal: runbook for deploying through the deploy bot |
| docs/decisions-d022-ki010 | 2026-10-18 | abdullah-kynetic | 98 | #22 merged | docs: D-022 deploy path and bot key decision; close KI-010 |
| docs/ki009-go-live-approved | 2026-10-18 | abdullah-kynetic | 100 | #23 merged | docs: record go-live approval for Outbound Speed to Lead (KI-009) |
| docs/progress-2026-10-18 | 2026-10-18 | abdullah-kynetic | 110 | #26 merged | docs: context file records sign-in behavior, VPS state and the n8n sel |
| docs/twenty-sync-2026-10-18 | 2026-10-18 | abdullah-kynetic | 112 | #27 merged | docs: note the Twenty updates and task 3.10 for 2026-10-18 |
| feat/n8n-backup | 2026-10-18 | abdullah-kynetic | 115 | #28 merged | n8n: first backup of the 52 cloud workflows (provisional active/archiv |
| feat/n8n-backup-refresh | 2026-10-18 | abdullah-kynetic | 117 | #30 merged | n8n: verify full cloud backup, save demo data table and credential inv |
| feat/portal-invite-auto-signin | 2026-10-18 | abdullah-kynetic | 107 | #25 merged | portal: remove unused import in invite sign-in test |
| feat/portal-login-two-step | 2026-10-18 | abdullah-kynetic | 102 | #24 merged | portal: two-step admin login and 30-day remember-this-device |
| chore/repo-reorg | 2026-10-17 | abdullah-kynetic | 62 | #17 merged | brand-profile skill name matches its folder; record Alex LLM ID |
| chore/track-voice-bake-off | 2026-10-17 | abdullah-kynetic | 66 | #18 merged | Record D-020 (retry cadence as built) and the Oct 20 dialing start |
| docs/portal-dns-resend-fix | 2026-10-17 | abdullah-kynetic | 96 | #21 merged | docs: portal DNS and Resend are set; update KI-006 and context |
| docs/self-hosted-twenty | 2026-10-17 | abdullah-kynetic | 53 | #14 merged | Document the move to self-hosted Twenty at crm.kyneticai.com |
| portal-auth-phase1 | 2026-10-17 | abdullah-kynetic | 94 | #20 merged | portal: fix a sentence in the recovery codes docs |
| claude/commit-identity | 2026-10-16 | abdullah-kynetic | 51 | #16 merged | CLAUDE.md: commit identity and merge-commit rule |
| portal | 2026-10-16 | abdullah-kynetic | 48 | #15 merged | portal: stop tracking the local dev-db log |
| cursor/repo-declutter-4c93 | 2026-10-13 | Cursor Agent | 42 | #13 merged | Drop the accidental retell.py bytecode file |
| claude/inspiring-wozniak-95ayri | 2026-10-09 | Claude | 60 | #11 merged | Docs: progress log for session 3b (Vapi side experiment, knowledge bas |
| claude/log-d009-rebuild | 2026-10-06 | Claude | 38 | #10 merged | Correct D-010: outbound prompt source is SOURCE TEMPLATE 05, not a mer |
| claude/resolve-1-2-voice | 2026-10-05 | Claude | 34 | #9 merged | Resolve 1.2: keep Emily's voice as 11labs-Cimo |
| claude/resolve-ki-001 | 2026-10-04 | Claude | 32 | #8 merged | Resolve KI-001: Cal.com key rotated and confirmed on Emily's Cal tools |
| claude/build-log-docs-step | 2026-10-03 | Claude | 27 | #6 merged | Add docs update step to build-log skill |
| claude/cleanup-round-2 | 2026-10-03 | Claude | 30 | #7 merged | Restore Quick Lookup table in skills-breakdown with kept skills only |
| claude/docs-memory-files | 2026-10-03 | Claude | 21 | #3 merged | Add docs memory files and Read first section in CLAUDE.md |
| claude/repo-cleanup | 2026-10-03 | Claude | 25 | #5 merged | Remove unused skills and empty folders |
| claude/retell-permission-rule | 2026-10-03 | Claude | 20 | #4 merged | Allow python tools/retell.py commands in project settings |
| claude/emily-build-cloud-setup | 2026-09-29 | Abdullah | 19 | #2 merged | Update Emily handoff: Sep 29 live state, agent access list, cloud cred |
| claude/kynetic-ai-status-wi4pyp | 2026-09-04 | Claude | 31 | #1 merged | Rename SeldonFrame to Kynetic OS across all UI-facing text |

## B: open PR (keep) (7)

| Branch | Last commit | Author | Ahead of main | PR | Last subject |
|---|---|---|---|---|---|
| release/aa-sidebar-pricing-followups | 2026-12-01 | abdullah-kynetic | 12 | #280 open | Keep Away mode and Connections out of the shop sidebar. |
| claude/project-thread-coe5pu | 2026-11-30 | Abdullah Ahmed | 1 | #277 open | Add Audatex estimate intake for the shop module, behind a flag |
| claude/project-thread-769e57 | 2026-11-27 | Abdullah Ahmed | 1 | #276 open | Add Edwin scope-of-work call prep |
| claude/project-thread-eps3ho | 2026-11-26 | abdullah-kynetic | 2 | #275 open | Format the proposal pricing change with oxfmt |
| release/aa-sidebar-pricing | 2026-11-26 | abdullah-kynetic | 4 | #279 open | Format the proposal pricing change with oxfmt |
| shop/final-report | 2026-11-25 | Abdullah Ahmed | 1 | #265 open | Record phase F CI result in the AA shop report |
| claude/project-thread-znekbs | 2026-10-26 | abdullah-kynetic | 273 | #113 open | M1-08: DC-112, TESTING, DATABASE and BUILD_PLAN status |

## C: release or archive line (keep, decide with DN-12) (1)

| Branch | Last commit | Author | Ahead of main | PR | Last subject |
|---|---|---|---|---|---|
| dev/codex-setup | 2026-11-08 | abdullah-kynetic | 874 | - | Merge pull request #142 from abdullah-kynetic/docs/mark-completion-pla |

## D: PR closed without merge (review, then archive tag) (84)

| Branch | Last commit | Author | Ahead of main | PR | Last subject |
|---|---|---|---|---|---|
| auth/email-code | 2026-11-12 | Abdullah Ahmed | 565 | #163 closed | Switch portal verification to email codes |
| docs/cleanup-old-portal | 2026-11-11 | Abdullah Ahmed | 913 | #151 closed | docs: retire old portal references |
| feat/brand-revamp | 2026-11-04 | abdullah-kynetic | 856 | #136 closed | site: nav labels match sections, Services link and highlight, pricing  |
| claude/project-thread-gg79y0 | 2026-11-03 | abdullah-kynetic | 751 | #134 closed | lead pipeline: audit gate, Twenty import, outcome sync and refill (dry |
| claude/m8a-04-view-as | 2026-10-27 | abdullah-kynetic | 395 | #94 closed | Merge main into claude/m8a-04-view-as |
| claude/project-thread-26ogsi | 2026-10-27 | abdullah-kynetic | 323 | #82 closed | Merge main into claude/project-thread-26ogsi |
| claude/project-thread-42bdif | 2026-10-27 | abdullah-kynetic | 424 | #102 closed | Merge main into claude/project-thread-42bdif |
| claude/project-thread-6df3gb | 2026-10-27 | abdullah-kynetic | 441 | #106 closed | Merge main into claude/project-thread-6df3gb |
| claude/project-thread-8zay4y | 2026-10-27 | abdullah-kynetic | 489 | #116 closed | Merge main into claude/project-thread-8zay4y |
| claude/project-thread-9a9xlf | 2026-10-27 | abdullah-kynetic | 501 | #118 closed | Fix tests where notes mentions meet email jobs and the new mention typ |
| claude/project-thread-axldk9 | 2026-10-27 | abdullah-kynetic | 465 | #111 closed | Merge main into claude/project-thread-axldk9 |
| claude/project-thread-bshofi | 2026-10-27 | abdullah-kynetic | 304 | #79 closed | Merge claude/project-thread-bshofi repairs into the main-merged head ( |
| claude/project-thread-ch102e | 2026-10-27 | abdullah-kynetic | 330 | #83 closed | Merge main into claude/project-thread-ch102e |
| claude/project-thread-db2v4j | 2026-10-27 | abdullah-kynetic | 537 | #119 closed | Merge main into claude/project-thread-db2v4j |
| claude/project-thread-dt2pdj | 2026-10-27 | Abdullah Ahmed | 402 | #95 closed | Resolve nav-config after merging main |
| claude/project-thread-edkjzd | 2026-10-27 | abdullah-kynetic | 411 | #98 closed | Merge main into claude/project-thread-edkjzd |
| claude/project-thread-etfi6q | 2026-10-27 | abdullah-kynetic | 481 | #115 closed | Merge main into claude/project-thread-etfi6q |
| claude/project-thread-f33mbc | 2026-10-27 | abdullah-kynetic | 353 | #88 closed | Merge main into claude/project-thread-f33mbc |
| claude/project-thread-gv4pom | 2026-10-27 | abdullah-kynetic | 274 | #74 closed | Merge main into claude/project-thread-gv4pom |
| claude/project-thread-iesryk | 2026-10-27 | abdullah-kynetic | 522 | #114 closed | Merge main into claude/project-thread-iesryk |
| claude/project-thread-khgbim | 2026-10-27 | abdullah-kynetic | 450 | #108 closed | Merge main into claude/project-thread-khgbim |
| claude/project-thread-m52jjv | 2026-10-27 | abdullah-kynetic | 290 | #77 closed | Merge claude/project-thread-m52jjv repairs into the main-merged head ( |
| claude/project-thread-n2js71 | 2026-10-27 | abdullah-kynetic | 436 | #105 closed | Merge main into claude/project-thread-n2js71 |
| claude/project-thread-osl58l | 2026-10-27 | abdullah-kynetic | 297 | #78 closed | Merge claude/project-thread-osl58l repairs into the main-merged head ( |
| claude/project-thread-q7o2sn | 2026-10-27 | abdullah-kynetic | 471 | #112 closed | Merge main into claude/project-thread-q7o2sn |
| claude/project-thread-r4gdk1 | 2026-10-27 | abdullah-kynetic | 390 | #93 closed | Merge main into claude/project-thread-r4gdk1 |
| claude/project-thread-s211bx | 2026-10-27 | abdullah-kynetic | 373 | #90 closed | Merge claude/project-thread-s211bx repairs into the main-merged head ( |
| claude/project-thread-shp6jo | 2026-10-27 | abdullah-kynetic | 456 | #109 closed | M1-06: format contacts table after merging main |
| claude/project-thread-wdjyu9 | 2026-10-27 | abdullah-kynetic | 517 | #100 closed | Merge main into claude/project-thread-wdjyu9 |
| claude/project-thread-xb1fqm | 2026-10-27 | abdullah-kynetic | 432 | #104 closed | Merge main into claude/project-thread-xb1fqm |
| claude/project-thread-ycssfs | 2026-10-27 | abdullah-kynetic | 415 | #99 closed | Merge main into claude/project-thread-ycssfs |
| claude/project-thread-yzadfi | 2026-10-27 | abdullah-kynetic | 494 | #117 closed | Merge main into claude/project-thread-yzadfi |
| m10-05/prod-server | 2026-10-27 | abdullah-kynetic | 505 | #75 closed | Merge main into m10-05/prod-server |
| m2-01/deals-service | 2026-10-27 | abdullah-kynetic | 362 | #89 closed | Merge m2-01/deals-service repairs into the main-merged head (content a |
| m2-03/deal-detail | 2026-10-27 | abdullah-kynetic | 445 | #107 closed | Merge main into m2-03/deal-detail |
| m4-01/elevenlabs-adapter | 2026-10-27 | abdullah-kynetic | 281 | #76 closed | Merge main into m4-01/elevenlabs-adapter |
| m4-02/retell-adapter | 2026-10-27 | abdullah-kynetic | 509 | #84 closed | Merge main into m4-02/retell-adapter |
| m4-02b/retell-agent-id | 2026-10-27 | abdullah-kynetic | 512 | #97 closed | Merge main into m4-02b/retell-agent-id |
| m4-03/r2-storage | 2026-10-27 | abdullah-kynetic | 267 | #73 closed | Merge main into m4-03/r2-storage |
| m4-05/call-end-processing | 2026-10-27 | abdullah-kynetic | 408 | #96 closed | Fix merge of main |
| m4-08/twilio-sms | 2026-10-27 | abdullah-kynetic | 318 | #81 closed | Merge m4-08/twilio-sms repairs into the main-merged head (content alre |
| m4-12/messages-log | 2026-10-27 | abdullah-kynetic | 386 | #92 closed | Merge main into m4-12/messages-log |
| m8a-03/user-management | 2026-10-27 | abdullah-kynetic | 378 | #91 closed | Merge main into m8a-03/user-management |
| m8a-06/modules-panel | 2026-10-27 | abdullah-kynetic | 346 | #87 closed | Merge main into m8a-06/modules-panel |
| m8a-07/billing-tab | 2026-10-27 | abdullah-kynetic | 420 | #101 closed | Merge main into m8a-07/billing-tab |
| m9-08-branding | 2026-10-27 | abdullah-kynetic | 311 | #80 closed | Merge m9-08-branding repairs into the main-merged head (content alread |
| m9/m9-10-client-alex-settings | 2026-10-27 | abdullah-kynetic | 428 | #103 closed | Merge main into m9/m9-10-client-alex-settings |
| claude/project-thread-1zjz8o | 2026-10-26 | abdullah-kynetic | 272 | #110 closed | M3-01: mark done in BUILD_PLAN with PR link |
| claude/project-thread-3kib4k | 2026-10-26 | abdullah-kynetic | 211 | #67 closed | M0-12: mark done in BUILD_PLAN |
| claude/project-thread-enu0nh | 2026-10-26 | abdullah-kynetic | 207 | #61 closed | docs: add PR number to M0-26 row |
| claude/project-thread-ir5a0i | 2026-10-26 | Abdullah Ahmed | 215 | #70 closed | M0-24: mark done in BUILD_PLAN |
| claude/project-thread-jpnkh3 | 2026-10-26 | Abdullah Ahmed | 208 | #56 closed | docs: align M0-14 acceptance text with INSERT-only audit_log |
| claude/project-thread-r5u25p | 2026-10-26 | Abdullah Ahmed | 208 | #62 closed | docs: mark M0-16 done with PR number |
| claude/project-thread-y17hqd | 2026-10-26 | abdullah-kynetic | 213 | #69 closed | M0-23: mark done in BUILD_PLAN |
| claude/project-thread-zoyqu2 | 2026-10-26 | abdullah-kynetic | 218 | #71 closed | M0-25: add PR link to BUILD_PLAN |
| m0/21-security-primitives | 2026-10-26 | Abdullah Ahmed | 209 | #64 closed | M0-21: mark done in BUILD_PLAN |
| m0/adapters-fakes | 2026-10-26 | abdullah-kynetic | 191 | #48 closed | docs: add PR number to M0-19 row |
| m0/baseline-a | 2026-10-26 | abdullah-kynetic | 196 | #50 closed | docs: add PR number to M0-05 row |
| m0/baseline-b | 2026-10-26 | abdullah-kynetic | 199 | #51 closed | M0-06: satisfy lint in index test |
| m0/baseline-c | 2026-10-26 | abdullah-kynetic | 201 | #52 closed | docs: add PR number to M0-07 row |
| m0/better-auth | 2026-10-26 | Abdullah Ahmed | 207 | #55 closed | M0-10: mark done in BUILD_PLAN |
| m0/ci-tooling | 2026-10-26 | abdullah-kynetic | 189 | #46 closed | docs: add PR number to M0-02 row |
| m0/compose-env-health | 2026-10-26 | abdullah-kynetic | 191 | #47 closed | docs: add PR number to M0-03 row |
| m0/db-roles-helpers | 2026-10-26 | abdullah-kynetic | 193 | #49 closed | docs: add PR number to M0-04 row |
| m0/events-jobs | 2026-10-26 | Abdullah Ahmed | 213 | #68 closed | M0-15: mark done in BUILD_PLAN |
| m0/module-guard | 2026-10-26 | Abdullah Ahmed | 211 | #63 closed | M0-13: mark done in BUILD_PLAN |
| m0/notify | 2026-10-26 | Abdullah Ahmed | 208 | #57 closed | docs: add PR number to M0-17 row |
| m0/outbound-gate | 2026-10-26 | abdullah-kynetic | 211 | #66 closed | docs: record DC-058 for OutboundGate choices |
| m0/permissions | 2026-10-26 | Abdullah Ahmed | 209 | #60 closed | M0-11: mark done in BUILD_PLAN |
| m0/preview-env | 2026-10-26 | abdullah-kynetic | 209 | #65 closed | docs: add PR number to M0-27 row |
| m0/rollups | 2026-10-26 | abdullah-kynetic | 205 | #54 closed | docs: add PR number to M0-09 row |
| m0/secrets-envelope | 2026-10-26 | abdullah-kynetic | 208 | #59 closed | docs: renumber M0-22 decision to DC-064 |
| m0/service-tokens | 2026-10-26 | abdullah-kynetic | 208 | #58 closed | docs: renumber M0-20 decision to DC-060 |
| m0/with-tenant | 2026-10-26 | abdullah-kynetic | 203 | #53 closed | docs: add PR number to M0-08 row |
| m1-03/contact-detail | 2026-10-26 | abdullah-kynetic | 267 | #85 closed | M1-03: mark done in BUILD_PLAN |
| m4-13/alex-configs | 2026-10-26 | abdullah-kynetic | 268 | #86 closed | M4-13: link PR in BUILD_PLAN |
| claude/lead-pipeline-audit-import | 2026-10-22 | Abdullah Ahmed | 159 | #36 closed | lead pipeline: audit gate, Twenty import, outcome sync and refill (dry |
| claude/project-thread-xbb6m2 | 2026-10-22 | Abdullah Ahmed | 128 | #34 closed | Terms: add Cal.com booking SMS opt-in wording |
| feat/rebrand-burnt-navy | 2026-10-22 | abdullah-kynetic | 134 | #39 closed | site: burnt orange + navy theme for /roi-calculator only |
| feat/roi-calculator | 2026-10-22 | abdullah-kynetic | 133 | #38 closed | site: make /roi-calculator an unlisted presenter tool |
| fix/a2p-privacy-terms | 2026-10-22 | abdullah-kynetic | 131 | #37 closed | site: use (908) 477-9490 in homepage contact block |
| claude/provider-test-elevenlabs | 2026-10-20 | abdullah-kynetic | 153 | #31 closed | Merge main into claude/provider-test-elevenlabs |
| feat/n8n-selfhost | 2026-10-18 | abdullah-kynetic | 118 | #29 closed | tools: n8n_import.py imports backed-up workflows into self-hosted n8n, |
| claude/zealous-euler-7437wq | 2026-10-12 | Claude | 61 | #12 closed | Docs: sync progress, decisions and context with Twenty (resume 2026-10 |

## E: no PR, older than Nov 2026 (review for archive) (31)

| Branch | Last commit | Author | Ahead of main | PR | Last subject |
|---|---|---|---|---|---|
| work-wip-backup | 2026-10-28 | abdullah-kynetic | 619 | - | On work: wip 13:19 |
| feat/brand-logo | 2026-10-24 | abdullah-kynetic | 165 | - | brand: add preview contact sheet and usage guidelines |
| revamp/01-tokens | 2026-10-24 | abdullah-kynetic | 188 | - | site: point luxury.css --kn-* variables at design tokens |
| revamp/02-base | 2026-10-24 | abdullah-kynetic | 193 | - | site: remove leftover test colours and inert gradient loop tracks |
| revamp/03-brand-assets | 2026-10-24 | abdullah-kynetic | 197 | - | site: replace nav and footer logos with wordmark A image |
| revamp/04-components | 2026-10-24 | abdullah-kynetic | 202 | - | site: style form fields and submit states from tokens |
| revamp/05-sections | 2026-10-24 | abdullah-kynetic | 207 | - | site: closing CTA becomes the espresso accent band |
| revamp/06-secondary | 2026-10-24 | abdullah-kynetic | 210 | - | site: ROI calculator on the brand tokens |
| revamp/07-qa | 2026-10-24 | abdullah-kynetic | 218 | - | site: rename leftover navy variables to band/espresso |
| revamp/08-light-nav-footer | 2026-10-24 | abdullah-kynetic | 224 | - | site: footer text links use orange-text #A8461A with darker hover |
| revamp/09-light-cta-and-match | 2026-10-24 | abdullah-kynetic | 230 | - | site: theme-color meta follows the light page background |
| revamp/10-nav-collapse-and-fixes | 2026-10-24 | abdullah-kynetic | 235 | - | site: functional test covers the nav collapse and expand |
| revamp/11-nav-motion | 2026-10-24 | abdullah-kynetic | 238 | - | site: nav checks cover the earlier threshold, hysteresis and smooth ex |
| revamp/12-pricing | 2026-10-24 | abdullah-kynetic | 247 | - | site: pricing list, add-on and button text sized at 16px |
| revamp/13-audit-tool | 2026-10-24 | abdullah-kynetic | 250 | - | site: audit calculator logic (fit verdict, leak math, solutions, prici |
| claude/project-thread-z2r7zq | 2026-10-23 | Abdullah Ahmed | 162 | - | portal: espresso muted text #b9b2a7 and error red #ff8a80 |
| feat/rebrand-luxury | 2026-10-23 | abdullah-kynetic | 137 | - | site: replace navy with warm espresso (preview) |
| claude/alex-demo-live-test | 2026-10-16 | Abdullah Ahmed | 49 | - | Alex Lab prompt v1.2.3: trim 12,170 to 9,494 characters, same behavior |
| claude/portal-auto-deploy | 2026-10-16 | abdullah-kynetic | 54 | - | portal: server-side deploy script and SSH forced-command entry |
| claude/provider-test-bland | 2026-10-16 | Abdullah Ahmed | 48 | - | Bland test track: builder prompt, README, results template |
| infra/docmost | 2026-10-16 | Abdullah Ahmed | 45 | - | Add BookStack Client Template setup and two-client privacy test |
| claude/nifty-gates-jhhi9b | 2026-10-13 | Claude | 42 | - | Update revenue plan: Stripe invoices, Oct 15 dial start, open items |
| claude/charming-mayer-r934wd | 2026-10-12 | Claude | 75 | - | CLAUDE.md: one-line resume phrase for Vapi phase 3 |
| claude/upbeat-shannon-uhn09m | 2026-10-09 | Claude | 63 | - | docs: record Vapi variables finding and next steps |
| claude/determined-ride-r86bou | 2026-10-08 | Claude | 54 | - | docs: progress log for D-016 (demo built on AM-1 profile) |
| claude/sweet-carson-z62dzn | 2026-10-06 | Claude | 41 | - | docs: log D-011 (AI disclosure) and D-012 (outbound v1 call handling) |
| claude/plan-3-2-notion-to-twenty | 2026-10-05 | Claude | 36 | - | Draft 3.2 plan: swap Emily's Notion nodes for Twenty |
| claude/lucid-franklin-25xs70 | 2026-09-14 | Claude | 12 | - | Replace SeldonFrame/Kynetic OS with a lightweight custom CRM |
| claude/github-repo-review-5rfpjb | 2026-08-24 | Claude | 6 | - | Vendor seldonframe/seldonframe as platform/seldonframe |
| claude/retell-api-mcp-key-2p29hk | 2026-08-23 | Claude | 3 | - | Add Retell MCP server config and RETELL_API_KEY env wiring |
| claude/agency-agents-kynetic-analysis-6h6ava | 2026-08-13 | Claude | 2 | - | Add curated agency-agents personas for Claude Code build workspace |

## F: no PR, recent (keep until reviewed) (21)

| Branch | Last commit | Author | Ahead of main | PR | Last subject |
|---|---|---|---|---|---|
| claude/project-thread-szs4cv | 2026-12-11 | abdullah-kynetic | 19 | - | docs: DN-13 answered, AI calls and texts within client settings |
| claude/project-thread-vjhnxs | 2026-12-07 | Abdullah Ahmed | 11 | - | Add BBB search-first owner finder (Firecrawl) |
| shop/fields-cli | 2026-11-25 | Abdullah Ahmed | 1 | - | Add a dry-run command that creates the auto body deal fields |
| claude/project-thread-7ndfwo | 2026-11-23 | Abdullah Ahmed | 1 | - | Docs: Alex is no longer the main pitch (2026-11-23) |
| claude/project-thread-wuzri7 | 2026-11-21 | abdullah-kynetic | 1337 | - | Correct Dallas contractor field finding in Texas permit data note |
| claude/project-thread-23bkue | 2026-11-20 | abdullah-kynetic | 1264 | - | Add Spanish version with EN / ES toggle |
| t3/design-finish | 2026-11-20 | Abdullah Ahmed | 1326 | - | Boards: keep the page at viewport width so the Clients and Sales board |
| t3/coordinator-three-streams | 2026-11-19 | abdullah-kynetic | 1253 | - | docs: defer audit and resume only design and MCP |
| t3/design-completion | 2026-11-19 | abdullah-kynetic | 1257 | - | WIP align settings control and record test blocker |
| t3/design-release-check | 2026-11-19 | abdullah-kynetic | 1267 | - | Reset Alex pause state when cancelling edits |
| t3/free-audit | 2026-11-19 | abdullah-kynetic | 1253 | - | Capture dated public evidence for three East Bay roofing audits |
| t3/mcp-server | 2026-11-19 | abdullah-kynetic | 1256 | - | test: cover MCP request bounds |
| dev/audit-system | 2026-11-17 | abdullah-kynetic | 593 | - | keep Unlighthouse config out of the CI output folder |
| docs/record-8e771a8-deploy | 2026-11-14 | abdullah-kynetic | 1027 | - | Record that staff email-code login is on in production |
| claude/archive-import-runbook | 2026-11-13 | abdullah-kynetic | 1014 | - | Document how to run the archive import on the server |
| claude/project-thread-x5righ | 2026-11-11 | Abdullah Ahmed | 906 | - | site: fix leftover constant after removing not-a-fit |
| claude/project-thread-kj2v2h | 2026-11-09 | abdullah-kynetic | 777 | - | Add one-page systems overview |
| claude/project-thread-qptdya | 2026-11-05 | abdullah-kynetic | 885 | - | site home: drop 'Done for you, owned by you' from hero and meta |
| feat/positioning-remodelers | 2026-11-05 | abdullah-kynetic | 880 | - | site: npm test runs the functional and page checks |
| feat/interactive-contact-form | 2026-11-04 | abdullah-kynetic | 860 | - | Site: one-question-at-a-time contact form |
| claude/charming-wozniak-rx53ko | 2026-11-03 | abdullah-kynetic | 741 | - | Add git-based relay for VPS and cloud Claude sessions |

## 2026-12-17: open PRs #275, #277, #276, #265, #113 (coordinator thread D-2)

Checked against `main` at `e528f42` with `git cherry`, a full (not shallow) history and a trial merge in a scratch worktree. Nothing was merged, and no branch was deleted. Every proposed close below needs Abdullah's yes, except #275, which the plan already allowed.

| PR | Branch | What it is | What main has | Proposal |
|---|---|---|---|---|
| #275 | `claude/project-thread-eps3ho` | Proposal pricing from the deal's saved terms; client Alex tab no longer 404s | Both commits are on main as patch-equal `6e4c1933` and `d03ed1a4`, which came in with #283 (P0-17 line merge). All 5 files match main exactly | **Closed 2026-12-17** as superseded, with a comment naming #283. Branch kept |
| #113 | `claude/project-thread-znekbs` (based on `claude/project-thread-ycssfs`, PR #99, closed) | M1-08 contact merge (`mergeContacts` in a new `merge.ts`, 5 integration tests, docs DC-112) | Contact merge already lives in `crm/src/server/contacts/service.ts` (added by `18f210cd` in #121, 2026-10-29) with the same rules: `deal_contacts` moved, opt-outs and DNC copied, grants left on the loser, `merged_into_id` set. Main also has the merge button (`contacts/[id]/merge-actions.ts`) that #113 left out. The PR is stacked on a closed PR and conflicts with main | **Close as superseded.** Nothing in it is worth porting; main's version is newer and wired to the screens |
| #276 | `claude/project-thread-769e57` | One doc: call prep for the 2026-11-27 scope call with Edwin (AA Auto Body) | Not on main. Its facts are dated (live commit, open PRs, pricing files as of 11-27) and the call has passed | **Close without merging.** It is a one-time prep note, not a lasting doc. It names a prospect, the business numbers from the call and the quoted pricing, and the repo is public, so it should not land on main. The branch itself is already public; deleting it (with an archive tag kept privately if wanted) is Abdullah's call |
| #265 | `shop/final-report` | Two lines in the AA shop final report: phase F CI result `pass` and the final main commit `009e9d09` | Not on main. The report moved from `docs/phases/aa-shop/FINAL-REPORT.md` to `docs/aa-shop/FINAL-REPORT.md` (commit `7a875c90`), and main still says "see PR" for #264. #264 is merged and its merge commit `009e9d09` shows `check` and `e2e` passing, so the two lines are true | **Re-apply and land, then close.** Make the same two-line edit to `docs/aa-shop/FINAL-REPORT.md` in a small docs PR, merge it, then close #265 as superseded. The PR as it stands cannot merge (it edits a path that no longer exists) |
| #277 | `claude/project-thread-coe5pu` | Audatex estimate intake for the AA shop module: signed webhook, manual "Add estimate" screen, dedupe on estimate or claim number, flag `ESTIMATE_INTAKE_ENABLED` off, sends nothing | Not on main and in no SaaS phase spec. Its own CI passed (`check`, `e2e`) on 2026-11-30. A trial merge into today's main has no text conflicts (16 files, about 1,040 lines added) | **Keep open for Abdullah's decision.** It is not in the spec-first plan, and its own notes say Audatex's real export format is not confirmed, so the payload shape is a guess. If AA still wants estimate intake: merge main into the branch, rerun CI, and land it with the flag off. If not: close it and keep the branch |
