# P0-14 deploy checklist: the back end catch up (prepared 2026-12-31)

This is the plan for the first big production deploy (P0-14 in `docs/saas/PHASE-0-PLAN.md`, rollout step E0 and decision D10 in `docs/saas/studio-admin-hq/README.md`). It brings everything on `main` live in one deploy, with no Studio Admin screens. Nothing in this file has been run. The deploy itself waits for Abdullah's named yes on one 40 character commit. It follows `deploy.md`, `rollback.md` and `restore.md` in this folder and adds what is specific to this deploy.

## 1. Where production stands (checked 2026-12-31 about 21:05 UTC)

| Fact | Value | How it was checked |
|---|---|---|
| Live commit | `9574f06a652e84085fcc6e963e0161386a41f320` | `https://portal.kyneticai.com/api/health` read on 2026-12-31: status ok, database ok, worker ok (heartbeat 9 s old) |
| Main head | `5bd5fd2ac39a375f20a60315b34c736ebf77a2ba` (PR #469, plan docs only) | `git` |
| Gap | main is 874 commits ahead of the live commit, 0 behind | GitHub compare `9574f06a...main` |
| Last main commit that changed code | `328852bb73a5cda234b4ac460122435a7b9501b4` (PR #455). The 11 commits after it touch only `docs/saas/studio-admin-hq/`, so its `crm/` folder is the same as main's | GitHub compare `328852bb...5bd5fd2` |
| CI on that commit | `crm-ci` success (2026-12-30). `crm-image` skipped, as on every main push | GitHub Actions |
| Live migrations | 73, ending at `1099_client_proposal_stage` | the journal inside the live commit. Not read from the database here (see section 7) |
| Main migrations | 163, ending at `1620_value_models_five_systems` (journal order ends at `1600`) | `crm/drizzle/meta/_journal.json` |
| Missing on production | **90 migrations**, `1100` to `1620` | difference of the two journals |
| Deploy tool | `crm/deploy/portal-new/portal-new-deploy` is unchanged since the live commit. Only `crm/deploy/Dockerfile` changed (an optional base image registry, default still Docker Hub) | `git diff` |

Production is the VPS (`/opt/portal-new`, deploy tool `portal-new-deploy`), not Vercel.

**Which commit to name.** Either `5bd5fd2ac39a375f20a60315b34c736ebf77a2ba` (main head) or `328852bb73a5cda234b4ac460122435a7b9501b4` builds the same app. I suggest main head on the day, after checking that nothing new landed in `crm/` since (`git log 5bd5fd2..origin/main -- crm`). If something did, the named commit needs its own green `crm-ci` run first. Note that `deploy.md` asks for CI green "on" the commit; main head has no run because no workflow fires on docs only pushes. Its code is covered by the `328852bb` run.

## 2. What the 90 migrations do and their risk

How they run: the deploy tool runs `bun run db:migrate` (`crm/src/server/db/migrate.ts`) in the tools image as the owner role, before the app switches. Drizzle applies every journal entry newer than the last applied one inside one transaction, so either all 90 apply or none do. If one fails, the app and worker stay on the old commit (`deploy.md`). I checked that every new entry's journal time is later than `1099`'s, so none is skipped. Migrations are forward only: a rollback puts old images back but keeps the new schema.

**Summary of the risk**
- **Data loss:** none found. No migration deletes or truncates existing rows at the top level. The delete functions they add (`runs_retention`, client deletion in `1401`) only run from jobs, and client deletion also needs `TENANT_DELETE_ENABLED`, which is off.
- **Can stop the deploy:** `1141`. It refuses to go on if two live (not cancelled) appointments of the same client overlap in time. Demo or test appointments could overlap, so this is the one real chance of a failed run. A failure is safe (everything rolls back) but means a second deploy. Preflight check P5 below finds this before the deploy.
- **Existing rows changed (backfills):** `1116`, `1117`, `1118`, `1141`, `1142`, `1160`, `1241` (defaults), `1610`. All are small, rule based updates; none removes data.
- **Locks:** the run holds locks on changed existing tables (`messages`, `contacts`, `calls`, `appointments`, `webhook_events`, `tenants`, `consents`, `phone_numbers` and a few small ones) until it commits. The old app keeps serving and requests that touch those tables wait. At the last recorded size (about 1,500 contacts and 2,700 calls, Nov 14) this should be seconds. No index is built `CONCURRENTLY`, so there is nothing that cannot run in a transaction.
- **Hard to reverse:** the ledger tables in `1162` refuse every update and delete, for the owner too. They are empty at deploy. `1100` replaces a function. All of it is forward only, like every migration here.
- **Extension:** `1140` runs `CREATE EXTENSION IF NOT EXISTS btree_gist`. It is a trusted extension in Postgres 13 and later, so the owner role can install it if it has create rights on the database. If not, the run fails safely at that point.
- **Outbound sending:** no migration turns any sending on. New settings tables default to off (AI texting and calling, auto review requests, recording, reminders, collections).

**Every missing migration**

| Migration | What it is (its own first comment) | Risk note |
|---|---|---|
| 1100_spend_cap_clock | P0-22: the spend-cap note takes an injectable clock so tests can freeze it. p_now defaults to now(). | Replaces the spend cap function with a two argument version (old one argument calls still work through the default). Forward only. |
| 1110_runs | T1-C / SPEC-O1: run recorder. One traced unit of work. Index on top of the domain tables. | New tables or functions only. |
| 1111_run_steps_links | T1-C / SPEC-O1: steps are append-only; links tie a run to what it touched. | New tables or functions only. |
| 1112_correlation_and_retention | T1-C / SPEC-O1: correlation id on webhook_events; retention and reaper functions. | Adds a column to `webhook_events` (existing table, short lock). The delete functions only touch the new `runs` tables. |
| 1115_tenant_sms_accounts | SPEC-1-01: one Twilio subaccount per tenant. The auth token lives only in tenant_secrets. | New tables or functions only. |
| 1116_phone_numbers_provisioning | SPEC-1-02: extend phone_numbers (additive). | Adds columns to `phone_numbers`; backfills `status` to released where a number was released. |
| 1117_a2p_registrations | SPEC-1-03: A2P 10DLC registration state. The full EIN is never a column (tenant_secrets only). | Rewrites any unknown `phone_numbers.a2p_status` value to `not_registered`, then adds a check. |
| 1118_messages_inbound_receipt_fields | SPEC-1-04, SPEC-1-05 (and 1-11 columns): additive fields on messages. | Adds columns to `messages` (busy table, short lock); backfills `match_state` on inbound texts. |
| 1119_tenant_messaging_settings | SPEC-1-06 (reply templates), SPEC-1-11 (caps). One row per tenant, shared by later specs. | New tables or functions only. |
| 1120_messaging_rates | SPEC-1-11: platform-level price table for text estimates. | New tables or functions only. |
| 1125_inbox | T1-B / SPEC-1-07: two-way inbox. No conversations table: a thread is (tenant, contact) or (tenant, unknown number). | Adds columns and a unique index on `messages` (short lock). |
| 1126_admin_runs_functions | T1-B / O-1 screens: staff read of runs across tenants through SECURITY DEFINER functions | New tables or functions only. |
| 1130_autonomy_settings | SPEC-1-AUTO (T1-D): per-client autonomy limits for AI texting and calling, enforced in the outbound gate. | Adds three columns to `contacts` (short lock). AI texting and calling limits, all off. |
| 1131_quiet_hours_held_sends | SPEC-1-09 (T1-D): a tenant may narrow the contact window (never widen it) and a text blocked by quiet hours is held. | New tables or functions only. |
| 1132_missed_call_textback | SPEC-1-08 (T1-D): missed-call text-back v2. Settings, and one row per (caller, window) so a caller is texted once. | New tables or functions only. |
| 1133_recording_policy | SPEC-1-10 (T1-D): per-client call recording policy and its append-only history. Recording stays off (counsel, DN-09). | Adds a column to `calls`. Recording stays off. |
| 1135_history_indexes_audit_fn | T1-E / SPEC-O2: History tab. Read-path indexes plus a staff-only, tenant-scoped audit read. | New tables or functions only. |
| 1136_data_viewer_views | T1-E / SPEC-O3: saved views for the data viewer. A viewer preference, not business data. | New tables or functions only. |
| 1137_data_viewer_sort_indexes | T1-E / SPEC-O3: keyset paging indexes (tenant, default sort column, id) for the big viewer tables. | New tables or functions only. |
| 1140_services_resources_availability | SPEC-2-01: services, resources, weekly rules and exceptions. One "Main calendar" resource per tenant. | Installs the `btree_gist` extension and adds one "Main calendar" per client. |
| 1141_appointments_resource_exclusion | SPEC-2-01: appointments get a resource, a source, buffer-aware block columns and an exclusion | **Can stop the deploy.** Backfills every appointment, then refuses to go on if two live appointments of one client overlap in time. A failure rolls the whole migration run back and leaves the app as it is. |
| 1142_booking_reminders_links | SPEC-2-03 and SPEC-2-06: reminder settings and schedule, manage links, no-show follow-up settings. | Adds columns to `appointments` and backfills `status_changed_at`. |
| 1143_tenant_hosts | SPEC-2-10: hostname to tenant mapping (column names match SPEC-7-05). | New tables or functions only. |
| 1145_public_booking_page | SPEC-2-02: public booking page settings, submissions log, and the page resolver. | New tables or functions only. |
| 1146_booking_close_links | SPEC-2-11: a "close" link lets one prospect book one non-public service (the scope and close call). | Swaps a check on `booking_links` for a wider one. |
| 1150_review_requests_auto | SPEC-2-07: automatic review requests. Every customer is asked. No rating, sentiment or score column | Adds columns and indexes to `review_requests`. Auto requests default off. |
| 1151_review_profiles | SPEC-2-08 Part A: one validated Google review link per tenant. Part B (Business Profile API) is skipped. | New tables or functions only. |
| 1160_webhook_events_money | SPEC-3-01: money webhook ingest. Adds routing and status columns to webhook_events and an insert-only | Adds columns to `webhook_events`; marks already processed rows as processed. |
| 1162_ledger | SPEC-3-07: append-only double-entry ledger and reconciliation records. No role may UPDATE, DELETE or | Ledger tables that nobody can edit or delete, the owner included. Empty at deploy; cannot be loosened later without a new migration. |
| 1163_kynetic_billing | SPEC-3-02: Kynetic billing its clients through Stripe (test mode only). Admin-only tables. | New tables or functions only. |
| 1175_quotes | SPEC-3-04: quotes and estimates, plus the shared per-tenant document counter and the two new module | New tables, and adds a module to the module list (off for every client). |
| 1176_invoices | SPEC-3-05: invoices, payments, refunds, deliveries, views and links. Amounts are integer cents, USD only. | New tables or functions only. |
| 1177_payment_schedules | SPEC-3-06: payment schedules and milestones. A schedule is typed per job by the owner; nothing here | Adds a unique key to `pipeline_stages`. |
| 1190_recipe_config_version | SPEC-4-S1-03: recipe settings are versioned. One place holds a recipe's on/off and settings. | Adds columns to `automations`. |
| 1191_messages_source_run | SPEC-4-S1-01: which run and recipe caused an automated send. | New tables or functions only. |
| 1192_event_hook_deliveries | SPEC-4-S1-02: one row per attempt to push an event to a client's n8n. No payload is stored. | New tables or functions only. |
| 1193_runs_recipe | SPEC-4-S1-04: an n8n run knows which recipe and which settings version it used. | New tables or functions only. |
| 1194_approvals | SPEC-4-08: pending approvals (human checkpoints). An approval authorizes content, never delivery. | New tables or functions only. |
| 1205_tool_connections | Per-client tool connections (SPEC-COMP, DN-24). One Composio user per client; the portal stores ids | New tables or functions only. |
| 1220_forms_core | SPEC-5-01: forms and immutable form versions. The `forms` module is added to the module check. | New tables, and adds a module to the module list (off for every client). |
| 1221_consent_wordings | SPEC-5-02: immutable consent wordings, and the evidence columns on consents. | Adds evidence columns and a check to `consents`. Existing rows are not affected (no `portal_form` rows exist on the old code). |
| 1222_form_submissions | SPEC-5-03: one record per form submission, with attribution and a link to the lead it made. | New tables or functions only. |
| 1223_public_form_functions | SPEC-5-01 and OQ-5-09: public routes reach form data only through these functions. They return the | New tables or functions only. |
| 1230_surveys | SPEC-5-04: post-job surveys. Templates and versions (frozen once published), single-use invitations | New tables, and adds a module to the module list (off for every client). |
| 1231_landing_pages | SPEC-5-05: template based landing pages. Versions freeze when published; a trigger refuses any block | New tables or functions only. |
| 1232_public_surface_checks | SPEC-5-07: results of the publish-time and weekly checks. Append only; no visitor data. | New tables or functions only. |
| 1240_email_sending_domains | SPEC-6-01: per-tenant sending domains (two streams) and sender identities. Additive. | New tables or functions only. |
| 1241_email_suppression_scope | SPEC-6-04: suppression scope and source, soft-bounce counter. Additive; existing rows backfill to scope 'all', source 'provider'. | Adds columns to `email_suppressions` and widens its reason check. Existing rows get scope all. |
| 1242_email_platform_usage | SPEC-6-02: platform-wide email use per UTC day, for the Resend Free tier budget (100/day, 3,000/month). | New tables or functions only. |
| 1244_email_deliverability | SPEC-6-06: per-tenant, per-stream send and bounce counts by UTC day, and the pause state. | New tables or functions only. |
| 1245_email_broadcasts | SPEC-6-02: email broadcasts. Adds the `email_marketing` module, the broadcast and recipient tables, | New tables, plus: Adds a column and index to `messages`. Adds a module to the module list (off for every client). |
| 1260_field_mode | SPEC-6-08 mobile field mode (T6-C). Adds the `field_mode` module, three tenant tables with forced RLS | New tables, and adds a module to the module list (off for every client). |
| 1300_run_ids_recording_deleted | SPEC-O1 section 3: the run that created each message and call row. NULL for rows written outside a | Adds columns and indexes to `messages` and `calls`. |
| 1301_billing_daily | SPEC-3-02 section 6: the billing.daily job walks past-due and grace subscriptions across clients. | New tables or functions only. |
| 1310_external_calendars | SPEC-2-05 (busy-time half): staff calendar connections and the busy time read from them. | New tables or functions only. |
| 1320_tools_health | T4-B2 (SPEC-COMP section 6). The hourly tools.health job works across tenants, so it first asks which | New tables or functions only. |
| 1330_review_feed | SPEC-2-08 Part B: Google Business Profile review feed. Built behind GBP_FEED_ENABLED (off) and a | New tables or functions only. |
| 1340_agent_runtime | T4-C2 (SPEC-4-07, SPEC-4-09). Agent runs and their steps (tenant tables), and the platform-level eval | Widens the task check on `llm_usage` and `llm_audit`. |
| 1360_hook_replay | T4-A2 (SPEC-4-S1-02 sections 6 and 11): a failed n8n push can be sent again by a Kynetic admin, and | Adds columns to `automations`. |
| 1370_usage_rebill | SPEC-3-08: usage rebilling. Rules, month runs and their explained lines. No seed rows and no default | New tables or functions only. |
| 1371_collections | SPEC-3-09: collections. Adds the `collections` module (default off), the per-tenant policy, cases and | New tables, and adds a module to the module list (off for every client). |
| 1372_tax_settings | SPEC-3-10: tax settings. Sales tax is the client's responsibility: the portal adds the rate the owner | New tables or functions only. |
| 1380_email_templates_and_step_links | SPEC-6-05 and SPEC-6-03 (T6-B): email templates, click records, the frozen link map on a message, | Adds columns and a unique index on `messages`; widens the `automation_runs` status check. |
| 1381_tenant_hosts_phase7 | SPEC-7-05 (T7-A): the Phase 7 columns on tenant_hosts, the custom-host lookup the routing layer needs, | New tables, and adds a module to the module list (off for every client). |
| 1390_form_files | SPEC-5-06 (T5-C). Files a visitor attaches to a hosted form. The object lives in storage under | New tables or functions only. |
| 1400_platform_admin | SPEC-7-08 (T7-B part 1): platform admin. The size snapshot table, the deletion certificate table (used by | Adds columns to `tenants` (short lock). |
| 1401_tenant_delete | SPEC-7-08 sections 5 and 7: guarded, flagged, resumable tenant deletion (T7-B part 2). | Client deletion functions. They run only when `TENANT_DELETE_ENABLED` is on, which it is not. |
| 1402_scale_cost | SPEC-7-10: scale and cost review (T7-B part 3). Nothing here runs by itself and nothing touches production | New tables or functions only. |
| 1410_public_audit | SPEC-5-07 step 3: the weekly public.audit job works across tenants, so it first asks which published | New tables or functions only. |
| 1411_page_check_waivers | SPEC-5-07: a Kynetic admin can waive one failing check on one published surface of one business, with a | New tables or functions only. |
| 1420_pricing_settings | SPEC-PR-01 (S1-10): pricing settings and the Phase 1 catalog schema. DN-19 is open, so every value is an | New tables or functions only. |
| 1421_pricing_value_assumptions | SPEC-PR-12 (S1-12): the assumptions behind the value formula. DN-19 is open, so every number is an | New tables or functions only. |
| 1430_agency_audit_inputs | SPEC-PR-11 (S1-11): the numbers collected on the audit call, saved as numbered versions on a prospect | New tables or functions only. |
| 1435_client_engagement_terms | S1-14: per-client target go-live date, handoff date and contract term, used by the fee-free cancel rule | New tables or functions only. |
| 1440_founder_pricing | SPEC-PR-02 (S1-16): founder pricing. Who holds a founder slot, and whether a cancelled founder's slot | New tables or functions only. |
| 1445_territories | SPEC-T-01: one partner per niche per 60-mile radius from the center of the service area. Platform data: | New tables or functions only. |
| 1455_client_phase_mapping | S1-18 (SPEC-PH-01): Phase 1, 2 or 3 per client and per system, with pause rules. A Phase 1 system is | Adds a column to `client_build_systems`. |
| 1460_a2p_brand_tracking | SPEC-1-21: per-client A2P 10DLC status tracking. The registration itself is done by Abdullah in Twilio; | New tables or functions only. |
| 1480_onboarding_speed | S1-19: onboarding speed = days from signing to go-live, per client and per system. | Adds a column to `client_build_systems`. |
| 1481_client_roi_link | S1-20: which saved audit (a deal or a prospect in the agency workspace) a client's payback and ROI view reads. | New tables or functions only. |
| 1495_phase1_catalog_seed | SPEC-PR-02 (S2-01): seed the nine Phase 1 systems. DN-19 is open, so every price stays an editable setting row. | New tables or functions only. |
| 1500_stuck_queued_sweep | KI-056 (S3-11): the stuck-queued sweep works across tenants, so it first asks which tenants have a | New tables or functions only. |
| 1550_payment_connections | SPEC-3-03 (S3-14): one payment connection per client per processor. Manual (record only) exists for every | New tables or functions only. |
| 1560_seo | SPEC-SEO (S4-A1): full SEO system. Tracking tables only; no provider is called and nothing is sent. | New tables, and adds a module to the module list (off for every client). |
| 1570_ai_receptionist | SPEC-S4-A2: AI receptionist, inbound only. Settings, a call log and an ordered transcript, all tenant data | New tables, and adds a module to the module list (off for every client). |
| 1580_estimate_reminders | SPEC-ER-01: estimate reminders. Per-tenant settings (off by default, opt-in per service) and the | New tables or functions only. |
| 1590_referral_requests | SPEC-RR-01 (S4-A4): referral requests. Adds the `referral_requests` module (default off), the per-tenant | New tables, adds a column to `client_referrals`, and adds a module to the module list (off for every client). |
| 1600_quote_calculator | SPEC-S4-A5: instant quote calculator. Config per business, one row per captured lead. | New tables, and adds a module to the module list (off for every client). |
| 1610_catalog_all_draft | S4-F2 (Abdullah 2026-12-23): no list price was ever approved. Prices are value-based from the audit; list prices | Sets every pricing catalog row to draft (the table is new in this same deploy, so few or no rows). |
| 1620_value_models_five_systems | SPEC-PR-12 (S4-C1): value-model assumptions for full SEO, AI receptionist, estimate reminders, referral | New tables or functions only. |

## 3. Settings: what production lacks

**Environment variables.** Main reads 104 variables; the live commit reads 49. The 56 new ones all have a safe default (off, stub, or a fixed number), and none is required to boot. So **no change to `/opt/portal-new/runtime.env` is needed for this deploy, and none should be made in it.** Turning any of them on is its own named yes later.

- New on/off switches, all default off: `AGENTS_ENABLED`, `AI_RECEPTIONIST_ENABLED`, `BOOKING_PUBLIC_ENABLED`, `BOOKING_REMINDERS_ENABLED`, `COLLECTIONS_SEND_ENABLED`, `COMPOSIO_CALLBACK_ENABLED`, `COUNSEL_CLEARED_AI_OUTREACH`, `CUSTOM_DOMAINS_ENABLED`, `EMAIL_BROADCASTS_ENABLED`, `EMAIL_DOMAINS_ENABLED`, `ESTIMATE_REMINDERS_ENABLED`, `FIELD_MODE_ENABLED`, `FIELD_VOICE_ENABLED`, `FORMS_PUBLIC_ENABLED`, `FORM_UPLOADS_ENABLED`, `GBP_FEED_ENABLED`, `GOOGLE_CALENDAR_SYNC_ENABLED`, `HELD_SENDS_ENABLED`, `INVOICES_SEND_ENABLED`, `MMS_VIEW_ENABLED`, `PAGES_PUBLIC_ENABLED`, `PAYMENTS_ENABLED`, `PAYMENTS_LIVE_ALLOWED`, `PAYMENTS_WEBHOOKS_ENABLED`, `PLATFORM_SIZE_SNAPSHOT_ENABLED`, `PUBLIC_AUDIT_ENABLED`, `PWA_ENABLED`, `QUOTES_SEND_ENABLED`, `QUOTE_CALCULATOR_PUBLIC_ENABLED`, `RECORDING_ENABLED`, `REFERRAL_REQUESTS_ENABLED`, `REFUNDS_ENABLED`, `SEO_ENABLED`, `SURVEYS_PUBLIC_ENABLED`, `TENANT_DELETE_ENABLED`, `TWILIO_SUBACCOUNTS_ENABLED`, `USAGE_REBILL_ENABLED`.
- New secrets, all optional and unset means the feature refuses: `COMPOSIO_CALLBACK_SECRET`, `EMAIL_LINK_SECRET`, `EMAIL_UNSUB_SECRET`, `HOST_ASK_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
- New values with defaults: `CUSTOM_DOMAIN_TARGET`, `CUSTOM_DOMAIN_PUBLIC_IPS`, `EMAIL_DELIVERABILITY_AUTOPAUSE` (default on, a safety pause), `EMAIL_PLATFORM_DAILY_LIMIT`, `EMAIL_PLATFORM_MONTHLY_LIMIT`, `EMAIL_PLATFORM_DOMAIN_LIMIT`, `EMAIL_SYSTEM_RESERVE_DAILY`, `FORM_FILE_RETENTION_DAYS`, `FORM_SCANNER` (default off), `FORM_SUBMISSION_IP_RETENTION_DAYS`, `FORM_TENANT_DAILY_CAP`, `FORM_TENANT_STORAGE_CAP_BYTES`, `STRIPE_MODE` (test is the only allowed value).
- **Removed: `STAFF_EMAIL_LOGIN`.** If `runtime.env` still sets it, the new app ignores it. This is the one setting change you will feel: after the deploy, staff can only sign in with Google plus an authenticator app (P0-07, KI-033). Emailed sign-in codes stop working for staff. See preflight P1.

**New background jobs.** The worker schedules new recurring jobs on boot (for example `messaging.reconcile` every 15 minutes, `runs.reap` every 5 minutes, `money.sweep` hourly, `tools.health` hourly, `approvals.expire`, `booking.reminders`, `estimate.reminders`, `collections.daily`, `public.audit` weekly, `runs.retention`). Each one either works only on the new, empty tables or checks its own off switch. Provider calls go through the fakes while `PROVIDER_MODE=stub` (for example `getSmsProvider()` returns the fake SMS provider in stub mode).

**Server files.** The deploy only rewrites image tags in `/opt/portal-new/compose.yml`. No compose, Caddy, DNS or n8n change is part of this deploy.

## 4. Outbound sending: what could turn it on, and how it stays off

Real texts and calls go out only if `PROVIDER_MODE=live` and `OUTBOUND_ENABLED=true` and the per feature switch is on and the outbound gate allows it. This deploy changes none of those. Keep it that way:

1. Before the deploy, read the two values (preflight P3). Expected: `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`. The app refuses to boot if stub is paired with outbound on.
2. Important: if `PROVIDER_MODE` were missing from `runtime.env`, the code default is `live`. Then the new 15 minute `messaging.reconcile` job would read message status from Twilio (a read, not a send). So P3 must show the line, not just an absence.
3. Do not add any of the new `_ENABLED` switches in this deploy.
4. Email that still goes out for real, as today: staff sign-in links and codes, invites and security notices through Resend (`crm/src/server/email/wire.ts` uses `RESEND_API_KEY` whatever the provider mode). Client and marketing email need `CLIENT_EMAIL_ENABLED`, `EMAIL_BROADCASTS_ENABLED` and others, all off. Staff alert email needs `ADMIN_ALERT_EMAIL_ENABLED`; if it is on today, the new monitoring rules may send you a few more alert emails (preflight P3 reads it).
5. Optional extra lock, its own yes: turn on the admin outbound pause in `/admin/operations` before the deploy. It only adds a block. With `OUTBOUND_ENABLED=false` it is not needed.

`verify-deploy.sh` check 7 confirms both values again after the deploy.

## 5. The checklist

Owner: A = Abdullah runs it, C = Claude prepares or reads. Every step marked "yes" needs Abdullah's named yes first.

### Before the day (decisions and prerequisites)
- [x] **D-a. Staging first or not (A).** Decided 2026-12-31 (Abdullah, "Skip staging"): P0-09 staging is consciously skipped for this deploy. `PHASE-0-PLAN.md` puts P0-09 before P0-14 and rollout step E1 asks for a synthetic data run first; both are waived for P0-14 only. Why it is acceptable: there are no live paying clients, the migration run is all or nothing, the deploy tool takes a dump first, and preflight P5 checks the one known failure in advance. P0-09 itself stays open.
- [x] **D-b. The 9 deploy checks (A).** Confirmed 2026-12-31 (Abdullah, "Yes, use them"): the nine checks in `scripts/verify-deploy.sh` are the after deploy gate, as written.
- [ ] **D-c. The named yes (A).** "Deploy `<40 character sha>` to production, with the 90 migrations 1100 to 1620." A short sha is refused (`bad sha`, seen 2026-11-20).

### Preflight on the day (read only)
- [ ] **P1. Staff sign-in (A).** In a private window, sign in to the portal with Google and the authenticator app. If the authenticator is not enrolled, enroll it now. After the deploy, emailed codes no longer work for staff. If you get locked out anyway: `crm/scripts/emergency-reset-staff-totp.md`.
- [ ] **P2. Live state (C or A).** `ssh kynetic-vps "sudo /usr/local/sbin/portal-new-deploy status"` shows `health=200` and commit `9574f06a`. If not, stop (`incident.md`).
- [ ] **P3. Flags (C or A).** Prints only on/off values, no secrets:
  ```sh
  ssh kynetic-vps "sudo grep -E '^(PROVIDER_MODE|OUTBOUND_ENABLED|STAFF_EMAIL_LOGIN|ADMIN_ALERT_EMAIL_ENABLED|CLIENT_EMAIL_ENABLED|ELEVENLABS_LIVE_ENABLED|LLM_ENABLED|REVIEW_REQUESTS_ENABLED|CALCOM_SYNC_ENABLED|SUPPORT_ALERT_EMAIL_ENABLED)=' /opt/portal-new/runtime.env"
  ```
  Expected: `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`. Write down the rest so the after check can compare.
- [ ] **P4. Applied migrations (C or A).** Expect 73:
  ```sh
  ssh kynetic-vps "docker exec portal-new-postgres-1 sh -c 'psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -tAc \"select count(*) from drizzle.__drizzle_migrations\"'"
  ```
  If it is not 73, stop and compare before going on.
- [ ] **P5. Appointment overlaps (C or A).** The check `1141` will make. Expect 0:
  ```sh
  ssh kynetic-vps "docker exec -i portal-new-postgres-1 sh -c 'psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -tA'" <<'SQL'
  select count(*) from appointments x join appointments y
    on x.tenant_id = y.tenant_id and x.id < y.id
   and x.status <> 'cancelled' and y.status <> 'cancelled'
   and tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange(y.starts_at, y.ends_at, '[)');
  SQL
  ```
  Before `1141`, every client has one calendar, so this is the same test. If it is above 0, list the pairs (same query with `x.id, y.id, x.tenant_id`) and decide with Abdullah which to cancel. Nothing is changed without a yes. Demo or test records are the likely cause.
- [ ] **P6. Room on the server (C or A).** `ssh kynetic-vps "df -h / /var/backups; docker system df"`. The pre deploy dump plus three new images need room.
- [ ] **P7. Backups (A).** `/admin/backups` shows a recent `ok` nightly backup. The deploy also writes its own dump first.
- [ ] **P8. Commit (C).** `git fetch origin`, confirm the named sha is on main and nothing new in `crm/` landed after it, or that the newer commit has its own green `crm-ci`.

### The deploy (A, yes)
- [ ] **R1.** Quiet time, no one using the portal. Nothing to warn clients about: there are no live paying clients.
- [ ] **R2.** From a clean checkout on the Mac:
  ```sh
  git archive <sha>:crm | ssh kynetic-vps "sudo /usr/local/sbin/portal-new-deploy deploy <sha>"
  ```
  In order, the tool: takes the lock, checks the tar, writes `/var/backups/portal-new-pre-deploy-<tag>-<time>.dump`, saves the compose file for rollback, builds the app, worker and tools images, runs the 90 migrations, switches app and worker, then waits up to about 90 s for health. The image build pulls `node:22-slim` from Docker Hub on the VPS; a rate limit there fails the build before any migration, with nothing changed.
- [ ] **R3.** Expect `deploy ok`. On `migration FAILED`, nothing switched: read `/var/log/portal-new-deploy.log`, and if the cause is `SPEC-2-01: N overlapping appointment pairs`, go back to P5. On a health failure the tool already rolled back the images (section 6).

### After the deploy (read only)
- [ ] **V1. The 9 checks (C or A).** First read the two numbers the script needs, on the VPS (`<start>` is the UTC time R2 began, for example `2027-01-02 15:00:00+00`):
  ```sh
  ssh kynetic-vps "docker exec -i portal-new-postgres-1 sh -c 'psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -tA'" <<'SQL'
  select count(*) from drizzle.__drizzle_migrations;
  select count(*) from pgboss.job where state = 'failed' and completed_on > '<start>';
  SQL
  ```
  Then on the Mac:
  ```sh
  APPLIED_CMD='echo <first number>' FAILED_JOBS_CMD='echo <second number>' scripts/verify-deploy.sh <sha>
  ```
  Expected: applied **163**, failed jobs 0, all 9 PASS, check 7 still `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false`.
- [ ] **V2. P3 again.** Same values as before.
- [ ] **V3. By hand (A).** Staff sign-in with Google and the authenticator; `/admin/operations` has no failed job notice; a demo client in view as opens the pipeline, a contact, the calendar and the inbox; `/admin/backups` still lists runs.
- [ ] **V4. Next morning (A).** The 02:00 nightly backup ran `ok` on the new worker.
- [ ] **V5. Record (C).** Commit, date, migrations 1100 to 1620 and the dump file name in `docs/progress.md` and `docs/STATUS.md`.

## 6. Rollback

- **Health check fails during the deploy:** the tool puts the old images back by itself and logs `rolled back to <old>`. Check `portal-new-deploy status` shows `9574f06a` and `health=200`. The 90 migrations stay applied.
- **Deploy passes but something is wrong:** `rollback.md`, "When a deploy passed its health check but is wrong". Needs your yes because it restarts the live app and worker: `ssh kynetic-vps "sudo /usr/local/sbin/portal-new-deploy rollback"`.
- **Can the old app run on the new schema?** I read the migrations for this and they look additive for old code: new columns have defaults or are nullable, new checks only widen old value lists, the `appointments_fill_defaults` trigger fills the new required appointment columns for old inserts, and the old one argument call to `note_spend_cap_reached` still resolves through the new default argument. Not tested by running the old app against the new schema, so treat it as likely, not proven. Rollback to the old image also brings back the emailed staff code if `STAFF_EMAIL_LOGIN` is still in `runtime.env`.
- **Database problem:** `rollback.md` "When the database is the problem", then `restore.md`. A restore over live loses everything written since the pre deploy dump and needs your yes naming the dump file and its time. A forward fix (new migration, new deploy) is usually safer.

## 7. What I could not verify

- The live database itself: applied migration count, appointment overlaps, table sizes, and the actual `runtime.env` values. This environment has no access to the VPS. `STATUS.md` (2026-12-17) records migrations stopping at `1099` and the two outbound values as "last recorded, not re-read". P2 to P5 cover this.
- That the installed `/usr/local/sbin/portal-new-deploy` on the VPS matches the repo copy.
- That the owner role can create the `btree_gist` extension.
- That Drizzle runs the whole batch in one transaction: this is how the drizzle-orm Postgres migrator works, but I did not run a migration here.
- The image build on the VPS (CI does not build images on main pushes; `crm-image` was skipped).
- The site at `kynetic-ai-fawn.vercel.app`: this environment could not reach it, and nothing in the repo ties it to the portal.
