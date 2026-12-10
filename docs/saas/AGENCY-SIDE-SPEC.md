# Agency side: Kynetic runs on its own portal

Status: draft for Abdullah's review, 2026-12-10. Companion to the client-side breakdown (the other thread). Nothing here is approved.

Request (2026-12-10): the portal breakdown must also cover how Abdullah uses it as an agency, with the front end that needs, for two reasons: (1) using it himself gives confidence in what Kynetic sells, and (2) it organizes the agency and matches what owners are promised. Goal: scale as fast as possible. This document identifies everything that helps.

## 1. Principle: tenant zero

Kynetic is the first tenant of its own product. Every capability sold to an owner should have an agency-side use that Abdullah relies on weekly. If we cannot name Kynetic's own use for a feature, we do not sell it as proven. A feature earns "Verified" in `SAAS-ROADMAP.md` only after a real provider smoke test; for agency-side use, "Live" means Abdullah or the team used it for real work for two weeks.

The portal already has an internal agency workspace (`agency_workspaces`) and a staff side under `/admin`. So this is mostly auditing, finishing and organizing, not starting over.

## 2. What exists today for running the agency [code]

Read on 2026-12-10 from `crm/src/server/agency/*`, `db/schema/agency*.ts` and the `src/app/admin` routes. I confirmed that these modules and pages exist and what they export. I did not open each screen, so whether a screen is complete or polished is **unknown** until Phase 0 flow tests and a click-through.

| Agency job | Module (server) | Screen (`/admin/...`) | Data (tables) |
|---|---|---|---|
| Prospecting funnel (scraped, half-enriched, fully-enriched) | `prospects.ts` (`createAgencyProspect`, `getProspectFunnel`, `moveProspectsToSales`) | `prospecting/scraped`, `half-enriched`, `fully-enriched` | `agency_prospects` |
| Human dialer, call logging, DNC | `dialer.ts` (`getAgencyDialer`, `logAgencyCall`, `markAgencyDnc`), `dialer-policy.ts` | `prospecting/dialer`, `agency/dialer` | `agency_call_attempts`, `agency_dm_logs` |
| Campaigns and cadences | `campaigns.ts`, `campaign-engine.ts` (`startAgencyCampaign`, `advanceAgencyCampaign`, `agencyCampaignStats`) | `prospecting/campaigns`, `agency/campaigns` | `agency_campaigns`, `agency_campaign_leads`, `agency_campaign_progress`, `agency_campaign_history` |
| One sales pipeline (Audit pending, Proposal, Building, Testing, Live) and Leads tab | `pipeline.ts` | `sales`, `sales/leads`, `sales/stages` | deals, `agency_deal_terms` |
| Audits | admin sales audits page | `sales/audits` | audits tables [verify] |
| Proposals | `proposals/` module | `sales/proposals`, `agency/proposals` | `proposals` |
| Contracts (sent, signed, voided, file link) | `contracts.ts` | `sales/contracts`, `agency/contracts` | `agency_contracts` |
| Messaging drafts and inbox | `messaging.ts`, `inbox.ts` | `sales/inbox`, `sales/compose`, `agency/inbox`, `agency/compose` | `agency_message_drafts` |
| Billing the clients (terms, invoices, Stripe webhook handler, dunning drafts) | `billing.ts` (`createAgencyInvoice`, `applyAgencyBillingWebhook`, `draftAgencyDunning`, `liveChargeBlocked`), `production-guard.ts` refuses simulated Stripe events in production | `money/billing`, `money/invoices`, `agency/billing` | `agency_invoice_drafts`, `agency_dunning_drafts`, `agency_billing_events` |
| Agency finance (expenses, revenue, referrals, CSV, summary) | `finance.ts`, `finance-math.ts`, `rates.ts` | `money/finance`, `agency/finance` | `agency_expenses`, `agency_revenue_entries`, `agency_referrals` |
| Usage and cost per client | `client-usage/` | `money/usage`, `usage` | usage tables |
| Case studies | `finance.ts` (`saveAgencyCaseStudy`) | within finance | `agency_case_studies` |
| Daily digest, alerts, secrets status | `ops.ts` (`agencyDigest`, `publishAgencyDigest`, `scheduleAgencyDigest`) | `agency/ops`, `admin` home | `agency_ops_settings`, `agency_alerts` |
| Client lifecycle (Proposal, Building, Testing, Live, At risk, Churned, Archived), build progress, checklist, modules, Alex settings, presence, imports, webhooks, service tokens, offboarding | `admin/*` | `clients/*` | tenant tables |
| Support and system requests from clients | `support/`, `system-requests` | `support`, `help`, `clients/operations/*` | support tables |
| Team, roles, API keys, integrations, audit log, backups, templates | `admin/*`, `service-auth/` | `users`, `settings/team`, `api-keys`, `settings/integrations`, `audit`, `backups`, `templates` | auth and platform tables |
| Programmatic access (178 MCP tools incl. agency pipeline, prospects, calls, finance, referrals, contracts) | `mcp/` | n/a | n/a |

Known facts that limit use today: outbound is off and providers are stubbed (`OUTBOUND_ENABLED=false`, `PROVIDER_MODE=stub`); client-account and proposal-stage features were merged but are not deployed (PRs #268 to #273 [memory 2026-11-26]); Stripe has no live path (audit: no checkout, no SDK); the dialer is a **human** dialer, consistent with the rule that outreach is phone-only by a human until the first three clients are signed (D-007, `CLAUDE.md`). Agency-side texting and email to prospects is therefore limited to people who opted in (inbound leads, booked calls), and the gate and consent rules apply to Kynetic exactly as to clients.

## 3. The agency operating loop, step by step (this becomes Flow L in the flow map)

| Step | What Abdullah or the team does | Where it lives | State |
|---|---|---|---|
| L1 | Source and enrich leads by niche and city (Maps, BBB, owner cascade) | Scraping SOP (ICM workspace, on hold for his Grok SOP) feeding `agency_prospects` | Tools exist outside main; import into portal [verify] |
| L2 | Qualify and score prospects, DNC scrub, assign to a dialer list | Prospecting funnel, dialer policy | Pages exist, unverified |
| L3 | Dial (human), log outcome, book the audit call | Dialer, call attempts | Exists; **no public booking page** for the audit call (Phase 2) |
| L4 | Run the audit call; capture notes | Audits page | Exists [verify]; no call recording or AI summary |
| L5 | Draft the audit report and proposal | Proposals | Exists; drafting by hand. Agentic draft with human approval is a Phase 4 candidate |
| L6 | Second call: scope, pitch, close | Pipeline stage Proposal | Exists |
| L7 | Contract sent and signed | Contracts | Exists (file-based); **no in-portal e-sign** [verify] |
| L8 | Collect setup payment | Invoices, billing | **No Stripe path** (Phase 3) |
| L9 | Create client account, build it, test it, go live | Client build stages, checklist, snapshots | Exists; snapshots config-only (Phase 7) |
| L10 | Client success: weekly email, monthly report, support requests | Reports, client weekly email (off), support | Built, email off |
| L11 | Collect recurring revenue, dunning | Billing, dunning drafts | Drafts only |
| L12 | Track money: revenue, expenses, referrals, margin per client | Finance, usage | Exists; per-client margin view [verify] |
| L13 | Ask for referral, review, case study | Referrals, case studies, review requests | Partly |
| L14 | Weekly review: pipeline, revenue, capacity, risks | Agency digest | Digest exists; no single "today" dashboard [verify] |

## 4. Dogfood matrix: what we sell versus what we use ourselves

| Promise to owners | Kynetic's own use | Needs |
|---|---|---|
| Instant lead response (S1) | An inbound audit request or booking gets a response within a minute, from the portal | Public booking or intake form (Phase 2 and 5), messaging (Phase 1) |
| Booking and reminders (S5) | Audit and close calls booked on our public page with reminders | Phase 2 |
| Quote follow-up (S4) | Proposal follow-up sequence after call two | Phase 4 workflow engine |
| Collections (S17) | Dunning of our own invoices | Phase 3 |
| Reviews and case studies (S20) | Review and case-study capture after go-live | Phase 2 |
| Reactivation (S21) | Re-contact declined and stale leads where consent allows | Phase 4, consent rules |
| Owner morning brief (S22) | The agency digest as Abdullah's morning brief | Exists in part (`agencyDigest`); needs a real brief |
| Project status and change orders (S12) | Client build progress and change requests | Build stages exist; change orders Phase 3 |
| Asset and compliance tracking | Not applicable to Kynetic itself | none |

## 5. Everything that would help us scale (identified, prioritized)

Priority is by effect on sales speed and delivery capacity, then by effort. Tags: A = agency-only, S = shared with the product.

| # | Item | Why it helps scale | Tag | Builds on | Phase |
|---|---|---|---|---|---|
| 1 | **One "Today" home for the agency**: calls due, follow-ups due, proposals waiting, contracts unsigned, invoices overdue, builds blocked, alerts | Removes tool-hopping; the first screen Abdullah opens | A | digest, alerts, pipeline | with Phase 0, UI after back end verified |
| 2 | **Prospect to client funnel metrics**: scraped, enriched, called, reached, audit booked, audit done, proposal, signed, live; conversion and time between stages; by niche and city | Tells where sales leaks and which niche to push | A | `getProspectFunnel`, pipeline | 0 to 1 |
| 3 | **Dialer throughput**: call lists by priority, callbacks and reminders, dispositions, notes templates, per-caller stats, daily targets, DNC check on every dial | Dialing volume is the engine of the agency | A | dialer | 0 to 1 |
| 4 | **Public booking page for audit calls** with reminders | Removes manual scheduling | S | Phase 2 | 2 |
| 5 | **Call notes to audit report to proposal drafts** (agentic, human approved) | Cuts the biggest per-deal time sink | S (S6) | proposals | 4 |
| 6 | **Proposal and contract in one flow**: pricing from one source, e-sign, deposit link | Shortens close to cash | A and S | contracts, Stripe | 3 |
| 7 | **Stripe for Kynetic's own invoices and subscriptions**, with live-charge guard kept | Cash collection without manual steps | A and S | `billing.ts` | 3 |
| 8 | **Build factory**: niche snapshots with workflows, forms, pages, fields, templates, per-system recipes; build checklist per system | The lever on delivery speed per client | A and S | templates, `client_build_systems` | 7, recipes earlier |
| 9 | **Delivery capacity view**: clients in build, stage ageing, hours or effort per client, blocked items, who owns each | Know when to stop selling or add a builder | A | build stages | 1 to 4 |
| 10 | **Client health and churn risk**: usage, response rate, support volume, payment status, last contact | Protects recurring revenue | A and S | usage, support, billing | 4 |
| 11 | **Per-client margin**: revenue minus SMS, voice, LLM, storage and time | Prices correctly; spots unprofitable clients | A | usage, finance | 3 (DN-11) |
| 12 | **Team and VA management**: roles, assigned lists, performance, activity log, access limited to what a VA needs | Lets sales and delivery scale beyond one person; roles exist (`set_staff_role`) | A | auth, roles | 1 to 4 |
| 13 | **SOP library in the portal (ICM)**: scraping, dialing script, audit call, proposal, onboarding, QA, each linked from the screen where it is used | Anyone, human or model, can run a step the same way | A | `ops/` workspaces | start with scraping |
| 14 | **Referral and partner program**: tracked, approved, payout record | Cheapest lead source | A | `agency_referrals` | 3 |
| 15 | **Case studies and proof**: captured from real client results only, with approval, never invented | Sales proof; standing rule: no fabricated results | A | `agency_case_studies` | 2 to 3 |
| 16 | **Onboarding automation**: owner invite, intake form, access collection, kickoff booking, checklist reminders | Faster time to live | S | onboarding, forms | 2 to 5 |
| 17 | **Client reporting automation**: monthly report and weekly email turned on with approval | Retention evidence with no manual work | S | reports | 1 |
| 18 | **Forecast**: pipeline value by stage and expected close, MRR, runway | Planning hires and spend | A | pipeline, finance | 3 |
| 19 | **Knowledge and decisions log**: searchable decisions, rules, niche notes (memory, vault, `docs`) inside the workspace | Fewer repeated questions; consistent answers | A | vault, `docs/decisions.md` | with ICM |
| 20 | **Compliance cockpit**: DNC lists, consent records, quiet hours, state rules, counsel answers and wording, kill switches in one view | Keeps scale from creating legal risk | A and S | gate, consent | 0 to 1 |
| 21 | **Alerting for the agency**: dead worker, failed backup, failed webhook, unsigned contract aging, overdue invoice | Problems found by the system, not by you | A | `monitor.check`, alerts | 0 |
| 22 | **Mobile view for the founder**: Today, approvals, calls, notifications | Run it from the phone | A | PWA | 6 |

Not recommended now: a social planner, funnels and A/B page testing, a full email marketing suite for the agency itself. They add build time and do not move sales speed.

## 6. Agency front end (information architecture)

One workspace switch at the top of the existing staff app: **Agency** (Kynetic as tenant zero) and **Clients**. Inside Agency:

| Section | Contents | Source of truth |
|---|---|---|
| Today | Item 1 above; approvals queue (proposal drafts, dunning messages, any agent action needing a human) | Digest, alerts, approvals (Phase 4) |
| Prospecting | Funnel by niche and city, lists, dialer, campaigns, DNC | `agency_prospects`, dialer, campaigns |
| Sales | One pipeline, Leads tab, audits, proposals, contracts, inbox | `pipeline.ts`, contracts, proposals |
| Clients | Board by stage (existing), build progress, health, capacity | client lifecycle, build stages |
| Money | Invoices, subscriptions, collections, finance, per-client margin, forecast | billing, finance, usage |
| Team | People, roles, lists assigned, performance | users, roles |
| Playbooks | SOP library, scripts, niche notes, decisions | `ops/` and `docs` |
| Compliance | DNC, consent, quiet hours, kill switches, counsel tracker | gate, consent |
| Settings | Integrations, API keys, backups, templates | existing |

Design follows `docs/DESIGN_SYSTEM.md` and the Frappe CRM direction recorded 2026-11-26. No screen gets a design pass before its back end is verified (priority order 2 then 3). Existing pages are reorganized under these headings rather than rebuilt.

## 7. How this changes the plan

1. **Agency dogfood is a track that runs beside the phases, not a new phase.** Each phase spec gets a mandatory "agency use" line in section 1. A feature with no agency use is flagged.
2. **Phase 0 additions:** flow tests for L1 to L14, the Today dashboard data checks (item 1), funnel metrics checks (item 2), agency alerting (item 21), and the compliance cockpit data (item 20). Deploy of main with the client-stage work unlocks proposal-stage account creation for his own pipeline.
3. **Order of first agency wins:** Today and funnel metrics (Phase 0), dialer throughput (Phase 0 to 1), booking page for audit calls (Phase 2, so his own calls are booked there), Stripe invoices (Phase 3), proposal drafting (Phase 4), snapshots and build factory (Phase 7, with niche recipes sooner).
4. **Constraint carried everywhere:** human phone outreach only until the first three clients are signed; texting and email only to opted-in contacts; DNC, stored consent and quiet hours required; no Florida or Oklahoma owners; never touch AA Auto Body records outside its own work; no invented results.

## 8. Decisions needed (added to `DECISIONS-NEEDED.md`)

| Id | Question | Rec |
|---|---|---|
| DN-15 | Is the existing internal agency workspace the permanent home for Kynetic as tenant zero? | Yes |
| DN-16 | Who will use the agency side besides Abdullah, and with what access? (sales lead, COO, VAs, builders) | List the roles before Team and access specs |
| DN-17 | Agency KPIs: which five numbers matter most? | Proposal: signed per week, calls to audit booked, audit to proposal, proposal to signed, MRR; confirm or replace |
| DN-18 | Is the audit call booked on a Kynetic-hosted page (Phase 2) instead of the existing Cal.com link? | Yes, once Phase 2 exists |
| DN-19 | Pricing source of truth for proposals and invoices | Pricing is not set; nothing is assumed until you set it |

## 9. Unknowns I could not settle from code

Whether each agency screen is complete; whether audits have their own tables or live in proposals; whether the digest is a useful brief or a list; real data volume in the agency workspace; what the team (if anyone) already uses day to day. Phase 0 task P0-01 answers these by running the flows and clicking through each screen.
