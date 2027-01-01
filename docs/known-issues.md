# Known issues

> **Issue register.** Reconciled against the code and `docs/STATUS.md` on 2026-12-16 (Phase 0 task P0-15). Entries are never silently closed: a closed entry keeps its title, gets "closed" and a date, and moves to Resolved. IDs are unique. Three IDs were duplicated and are renumbered: the second KI-013 (email wiring) is now KI-045, the second KI-037 (custom field filters) is now KI-046, and the second KI-035 (archive attachments) is now KI-047. States marked "from project memory" were not re-read from the live system.
>
> The portal in `crm/` is the source of truth for lead, client and call data. `CLAUDE.md` says Twenty is a frozen read-only safety copy; project memory says it was removed on 2026-11-15 and `crm.kyneticai.com` returns 502. Both values are recorded here and the mismatch is not resolved. The old `COMPLETION-PLAN.md` is historical evidence, not a plan.

## Open
### KI-093: Blocking time over 200 ms on the shared build machine (medium)
Found 2027-01-01 by SA-07. The last `test:perf` run measured `/dashboard/settings/team` at 201 ms and `/admin/users` at 198 ms against a 200 ms budget; `/dashboard`, pipeline, appointments, invoices and `/admin`, which SA-07 did not change, measured 215 to 301 ms. Numbers move by 100 ms or more between runs. Alternating 12 load runs of the SA-02 base and this branch gave medians of 228 and 205 (base) against 198 and 206 (branch) for team, and 222 and 193 against 198 and 213 for users. Not loosened. Re-measure on a quiet machine or in CI before merge.

### KI-090: The permission map lets staff pause Alex, the screen does not (low)
Found 2027-01-01 by SA-07. `alex.pause_and_hours` allows owner and staff, but nothing asks for it: the Alex settings screen and action require `alex.settings.client` (owner). The new roles table shows the map's "Yes" for staff with a note that only the owner can do it today. Not changed (no permission or back end change in this part).

### KI-091: The client team invite sends no email (medium)
Found 2027-01-01 by SA-07 reading the code. `POST /api/settings/team/invites` stores the invitation and returns; the raw token `inviteStaff` returns is not handed to any mailer, although the route comment says an adapter sends it. The button still says "Send invite", as before. Predates SA-07; not changed.

### KI-092: The roles table shows the map, not every check in the code (low)
Found 2027-01-01 by SA-07. The table asks `can()` for each action, so it matches `MATRIX`. Several actions (for example `audit.read`, `backups.read`, `billing.manage`, `support.manage`) are not asked through `can()` by any screen, so a screen with its own role check could differ from the table. Only KI-090 was found to differ; the others were not checked one by one.

### KI-060: Contact search refuses agency staff (low)
Found 2027-01-01 by SA-02. The command palette calls `/api/search` for admin and VA too, and gets 403, so they see page results only and the browser console logs the refusal. This predates SA-02; the placeholder now says "Search pages" for staff. Not changed.

### KI-058: Admin client presence page errors when the module is off (low)
Found 2026-12-31 by SA-01. `/admin/clients/[tenantId]/presence` shows "Something went wrong" for a client without the `opm` module, because `listPresence` throws `ModuleDisabledError`. It should say the module is off. Not changed.

### KI-059: Accessibility not yet checked by hand (medium)
Found 2026-12-31 by SA-01. The checks were axe, page width and target size on the static and linked detail routes. Not done: keyboard order and focus across screens, a real screen reader, a real phone or tablet, 200% zoom. Some checkboxes and small links are still under 44 px; not re-counted after the last fixes.

### KI-057: Blocking time on the phone profile (fixed 2026-12-31)
SA-01 recorded misses on `/dashboard`, pipeline, appointments, team settings and documents, then fixed them: the shell hydrates in smaller pieces, the daily trend no longer ships a chart library and the command palette loads later. One run on the final code: 98 to 137 ms on all 11 routes (target 200); pipeline card menu 176 ms, the thinnest margin. The shared 4 CPU machine is noisy, so compare more than one run. Do not put page content or the sidebar inside a Suspense boundary to gain speed: 403 pages then answer 200 and content needs JavaScript.

### KI-055: Custom domains are built but cannot be turned on yet (medium)
Found 2026-12-17 by T7-A. SPEC-7-05 is built and tested with stub DNS and TLS behind `CUSTOM_DOMAINS_ENABLED=false`. Turning it on needs Abdullah's named yes on the edge (second public address or 443 open, OQ-7-01 option A), the `hosts.kyneticai.com` DNS record, the Caddy on-demand TLS block, `HOST_ASK_SECRET` and `CUSTOM_DOMAIN_PUBLIC_IPS`. Real DNS checks also follow `PROVIDER_MODE=live`. Steps: `docs/saas/specs/phase-7/BUILD-NOTES-T7-A.md`. The admin Domains tab and the `host_cert_failed` and `ask_flood` alerts are T7-B work.

### KI-054: Calendar week-view test can match two elements (low)
Locator already scoped to `#main-content` in 350e1c1; S3-09 confirms it. Found 2026-12-17 by the T3-E/T6-D landing thread. In `crm/tests/e2e/calendar.spec.ts` (SPEC-2-04-A6), `getByText('Week view needs a wider screen.')` sometimes matches two elements and fails Playwright's strict mode; it passed on retry in CI run 50024138900. Fix is to scope the locator to one container or use `.first()` on a role locator. Not fixed (test outside this thread's work).

### KI-053: Collections and usage rebilling have no screens yet (low) (FIXED 2026-12-23, S3-04..06: screens added)
Found 2026-12-17 by T3-E (#358). Usage rebilling (SPEC-3-08), collections (SPEC-3-09) and tax settings (SPEC-3-10) are service functions and routes only, behind `USAGE_REBILL_ENABLED` and `COLLECTIONS_SEND_ENABLED` (both off). Notes: `docs/saas/specs/phase-3/BUILD-NOTES-T3-E.md`.

### KI-056: An email step stuck in queued retries forever (low)
Found 2026-12-17 by T6-B (first listed under a duplicate KI-055 id, renumbered 2026-12-23 by S3-10). Fixed 2026-12-23 by S3-11: `sweepStuckQueuedSteps` (every 15 minutes) fails sequence rows left `queued` for over 15 minutes with `stuck_queued`, so the run moves on. Resend was not chosen: failing is the safe default. If the worker stops between saving a sequence email and handing it to the provider, the message row stays `queued` and every retry of that step answers "in progress". No email is lost twice or sent twice, but the run never moves on. Needs a sweep that fails or resends old `queued` step rows (the provider idempotency key makes a resend safe).

### KI-052: Google review feed has no Google adapter or connect screen (medium)
Found 2026-12-17 by T2-E. Reading Google reviews into `review_items` is built and tested with a fake provider only. There is no Business Profile API adapter or OAuth connect flow; both need API access (OQ-4, Abdullah). `GBP_FEED_ENABLED` stays off until then.

### KI-051: Google calendar sync has no Google adapter or connect screen (medium)
Found 2026-12-17 by T2-D. Busy-time blocking is built and tested with a fake provider only. There is no Google Calendar adapter, OAuth connect flow, settings screen or push of portal appointments to Google (SPEC-2-05 A1, A2, A4, A6, A7, A10, A13 still pending). It needs the Google OAuth app (OQ-3, Abdullah). `GOOGLE_CALENDAR_SYNC_ENABLED` stays off until then.

### KI-045: Quotes and invoices have no customer pages or MCP tools yet (low)
Found 2026-12-16 (T3-C). The backend and `/api/public/...` routes exist; the pages at `/q/[token]` and `/i/[token]` are T3-D, and MCP tools and service-token scopes for quotes and invoices are not built. Update 2026-12-23 (S3-14): the connections table exists (migration 1550), but `invoices`, `payments` and `processor_balance_txns` still have no foreign key to it because tests and fixtures write placeholder connection ids; add the keys with a backfill when those use real rows. Senders stay off (`QUOTES_SEND_ENABLED`, `INVOICES_SEND_ENABLED`).

### KI-044: MCP key not locked to the VPS address; support reply route has no integration test (low)
Found 2026-11-23. The MCP server and a tool for every service route are in PRs #239 to #253. Nothing is hosted: B2 (hosting, DNS, Caddy for mcp.kyneticai.com) and a portal deploy are held for a yes. The admin key has not been created on the server, and `SERVICE_API_OWNER_EMAIL` is still unset there, so admin key pages refuse everyone (see STATUS). The staff support reply route (`POST /api/service/platform/support/{id}/reply`) used to fail on any object body because the portal function reads only a string; #253 accepts `{ "body": "..." }`, but no integration test covers that route yet.
Update 2026-12-16 (project memory, not re-read here): the mcp-server container runs on the VPS and the Kynetic portal connector works. The admin key was issued without a CIDR lock to the VPS address (still pending). Whether `SERVICE_API_OWNER_EMAIL` is set and whether the support reply route has an integration test were not re-checked. The "not deployed" wording above is out of date.

### KI-042: Website back end is parked: Snapshot engine, lead save, email report (medium)
Found 2026-11-14. Abdullah decided to finish the website front end first and leave the back end for later. The free AI Score idea (in-page questions, scores, PDF, "email me my report") was built as a front-end demo, then removed from the home page on 2026-11-14 (replaced by "How it works"), so nothing on the site needs this engine today. If it comes back it has no engine yet: Google Places, PageSpeed and OpenRouter checks, scoring, PDF, lead save in the portal, Turnstile, rate limits and a daily spend cap. The website contact workflow also still writes visitors into Twenty (now read-only) and must point at the portal; text confirmations need stored consent. Design: `/mnt/project-files/website/free-audit-layout-and-plan-2026-11-14.md` (project files). Any server step goes through Abdullah's VPS chat.

### KI-041: The AI layer is built but off, and no model has been chosen (medium)
Found 2026-11-13 (phase 5). Call summaries, message drafts and the lead research brief are in the code and tested against the stand-in model only. `LLM_ENABLED` is false, there is no OpenRouter key, and every task in `config/llm-models.ts` has `model: null`, so a task refuses to run until a model id is set (`LLM_MODELS` JSON or the config file). The eval sets in `crm/llm-evals/` are synthetic, and `bun run llm:eval` has only been run as a dry run (answer-key stand-in); P5-6 against a real model is not done and needs the key. Before real client data goes to OpenRouter: confirm its current data-retention terms (the adapter asks for `data_collection: deny` and `zdr: true` when `LLM_DATA_HANDLING=no_retention`; routing then fails closed if no such endpoint serves the model). `llm_audit` keeps full prompts and outputs (client data) with no retention purge yet. The monthly cap is checked before a call, so parallel calls can overshoot it by a few calls; the default cap is 500 cents per client and is a recommendation awaiting Abdullah.

### KI-040: Default contact list is just over 500 ms at 100 concurrent reads (low)
Found 2026-11-13 (phase 4 load test, `docs/load-test-phase-4.md`). 10,000 contacts, 100 simultaneous list reads: p95 501 to 552 ms on a 4-vCPU shared container, target 500 ms (DC-033). Contact search meets the target after the one-scan change. Most of the list cost is the row count under row-level security (about 7 ms per read). Real traffic is far below this shape; recheck on the server and add a cached or approximate count only if it matters.

### KI-039: Manual messages and review requests cannot send for real yet (medium)
Found 2026-11-13. The contact page now has a Messages card (text and email, with a reply view) and queued review requests can send, both through the outbound gate. Nothing leaves while `OUTBOUND_ENABLED=false`, and a text also needs an approved sending number (KI-003) and counsel's consent wording (KI-002). Email from a contact uses `EMAIL_FROM_ADDRESS` and Resend has no reply-to in our adapter, so a customer's email reply does not come back into the portal. Inbound texts do show in the reply view. Review requests need a `review_url` (https) in the client's `opm` module config, set by staff; with none, the request stays queued. Review sending needs `REVIEW_REQUESTS_ENABLED=true`; after turning it on, `sweepQueuedReviewRequests(tenantId)` queues requests that were waiting. Nothing has been turned on.

### KI-038: Alert rules are deployed but monitor and alert email are unverified (medium)
Found 2026-11-13. The six alert rules (phase 4) are in the code and tested, but they only start once a commit with migration `1060_ops_alert_kind` is deployed; the host check `portal-monitor` is not installed; alert email is off. `backup_stale` will fire at once on the live system because no backup has ever succeeded (KI-034); that is correct. Steps: `docs/runbooks/monitoring.md`.
Update 2026-12-16: migration `1060_ops_alert_kind` is in the deployed build (live includes migrations through `1099`), so the alert rules exist on the live system. Whether `portal-monitor` is installed and alert email is on was not re-checked; the uptime monitor is Phase 0 task P0-10. The `backup_stale` note above is out of date: backups now succeed (KI-034).

### KI-046: Only the leads list filters by custom fields (low)
Found 2026-11-13. Custom field values are now entered and shown on contacts, companies and deals, and the leads list can filter and export them. The companies list and the deals board have no custom field filter or column. Phase 1 acceptance P1-3 was met for filtering on contacts only.

(Renumbered 2026-12-16: this was a second KI-037. KI-037 is now only the Phase 6 gaps entry.)

### KI-035: Primary button hover falls below 4.5:1 for the brand blue #2563eb (low)
Found 2026-11-13 by the phase 1 accessibility scan: white text on the hover colour (primary mixed 8% with white) measures 4.41:1 on the synthetic tenant colour. The resting state passes. The scan moves the pointer away first. Not fixed. Also note the import and CSV export share a budget of 5 uploads an hour per tenant.

### KI-047: Archive attachments are not copied in yet (open)
Found 2026-11-13. The five Twenty attachments (`wave2/3/4-raw.csv`, `search-queries.csv`, `kynetic-remaining-work-2026-11-06.md`) show in `/admin/archive/attachments` as "File not copied in yet" until the files are put in `docs/roadmap/attachments/` and the import is run again (it is safe to repeat). The import runs in the `tools` image, not the app image (the app image is Node-only and has no `bun`; the first deploy attempt on 2026-11-13 failed with `bun: not found`). It also needs the `docs/roadmap` folder mounted into that container, because the deploy bundle is `crm/` only. Steps: `docs/runbooks/archive-import.md`.

(Renumbered 2026-12-16: this was a second KI-035. KI-035 is now only the button hover contrast entry.)

### KI-020: Soft-deleted document files are not purged (low)
Found 2026-11-10. Admin delete and replace hide a PDF from the client and set `tenant_documents.deleted_at` or `superseded_by`. The storage object is kept. There is no job that removes those objects after a retention window.

### KI-021: Proposal PDF has no price (low)
Found 2026-11-10. The proposal PDF and preview say "Pricing to be confirmed". The price schedule is not in this repo, and a catalog or estimator is blocked. Do not invent a number.

### KI-022: Clients do not see usage or provider cost (open)
Found 2026-11-10. `/admin/usage` is staff-only. `calls.cost.read` stays limited to Kynetic admin and VA. A client usage page is blocked until someone decides whether clients should see provider cost. Do not add that page in the meantime.

### KI-023: Message provider cost is not stored (open)
Found 2026-11-10. `messages` has no cost column. The usage rollup counts SMS and email, stores message cost as 0, and marks the day "cost unknown" when a message was sent or a call has no cost. Do not invent a price to fill the gap. The recorded monthly fee still comes from `tenant_billing_modules` as stored.

### KI-025: Offboarded clients are not deleted (open)
Found 2026-11-10. Offboarding sets `offboarded_at` and `deletion_due_on` (30 days later) and queues a record export. Nothing deletes the client, the rows, or the files. The date is a reminder. The manual steps are in `docs/runbooks/offboarding.md`. A deletion still needs an explicit yes.

### KI-026: Terms gate stays off until counsel approves the wording (medium)
Found 2026-11-10. The acceptance page and the dashboard redirect exist. `TERMS_GATE_ENABLED` defaults to false. The page still shows the placeholder copy and a visible "Draft wording" notice. Do not turn the flag on, and do not replace the placeholder, until counsel signs the Terms and Privacy text (KI-002).
Note 2026-12-16: some `docs/saas` specs cite "KI-037" for the Terms gate. That is a mis-reference; the Terms gate is this entry (KI-026). KI-037 is the Phase 6 gaps entry.

### KI-027: Appointment calendar does not sync to an outside calendar (medium)
Found 2026-11-10. Month, week, and day views read the portal `appointments` table. Nothing creates or updates a Cal.com event or a client's own calendar. Blocked on which calendar the client uses.
Update 2026-11-13: phase 6 added a one-way Cal.com sync (`calendar-sync`), off by default and off in stub mode (`CALCOM_SYNC_ENABLED`, `CAL_API_KEY`, `CAL_EVENT_TYPE_ID`). The real adapter is not verified against the live Cal.com API. Booking length comes from the event type.

### KI-028: Automation cadence and copy cannot be edited in the portal (medium)
Found 2026-11-10. The automations page can turn a template on or off and can show run history. It cannot change the wait, the message, or enroll a list of contacts. Blocked on whether sequences run in n8n or in the portal worker.
Update 2026-11-13: phase 6 added editing (wait, message, enroll) with Kynetic admin approval of client edits; sequences run in the portal worker. The approval queue shows only on each client's settings page (no cross-tenant queue, no staff alert).

### KI-029: Support alerts do not send email (low)
Found 2026-11-10. A new client request notifies Kynetic in the portal, and a Kynetic reply notifies the requester in the portal. The email preference for `support_request` and `support_reply` defaults to off, and this batch does not queue an email even if someone turns that preference on. Blocked by the rule that this work must not add a real outbound send.
Update 2026-11-13: a reply from Kynetic now emails the client when `SUPPORT_ALERT_EMAIL_ENABLED=true` and the person turned on email for that notice (off by default). The staff alert for a new request is never emailed to client users. Migration `1071` lets the per-person setting be saved for mention and support notices. Flag is off, nothing sent.

### KI-002: TCPA emergency branch opt-out gap (high)
Emergency calls and urgent notifications may reach someone who opted out.
Fix: counsel sign-off (task 1.4). Also feeds the agreement rewrite (task 4.7, 4.8).

### KI-003: Twilio A2P not registered, SMS filtered (high)
SMS from +16692660586 never arrived on Sep 22.
Fix: finish A2P 10DLC registration (task 1.3).
Update 2026-11-08 PST: `docs/progress.md` records campaign CJUDEQY as verified on 2026-10-28, and also says the text wording and SMS tool are not restored (D-025 item 4). This pass did not re-check Twilio, so both statements stay. A verified campaign is not permission for cold SMS. DNC, consent, and quiet hours still apply.
Update 2026-12-16: project memory records A2P campaign CJUDEQY as verified for +16692660586. Not re-checked with Twilio. Verified is not permission for cold SMS; see KI-002 and KI-039.

### KI-004: Emily workflow still has 13 Notion nodes (medium)
Fix: replace with Twenty nodes, needs approval (task 3.2).

### KI-005: n8n webhooks have no auth (medium)
The outbound post-call webhook has no header auth (Retell signs the request; the path is unguessable). The same gap covers the parked Vapi calendar webhook and Nora's 5 webhooks.
Fix: add a header-auth secret on the outbound workflow (task 3.6). Do not modify Nora's webhooks. Keep this repo private until the outbound webhook is authenticated.

### KI-006: Portal go-live gaps (high)
The client portal (portal.kyneticai.com) must not hold real client data until these are closed:
- ~~`RESEND_API_KEY` is unset~~ Closed 2026-10-17: the key is set on the VPS and a real reset email was delivered.
- The DB superuser and owner passwords sit in the app container environment.
- No off-server backups and no restore test (nightly 02:30 backup stays on the VPS).
- ~~The portal DNS A record is not set~~ Closed 2026-10-17: portal.kyneticai.com resolves to 40.160.150.91 and `/api/health` answers ok.
- The manual client A/B isolation test has not been run.
Update 2026-12-16: the backup line is closed (KI-034). Still open: superuser and owner passwords in the app container environment, and the manual client A/B isolation test (Phase 0 task P0-05 automates isolation coverage). Phase 0 task P0-06 owns closing this entry.

**Status per bullet, checked from the repo 2026-12-16 (P0-06, T0-C). Nothing here was checked on a server; "needs live check" means only Abdullah's terminal can prove it.**

| Bullet | State | Evidence and what is left |
|---|---|---|
| `RESEND_API_KEY` unset | Closed 2026-10-17 | Already recorded above. |
| DB superuser and owner passwords in the app container | Closed in repo, needs live check | `crm/deploy/prod/compose.yml` gives the app only `DATABASE_URL` (app role), `_AUTH`, `_WORKER` and `_BACKUP` urls. The owner url `DATABASE_URL_MIGRATE` is only on the one-shot `migrate` service (profile `tools`). Roles are created NOSUPERUSER NOBYPASSRLS in `crm/deploy/db/bootstrap.sql` (`kynetic_backup` has BYPASSRLS by design, for pg_dump). Left: Abdullah confirms with `docker inspect` that the running app and worker containers have no owner or postgres url, then records the date here. |
| Off-server backups | Closed 2026-11-14 (KI-034), nightly run needs live check | Encrypted dumps reach R2 `backups/kynetic-crm/<date>/` (`docs/runbooks/restore.md`). Memory from the portal thread says the in-app 02:00 nightly works; the old `/etc/cron.d/portal-backup` is dead and its removal is pending Abdullah's yes. Left: one look at `/admin/backups` for a nightly `ok` row, recorded here with the date. |
| Restore test | Closed 2026-11-14 | Drill passed on 2026-11-14 (table in `docs/runbooks/restore.md`: decrypted, 102 tables, isolation held as `kynetic_app`). Left: repeat on staging under P0-09. |
| MCP admin key not locked to the VPS address | Open, Abdullah acts | Address lock exists in code (`service-auth/address.ts`, `admin-api-keys.ts`). Abdullah sets the allowed address on the admin key himself; then record the date here. |
| Manual client A/B isolation test | Open, needs a yes | Automated isolation tests exist; the production A/B run is P0-05 and needs Abdullah's yes (read-only, two test clients). Steps are in `docs/runbooks/restore.md` section "Tenant isolation" for the throwaway copy. |

P0-A7 is met when the three "Left" items are recorded with dates and evidence.

### KI-007: Portal low-severity items (low)
- 12h admin session cap.
- `trusted_proxies` not set.
- TOTP window.
- Log rotation.

### KI-008: Check the portal does not reuse the dev Postgres password (medium)
Confirm `/opt/portal/.env` does not reuse the dev Postgres password hard-coded in `portal/scripts/pg-embedded.mts`. Not yet checked; the VPS is out of scope for repo work.

### KI-011: Lead-engine records disagree or are missing (medium)
Found 2026-10-19 (read-only review of Twenty).
- D-002 here still says drop businesses with a receptionist or front desk. Twenty's Oct 13 notes ("Qualifying Checks", "Kynetic Prospecting Plan") say front-desk businesses are NOT dropped, and the Lane A note proposes rewording D-002 to "no dedicated instant-response call center". The reword is PENDING Abdullah's yes. Not changed here.
- `research/search-queries.csv` and the `wave*-raw.csv` / `rerun-raw.csv` / `maps-adcheck.csv` files described in the Twenty note "Search List + How Searches Ran" are not in this repo (no `research/` folder on main or this branch). Location unknown.
- The Lane A note asks to rotate the Treg token pasted in chat on Oct 10; not confirmed done.
- The "no people-search or data-broker sites" rule appears in Lane A notes with no recorded reason. Kept as is; a counsel question for 1.4 if it should be loosened.
Fix: Abdullah to say where the research files are, confirm the Treg rotation, and approve or reject the D-002 reword.

### KI-013: Portal has no sign-in (open mode) (high)
Update 2026-11-13 01:15 UTC (2026-11-12 PST): anonymous probe of portal.kyneticai.com: `/api/health` HTTP 200 (`{"status":"ok","checks":{"database":"ok","queue":"not_configured"}}`), `/admin` HTTP 401, `/dashboard` HTTP 307 to `/sign-in`. Sign-in is enforced on the live revision. The probe cannot show which commit is live: the live health response has no build commit field, which `main` adds (PR #166).
Update 2026-11-12: anonymous probe of portal.kyneticai.com showed `/admin` returns HTTP 401 and `/dashboard` redirects to `/sign-in`, so sign-in is enforced on the live revision. Treat this as closed once the first invites are confirmed.
Update 2026-11-08 PST: the 2026-11-08 ledger labels HTTP 200 on `/admin` as inference (a sign-in page can also return 200) and the deployed revision as partly memory-based. The docs pass on this date did not probe the portal and does not confirm production exposure or a deploy. The release risk stays open until a dated anonymous probe of the deployed revision shows a denial. The 2026-11-08 note follows.
Update 2026-11-08: main `49019b93` (merged 2026-11-05) restores invitation-only sign-in, staff TOTP and verified sessions, and persona switching only works outside production with DEV_PERSONA_SWITCHING (checked in code; typecheck and 468 unit tests pass). It is NOT deployed: live portal.kyneticai.com still runs `350bf67` and `/admin` returns HTTP 200 with no sign-in (checked 2026-11-08). Still open until main is deployed and the first invites are created. Original note follows.
Found 2026-11-02 (DC-TBD-15). Anyone who can reach an open-mode build acts as the Kynetic admin or any client. Fine for local use and synthetic data. Do NOT deploy it to a public address with real client data until network access control or sign-in is back. The live portal.kyneticai.com still runs the Oct 29 build with sign-in; deploying main replaces that with the open build. Fix: restore auth (git history before the open-mode commit has it) or add Cloudflare Access first.

### KI-012: Lead enrichment: phone certainty, rate limits, wrong-business matches (medium)
Found 2026-10-20.
- No tested stack shows which phone reaches the owner (Bert has several; Johnny Walker differs between Muse and the script). Sample hand-dials needed.
- Treg phone finder returns personal-looking numbers; compliance not cleared (task 1.4). Treat as off.
- Firecrawl returns HTTP 429 on bursts; `tools/lead_enrich.py` paces and retries. BBB/registry name matching can attach another business's owner; the script now needs the first two distinctive name words in the BBB URL, but audit every row.
- Apify account `kyneticai` is Free with a $5 monthly cap (cycle ends 2026-10-29), not $30.
Fix: hand-dial a sample, counsel answer, and keep the audit step in every run.

## Open (docs reconciliation leftovers, 2026-11-08 PST)
### KI-017: Production is still the pre-consolidation release (high)
Found 2026-11-09. portal.kyneticai.com is release `350bf673` (1 admin user, about 13 tenants). The portal line moving onto `main` is not deployed. Migrations `1007` through `1013` have not been applied to that database. The separate DEV environment is retired until after go-live, so there is no second portal to rehearse on. Do not deploy, migrate, or recreate DEV without an explicit yes.
Update 2026-11-13 01:15 UTC (2026-11-12 PST): the same anonymous probe (see KI-013) shows the live revision enforces sign-in. Live is `main` `58405247` (deployed 2026-11-12 per the operator); `main` is ahead of it (PR #162, #164, #166 merged, not deployed).
Update 2026-11-10 evening PST: production at portal.kyneticai.com is `main` `ac0192af` (PR #146 deployed), with migration `1015_schedules_retention_settings`. `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` unchanged. Migrations through `1015` are applied; `1016` is the systems/templates/guarantee migration on this branch.

## Gotchas
- Cloud sessions deny hosts not in the environment's allowed domains. Firecrawl returned 403 until `api.firecrawl.dev` was allowed (2026-10-19). A scrape of Facebook, BBB, the Texas Comptroller and similar sites needs those domains allowed too.
- Never modify Nora (agent_4c34644a04c74e27253e80167b, n8n 2PFWFqBM0wabADk6).
- Never add, remove, rename or change parameters of a Retell agent tool without approval of that specific change.
- tools/retell.py dry-runs every write unless --apply is passed.
- The Retell MCP runs through npx (`.mcp.json`) but its code tool needs Deno, and it is often unavailable. Use tools/retell.py.

- Twenty refuses the same website domain on two companies. The Kynetic Roofing (Demo) company has no website field set because AM-1 Roofing Inc already uses am1roofing.com; the website lives in the profile note.
- The n8n workflow "n8n Facebook Ad Form" (`KYQIVtxwDcXVKmk3`) is SOURCE TEMPLATE 05 imported as-is (Google Sheets, Vapi, Azure). Do not activate it and do not run it. Do not create Google Sheets. The Oct 17 read found the Retell workflow "Outbound Speed to Lead" (`m2YJwZ1l8DTzyEkw`) at 38 nodes and active, including a calling-hours gate and a fallback normalize step. That is a historical observation of the parked Retell path (KI-009). It is not an instruction to activate a workflow. Current Alex work is ElevenLabs through n8n on the VPS, and live agent `agent_8201m5afn2rbeb7v29xfkhh1pjef` must not be changed or invoked.
- `TWENTY_API_KEY` is a dead name (KI-016). Use `TWENTY_BASE_URL` and `TWENTY_SELFHOST_API_KEY`. Never REST DELETE on Twenty.
- `archive/dev-retired/docs-codex/COMPLETION-PLAN.md` is not the roadmap (KI-015, resolved 2026-11-09). The portal line is `main`. The separate DEV environment is retired until after go-live (KI-017).
- Vapi is parked (D-018). Its workflows were renamed and deactivated. The builder prompt was removed from main (recoverable via tag `archive/pre-reorg-2026-10-17`) and is not a spec to run.
- The Retell post call webhook in n8n has no auth (unguessable path only) because Retell signs requests instead of sending a custom header. Part of KI-005.
- The Kynetic Roofing (Demo) company record carries the real AM-1 office phone (D-016 amended). Never dial it from the demo or any test.

## Resolved
### KI-016: Checker read the dead Twenty key name (low)
Approved Twenty env names are `TWENTY_BASE_URL` and `TWENTY_SELFHOST_API_KEY`. `TWENTY_API_KEY` is dead. Resolved 2026-11-09 in PR #141: `scripts/checks/checks.py` check 3.4 uses the supported names and skips when the key is unset. That fix is in the portal-line consolidation. Do not put the dead name back into `.env.example`.

### KI-015: Branch completion plan claimed to be the active checklist (medium)
Found 2026-11-08. `archive/dev-retired/docs-codex/COMPLETION-PLAN.md` called itself the one active checklist. Resolved 2026-11-09: the file is marked historical evidence, `docs/STATUS.md` stays the entry point, and the portal code is consolidated onto `main`. The old checklist body remains under that banner. It is not the plan.

### KI-014: CRM portal M10-01 security gate had high findings (high)
Found 2026-10-29: authenticated API, search, and tenant import/export rate limits were declared but not enforced, and the exact Bun lock production audit was unavailable. Resolved 2026-10-29: `withApi` now enforces 120/min per authenticated user; contacts list and Cmd+K search enforce 30/min per user; import uploads and CSV export share 5/hour per tenant. Disposable PostgreSQL integration tests prove 429 responses at each limit. Supervisor ran `bun audit --prod` against `bun.lock` (366 packages, no production vulnerabilities); a moderate development-only esbuild advisory remains low. M10-01 is done; production edge/header/CI secret-scanner verification remains open. Evidence: `docs/security-review-M10-01.md`.

### KI-013: New CRM portal email provider not wired at process startup (was high)
Found 2026-10-29: the Resend adapter and Better Auth magic-link callback existed, but no Node startup path called `setEmailProvider()` or `setMagicLinkSender()`, so configured email sends failed as unconfigured.
Resolved 2026-10-29: added `wireEmail()` for app instrumentation and worker startup. Fake-fetch tests verify configured sends and no-key behavior. No real Resend request was made; live credentials and deliverability remain unverified.

### KI-009: Outbound workflow found active with Alex ID set; go-live approved 2026-10-18 (was medium)
Workflow `m2YJwZ1l8DTzyEkw` was found active on Oct 17 (read-only check, 38 nodes) with the Alex agent ID set and the Retell credential attached. Go-live not yet approved; Abdullah to confirm. Docs previously said inactive and never run. The public form and the post-call webhook are live while it is active. Do not change n8n without a yes on that specific change.
Resolved 2026-10-18: Abdullah approved the workflow staying live. No n8n change was made. The post-call webhook still has no header auth (KI-005).

### KI-010: Who and what can change the portal server (was medium)
Found read-only on 2026-10-17. Two keys have full administrator access to the VPS (which also holds Twenty and its backups): Abdullah's Mac, and one labelled `bob-box-ovh-vps` (believed to be Abdullah's Grok bot). A restricted `deploy` key (forced command, deploys only commits on `main`, rolls back on failure) was added the same evening. There are now two ways to deploy: the bot path (`portal-deploy`) and `portal/deploy/deploy.sh`; each overwrites `/opt/portal/src`, so use one. Decide whether the bot should keep full root, and which deploy path is the one.
Resolved 2026-10-18 (D-022): the `bob-box-ovh-vps` key keeps full root by Abdullah's choice, and `portal-deploy` is the single deploy path.

### Portal server deploys from Claude sessions (2026-11-03)
The "Kynetic VPS" session's auto-mode classifier blocks `portal-new-deploy deploy` as a production deploy unless an allow rule exists (`Bash(sudo /usr/local/sbin/portal-new-deploy *)` via `/permissions`) or Abdullah approves it in that session. Its repo clone lives in a /tmp scratchpad that may vanish; move it to a permanent path. Cloud sessions cannot SSH to the server (port 22 blocked).

### Contact merge copies consent grants (audit 2026-11-08)
Main's `mergeContacts` copied every consent row, grants included, onto the surviving contact and did not record consent state. Resolved 2026-11-10: grants stay on the merged-away contact, opt-outs and DNC carry, the earlier do-not-call mark carries, and the audit row records both contacts' consent state without the captured wording.

### KI-001: Leaked Cal.com key in git history (was high)
A key starting cal_live_f64 was committed Aug 23, carried in from the Inflate AI reference files. Confirmed Oct 4, 2026 it was a live key on Abdullah's own Cal.com account (abdullah@kyneticai.com). Deleted in Cal.com and replaced with a new key, entered into Emily's two Retell Cal tools (check_availability_cal, book_appointment_cal on llm_b520d8a6b9bf754f19285a8a6185), event type 7025524 (Water Damage Assessment). Confirmed both tools show the new key and validate. The old key value stays in git history; it is dead in Cal.com so that no longer matters.

### KI-018: Excel import is still refused (medium)
Found 2026-11-10. PRD decision 17 and F-90 call for `.csv` and `.xlsx`. No safe spreadsheet parser was a dependency, so the import screen refused `.xlsx`.
Resolved 2026-11-10 in PR #150: `.xlsx` is accepted with `read-excel-file` 9.3.14, which returns stored cell values and does not calculate formulas. A formula with no cached value fails that row in the dry run. Zip entry count and uncompressed size are capped before inflate. `.xlsm` and `.xls` stay refused, including a macro file renamed to `.xlsx`. `bun audit` reported no vulnerabilities for the dependency set.

### KI-022: Clients do not see usage or provider cost (open)

Found 2026-11-10. `/admin/usage` is staff-only. `calls.cost.read` stays limited to Kynetic admin and VA. A client usage page is blocked until someone decides whether clients should see provider cost. Do not add that page in the meantime.

### KI-023: Message provider cost is not stored (open)

Found 2026-11-10. `messages` has no cost column. The usage rollup counts SMS and email, stores message cost as 0, and marks the day "cost unknown" when a message was sent or a call has no cost. Do not invent a price to fill the gap. The recorded monthly fee still comes from `tenant_billing_modules` as stored.

### KI-024: Twenty summary push is not built (open)

Found 2026-11-10. Blueprint AU-29 would push a summary into Twenty. This batch did not build it. Twenty stays untouched.

### KI-025: Offboarded clients are not deleted (open)

Found 2026-11-10. Offboarding sets `offboarded_at` and `deletion_due_on` (30 days later) and queues a record export. Nothing deletes the client, the rows, or the files. The date is a reminder. The manual steps are in `docs/runbooks/offboarding.md`. A deletion still needs an explicit yes.

### KI-019: Audit-log archive destination is not defined (low)
Found 2026-11-10. PRD decision 9 keeps the audit log 24 months online, then archived. `audit_log` is append-only, and no archive store is named. The retention purge does not delete audit rows. Recordings, messages, revoked consents, import files, and webhook payloads follow the decided windows.

### KI-026: Terms gate stays off until counsel approves the wording (medium)
Found 2026-11-10. The acceptance page and the dashboard redirect exist. `TERMS_GATE_ENABLED` defaults to false. The page still shows the placeholder copy and a visible "Draft wording" notice. Do not turn the flag on, and do not replace the placeholder, until counsel signs the Terms and Privacy text (KI-002).

### KI-027: Appointment calendar does not sync to an outside calendar (medium)
Found 2026-11-10. Month, week, and day views read the portal `appointments` table. Nothing creates or updates a Cal.com event or a client's own calendar. Blocked on which calendar the client uses.
Update 2026-11-13: phase 6 added a one-way Cal.com sync (`calendar-sync`), off by default and off in stub mode (`CALCOM_SYNC_ENABLED`, `CAL_API_KEY`, `CAL_EVENT_TYPE_ID`). The real adapter is not verified against the live Cal.com API. Booking length comes from the event type.

### KI-028: Automation cadence and copy cannot be edited in the portal (medium)
Found 2026-11-10. The automations page can turn a template on or off and can show run history. It cannot change the wait, the message, or enroll a list of contacts. Blocked on whether sequences run in n8n or in the portal worker.
Update 2026-11-13: phase 6 added editing (wait, message, enroll) with Kynetic admin approval of client edits; sequences run in the portal worker. The approval queue shows only on each client's settings page (no cross-tenant queue, no staff alert).

### KI-029: Support alerts do not send email (low)
Found 2026-11-10. A new client request notifies Kynetic in the portal, and a Kynetic reply notifies the requester in the portal. The email preference for `support_request` and `support_reply` defaults to off, and this batch does not queue an email even if someone turns that preference on. Blocked by the rule that this work must not add a real outbound send.

### KI-030: Review requests are queued only, and review snapshots are entered by hand (medium)
Found 2026-11-11. "Request a review" on `/dashboard/reviews` writes a `queued` row after `canContact` allows it. Nothing sends it and nothing moves it to `sent` or `completed`, because sending waits on the n8n versus worker decision and A2P (P-A3). Rating snapshots come from `review_snapshots` rows added by staff, not from a live Google feed.
Update 2026-11-13: sending is built behind `REVIEW_REQUESTS_ENABLED` (off) and the gate; see KI-039. Snapshots are still entered by hand.

### KI-031: Referral rewards are tracked, not paid out (low)
Found 2026-11-11. `/dashboard/referrals` records a reward amount and a pending or paid status that only the owner can change. Nothing pays or invoices a reward. The reward policy itself is not decided.

### KI-032: Client usage page hides dollar cost (low)
Found 2026-11-11. SPEC 01 in Twenty lists the usage page as "minutes, cost, cap" and marks it blocked on "do clients see cost?". The page shows minutes, calls, texts, emails and a cap status chip only. Add cost only after Abdullah decides.
Update 2026-11-13: still hidden. Phase 3 added tests that fix the page to counts and cap status. The decision is still Abdullah's (recommendation: keep it hidden).

### KI-033: Staff email-code login removes the authenticator step (resolved 2026-12-16)
Found 2026-11-12. Resolved 2026-12-16 (P0-07, Abdullah's 12-16 approval, DN decision 4): the `STAFF_EMAIL_LOGIN` setting is removed from the code. Staff (owner and partners, the admin and VA roles) can only sign in with Google plus an authenticator, with 12 h idle and 7 day sessions. The email-code route refuses staff addresses and sends them nothing. Test: `tests/integration/email-otp.test.ts` "P0-07 staff cannot sign in by emailed code". Not yet live: this takes effect at the next deploy. Before that deploy, Abdullah must have a working Google sign-in and an enrolled authenticator, or use `crm/scripts/emergency-reset-staff-totp.ts`. `deploy/env.example` and `deploy/prod/compose.yml` still pass `STAFF_EMAIL_LOGIN`; the app ignores it, and removing those two lines is a deploy-file change for T0-D.

### KI-037: Only the leads list filters by custom fields (low)
Found 2026-11-13. Custom field values are now entered and shown on contacts, companies and deals, and the leads list can filter and export them. The companies list and the deals board have no custom field filter or column. Phase 1 acceptance P1-3 was met for filtering on contacts only.

### KI-036: A client import can record consent dated after an opt-out (fixed 2026-11-13)
Found 2026-11-13. Abdullah decided the same day: an import refuses to save consent for anyone who has opted out or is on the DNC list. Fixed in `server/imports/consent-guard.ts`, used by the shared commit path, so client and staff imports both obey it. Refused: an opt-out or DNC consent row on any channel, `do_not_call_at`, or a phone on the tenant's active DNC list (including a new person whose number is listed). The person is still added; only the consent is skipped, counted as `consentsRefused` in the result, the report and the audit entry. Staff can still record fresh consent by hand.

### KI-035: Primary button hover falls below 4.5:1 for the brand blue #2563eb (low)
Found 2026-11-13 by the phase 1 accessibility scan: white text on the hover colour (primary mixed 8% with white) measures 4.41:1 on the synthetic tenant colour. The resting state passes. The scan moves the pointer away first. Not fixed. Also note the import and CSV export share a budget of 5 uploads an hour per tenant.

### KI-034: Portal database backups fail and do not reach R2 (high; fixed 2026-11-14)
Update 2026-11-14: fixed on the server. `0d531d8` deployed, `STORAGE_BUCKET=kynetic-portal-files`, `BACKUP_ALERT_ENABLED=true`, three manual backups `ok` (newest run `898cece5-ce15-475b-8576-a7df909058e7`, object under `backups/kynetic-crm/2026-11-14/`), and a restore drill passed (see `docs/runbooks/restore.md`). Still open: `/etc/cron.d/portal-backup` was not read, and the nightly 02:00 run has not yet been seen. The text below is the original finding.
Found 2026-11-12. Every `backup_runs` row (21 of 21, 2026-11-10 to 2026-11-12) failed: the worker image's `pg_dump` was version 15 against Postgres 16 ("server version mismatch"). Nothing reached R2, and the worker's `STORAGE_BUCKET` is `kynetic-portal-test` while the production bucket is `kynetic-portal-files`. The backup alert is off. The Dockerfile now installs the version 16 client and fails the build otherwise. Phase 0 (2026-11-13) added the worker heartbeat to `/api/health`, so the next dead worker shows as 503 instead of silent. Still needed on the server: deploy the new worker image, set the bucket, turn on `BACKUP_ALERT_ENABLED`, then one manual backup and one restore test. The root cron job `/etc/cron.d/portal-backup` is unread.

### KI-035: Archive attachments are not copied in yet (open)
Found 2026-11-13. The five Twenty attachments (`wave2/3/4-raw.csv`, `search-queries.csv`, `kynetic-remaining-work-2026-11-06.md`) show in `/admin/archive/attachments` as "File not copied in yet" until the files are put in `docs/roadmap/attachments/` and the import is run again (it is safe to repeat). The import runs in the `tools` image, not the app image (the app image is Node-only and has no `bun`; the first deploy attempt on 2026-11-13 failed with `bun: not found`). It also needs the `docs/roadmap` folder mounted into that container, because the deploy bundle is `crm/` only. Steps: `docs/runbooks/archive-import.md`.

### KI-020: Soft-deleted document files are not purged (low)
Found 2026-11-10. Admin delete and replace hide a PDF from the client and set `tenant_documents.deleted_at` or `superseded_by`. The storage object is kept. There is no job that removes those objects after a retention window.

### KI-021: Proposal PDF has no price (low)
Found 2026-11-10. The proposal PDF and preview say "Pricing to be confirmed". The price schedule is not in this repo, and a catalog or estimator is blocked. Do not invent a number.

### KI-022: Clients do not see usage or provider cost (open)
Found 2026-11-10. `/admin/usage` is staff-only. `calls.cost.read` stays limited to Kynetic admin and VA. A client usage page is blocked until someone decides whether clients should see provider cost. Do not add that page in the meantime.

### KI-023: Message provider cost is not stored (open)
Found 2026-11-10. `messages` has no cost column. The usage rollup counts SMS and email, stores message cost as 0, and marks the day "cost unknown" when a message was sent or a call has no cost. Do not invent a price to fill the gap. The recorded monthly fee still comes from `tenant_billing_modules` as stored.

### KI-024: Twenty summary push is not built (closed, won't build 2026-11-12)
Found 2026-11-10. Closed 2026-11-12: the portal became the source of truth and Twenty is a read-only safety copy, so there is nothing to push.

### KI-025: Offboarded clients are not deleted (open)
Found 2026-11-10. Offboarding sets `offboarded_at` and `deletion_due_on` (30 days later) and queues a record export. Nothing deletes the client, the rows, or the files. The date is a reminder. The manual steps are in `docs/runbooks/offboarding.md`. A deletion still needs an explicit yes.

### KI-026: Terms gate stays off until counsel approves the wording (medium)
Found 2026-11-10. The acceptance page and the dashboard redirect exist. `TERMS_GATE_ENABLED` defaults to false. The page still shows the placeholder copy and a visible "Draft wording" notice. Do not turn the flag on, and do not replace the placeholder, until counsel signs the Terms and Privacy text (KI-002).

### KI-027: Appointment calendar does not sync to an outside calendar (medium)
Found 2026-11-10. Month, week, and day views read the portal `appointments` table. Nothing creates or updates a Cal.com event or a client's own calendar. Blocked on which calendar the client uses.
Update 2026-11-13: phase 6 added a one-way Cal.com sync (`calendar-sync`), off by default and off in stub mode (`CALCOM_SYNC_ENABLED`, `CAL_API_KEY`, `CAL_EVENT_TYPE_ID`). The real adapter is not verified against the live Cal.com API. Booking length comes from the event type.

### KI-028: Automation cadence and copy cannot be edited in the portal (medium)
Found 2026-11-10. The automations page can turn a template on or off and can show run history. It cannot change the wait, the message, or enroll a list of contacts. Blocked on whether sequences run in n8n or in the portal worker.
Update 2026-11-13: phase 6 added editing (wait, message, enroll) with Kynetic admin approval of client edits; sequences run in the portal worker. The approval queue shows only on each client's settings page (no cross-tenant queue, no staff alert).

### KI-029: Support alerts do not send email (low)
Found 2026-11-10. A new client request notifies Kynetic in the portal, and a Kynetic reply notifies the requester in the portal. The email preference for `support_request` and `support_reply` defaults to off, and this batch does not queue an email even if someone turns that preference on. Blocked by the rule that this work must not add a real outbound send.
Update 2026-11-13: a reply from Kynetic now emails the client when `SUPPORT_ALERT_EMAIL_ENABLED=true` and the person turned on email for that notice (off by default). The staff alert for a new request is never emailed to client users. Migration `1071` lets the per-person setting be saved for mention and support notices. Flag is off, nothing sent.

### KI-002: TCPA emergency branch opt-out gap (high)
Emergency calls and urgent notifications may reach someone who opted out.
Fix: counsel sign-off (task 1.4). Also feeds the agreement rewrite (task 4.7, 4.8).

### KI-003: Twilio A2P not registered, SMS filtered (high)
SMS from +16692660586 never arrived on Sep 22.
Fix: finish A2P 10DLC registration (task 1.3).
Update 2026-11-08 PST: `docs/progress.md` records campaign CJUDEQY as verified on 2026-10-28, and also says the text wording and SMS tool are not restored (D-025 item 4). This pass did not re-check Twilio, so both statements stay. A verified campaign is not permission for cold SMS. DNC, consent, and quiet hours still apply.

### KI-004: Emily workflow still has 13 Notion nodes (medium)
Fix: replace with Twenty nodes, needs approval (task 3.2).

### KI-005: n8n webhooks have no auth (medium)
The outbound post-call webhook has no header auth (Retell signs the request; the path is unguessable). The same gap covers the parked Vapi calendar webhook and Nora's 5 webhooks.
Fix: add a header-auth secret on the outbound workflow (task 3.6). Do not modify Nora's webhooks. Keep this repo private until the outbound webhook is authenticated.

### KI-006: Portal go-live gaps (high)
The client portal (portal.kyneticai.com) must not hold real client data until these are closed:
- ~~`RESEND_API_KEY` is unset~~ Closed 2026-10-17: the key is set on the VPS and a real reset email was delivered.
- The DB superuser and owner passwords sit in the app container environment.
- No off-server backups and no restore test (nightly 02:30 backup stays on the VPS).
- ~~The portal DNS A record is not set~~ Closed 2026-10-17: portal.kyneticai.com resolves to 40.160.150.91 and `/api/health` answers ok.
- The manual client A/B isolation test has not been run.

### KI-007: Portal low-severity items (low)
- 12h admin session cap.
- `trusted_proxies` not set.
- TOTP window.
- Log rotation.

### KI-008: Check the portal does not reuse the dev Postgres password (medium)
Confirm `/opt/portal/.env` does not reuse the dev Postgres password hard-coded in `portal/scripts/pg-embedded.mts`. Not yet checked; the VPS is out of scope for repo work.
Update 2026-12-16: the old `portal/` app was deleted (M18-05, see git history), so the path above no longer exists. The check that matters now is the live `runtime.env` on the VPS, which is still unread.

### KI-011: Lead-engine records disagree or are missing (medium)
Found 2026-10-19 (read-only review of Twenty).
- D-002 here still says drop businesses with a receptionist or front desk. Twenty's Oct 13 notes ("Qualifying Checks", "Kynetic Prospecting Plan") say front-desk businesses are NOT dropped, and the Lane A note proposes rewording D-002 to "no dedicated instant-response call center". The reword is PENDING Abdullah's yes. Not changed here.
- `research/search-queries.csv` and the `wave*-raw.csv` / `rerun-raw.csv` / `maps-adcheck.csv` files described in the Twenty note "Search List + How Searches Ran" are not in this repo (no `research/` folder on main or this branch). Location unknown.
- The Lane A note asks to rotate the Treg token pasted in chat on Oct 10; not confirmed done.
- The "no people-search or data-broker sites" rule appears in Lane A notes with no recorded reason. Kept as is; a counsel question for 1.4 if it should be loosened.
Fix: Abdullah to say where the research files are, confirm the Treg rotation, and approve or reject the D-002 reword.

### KI-012: Lead enrichment: phone certainty, rate limits, wrong-business matches (medium)
Found 2026-10-20.
- No tested stack shows which phone reaches the owner (Bert has several; Johnny Walker differs between Muse and the script). Sample hand-dials needed.
- Treg phone finder returns personal-looking numbers; compliance not cleared (task 1.4). Treat as off.
- Firecrawl returns HTTP 429 on bursts; `tools/lead_enrich.py` paces and retries. BBB/registry name matching can attach another business's owner; the script now needs the first two distinctive name words in the BBB URL, but audit every row.
- Apify account `kyneticai` is Free with a $5 monthly cap (cycle ends 2026-10-29), not $30.
Fix: hand-dial a sample, counsel answer, and keep the audit step in every run.

### KI-019: Audit-log archive destination is not defined (low)
Found 2026-11-10. PRD decision 9 keeps the audit log 24 months online, then archived. `audit_log` is append-only, and no archive store is named. The retention purge does not delete audit rows. Recordings, messages, revoked consents, import files, and webhook payloads follow the decided windows.

### KI-030: Review requests are queued only, and review snapshots are entered by hand (medium)
Found 2026-11-11. "Request a review" on `/dashboard/reviews` writes a `queued` row after `canContact` allows it. Nothing sends it and nothing moves it to `sent` or `completed`, because sending waits on the n8n versus worker decision and A2P (P-A3). Rating snapshots come from `review_snapshots` rows added by staff, not from a live Google feed.
Update 2026-11-13: sending is built behind `REVIEW_REQUESTS_ENABLED` (off) and the gate; see KI-039. Snapshots are still entered by hand.

### KI-031: Referral rewards are tracked, not paid out (low)
Found 2026-11-11. `/dashboard/referrals` records a reward amount and a pending or paid status that only the owner can change. Nothing pays or invoices a reward. The reward policy itself is not decided.

### KI-032: Client usage page hides dollar cost (low)
Found 2026-11-11. SPEC 01 in Twenty lists the usage page as "minutes, cost, cap" and marks it blocked on "do clients see cost?". The page shows minutes, calls, texts, emails and a cap status chip only. Add cost only after Abdullah decides.
Update 2026-11-13: still hidden. Phase 3 added tests that fix the page to counts and cap status. The decision is still Abdullah's (recommendation: keep it hidden).

### KI-033: Staff email-code login removes the authenticator step (medium)
Found 2026-11-12. At Abdullah's request, `STAFF_EMAIL_LOGIN=true` lets a Kynetic admin or VA sign in with a 6-digit emailed code, with no authenticator app and a 30 day session. Anyone who controls that mailbox then has admin access, so the mailbox needs its own strong sign-in. It is off by default. Codes are sent through Resend, so `RESEND_API_KEY` must be set on the server or no code arrives. Google staff sign-in still works; with the setting on it also skips the authenticator. Turning the setting off restores Google plus authenticator and 7 day sessions.
Update 2026-12-16: still open and unchanged. Phase 0 task P0-07 records the decision to keep or restore the authenticator step for the owner and partners.

### KI-037: Phase 6 gaps (low)
Found 2026-11-13. n8n drafts in `n8n/drafts/alex-lead-to-booking/` were never imported or opened in n8n (connector unreachable), so the check that n8n shows nothing active was not run. No admin button yet for `provisionClientAutomations`. Docker build, VPS and any real provider not verified.

### KI-043: deploy needs the full sha; retention test fails (low)
Found 2026-11-20. `portal-new-deploy deploy` accepts only a full 40-character sha; short shas exit 2 with `bad sha` before changing anything, so do not roll back on that error. Separately, `tests/integration/portal-ops.test.ts` "retention purge" expects `importFilesDeleted` 1 and gets 0 on `1d02d4d`; no `src/server` change caused it and the cause is not found. Re-checked 2026-12-23 (S1-22): the test passes on current main, so the retention part is closed.

## Gotchas
- Cloud sessions deny hosts not in the environment's allowed domains. Firecrawl returned 403 until `api.firecrawl.dev` was allowed (2026-10-19). A scrape of Facebook, BBB, the Texas Comptroller and similar sites needs those domains allowed too.
- Never modify Nora (agent_4c34644a04c74e27253e80167b, n8n 2PFWFqBM0wabADk6).
- Never add, remove, rename or change parameters of a Retell agent tool without approval of that specific change.
- tools/retell.py dry-runs every write unless --apply is passed.
- The Retell MCP runs through npx (`.mcp.json`) but its code tool needs Deno, and it is often unavailable. Use tools/retell.py.

- Twenty refuses the same website domain on two companies. The Kynetic Roofing (Demo) company has no website field set because AM-1 Roofing Inc already uses am1roofing.com; the website lives in the profile note.
- The n8n workflow "n8n Facebook Ad Form" (`KYQIVtxwDcXVKmk3`) is SOURCE TEMPLATE 05 imported as-is (Google Sheets, Vapi, Azure). Do not activate it and do not run it. Do not create Google Sheets. The Oct 17 read found the Retell workflow "Outbound Speed to Lead" (`m2YJwZ1l8DTzyEkw`) at 38 nodes and active, including a calling-hours gate and a fallback normalize step. That is a historical observation of the parked Retell path (KI-009). It is not an instruction to activate a workflow. Current Alex work is ElevenLabs through n8n on the VPS, and live agent `agent_8201m5afn2rbeb7v29xfkhh1pjef` must not be changed or invoked.
- `TWENTY_API_KEY` is a dead name (KI-016). Use `TWENTY_BASE_URL` and `TWENTY_SELFHOST_API_KEY`. Never REST DELETE on Twenty.
- `archive/dev-retired/docs-codex/COMPLETION-PLAN.md` is not the roadmap (KI-015, resolved 2026-11-09). The portal line is `main`. The separate DEV environment is retired until after go-live (KI-017).
- Vapi is parked (D-018). Its workflows were renamed and deactivated. The builder prompt was removed from main (recoverable via tag `archive/pre-reorg-2026-10-17`) and is not a spec to run.
- The Retell post call webhook in n8n has no auth (unguessable path only) because Retell signs requests instead of sending a custom header. Part of KI-005.
- The Kynetic Roofing (Demo) company record carries the real AM-1 office phone (D-016 amended). Never dial it from the demo or any test.

## Resolved and closed
### KI-036: A client import can record consent dated after an opt-out (fixed 2026-11-13)
Found 2026-11-13. Abdullah decided the same day: an import refuses to save consent for anyone who has opted out or is on the DNC list. Fixed in `server/imports/consent-guard.ts`, used by the shared commit path, so client and staff imports both obey it. Refused: an opt-out or DNC consent row on any channel, `do_not_call_at`, or a phone on the tenant's active DNC list (including a new person whose number is listed). The person is still added; only the consent is skipped, counted as `consentsRefused` in the result, the report and the audit entry. Staff can still record fresh consent by hand.
Closed: fixed 2026-11-13, see the entry text.

### KI-034: Portal database backups fail and do not reach R2 (high; fixed 2026-11-14)
Update 2026-11-14: fixed on the server. `0d531d8` deployed, `STORAGE_BUCKET=kynetic-portal-files`, `BACKUP_ALERT_ENABLED=true`, three manual backups `ok` (newest run `898cece5-ce15-475b-8576-a7df909058e7`, object under `backups/kynetic-crm/2026-11-14/`), and a restore drill passed (see `docs/runbooks/restore.md`). Still open: `/etc/cron.d/portal-backup` was not read, and the nightly 02:00 run has not yet been seen. The text below is the original finding.
Found 2026-11-12. Every `backup_runs` row (21 of 21, 2026-11-10 to 2026-11-12) failed: the worker image's `pg_dump` was version 15 against Postgres 16 ("server version mismatch"). Nothing reached R2, and the worker's `STORAGE_BUCKET` is `kynetic-portal-test` while the production bucket is `kynetic-portal-files`. The backup alert is off. The Dockerfile now installs the version 16 client and fails the build otherwise. Phase 0 (2026-11-13) added the worker heartbeat to `/api/health`, so the next dead worker shows as 503 instead of silent. Still needed on the server: deploy the new worker image, set the bucket, turn on `BACKUP_ALERT_ENABLED`, then one manual backup and one restore test. The root cron job `/etc/cron.d/portal-backup` is unread.
Update 2026-12-16 (from project memory, not re-read here): the nightly in-app backup to R2 at 02:00 UTC works and the restore drill passed on 2026-11-14. The old `/etc/cron.d/portal-backup` job is dead and its removal waits for a yes. The Phase 0 restore drill and authenticator-step check is P0-10.

### KI-024: Twenty summary push is not built (closed, won't build 2026-11-12)
Found 2026-11-10. Closed 2026-11-12: the portal became the source of truth and Twenty is a read-only safety copy, so there is nothing to push.
Closed 2026-11-12, see the entry text.

### KI-013: Portal has no sign-in (open mode) (high; closed 2026-12-16)
Update 2026-11-13 01:15 UTC (2026-11-12 PST): anonymous probe of portal.kyneticai.com: `/api/health` HTTP 200 (`{"status":"ok","checks":{"database":"ok","queue":"not_configured"}}`), `/admin` HTTP 401, `/dashboard` HTTP 307 to `/sign-in`. Sign-in is enforced on the live revision. The probe cannot show which commit is live: the live health response has no build commit field, which `main` adds (PR #166).
Update 2026-11-12: anonymous probe of portal.kyneticai.com showed `/admin` returns HTTP 401 and `/dashboard` redirects to `/sign-in`, so sign-in is enforced on the live revision. Treat this as closed once the first invites are confirmed.
Update 2026-11-08 PST: the 2026-11-08 ledger labels HTTP 200 on `/admin` as inference (a sign-in page can also return 200) and the deployed revision as partly memory-based. The docs pass on this date did not probe the portal and does not confirm production exposure or a deploy. The release risk stays open until a dated anonymous probe of the deployed revision shows a denial. The 2026-11-08 note follows.
Update 2026-11-08: main `49019b93` (merged 2026-11-05) restores invitation-only sign-in, staff TOTP and verified sessions, and persona switching only works outside production with DEV_PERSONA_SWITCHING (checked in code; typecheck and 468 unit tests pass). It is NOT deployed: live portal.kyneticai.com still runs `350bf67` and `/admin` returns HTTP 200 with no sign-in (checked 2026-11-08). Still open until main is deployed and the first invites are created. Original note follows.
Found 2026-11-02 (DC-TBD-15). Anyone who can reach an open-mode build acts as the Kynetic admin or any client. Fine for local use and synthetic data. Do NOT deploy it to a public address with real client data until network access control or sign-in is back. The live portal.kyneticai.com still runs the Oct 29 build with sign-in; deploying main replaces that with the open build. Fix: restore auth (git history before the open-mode commit has it) or add Cloudflare Access first.
Update 2026-12-16: closed. Sign-in is enforced on the live portal: the 2026-12-11 read of `/admin` returned 401 and the health endpoint answered ok. The "open mode" build was only ever a local and branch state. The decision on staff email-code sign-in is KI-033 (Phase 0 task P0-07). The older updates above are history.

### KI-017: Production was the pre-consolidation release (high; closed 2026-12-16)
Found 2026-11-09. portal.kyneticai.com is release `350bf673` (1 admin user, about 13 tenants). The portal line moving onto `main` is not deployed. Migrations `1007` through `1013` have not been applied to that database. The separate DEV environment is retired until after go-live, so there is no second portal to rehearse on. Do not deploy, migrate, or recreate DEV without an explicit yes.
Update 2026-11-13 01:15 UTC (2026-11-12 PST): the same anonymous probe (see KI-013) shows the live revision enforces sign-in. Live is `main` `58405247` (deployed 2026-11-12 per the operator); `main` is ahead of it (PR #162, #164, #166 merged, not deployed).
Update 2026-11-10 evening PST: production at portal.kyneticai.com is `main` `ac0192af` (PR #146 deployed), with migration `1015_schedules_retention_settings`. `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` unchanged. Migrations through `1015` are applied; `1016` is the systems/templates/guarantee migration on this branch.
Update 2026-12-16: closed. Live is now commit `9574f06a` (2026-12-01), a release-line build with migrations through `1099`, not the pre-consolidation release. That line was merged into `main` by PR #283 (`272cbfc`, Phase 0 task P0-17), so `main` is the single line again. The older updates above are history; the DEV environment stays retired.

### KI-016: Checker read the dead Twenty key name (low)
Approved Twenty env names are `TWENTY_BASE_URL` and `TWENTY_SELFHOST_API_KEY`. `TWENTY_API_KEY` is dead. Resolved 2026-11-09 in PR #141: `scripts/checks/checks.py` check 3.4 uses the supported names and skips when the key is unset. That fix is in the portal-line consolidation. Do not put the dead name back into `.env.example`.

### KI-015: Branch completion plan claimed to be the active checklist (medium)
Found 2026-11-08. `archive/dev-retired/docs-codex/COMPLETION-PLAN.md` called itself the one active checklist. Resolved 2026-11-09: the file is marked historical evidence, `docs/STATUS.md` stays the entry point, and the portal code is consolidated onto `main`. The old checklist body remains under that banner. It is not the plan.

### KI-014: CRM portal M10-01 security gate had high findings (high)
Found 2026-10-29: authenticated API, search, and tenant import/export rate limits were declared but not enforced, and the exact Bun lock production audit was unavailable. Resolved 2026-10-29: `withApi` now enforces 120/min per authenticated user; contacts list and Cmd+K search enforce 30/min per user; import uploads and CSV export share 5/hour per tenant. Disposable PostgreSQL integration tests prove 429 responses at each limit. Supervisor ran `bun audit --prod` against `bun.lock` (366 packages, no production vulnerabilities); a moderate development-only esbuild advisory remains low. M10-01 is done; production edge/header/CI secret-scanner verification remains open. Evidence: `docs/security-review-M10-01.md`.

### KI-045: New CRM portal email provider not wired at process startup (was high)
Found 2026-10-29: the Resend adapter and Better Auth magic-link callback existed, but no Node startup path called `setEmailProvider()` or `setMagicLinkSender()`, so configured email sends failed as unconfigured.
Resolved 2026-10-29: added `wireEmail()` for app instrumentation and worker startup. Fake-fetch tests verify configured sends and no-key behavior. No real Resend request was made; live credentials and deliverability remain unverified.

(Renumbered 2026-12-16: this was a second KI-013. KI-013 is now only the sign-in entry.)

### KI-009: Outbound workflow found active with Alex ID set; go-live approved 2026-10-18 (was medium)
Workflow `m2YJwZ1l8DTzyEkw` was found active on Oct 17 (read-only check, 38 nodes) with the Alex agent ID set and the Retell credential attached. Go-live not yet approved; Abdullah to confirm. Docs previously said inactive and never run. The public form and the post-call webhook are live while it is active. Do not change n8n without a yes on that specific change.
Resolved 2026-10-18: Abdullah approved the workflow staying live. No n8n change was made. The post-call webhook still has no header auth (KI-005).

### KI-010: Who and what can change the portal server (was medium)
Found read-only on 2026-10-17. Two keys have full administrator access to the VPS (which also holds Twenty and its backups): Abdullah's Mac, and one labelled `bob-box-ovh-vps` (believed to be Abdullah's Grok bot). A restricted `deploy` key (forced command, deploys only commits on `main`, rolls back on failure) was added the same evening. There are now two ways to deploy: the bot path (`portal-deploy`) and `portal/deploy/deploy.sh`; each overwrites `/opt/portal/src`, so use one. Decide whether the bot should keep full root, and which deploy path is the one.
Resolved 2026-10-18 (D-022): the `bob-box-ovh-vps` key keeps full root by Abdullah's choice, and `portal-deploy` is the single deploy path.

### Portal server deploys from Claude sessions (2026-11-03)
The "Kynetic VPS" session's auto-mode classifier blocks `portal-new-deploy deploy` as a production deploy unless an allow rule exists (`Bash(sudo /usr/local/sbin/portal-new-deploy *)` via `/permissions`) or Abdullah approves it in that session. Its repo clone lives in a /tmp scratchpad that may vanish; move it to a permanent path. Cloud sessions cannot SSH to the server (port 22 blocked).

### Contact merge copies consent grants (audit 2026-11-08)
Main's `mergeContacts` copied every consent row, grants included, onto the surviving contact and did not record consent state. Resolved 2026-11-10: grants stay on the merged-away contact, opt-outs and DNC carry, the earlier do-not-call mark carries, and the audit row records both contacts' consent state without the captured wording.

### KI-001: Leaked Cal.com key in git history (was high)
A key starting cal_live_f64 was committed Aug 23, carried in from the Inflate AI reference files. Confirmed Oct 4, 2026 it was a live key on Abdullah's own Cal.com account (abdullah@kyneticai.com). Deleted in Cal.com and replaced with a new key, entered into Emily's two Retell Cal tools (check_availability_cal, book_appointment_cal on llm_b520d8a6b9bf754f19285a8a6185), event type 7025524 (Water Damage Assessment). Confirmed both tools show the new key and validate. The old key value stays in git history; it is dead in Cal.com so that no longer matters.

### KI-018: Excel import is still refused (medium)
Found 2026-11-10. PRD decision 17 and F-90 call for `.csv` and `.xlsx`. No safe spreadsheet parser was a dependency, so the import screen refused `.xlsx`.
Resolved 2026-11-10 in PR #150: `.xlsx` is accepted with `read-excel-file` 9.3.14, which returns stored cell values and does not calculate formulas. A formula with no cached value fails that row in the dry run. Zip entry count and uncompressed size are capped before inflate. `.xlsm` and `.xls` stay refused, including a macro file renamed to `.xlsx`. `bun audit` reported no vulnerabilities for the dependency set.

### KI-048: Flow rows for features that are not built yet (medium)
Found 2026-12-16 by P0-01. Re-checked 2026-12-23 (S3-02): C6, D4, D5, G2, G3, L8 shipped and are mapped to passing tests; C5, E4, F4 remain unbuilt. Original text: flow map rows C5, C6, D4, D5, E4, F4, G2, G3, L8 describe features with no code (number purchase and registration, missed-call text-back, public booking page, reminders, review feed, non-SMS automation actions, client payments, tenant quotes and invoices, setup payment). Planned in Phases 1 to 4; each row flips when its phase spec ships with a test. Do not fix ahead of the spec.

### KI-049: Flow rows built but without a conformance test (medium)
Found 2026-12-16 by P0-01. Flow map row L1 (L4, L10 mapped by S3-02; D2, D6, G1, G4, H2, H4, I3, I6, J3, J4 mapped to passing tests by S3-01 on 2026-12-23; L6 proven by T1-F, 2026-12-16) have code but no test that walks the row. L1 has no code on main. Each needs a test in `crm/tests/flow/` or the owning integration file; the registry in `crm/tests/flow/flow-registry.ts` lists them and must shrink as tests are added. J3 also overlaps KI-043 (retention test fails).

### KI-050: Open PRs that add tests for pending ids fail spec-trace until they delete the line (low, 2026-12-17)
Since T0-T, a test for an id listed in `docs/saas/specs/phase-<n>/TRACE-PENDING.txt` makes `spec-trace` fail ("now has a test: remove it"). PRs opened before T0-T merged (#342) need to delete their newly tested ids from the phase list when they rebase on main.
