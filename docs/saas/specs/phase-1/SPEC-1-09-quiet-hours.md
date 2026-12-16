# SPEC-1-09: Quiet hours and state windows

```
Module: Quiet hours and state windows     Spec id: SPEC-1-09
Phase: 1                                  Status: draft
PRD ids: F-74                             Known issues touched: KI-002
Depends on: Phase 0 exit, DN-09           Amends: docs/SECURITY.md 3.4
Approved by / date:
```

## 1. Purpose and non-goals
Verify the existing quiet-hours logic against counsel's reading of current law, add per-tenant narrowing, add a held-send queue so a blocked text is delivered at the next open time instead of lost, and record which rule version decided. Non-goals: changing law content without counsel, area-code or ZIP timezone lookup (listed as a gap, Phase 2), call scheduling UI.

## 2. Information flow
Existing [code]: `consent/quiet-hours.ts` defines `DEFAULT_WINDOW` 08:00 to 21:00 contact-local, `checkWindow(now, tz, window)` (handles DST gaps, returns `nextOpen`), and `intersect` (stricter of two windows). `consent/can-contact.ts` applies it to channels `phone_call` and `sms` only after DNC and consent pass: timezone is the contact's, else the tenant's (`tenants.timezone`, NOT NULL [code]), else deny `unknown_timezone`; the state comes from `contacts.address.state` via `compliance/state-rules.ts` (`contactState`), and `STATE_RULES.quietWindows` currently narrows FL, MD and OK to 08:00 to 20:00, version `2026-10-26-draft`, `reviewedByCounsel: false`. The gate passes `STATE_RULES.quietWindows` through [code `gate.ts`]. A deny gives `reason: 'quiet_hours'` with `retryAt`. Gap: `sendSms` returns `blocked` with `retryAt` and nothing re-queues it [code `messaging/sms.ts`]. Gap: the decision does not record the rule version (the activity meta has check, channel, purpose, allowed, reason, retryAt only). Replies to an inbound STOP or HELP skip quiet hours by design (`replyToInbound`).

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Decide | `canContact` | `activities` (+ `contact_decisions` ledger [code]) | none | gate | none |
| Hold | `sendSms` caller | `held_sends` | none | gate | `messaging.send_held` |
| Release | job `messaging.held_send` | `messages` | Twilio | gate (re-run) | |

## 3. Data model
Migration `1117_quiet_hours_held.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b).
`tenant_messaging_settings` gains `quiet_start_minute int NULL`, `quiet_end_minute int NULL` (tenant may narrow, never widen: CHECK start >= 480 and end <= 1260 and start < end; NULL = default).
`held_sends`: `id`, `tenant_id`, `contact_id`, `channel text CHECK in ('sms')` (calls are re-queued by the existing call queue `call.outbound`, out of scope), `module text`, `purpose text`, `body text`, `idempotency_key text`, `release_at timestamptz`, `expires_at timestamptz`, `status text CHECK in (held, released, expired, cancelled, failed)`, `reason text`, `created_at`. UNIQUE `(tenant_id, idempotency_key)`. Body is stored encrypted-at-rest by the database only; retention 7 days after resolution.
Rule version: add `rule_version text` to the activity meta and to `contact_decisions.payload` going forward (no schema change, jsonb). Rollback: drop table and columns.

## 4. Tenant isolation and RLS
Standard forced RLS on `held_sends`; the release job runs per tenant context. Cross-tenant test A5.

## 5. API surface
Tenant narrowing: staff and client owner action `saveQuietHours` (permission `messaging.settings`), validated server-side. Staff can view the effective window per contact ("Next open: 8:00 AM CT"). No public route.

## 6. Events and jobs
Queue `messaging.held_send` (`retrying`, `short`) with `startAfter=release_at`. The handler re-runs `checkOutbound` (consent may have changed), sends if allowed, marks `expired` if `expires_at` passed (default now + 24 hours; a held text older than that is stale). Exhausted: `failed`, notification. Event `messaging.send_held`.

## 7. Outbound and consent
The release path is the same `sendSms` gate path. Holding never bypasses a final deny (`no_consent`, DNC, opted out): only `quiet_hours` with `retryAt` is held [code decision type]. Autonomy (SPEC-1-AUTO A3): outside hours nothing is sent and the item is held.

## 8. Flags and kill switches
`HELD_SENDS_ENABLED` default false (without it behaviour is today's: blocked and dropped, but the caller sees the reason). Gate switches unchanged.

## 9. Provider contract
None. Time arithmetic uses `Intl.DateTimeFormat` with IANA zones [code]; a unit test table covers DST starts and ends.

## 10. UI states
Compose box shows "This person can't be texted until 8:00 AM CT" with a "Send then" action that creates a held send (label: "Schedule for 8:00 AM"). Held list under Messages > Held with cancel. Settings: two time pickers, "Cannot be wider than 8 AM to 9 PM" helper text. States: loading, empty ("Nothing held"), error, no permission, module off, flag off, phone width.

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Contact timezone unknown | "We do not know this person's time zone" [code copy] | gate | no | | set timezone |
| Release job crash | released after retry | | yes | stuck-held rule | |
| Duplicate hold | one row | unique | n/a | | |
| Consent revoked while held | cancelled with reason | | no | | |
| Tenant suspended | held stays, expires | | | | |
| DST change | window opens at correct local time | unit test | | | |
| Held past expiry | expired, not sent | | | | |

## 12. Security and privacy
Held body is message content (PII); minimal retention. No new data classes otherwise.

## 13. Compliance
TCPA hours (8 AM to 9 PM recipient local, federal baseline [K]); stricter state rules (the code lists FL, MD, OK at 8 to 8; other states and the Florida and Oklahoma telemarketing acts, plus any state texting-hours law, need counsel) [K]. `STATE_RULES.reviewedByCounsel` stays false until counsel signs; the UI for staff shows "unreviewed rule table" while false. Counsel list: complete the state table, whether area-code or billing-ZIP determines the recipient's local time, and the contact-timezone fallback to the tenant's.

## 14. Observability
Metric: held count, expired count, `unknown_timezone` denials per tenant. Alert: held older than 25 hours.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-1-09-A1 | unit | `tests/unit/quiet-hours.test.ts` | window open or closed at boundaries in 6 zones across both DST changes |
| SPEC-1-09-A2 | integration | `tests/integration/outbound-gate.test.ts` | FL, MD, OK contacts are denied at 8:30 PM local, others allowed |
| SPEC-1-09-A3 | integration | same | a tenant narrowing to 9 AM to 6 PM denies 8:30 AM and cannot be saved wider than the default |
| SPEC-1-09-A4 | integration | `tests/integration/held-sends.test.ts` | a text blocked by quiet hours is sent after `retryAt`, once |
| SPEC-1-09-A5 | isolation | `isolation.test.ts` | tenant A cannot read B's held sends |
| SPEC-1-09-A6 | integration | held-sends | consent revoked while held cancels the send |
| SPEC-1-09-A7 | integration | outbound-gate | decision records the rule version |

## 16. Acceptance
- SPEC-1-09-A1 The window opens and closes at the right local time on both daylight saving changes.
- SPEC-1-09-A2 A contact in a stricter state is refused after the stricter end time.
- SPEC-1-09-A3 A tenant can narrow its hours and cannot widen them.
- SPEC-1-09-A4 A text blocked by quiet hours is sent once, after the window opens.
- SPEC-1-09-A5 A client cannot see another client's held sends.
- SPEC-1-09-A6 A held text is cancelled if the person opts out before release.
- SPEC-1-09-A7 Each decision records the rule table version that applied.

## 17. Rollout and rollback
Migration 1117; flag off; staging tests; enable after counsel review of the table. Rollback: flag off; drop table; no data of value lost beyond held items.

## 18. Open questions
OQ-1-09-1 Counsel: complete state table and timezone source (DN-09). Blocks go-live only. OQ-1-09-2 Held expiry default 24 hours.
