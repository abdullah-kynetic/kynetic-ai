# Information flow map

Purpose: every step a piece of information takes from first contact to money and reports, with who writes it, where it is stored, what provider touches it, what guards it, and where it breaks today. This is priority 1 from Abdullah (2026-12-08).

Method: built from reading the code on 2026-12-09 (branch `claude/project-thread-szs4cv`, files cited). Status column values: **WIRED** (code path exists and is reachable), **STUB** (runs against a stub provider only), **OFF** (behind a flag that is off), **MISSING** (no code), **UNPROVEN** (no flow conformance test yet; every row starts UNPROVEN). Phase 0 replaces UNPROVEN with PROVEN or BROKEN by running the flow tests (`TEST-STRATEGY.md` section 2). Where I am not certain of a row, it says "verify in Phase 0" rather than guessing.

## Global rules every flow obeys

- **One writer of lead data:** the portal. Staff sign in with an email code only [memory 2026-11, not re-verified].
- **Tenant isolation:** shared database, `tenant_id` on every table, row-level security forced, `app.tenant_id` set per transaction (`tenancy/set-context.ts`) [code].
- **Events:** `emitEvent` inserts into an outbox inside the writing transaction; a dispatcher fans out to subscribers; subscribers are at-least-once and must be idempotent (`events/index.ts`) [code].
- **Jobs:** `pg-boss` queues declared in `jobs/queues.ts`; payloads carry ids only [code].
- **Outbound:** calls and texts pass through `outbound/gate.ts`, which checks in order: env kill switch, shop away, global pause, tenant kill, suspension, spend cap, module off, Alex paused, approved sending number, rate caps, then `canContact` (consent, DNC, quiet hours with state windows) [code]. Live values: `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false` [docs, memory 2026-11-25].

## Flow A: Lead intake to first contact

| Step | What happens | Writer / code | Table or store | Provider | Guard / flag | Event or job | Status |
|---|---|---|---|---|---|---|---|
| A1 | Lead arrives by signed webhook from a client's site or form | `leads/intake.ts`: HMAC secret per tenant (`issueLeadWebhookSecret`), IP rule `LEAD_WEBHOOK_IP_RULE` 120 per 60 s | `webhook_events` (stored raw, unique-violation dedupe) | none | HMAC, rate limit | enqueue `webhook.process` | **PROVEN** (P0-01, 2026-12-16); was: WIRED, UNPROVEN |
| A2 | Webhook is processed | `webhooks/index.ts` `ingestWebhook`, worker handler | `contacts`, `leads`, source, UTM if sent [verify fields in Phase 0] | none | module on for tenant | emits `lead.created` | **PROVEN** (P0-01, 2026-12-16); was: WIRED, UNPROVEN |
| A3 | Instant outbound call to the new lead | subscriber `alex-outbound-call` on `lead.created` (`calls/outbound.ts`); skips leads older than `MAX_LEAD_AGE_MS` (24 h) | call attempt row, unique per tenant, contact, trigger, attempt | ElevenLabs or Retell via voice adapter | whole outbound gate; `OUTBOUND_ENABLED` | queue `call.outbound` | **OFF** (P0-01, 2026-12-16); was: OFF and STUB |
| A4 | If the call is blocked | gate returns a reason | decision recorded (`contact-decisions`) | none | reason codes from gate | none | **PROVEN** (P0-01, 2026-12-16); was: WIRED, UNPROVEN |
| A5 | Instant text to the lead | automation step, `automations/rules.ts`, `messaging/*` | `messages` (thread grouping table to be confirmed in Phase 0) | SmsProvider (Twilio, one account) | gate incl. approved number | queue `automation.step` | **OFF** (P0-01, 2026-12-16); was: OFF and STUB |
| A6 | Staff or client is notified of the new lead | notifications subscriber | `notifications` | Resend for email | email flags | queue `notification.email` | **PROVEN** (P0-01, 2026-12-16); was: WIRED, flags decide; verify in Phase 0 |

**Breaks today:** no instant contact reaches a real lead (outbound off, stub providers); no per-client sending number (one Twilio account, no subaccounts, no number purchase code); public intake forms and a booking page do not exist, so A1 depends on the client's own site posting to us.

## Flow B: Call handling and results

| Step | What happens | Code | Store | Provider | Guard | Status |
|---|---|---|---|---|---|---|
| B1 | Voice platform posts call result | webhook ingest route for the voice provider [verify route in Phase 0] | `webhook_events` | ElevenLabs / Retell | signature check [verify] | **PROVEN** (P0-01, 2026-12-16); was: WIRED, UNPROVEN |
| B2 | Result processed into a call record | `calls/process.ts` | `calls`, outcome, transcript pointer, recording key in R2 | none | retention windows (`retention.purge`) | **PROVEN** (P0-01, 2026-12-16); was: WIRED, UNPROVEN |
| B3 | Outcome drives next step (book, retry, tag, task) | `call-results/`, `calls/outbound.ts` retry logic | `tasks`, `deals`, tags | none | gate on any follow-up send | **PROVEN** (P0-01, 2026-12-16); was: WIRED, UNPROVEN |
| B4 | Emergency or urgent routing | `compliance/` and notifications | `notifications` | SMS or email | **KI-002 (TCPA emergency branch opt-out gap) open [docs]** | **BROKEN** (KI-002) (P0-01, 2026-12-16); was: BLOCKED on counsel |
| B5 | Call review and flagging | `flag_call`, review UI | `calls` flags | none | staff role | **PROVEN** (P0-01, 2026-12-16); was: WIRED |

**Breaks today:** Alex placing and receiving real calls is stub; recordings and transcripts retention is built, never run on real data; call-recording consent by state not specified in code (spec in Phase 1).

## Flow C: Two-way messaging (the biggest gap)

| Step | What happens | Code | Status |
|---|---|---|---|
| C1 | Staff or automation sends a text | `messaging/*` through gate to SmsProvider | **OFF** (P0-01, 2026-12-16); was: OFF, STUB |
| C2 | Provider delivery receipt updates status | webhook ingest [verify route exists] | **PROVEN** (P0-01, 2026-12-16); was: verify in Phase 0 |
| C3 | Inbound text arrives, matched to contact, shown in conversation | [verify inbound handling exists] | **PROVEN** (P0-01, 2026-12-16); was: **probably MISSING for real use; confirm** |
| C4 | STOP / HELP keywords set opt-out and reply | `consent/` has opt-out and DNC concepts [code]; carrier keyword handling to be confirmed | **PROVEN** (P0-01, 2026-12-16); was: verify in Phase 0 |
| C5 | Number purchase, per-client numbers, brand and campaign registration | none | **BROKEN** (KI-048) (P0-01, 2026-12-16); was: MISSING (audit) |
| C6 | Missed-call text-back | none as a packaged flow | **PROVEN** (S3-02, 2026-12-23); was: MISSING |

Spec: Phase 1.

## Flow D: Booking and appointments

| Step | What happens | Code | Status |
|---|---|---|---|
| D1 | Appointment created by staff, Alex, or API | `appointments/*`, MCP `book_appointment` | **PROVEN** (P0-01, 2026-12-16); was: WIRED, UNPROVEN |
| D2 | Availability uses opening hours and existing appointments | `appointments/*`, `get_appointment_availability` | **PROVEN** (S3-01, 2026-12-23); was: WIRED, UNPROVEN |
| D3 | One-way sync to Cal.com, reconcile bookings back | `calendar.reconcile` queue; flag off | **OFF** (P0-01, 2026-12-16); was: OFF, unverified (KI-027) |
| D4 | Public booking page | none | **PROVEN** (S3-02, 2026-12-23); was: MISSING |
| D5 | Confirmation and reminders | automation steps, SMS-only | **PROVEN** (S3-02, 2026-12-23); was: OFF, STUB |
| D6 | No-show, reschedule, cancel handling | `reschedule_appointment`, `cancel_appointment` tools | **PROVEN** (S3-01, 2026-12-23); was: WIRED internal; no customer-facing link |

Spec: Phase 2.

## Flow E: Reviews and reputation

| Step | What happens | Code | Status |
|---|---|---|---|
| E1 | After a completed job or appointment, a review request is queued | `reviews/send.ts`, queue `review.send` | **OFF** (P0-01, 2026-12-16); was: enqueued only when `REVIEW_REQUESTS_ENABLED` on; OFF |
| E2 | Request goes out by text or email through the gate | gate, adapters | **OFF** (P0-01, 2026-12-16); was: OFF, STUB |
| E3 | Rule (Abdullah, 2026-11-24): every customer gets the link, **no star filtering** | encoded in `reviews/send.ts` [verify] | **PROVEN** (P0-01, 2026-12-16); was: WIRED, UNPROVEN |
| E4 | Review feed back into the portal (Google Business Profile) | none | **BROKEN** (KI-048) (P0-01, 2026-12-16); was: MISSING |

## Flow F: Automations and follow-up

| Step | What happens | Code | Status |
|---|---|---|---|
| F1 | A rule fires on an event | `automations/rules.ts` | **PROVEN** (P0-01, 2026-12-16); was: WIRED, SMS steps only |
| F2 | Delayed step runs | queue `automation.step`, `task.due` | **PROVEN** (P0-01, 2026-12-16); was: WIRED, UNPROVEN |
| F3 | Cadence and copy edited by the client | `automations/editing.ts`; KI-028 says not editable in portal (may be stale) | **PROVEN** (P0-01, 2026-12-16); was: verify in Phase 0 |
| F4 | Non-SMS actions (email, tag, task, webhook, wait, branch) | none | **BROKEN** (KI-048) (P0-01, 2026-12-16); was: MISSING (Phase 4) |

## Flow G: Money

| Step | What happens | Code | Status |
|---|---|---|---|
| G1 | Kynetic invoices a client (setup, monthly) | `agency/billing.ts`, `billing/index.ts`, manual invoice drafts | **PROVEN** (S3-01, 2026-12-23); was: WIRED manual; no payment |
| G2 | Client pays Kynetic | none (no Stripe SDK, webhook, or checkout) | **PROVEN** (S3-02, 2026-12-23); was: MISSING |
| G3 | Client quotes, invoices, takes deposits from their customer | proposals module exists for Kynetic's own proposals [code]; none for tenants | **PROVEN** (S3-02, 2026-12-23); was: MISSING |
| G4 | Usage metering for rebilling | `client-usage/`, `usage.daily` | **PROVEN** (S3-01, 2026-12-23); was: WIRED, UNPROVEN, not priced |
| G5 | Spend caps | gate spend cap, `set_client_spend_cap`, LLM cap | **PROVEN** (P0-01, 2026-12-16); was: WIRED, UNPROVEN |

Spec: Phase 3.

## Flow H: Reporting back to the client

| Step | What happens | Code | Status |
|---|---|---|---|
| H1 | Daily metrics rollup per tenant | `metrics.fanout`, `metrics.daily` | **PROVEN** (P0-01, 2026-12-16); was: WIRED, UNPROVEN |
| H2 | Monthly report | `report.fanout`, `report.monthly` | **PROVEN** (S3-01, 2026-12-23); was: WIRED, UNPROVEN |
| H3 | Monday client email | `client.weekly_fanout`, `client.weekly_email`; no-op unless both email flags on | **OFF** (P0-01, 2026-12-16); was: OFF |
| H4 | Admin daily digest | `admin.digest`; email off unless `ADMIN_ALERT_EMAIL_ENABLED` | **PROVEN** (S3-01, 2026-12-23); was: WIRED in-app |

## Flow I: Account lifecycle

| Step | What happens | Code | Status |
|---|---|---|---|
| I1 | Proposal-stage client account created | `admin/onboarding.ts` (account made at Proposal, migration 1099 [memory]) | **PROVEN** (P0-01, 2026-12-16); was: WIRED, not deployed [memory 2026-11-26] |
| I2 | Building, Testing, Live stages; build checklist | migration 1098 `client_build_systems`; `go_live_client` | **PROVEN** (P0-01, 2026-12-16); was: WIRED, not deployed |
| I3 | Owner invite, one-time link, 7-day expiry (`INVITE_TTL_MS`) | `admin/onboarding.ts`; sends only on click, needs mailer | **PROVEN** (S3-01, 2026-12-23); was: WIRED |
| I4 | Modules turned on per tenant | `tenant_modules`, `modules/catalog.ts`, `requireModule` 403 `MODULE_DISABLED` | **PROVEN** (P0-01, 2026-12-16); was: WIRED |
| I5 | Industry template and snapshot applied | `admin/account-templates.ts` (config only, no content such as workflows, forms, pipelines beyond config) | **PROVEN** (P0-01, 2026-12-16); was: PARTIAL |
| I6 | Suspend, offboard, export | `client-lifecycle`, queue for zip export, runbook `offboarding.md` | **PROVEN** (S3-01, 2026-12-23); was: WIRED, UNPROVEN |

## Flow J: Operations and safety

| Step | What happens | Code | Status |
|---|---|---|---|
| J1 | Nightly backup to R2 at 02:00 UTC | `backup.run` | **PROVEN** (P0-01, 2026-12-16); was: WORKING [memory 2026-11-25]; restore drill passed 2026-11-14 [memory] |
| J2 | Monitoring and alerts (dead worker, backups, disk, queue) | `monitor.check`, one notice per rule per six hours | **PROVEN** (P0-01, 2026-12-16); was: WIRED, UNPROVEN |
| J3 | Retention purge (tenant-scoped; legal-hold skip is a follow-up) | `retention.purge` | **PROVEN** (S3-01, 2026-12-23); was: WIRED, gap noted [memory] |
| J4 | Rate-limit counter cleanup | `security.rate_limit_purge` | **PROVEN** (S3-01, 2026-12-23); was: WIRED |
| J5 | Service API and MCP (178 tools; 40 scopes; admin keys) | `service-api/`, `service-auth/scopes.ts`, `/opt/mcp-server` | **PROVEN** (P0-01, 2026-12-16); was: WORKING per memory; MCP cannot toggle modules, apply templates, create custom fields (gap) |

## Flow L: Agency operating loop (Kynetic as tenant zero)

Steps L1 to L14 (source, qualify, dial, audit call, report and proposal, close call, contract, payment, build and go-live, client success, recurring billing, finance, referral and case study, weekly review) are in `AGENCY-SIDE-SPEC.md` section 3, with module, screen and state per step. Phase 0 proved each the same way as the client flows (P0-16, 2026-12-16):

| Step | What happens | Status |
|---|---|---|
| L1 | Source and enrich leads by niche and city (Maps, BBB, owner cascade) | **BROKEN** (KI-049) |
| L2 | Qualify and score prospects, DNC scrub, assign to a dialer list | **PROVEN** |
| L3 | Dial (human), log outcome, book the audit call | **PROVEN** |
| L4 | Run the audit call; capture notes | **PROVEN** (S3-02, 2026-12-23; audit notes ride on saved audit-input versions, no recording) |
| L5 | Draft the audit report and proposal | **PROVEN** |
| L6 | Second call: scope, pitch, close | **PROVEN** |
| L7 | Contract sent and signed | **PROVEN** |
| L8 | Collect setup payment | **PROVEN** (S3-02, 2026-12-23) |
| L9 | Create client account, build it, test it, go live | **PROVEN** |
| L10 | Client success: weekly email, monthly report, support requests | **PROVEN** (S3-02, 2026-12-23; weekly email proven here, monthly report ready email and support alert email proven in batch-3-ops and p3-support-alert-email) |
| L11 | Collect recurring revenue, dunning | **PROVEN** |
| L12 | Track money: revenue, expenses, referrals, margin per client | **PROVEN** |
| L13 | Ask for referral, review, case study | **PROVEN** |
| L14 | Weekly review: pipeline, revenue, capacity, risks | **PROVEN** |

Proof files and KI ids are in `crm/tests/flow/flow-registry.ts`; `crm/tests/flow/flow-conformance.test.ts` fails if the map and registry disagree.

## Flow M: Phone app and field mode (Phase 6, T6-C)

| Step | What happens | Code | Status |
|---|---|---|---|
| P-1 | Phone caches the last read of today's visits and recent conversations for the signed-in user (24 h, minimised, purged on sign-out) | `lib/pwa/offline.ts`, `/api/pwa/*`, `/sw.js` | **BUILT**, flag `PWA_ENABLED` off |
| F-1 | Tech opens `/field`, sees their visits (owner sees all, staff see their own calendar) | `/api/field/day`, `server/pwa/read-models.ts` | **BUILT**, flag `FIELD_MODE_ENABLED` off |
| F-2 | Note, photo or sign-off is saved on the phone first, then uploaded with a device-made id | `lib/field/queue.ts`, `/api/field/*` | **BUILT** |
| F-3 | Upload writes `field_notes`, `field_photos` or `field_signoffs` plus an `activities` row on the contact | `server/field/service.ts` | **BUILT** |
| F-4 | Events `field.note_added`, `field.photo_added`, `field.signed_off` (ids only) are emitted once; nothing is sent to the customer | `server/field/service.ts` | **BUILT**; recipes that react go through the gate |

Spec: SPEC-6-07, SPEC-6-08. Notes and deviations: `specs/phase-6/BUILD-NOTES-T6-C.md`.

## Flow K: Not built yet (placeholders for later phases)

Forms and surveys, funnels and sites, email broadcasts and sequences, social planner, PWA, custom domains, the commercial core (assets, agreements, visits, deficiencies, compliance submissions). Each gets its own flow table in its phase spec before code.

## What Phase 0 does with this document

1. Resolve every "verify" cell by reading the code or running it, and record the answer here.
2. Write one flow conformance test per row and flip UNPROVEN to PROVEN or BROKEN.
3. Open a known-issue for every BROKEN row. Nothing is silently left.
4. Add an owner and a source-of-truth column per data object (contact, lead, conversation, appointment, invoice, review) so two modules never write the same fact.
