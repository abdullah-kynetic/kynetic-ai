# SPEC-6-06 Deliverability monitor

```
Module: Deliverability monitor    Spec id: SPEC-6-06
Phase: 6                          Status: draft
PRD ids: F-62                     Known issues touched: none new
Depends on: SPEC-6-02, SPEC-6-04  Amends: outbound gate deny reasons
Approved by / date:
```

Code facts: `applyEmailEvent` already degrades the tenant `integrations` row (kind email) on any non-delivered event, with an `error_count`; a monitor job evaluates alert rules every cycle (`monitor.check`, `jobs/queues.ts`); `DenyReason` list in `consent/types.ts` has no email pause reason [code].

## 1. Purpose and non-goals
Compute bounce and complaint rates per tenant and stream and pause a tenant's marketing sending automatically before it harms the shared Resend account's reputation.

Non-goals: inbox-placement testing or seed lists (third-party, v2); per-recipient-domain (gmail, yahoo) breakdown (v2); automatic resume.

## 2. Information flow
Rows E-13..E-15: webhook events (E-6..E-8) feed `email_stream_stats`; job `email.deliverability.check` reads stats and writes `email_stream_state`; gate reads state (E-15) and denies `email_paused`.

## 3. Data model
Migration `1104_email_deliverability.sql` (provisional).
`email_stream_stats` (tenant_id, stream, day date, sent int, delivered int, hard_bounced int, soft_bounced int, complained int; PK (tenant_id, stream, day)). Updated by `applyEmailEvent` and by the sender (sent). Rolling windows computed by summing days.
`email_stream_state` (tenant_id, stream, state text check in ('ok','warning','paused'), reason text, since timestamptz, resumed_by uuid, resumed_at, note; PK (tenant_id, stream)).
Thresholds in code constants, proposed [K, verify against Resend and Gmail/Yahoo guidance, OPEN Q-11]: window 7 days with minimum 200 sends. Warning at hard-bounce rate >= 2% or complaint rate >= 0.05%. Pause at hard-bounce >= 4% or complaint >= 0.1%. Any single complaint in the first 100 sends of a new domain = warning. Rollback: drop both tables; gate check removed.

## 4. Tenant isolation and RLS
Forced RLS on `tenant_id` for both tables; app role read-only for clients (they see their own rates), worker role writes; platform admin reads all through the admin context. Tests: `SPEC-6-06-A6` isolation.

## 5. API surface
Server actions: `getDeliverability` (client: own rates and state), `resumeStream` (staff only, requires note; client cannot self-resume), `setThresholds` NOT exposed (constants). Scopes: `email:deliverability:read`; resume not available to service tokens in v1. MCP: `get_email_deliverability` read-only.

## 6. Events and jobs
Job `email.deliverability.check` every 15 minutes (payload none; iterates tenants with a marketing send in 7 days). Events: `email.stream_warning`, `email.stream_paused` (tenantId, stream, rates, window), `email.stream_resumed`. Pausing runs in one transaction with the event. Duplicate runs are idempotent (state only changes upward from ok). Exhausted retries alert via `monitor.check` stale-job rule.

## 7. Outbound and consent
No sends caused. Adds gate deny reason `email_paused` (stream-aware: marketing paused does not stop system email unless complaints also exceed the system threshold, which only warns). Added to `DenyReason` and `ComposeBlockReason` in T6-A. In-flight broadcasts pause within one batch.

## 8. Flags and kill switches
`EMAIL_DELIVERABILITY_AUTOPAUSE` env, default true (safe default); with false the monitor warns but never pauses. Staff can pause manually any time (`setStreamState paused`).

## 9. Provider contract
No new provider calls; rates come from our own webhook counts. If webhooks stop arriving (zero events for 24 h while sends > 100) the monitor warns "no delivery data" (Resend webhook misconfig).

## 10. UI states
Client: Settings > Email > Health card: "Healthy", "Needs attention", "Paused". Copy: Warning "Some emails are bouncing or being reported as spam. Check your list and keep emails relevant."; Paused "Marketing email is paused to protect your sending reputation. Kynetic has been told and will help you restart."; Empty "Not enough sends yet to measure."; Loading skeleton; Error "Could not load email health."; No permission/module off/flag off like 6-02; phone: single-column meter cards. Rates shown as numbers and words, not color alone. Admin: table of all tenants sorted by risk with Resume action (note required).

Plan budget view (added 2026-12-16): the same Health screen for platform admin shows today's and this month's platform email use against `EMAIL_PLATFORM_DAILY_LIMIT` and `EMAIL_PLATFORM_MONTHLY_LIMIT` (Free tier 100/day, 3,000/month) and any open `email.upgrade_recommended` alert, so Abdullah can see when the free tier is the constraint. Acceptance SPEC-6-06-A9: the admin view shows use against both limits and the alert reason. (The upgrade-trigger rules live in SPEC-6-02.)

## 11. Failure modes
| Fails | Result | Repair |
|---|---|---|
| Webhooks missing | "no delivery data" warning, no false pause | fix webhook |
| Tiny sample, one bounce | below minimum, no action | |
| Tenant crosses threshold mid-broadcast | broadcast paused, owner and admin alerted | review list, resume |
| Worker crash | next run catches up | |
| Clock/timezone | days are UTC; windows are rolling 7 x 24 h | |
| False positive pause | admin resume with note, recorded | |

## 12. Security and privacy
Aggregates only, no addresses. Retention 13 months (observability decision). No secrets.

## 13. Compliance
Supports sender-reputation rules of mailbox providers (complaint rate under 0.3% hard cap for bulk senders [K]); not a legal requirement itself.

## 14. Observability
Metrics are the module itself; alert rules `email.stream_paused` (admin), `no delivery data`. Admin screen: Platform > Email health.

## 15 and 16. Acceptance and test plan
| Id | Acceptance | Level / file |
|---|---|---|
| SPEC-6-06-A1 | A tenant crossing the complaint threshold is paused and an admin alert is raised | flow, `crm/tests/flow/email-autopause.test.ts` |
| SPEC-6-06-A2 | Below the 200-send minimum nothing is paused | unit |
| SPEC-6-06-A3 | A paused marketing stream makes the gate deny `email_paused` while system email still sends | integration |
| SPEC-6-06-A4 | Only staff with a note can resume; a client user cannot | integration |
| SPEC-6-06-A5 | With autopause false the monitor warns and does not pause | unit |
| SPEC-6-06-A6 | Client A cannot read or write B's stats or state | isolation |
| SPEC-6-06-A7 | Re-running the check twice creates one event | unit |
| SPEC-6-06-A9 | The platform admin view shows daily and monthly use against the limits and the open upgrade alert reason | integration |
| SPEC-6-06-A8 | Health card renders every state at 1280 and 390 px with no axe violations | e2e |

## 17. Rollout and rollback
Migration 1244 -> deploy -> monitor in warn-only on staging with replayed fake events -> enable autopause. Rollback: flag false; leave tables.

## 18. Open questions
Q-11 (thresholds), Q-12 (does a Kynetic-wide Resend account pause need a platform-level circuit breaker).
