# SPEC-6-02 Broadcasts

```
Module: Email broadcasts          Spec id: SPEC-6-02
Phase: 6                          Status: draft
PRD ids: F-30                     Known issues touched: none new
Depends on: SPEC-6-01, SPEC-6-04, SPEC-6-05 (content)   Amends: none
Approved by / date:
```

Code facts: single-recipient email path `sendEmailToContact` (`messaging/email.ts`); tags table exists (`db/schema/settings.ts`); contacts and messages tables in `db/schema/baseline.ts`; queues declared in `jobs/queues.ts` and created by `setupJobs()` (queue creation is DDL, owner role); `OutboundModule` union in `outbound/types.ts` has no marketing email module [code]. DN-05 2026-12-15: "native broadcasts on Resend": the portal owns segments, scheduling, suppression and gate checks; Resend is the transport via its send API. Resend's own Audiences/Broadcasts product is NOT used so that suppression, consent and tenant isolation stay in our database (OPEN Q-7 asks Abdullah to confirm this reading).

## 1. Purpose and non-goals
Let a tenant send one email to a segment of its own consenting contacts, on a schedule, throttled, with the gate and suppression checked per recipient at send time.

Non-goals: A/B testing (v2); per-recipient dynamic content beyond merge fields; sending to purchased or imported lists without consent; SMS broadcasts (Phase 1); attachments.

## 2. Information flow
New rows E-9..E-12:
| Step | Writer | Table | Provider | Gate | Event |
|---|---|---|---|---|---|
| E-9 Author picks segment, template, schedule | server action | `email_broadcasts` | none | module `email_marketing` | `email.broadcast_scheduled` |
| E-10 Dispatch job resolves segment at send time, writes recipient rows | job `email.broadcast.dispatch` | `email_broadcast_recipients` | none | gate per recipient | `email.broadcast_started` |
| E-11 Batch sender sends each allowed recipient | job `email.broadcast.send_batch` | `messages` (one per email), recipient row status | Resend | `checkOutbound` + suppression + domain | `message.status_changed` |
| E-12 Webhooks update recipient and message status | `applyEmailEvent` | same | Resend | signature | as 6-04 |

## 3. Data model
Migration `1245_email_broadcasts.sql` (built 2026-12-17; also adds the `email_marketing` module and `messages.broadcast_id`; the platform usage table is migration 1242).
`email_broadcasts`
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | | PK |
| tenant_id | uuid | no | | FK, index (tenant_id, status, scheduled_at) |
| name | text | no | | internal |
| subject | text | no | | max 200 chars |
| preheader | text | yes | | |
| template_id | uuid | yes | | FK `email_templates` (SPEC-6-05); content is copied into `body_snapshot` at schedule time |
| body_snapshot | jsonb | no | | rendered block JSON frozen when scheduled |
| sender_id | uuid | no | | FK `email_senders` stream marketing |
| segment | jsonb | no | | `{tagsAny, tagsAll, stageIn, lastContactBefore, lastContactAfter, ownerIn, excludeTags}`; validated by zod; no raw SQL |
| segment_count_preview | int | yes | | at authoring time only |
| status | text | no | 'draft' | check in ('draft','scheduled','sending','paused','sent','cancelled','failed') |
| scheduled_at | timestamptz | yes | | |
| throttle_per_hour | int | no | 500 | capped by warm-up and plan (below) |
| started_at / finished_at | timestamptz | yes | | |
| counts | jsonb | no | '{}' | queued, sent, delivered, bounced, complained, skipped_by_reason |
| created_by | uuid | no | | |
| created_at / updated_at | timestamptz | no | now() | |
`email_broadcast_recipients`: id, tenant_id, broadcast_id, contact_id, address (lower), status check in ('queued','sent','delivered','bounced','complained','skipped','failed'), skip_reason (text, a gate or suppression reason), message_id (FK messages, nullable), sent_at; unique (broadcast_id, contact_id); index (broadcast_id, status). Merge fields allowed: first_name, business_name, unsubscribe_url only (whitelist).
`messages` gets nullable `broadcast_id` (migration 1245) so `email_message_tenant()` attribution and webhooks work unchanged.
Platform plan limits (decided by Abdullah 2026-12-16): the spec is written against the Resend FREE tier: 3,000 emails per month, 100 per day, 3 domains, one Resend account shared by every tenant and both streams [confirmed from resend.com/pricing]. Nothing is purchased now; choosing Pro or Scale is Abdullah's call. So there is a platform-wide send budget, enforced before any tenant cap:
- Env `EMAIL_PLATFORM_DAILY_LIMIT` (default 100) and `EMAIL_PLATFORM_MONTHLY_LIMIT` (default 3000), counted in UTC days and calendar months from `email_platform_usage` (new table in migration 1242: `day date primary key, system_sent int, marketing_sent int`; platform table, no tenant_id, readable by platform admin only, written by the worker role).
- `EMAIL_SYSTEM_RESERVE_DAILY` (default 40): marketing never uses the last 40 of the day's 100, so sign-in links and confirmations always go out. System email is never blocked by marketing use.
- A marketing recipient that would exceed the remaining marketing budget waits (`queued`) and sends the next day; the broadcast report says "Sending over several days because of the plan limit". At 100/day a 1,000-person broadcast takes more than 16 days, so the review step shows the estimated finish date and requires the owner to accept it, or staff to raise the limits after an upgrade.
- Per-tenant daily caps and warm-up (below) apply on top; the effective cap is the smallest of tenant cap, warm-up cap and remaining platform budget.
- Upgrade trigger (alert, not an action): raise an admin alert `email.upgrade_recommended` with the reason when ANY of: platform daily use >= 80 for 3 of the last 7 days; monthly use >= 80% of the limit; a scheduled broadcast would finish more than 3 days after its schedule; a 4th sending domain is requested; the system reserve was used up on any day. The alert names the reason and the next tier's facts; it never buys anything. After Abdullah upgrades he sets the two limit env values (an env change he approves).

Warm-up: table `email_warmup_steps` is NOT created; the schedule is a constant in code (OPEN Q-8): domain age day 1-3: 50/day, 4-7: 150, 8-14: 500, 15-30: 1,500, then tenant daily cap [proposed; Resend's docs pages read give no warm-up numbers, so these are ours, Q-8]. Per-tenant daily cap column `tenants`-level setting stored in `tenant_modules.config` for `email_marketing` (`daily_cap`, default 500).
Backfill: none. Rollback: drop both tables and `messages.broadcast_id`; sent messages remain as plain messages after column drop only if column is dropped last (spec order: null out then drop).

## 4. Tenant isolation and RLS
Both tables forced RLS on `tenant_id`; app and worker roles per tenant policy. Segment resolution runs in `withTenant`, so it can never see another tenant's contacts. Tests: `SPEC-6-02-A8` (client A cannot read or write B's broadcasts or recipients; a segment referencing a tag id from tenant B resolves to zero).

## 5. API surface
| Server action | Input | Output | Errors | Idempotency |
|---|---|---|---|---|
| `createBroadcastDraft` | name, subject, template, sender, segment | draft | VALIDATION_FAILED, SENDER_NOT_VERIFIED, MODULE_OFF | none |
| `previewSegment` | segment | `{count, sample (5 masked), excludedBy: {suppressed, noConsent, noEmail}}` | | read-only, rate limited 20/min |
| `scheduleBroadcast` | id, scheduled_at (>= now+5 min) or `now` | broadcast | PRECONDITION (domain unverified, no business address, test send not done, count 0), RATE_LIMITED | idempotent on (id, scheduled_at) |
| `pauseBroadcast`, `resumeBroadcast`, `cancelBroadcast` | id | broadcast | CONFLICT on bad state | idempotent |
| `sendTestBroadcast` | id, staff address | ok | | system stream, to the signed-in user only |
Scopes: `email:broadcasts:read`, `email:broadcasts:write`. MCP: `list_email_broadcasts` and `get_email_broadcast_stats` read-only; creating or scheduling by API/MCP is NOT exposed in v1 (OPEN Q-9: DN 2026-11-20 says API = full access, but outbound-by-API stays off until Abdullah gives rules).

## 6. Events and jobs
Events: `email.broadcast_scheduled|started|paused|finished|failed` (broadcastId, tenantId, counts). Jobs: `email.broadcast.dispatch` (payload broadcastId, tenantId; singleton key broadcast id), `email.broadcast.send_batch` (payload broadcastId, tenantId, batch cursor; batch of up to 100 recipients; re-enqueues itself delayed by throttle). Retry per queue defaults (30 s doubling, 6 tries); exhausted batch marks affected recipients `failed`, broadcast `failed` after 3 failed batches, owner notified in-app. Duplicate batch run: recipients updated by `status = 'queued'` compare-and-set, provider `Idempotency-Key = broadcastId:contactId` (Resend keys last 24 hours and are up to 256 chars, confirmed, so a retry after 24 h relies on our own recipient status compare-and-set).

## 7. Outbound and consent
Every recipient goes through `checkOutbound(ctx, {contactId, channel:'email', module:'email_marketing', purpose:'marketing'}, now)` inside the batch job, then `isEmailSuppressed(...,'marketing')`, then the 6-01 domain check, then the adapter. A deny becomes `skipped` with the reason, never silently dropped. `OutboundModule` and `MODULE_KEYS` gain `email_marketing` (T6-A). Segment membership is resolved at dispatch time, not at schedule time; count differences are logged (PHASE-6 failure mode). Contacts with no marketing consent are excluded from the segment automatically. A static grep test ensures no code path calls `provider.send` outside the gate-wrapped function.

## 8. Flags and kill switches
`EMAIL_BROADCASTS_ENABLED` env (default false; Q-13's rename to `EMAIL_MARKETING_ENABLED` is not made, the built name is the one in FLAG-REGISTRY) AND module `email_marketing` AND `OUTBOUND_ENABLED` AND `PROVIDER_MODE=live` for real sends. Tenant `outbound_kill_switch` and global pause stop in-flight batches within one batch. Turned on per tenant by Abdullah/staff only.

## 9. Provider contract
Uses `EmailProvider.send` with new optional `headers` (List-Unsubscribe, List-Unsubscribe-Post) and `tags` (confirmed 2026-12-16: Resend send accepts a `headers` object and `tags` name/value pairs, ASCII letters, digits, underscores, dashes, up to 256 chars). Optionally `sendBatch` (Resend batch endpoint, up to 100 emails per call, `to` max 50, no attachments, confirmed); v1 uses single sends in a loop to keep per-recipient error mapping simple. Resend's default API limit is 10 requests per second per team, shared by all keys and all tenants (confirmed), so the worker uses one shared token bucket across tenants below 10/s (OPEN Q-1c); 429 carries `retry-after`. Timeouts 10 s; 429 -> transient with back-off and the broadcast slows to half rate for an hour; 5xx transient; 4xx permanent -> recipient `failed`. Stub: fake provider records sends, supports forced failures.

## 10. UI states
Screens: Broadcasts list, Broadcast builder (steps: Audience, Content, Review, Schedule), Broadcast report.
| State | Copy |
|---|---|
| Loading | skeleton table |
| Empty | "No broadcasts yet. Send your first email to a group of customers." |
| Error | "We could not load broadcasts. Try again." |
| Partial | report while sending: "Sending: 240 of 1,000. Sends in small batches to protect your reputation." |
| Success | "Sent to 987 people. 13 skipped (see why)." |
| No permission | "Ask the account owner to send broadcasts." |
| Module off | "Email marketing is not on for your account." |
| Flag off | banner "Sending is off in this environment. You can build and preview." |
| Blocked | review step lists blockers: domain not verified, no business address, zero recipients, no test email sent |
| Phone | steps stack; table becomes cards; Schedule button sticky bottom |
Review step shows: exact recipient count, how many excluded and why (counts only), a "Send test to me" button, the physical address footer preview, and a confirmation checkbox "These people agreed to hear from us." Design tokens per DESIGN_SYSTEM; AA.

## 11. Failure modes
| Fails | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Resend 429/outage | status "Slowed" | provider_error | back-off | admin after 30 min | resume |
| Duplicate batch | none | | idempotency key | | |
| Worker crash mid-batch | continues next run | | pg-boss | monitor stuck > 1 h | requeue |
| Tenant over daily cap | remaining recipients wait until next local day | | auto | none | |
| Tenant suspended or kill switch | status `paused` | gate deny | | admin | resume |
| Segment changes after scheduling | count differs from preview, note on report | counts both | | | |
| Bad input (empty subject, > 100 KB html) | field error | | | | |
| Clock/timezone | scheduled_at stored UTC, shown in tenant timezone; DST gap resolved forward | | | | |
| Complaint/bounce spike mid-send | broadcast paused by SPEC-6-06 | | | admin | review |

## 12. Security and privacy
Data: recipient addresses and names (PII) in recipient rows; kept 13 months with summaries (observability decision 12-15), message bodies shorter. No secrets. Logs carry ids and counts only, never addresses or bodies. HTML sanitized at render (6-05). Deletion: contact delete-on-request anonymizes recipient rows.

## 13. Compliance
CAN-SPAM (see 6-04). Marketing consent required per recipient. Business-address footer mandatory. Counsel: whether existing-customer relationship is sufficient for marketing email (KI-002 list, OPEN Q-5). Outreach rule D-007 is for Kynetic's own prospecting: Kynetic never broadcasts cold email to prospects; the module is for tenants' own consenting contacts, and Kynetic's own use follows the same gate (OPEN Q-10).

## 14. Observability
Counts per broadcast, per tenant per day; alert on failed broadcast; run recorded per dispatch and batch (O-1 run recorder). Admin screen: client > Email > Broadcasts; platform admin deliverability (6-06).

## 15 and 16. Acceptance and test plan
| Id | Acceptance | Level / file |
|---|---|---|
| SPEC-6-02-A1 | A broadcast skips a suppressed address and records `skipped` with reason `email_suppressed` | flow, `crm/tests/flow/email-broadcast.test.ts` |
| SPEC-6-02-A2 | A broadcast skips contacts with no marketing consent or revoked consent | integration |
| SPEC-6-02-A3 | With `OUTBOUND_ENABLED=false` no provider call is made and recipients are `skipped: outbound_disabled` | integration |
| SPEC-6-02-A4 | Segment is resolved at dispatch: a contact tagged after scheduling is included, one untagged is excluded, both counts logged | integration |
| SPEC-6-02-A5 | Running the same batch job twice sends each recipient once | integration |
| SPEC-6-02-A6 | Throttle: with throttle 100/hour and 250 recipients, no more than 100 are sent in the first hour (fake clock) | unit |
| SPEC-6-02-A7 | Scheduling is refused with no verified domain, no business address, zero recipients or no test send | unit |
| SPEC-6-02-A8 | Client A cannot read or write B's broadcasts or recipients; cross-tenant tag in segment yields zero | isolation |
| SPEC-6-02-A9 | Pause stops further batches; resume continues without resending | integration |
| SPEC-6-02-A10 | Each sent email has a `messages` row with `broadcast_id`, and a bounce webhook updates the recipient row | flow |
| SPEC-6-02-A11 | Daily cap and warm-up limit hold across two jobs in one day | unit |
| SPEC-6-02-A12 | Builder renders all states at 1280 and 390 px with no axe violations | e2e |
| SPEC-6-02-A14 | With the daily platform limit 100 and reserve 40, a broadcast to 200 contacts sends at most 60 in one UTC day and the rest the next day; system email still sends after marketing stops | unit with fake clock, `crm/tests/unit/email-platform-budget.test.ts` |
| SPEC-6-02-A15 | Each upgrade-trigger condition raises exactly one `email.upgrade_recommended` alert per day and nothing is purchased or changed | unit |
| SPEC-6-02-A13 | Grep test: no `provider.send` call outside the gate-wrapped sender | guard |

## 17. Rollout and rollback
Order: migration 1242 -> deploy flags off -> staging run with fake provider and 1,000 synthetic contacts -> real-provider smoke test: 3 Kynetic-owned test addresses under a named approval. Rollback: set flags off; in-flight broadcast pauses; drop `broadcast_id` last. Data lost on rollback: broadcast history.

## 18. Open questions
Q-7, Q-8, Q-9, Q-10 in OPEN-QUESTIONS.md. Blocking for approval: Q-7, Q-5.

## Build notes (2026-12-17, thread T6-D/T6-B)
Built in `crm/src/server/email/`: `segment.ts`, `render.ts`, `broadcasts.ts`, `broadcast-jobs.ts`; tests in `tests/integration/email-broadcast.test.ts` (A1-A11, A14, flag-off, module-off) and `tests/unit/email/broadcast-render.test.ts` (A13 guard). Choices to know: the segment's `stageIn` matches `contacts.status`; the audience excludes contacts with no recorded email consent at resolution and the gate re-checks each one at send; warm-up and the tenant cap count in UTC days (spec says tenant-local days, a follow-up); a send blocked by `global_pause`, a tenant kill switch, a suspended tenant or the module being off pauses the broadcast instead of skipping each person; `email_paused` (6-06) pauses it from `sendBatch` through `checkStreamAllowed`, so `gate.ts` is untouched. Not built yet: A12 (screens, e2e), A15 (the `email.upgrade_recommended` alert; `platformUsageView` already computes the reasons), the review-step finish-date estimate, MCP read tools.

Update 2026-12-17 (T6-D finish): A12 screens under `crm/src/app/dashboard/email/broadcasts` with `tests/e2e/email-broadcasts.spec.ts`; A15 in `crm/src/server/email/upgrade-alerts.ts`; the finish estimate is `estimateFinish` in `broadcasts.ts`; read-only service routes `GET /api/service/email/broadcasts` and `.../{id}/stats` with MCP tools `list_email_broadcasts` and `get_email_broadcast_stats`. Choices and open questions: `BUILD-NOTES-T6-D.md`.
