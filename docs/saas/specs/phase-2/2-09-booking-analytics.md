# SPEC-2-09: Booking analytics

```
Module: Booking analytics           Spec id: SPEC-2-09
Phase: 2                            Status: draft
PRD ids: reports                    Known issues touched: none
Depends on: SPEC-2-01, SPEC-2-06    Amends: INFORMATION-FLOW-MAP (reporting rows)
Approved by / date: (not approved)
```

## 1. Purpose and non-goals
Three numbers per tenant, per range, per source: **source to booked rate**, **no-show rate**, **time to first contact**. They feed the owner brief and Kynetic's agency Today screen (calls to audit booked).

Non-goals: no revenue attribution (Phase 3), no ad-spend or cost per lead, no forecasting, no individual staff scoring or ranking, no export beyond the existing audited CSV path, no new charting library (reuse the dashboard chart components).

## 2. Information flow
Read-only module over existing tables plus the 2-01 `appointments.source`. Writers: none new. Definitions:

| Metric | Formula | Notes |
|---|---|---|
| Source to booked rate | contacts created in range with source S that have at least one appointment created within 30 days of creation, divided by contacts created in range with source S | contacts source from `contacts.source` [verify column name]; unknown source reported as "Unknown", never dropped |
| No-show rate | appointments with status `no_show` divided by appointments with status in (`completed`,`no_show`) whose end is in range | scheduled and cancelled excluded from both sides; denominator zero shows "n/a", not 0% |
| Time to first contact | median and p90 of (first outbound human or system reply to a new lead, minus lead created time), business-hours-aware second figure | first contact = first outbound message or call attempt logged for the contact; inbound-only contacts excluded; clock injected |

## 3. Data model
No new tables in v1. Migration 1147 adds SQL views `v_booking_funnel`, `v_noshow_daily`, `v_first_contact` (`security_invoker = true`, so RLS of the base tables applies) and a covering index `contacts (tenant_id, created_at)` if absent [verify]. Rollback: drop views and index. If a view proves slow at scale, a rollup table `booking_metrics_daily` is the follow-up (not now).

## 4. Tenant isolation and RLS
Views run as invoker, so base-table policies apply. Tests SPEC-2-09-I1 (client A's numbers never include B's rows, including through the agency roll-up path which uses explicit `withPlatform` functions that check the role) and I2 (viewer role gets numbers, no contact detail).

## 5. API surface
Server components and `GET /api/reports/booking` (service token scope `reports:read` [verify exists]; staff session) with `from`, `to` (max 366 days), `groupBy=source|service|resource|week`. Output: rows `{key, contacts, booked, bookedRate, appointments, noShows, noShowRate, ttfcMedianSec, ttfcP90Sec}`. Errors: 400 invalid range. Limit 30 per minute. MCP: extend `get_kpi_summary` with these fields; no new tool. Read only, no idempotency need.

## 6. Events and jobs
None. Computed on read; the owner brief job (existing `reports`) calls the same functions. Staleness: none, except the 60 s page cache.

## 7. Outbound and consent
Not applicable because the module sends nothing; the owner brief that includes these numbers is sent by the existing reports path, which passes the gate.

## 8. Flags and kill switches
Module key `booking` or `reviews` (either shows its own cards). No env flag. Metrics with fewer than 5 contacts in the range show counts but no percentage ("Not enough data yet"), so small numbers do not look like trends.

## 9. Provider contract
Not applicable.

## 10. UI states
A "Booking" card group on the reports page and an agency Today tile.

| State | Copy |
|---|---|
| Loading | skeleton tiles |
| Empty | "No bookings in this range yet." |
| Error | "Could not load booking numbers." |
| Partial | one metric failed: that tile shows "Unavailable", others render |
| Success | tiles with value, range, and definition tooltip text |
| Small sample | "Not enough data yet ({n} contacts)." |
| No permission | tiles hidden for roles without report access |
| Module off | card hidden |
| Phone width | stacked tiles; table becomes list |

Every tile has a text definition (not color only). Charts are text-alternative tables.

## 11. Failure modes
| What fails | User sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Slow query | tile spinner, then "Unavailable" after 5 s | `metrics.slow` | user | monitor at p95 above 3 s | add rollup table |
| Missing source on contact | counted as Unknown | none | n/a | none | fix intake |
| Timezone boundary (range at midnight) | uses tenant timezone dates | none | n/a | none | n/a |
| DST day | day buckets by local date | none | n/a | none | n/a |
| Tenant suspended | read only still works | none | none | none | none |
| Bad input | 400 | none | none | none | none |
| Worker/provider | not applicable | | | | |

## 12. Security and privacy
Aggregates only; no contact PII in the response. Small-cell suppression: groups with fewer than 3 contacts show counts without per-group rates in partner-facing roll-ups (partners see masked data per the 12-15 observability decision).

## 13. Compliance
Not applicable because no new personal data is collected; metrics describe business activity only.

## 14. Observability
Metric: query time per view. Alert: p95 slow. Screen: admin health lists view timings.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-2-09-A1 | unit | `tests/unit/booking-metrics.test.ts` | formulas on a fixed fixture: booked rate, no-show rate with zero denominator, median and p90 |
| SPEC-2-09-A2 | integration | `tests/integration/booking-metrics.test.ts` | unknown source is grouped as Unknown, not dropped |
| SPEC-2-09-A3 | integration | same | scheduled and cancelled appointments excluded from no-show rate |
| SPEC-2-09-A4 | unit | same | tenant-timezone day boundaries and DST day bucket correctly (frozen clock) |
| SPEC-2-09-A5 | integration | same | fewer than 5 contacts shows "Not enough data" flag |
| SPEC-2-09-A6 | integration | same | time to first contact ignores inbound-only contacts and uses first outbound |
| SPEC-2-09-A7 | integration | `tests/integration/service-api-reports.test.ts` | route auth, range cap 366 days |
| SPEC-2-09-I1, I2 | isolation | section 4 | |

## 16. Acceptance
1. Each metric matches the formulas above on a fixed fixture (A1 to A3, A6).
2. Numbers never mix tenants (I1).
3. Empty and tiny data do not show misleading percentages (A5, A1).
4. Day boundaries follow the tenant timezone (A4).

## 17. Rollout and rollback
Migration 1147 (views only), code, no flag. Rollback: drop views, hide cards. No data lost.

## 18. Open questions
None blocking. Whether `contacts.source` has the value set needed is checked at build (see OPEN-QUESTIONS note under OQ-5).
