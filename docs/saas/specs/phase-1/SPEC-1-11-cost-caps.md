# SPEC-1-11: Messaging cost and caps

```
Module: Messaging cost and caps           Spec id: SPEC-1-11
Phase: 1                                  Status: draft
PRD ids: F-74, F-78                       Known issues touched: none
Depends on: SPEC-1-05                     Amends: docs/SECURITY.md 5.4, outbound/gate.ts spend-cap rule
Approved by / date:
```

## 1. Purpose and non-goals
Record the cost of each text, give each tenant a monthly cap that counts texts as well as calls, alert at 80 percent, and stop at the cap. Non-goals: pricing or rebilling clients (DN-11 and DN-19 are open, nothing here assumes a price), per-call voice cost (exists), email cost.

## 2. Information flow
Existing [code]: `tenants.monthly_spend_cap_cents` and `tenants.llm_monthly_cap_cents`. The gate denies `spend_cap` only for `channel='phone_call'`, summing `calls.cost_cents` since the tenant-local month start (`monthCallCostCents`, `zonedMonthStart`), then calls the SQL function `note_spend_cap_reached(tenant)` once per month for one in-app notice and one audit row (`1018_admin_ops_safety.sql`). Texts are not counted and not capped. Rate caps apply to calls only (`CONTACT_CALL_CAPS` 3 per day, 6 per week per contact; optional hourly cap). `messages` has no cost column. Rollups: `usage.daily` queue and `client-usage` module exist.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Estimate at send | `sendSms` | `messages.est_cost_micros` | none | gate cap check | none |
| True-up | `messaging.price_fetch` (SPEC-1-05) | `messages.price_micros` | Twilio | | `messaging.cost_recorded` |
| Alert at 80 percent | job in `monitor.check` | `notifications` | none | | `messaging.cap_warning` |
| Stop at cap | gate | `activities` | none | `spend_cap` | |

## 3. Data model
Migration `1119_messaging_cost.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b).
`messages` gains `est_cost_micros bigint NULL` (set at insert from segments and the rate), `segments` and `price_micros` (SPEC-1-05).
`messaging_rates`: `id`, `country text`, `direction text`, `segment_micros bigint`, `carrier_fee_micros bigint NOT NULL DEFAULT 0`, `effective_from date`; platform-level, readable by all roles, writable by platform staff only [K: check existing agency rates table behind MCP `get_agency_rates` before creating a new one; reuse if it fits].
`tenant_messaging_settings` gains `monthly_sms_cap_cents int NULL` (NULL = only the shared cap applies), `number_rent_cap_cents int NULL` (SPEC-1-02), `cap_warning_sent_month date NULL`.
Semantics: the shared `monthly_spend_cap_cents` now covers calls plus texts; the optional SMS cap further limits texts. Estimate uses `ceil(chars / 153 or 160 by encoding)` segments (GSM-7 versus UCS-2, 160/70 and 153/67 per segment [K, verify]). Rollback: drop columns and table; gate returns to calls-only.

## 4. Tenant isolation and RLS
Cost sums are computed under the tenant context, so one tenant can never include another's messages. `messaging_rates` is the only global table, read-only to tenants. Test A5.

## 5. API surface
Staff action `setMessagingCaps(tenantId, {sharedCents?, smsCents?})` (platform staff only; clients cannot raise their own cap). Client screen shows usage read-only. MCP already exposes `set_client_spend_cap` and `get_usage` [tool list]; extend `get_usage` to include messaging. No public route.

## 6. Events and jobs
`monitor.check` (existing) gains rule `messaging_cap_80`: one notice per tenant per month at or above 80 percent of the effective cap, recorded in `cap_warning_sent_month`. Event `messaging.cap_warning` v1. Cap reached keeps the existing `note_spend_cap_reached` path, extended to texts. Queue `messaging.price_fetch` from SPEC-1-05. No retry-forever: a message whose price cannot be fetched after retries keeps its estimate and is marked `price_estimated`.

## 7. Outbound and consent
The cap check lives in `checkOutbound` (`outbound/gate.ts`) in the config phase: for `channel='sms'` sum `coalesce(price_micros, est_cost_micros)` of this month's outbound messages plus this month's call cost; deny `spend_cap` when at or above the cap. A reply to an inbound STOP or HELP (`replyToInbound`) is exempt from the cap so an opt-out confirmation is never blocked by money. The exemption is counted in usage.

## 8. Flags and kill switches
The cap is on whenever a cap value exists; no flag disables it. Absent cap = no cap, and the Phase 0 default for new tenants sets a conservative shared cap at onboarding [value decided by Abdullah, OQ-1-11-1].

## 9. Provider contract
`SmsProvider` gains `getMessageCost(providerId) -> {segments, price, unit} | null` [K Twilio fetch fields: `num_segments`, `price`, `price_unit`]. Stub returns fixed numbers. Error mapping per `ProviderError`; `null` when not yet priced.

## 10. UI states
Settings > Usage: "Messages this month: N, estimated cost $X.XX, cap $Y.YY", meter with text, 80 percent banner "You have used 80% of your sending limit. Sending stops at 100%". At cap: compose shows `describeBlock('spend_cap')` copy: "A sending limit was reached. Try again later." [code]; staff view shows the real figures. States: loading, empty ("No messages sent yet"), error, no permission, module off, phone width. Cents formatted from micros without float math.

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Price fetch fails | estimate marked "estimated" | run error | 6 | staff if >20 percent | rerun fetch |
| Cap sum query slow | send waits then fails safe (deny) [K: decide fail-open vs fail-closed; spec says closed] | | | | |
| Duplicate cost event | no double count (price set once) | | n/a | | |
| Month boundary | uses tenant-local month start [code `zonedMonthStart`] | | | | |
| Tenant over cap | blocked with plain copy | gate | no | notice | staff raises cap |
| Tenant suspended | blocked | | | | |
| Rate table missing | send blocked `rate_missing` | | | staff | add rate |

## 12. Security and privacy
No PII added. Rates and caps are commercial data, staff-only for platform rates. Usage numbers shown to the tenant are its own.

## 13. Compliance
None specific. Consumer-facing price statements are not made by this module (no price assumed anywhere).

## 14. Observability
Metrics: spend today and month per tenant, estimated versus actual error, blocked by cap. Health board tile "cost today and vs cap" (O-5). Alerts as section 6.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-1-11-A1 | integration | `tests/integration/outbound-gate.test.ts` | at the cap the gate refuses a text with `spend_cap` and a notice is raised |
| SPEC-1-11-A2 | integration | same | texts and calls both count toward the shared cap |
| SPEC-1-11-A3 | integration | `tests/integration/messaging-cost.test.ts` | 80 percent raises one warning per month, not two |
| SPEC-1-11-A4 | unit | `tests/unit/sms-segments.test.ts` | segment estimate for GSM-7 and UCS-2 boundary strings |
| SPEC-1-11-A5 | isolation | `isolation.test.ts` | tenant A's spend ignores tenant B's messages |
| SPEC-1-11-A6 | integration | messaging-cost | a STOP confirmation is sent at the cap |
| SPEC-1-11-A7 | integration | messaging-cost | a true-up replaces the estimate once and not again on a duplicate |
| SPEC-1-11-A8 | unit | gate-matrix | month start follows the tenant timezone at the boundary (frozen clock) |

## 16. Acceptance
- SPEC-1-11-A1 At the cap the gate refuses a text with a spend-cap reason and raises an alert.
- SPEC-1-11-A2 Texts and calls both count toward the cap.
- SPEC-1-11-A3 The 80 percent warning is raised once per tenant per month.
- SPEC-1-11-A4 Segment counts are right at the 160, 161, 70 and 71 character boundaries.
- SPEC-1-11-A5 One tenant's spend never includes another tenant's messages.
- SPEC-1-11-A6 An opt-out confirmation is sent even when the cap is reached.
- SPEC-1-11-A7 A price true-up applies once; a duplicate changes nothing.
- SPEC-1-11-A8 The month rolls over at local midnight of the tenant's timezone.

## 17. Rollout and rollback
Migration 1119; rates loaded from current Twilio pricing by hand [K]; gate change ships with a test; cap values set per tenant before any enablement. Rollback: revert gate code; columns left in place.

## 18. Open questions
OQ-1-11-1 Default monthly cap for a new tenant (Abdullah's number, no price assumed). OQ-1-11-2 Fail closed or open if the cost query times out (spec says closed). OQ-1-11-3 Does the shared cap cover LLM cost? No: `llm_monthly_cap_cents` stays separate [code].
