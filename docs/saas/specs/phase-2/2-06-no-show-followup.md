# SPEC-2-06: No-show and follow-up

```
Module: No-show and follow-up       Spec id: SPEC-2-06
Phase: 2                            Status: draft
PRD ids: booking                    Known issues touched: none
Depends on: SPEC-2-03               Amends: INFORMATION-FLOW-MAP D6
Approved by / date: (not approved)
```

## 1. Purpose and non-goals
Staff mark an appointment as a no-show (or it is marked automatically only when staff opt in); the customer gets one rebook message with a signed link; the no-show is counted for reports. Completed appointments are marked too, since 2-07 and 2-09 depend on `completed`.

Non-goals: no penalties or fees, no automatic blacklisting, no repeated chasing (one message per no-show), no phone-call follow-up, no AI-written message in v1.

## 2. Information flow
Changes **D6**. Status values already exist (`completed`, `no_show`).

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Staff marks completed or no show | server action → `updateAppointment` | `appointments` | none | module `booking` | `appointment.updated` (payload `status`) |
| Optional auto-mark after grace | cron `appointment.auto_close` | `appointments` | none | tenant setting off by default | same |
| Rebook message | queue `appointment.remind` kind `no_show_rebook` | `appointment_reminders`, `messages` | SMS or email | gate | `appointment.reminder_sent` |
| Count | analytics view (2-09) | read | none | none | none |

## 3. Data model
Migration 1142a (extends 2-03's migration; build thread may fold it in).
- `appointments.status_changed_at timestamptz null`, `appointments.status_changed_by uuid null` (set on any status change).
- `booking_followup_settings` (`tenant_id pk`, `rebook_enabled bool default false`, `rebook_delay_minutes int default 60 check between 15 and 4320`, `rebook_template text null`, `auto_close_enabled bool default false`, `auto_close_grace_minutes int default 120 check between 30 and 1440`, `updated_at`).
- A no-show rebook link is a normal `booking_links` row with `purpose` column added: `booking_links.purpose text not null default 'manage' check in ('manage','rebook')`. A rebook link opens the service's page prefilled with name and contact and never reveals other data; valid 14 days.
Rollback: drop columns and table. Backfill: `status_changed_at = updated_at` for existing non-scheduled rows (approximate, labelled).

## 4. Tenant isolation and RLS
Standard tenant policy on `booking_followup_settings`. Tests SPEC-2-06-I1 (settings isolation), I2 (rebook link of tenant A will not prefill on tenant B's page).

## 5. API surface
Staff server actions `markAppointment(id, status: completed|no_show)`; roles owner, admin, manager, agent. Input `{id, status, expectedUpdatedAt}`. Errors: 409 stale, 422 not in the past (cannot mark a future appointment as no-show; completed may be marked from the start time). Service API: existing `appointments:write` route gains `PATCH /api/appointments/{id}` status support [verify route exists; MCP `update`-style tools exist for reschedule and cancel only]. MCP tool `mark_appointment_status` (new, write, same scope). Idempotent: setting the same status again is a no-op success.

## 6. Events and jobs
`appointment.updated` with `status` in payload. Subscriber `no-show-followup` [key `noshow:<appointmentId>`]: if settings enabled and status `no_show`, plan one `no_show_rebook` reminder at `now + rebook_delay`; on moving the status away from `no_show` within the delay, the pending row is cancelled. Cron `appointment.auto_close` every 15 minutes, only for tenants with `auto_close_enabled`: scheduled appointments that ended more than the grace ago become `completed` **never `no_show`** (a system must not guess a no-show; OQ-8 notes the alternative). Queue behavior as 2-03.

## 7. Outbound and consent
Rebook message passes the gate like any reminder: consent, DNC, quiet hours, kill switches, one per no-show (unique row). Content is a transactional courtesy: "Hi {first_name}, we missed you at {business} today. Rebook here: {link}". No guilt or fee language. If the contact has no consent for text and no email, nothing is sent and the no-show is still counted.

## 8. Flags and kill switches
Module `booking`; `BOOKING_REMINDERS_ENABLED` and `OUTBOUND_ENABLED` as in 2-03; per-tenant `rebook_enabled` and `auto_close_enabled` default false. Turned on by owner or Kynetic staff.

## 9. Provider contract
Not applicable beyond 2-03's adapters; no new provider interface.

## 10. UI states
Appointment drawer (2-04) buttons "Mark completed" and "Mark no-show". Settings card "After missed appointments".

| State | Copy |
|---|---|
| Loading | button spinner |
| Empty | not applicable |
| Error | "Could not update this appointment." |
| Partial | status saved, message not planned: "Saved. No rebook message will be sent (no contact method)." |
| Success | "Marked no-show. A rebook message will go out in {delay}." or "Marked no-show." when disabled |
| No permission | buttons absent for viewers |
| Module or flag off | buttons shown; message line omitted |
| Future appointment | button disabled, "Can't mark a future appointment." |
| Phone width | full-width buttons in the drawer |

## 11. Failure modes
| What fails | User sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Duplicate mark | success | none | none | none | none |
| Provider down | staff notification after retries | as 2-03 | as 2-03 | as 2-03 | call the customer |
| Worker crash | none | job log | sweep | as 2-03 | none |
| Status flipped back before delay | message cancelled | `followup.cancelled` | none | none | none |
| Tenant over cap or suspended | held or none | gate | none | none | resume |
| Bad input | 422 | none | none | none | none |
| Timezone edge (grace crossing midnight) | correct by instants | none | n/a | none | n/a |

## 12. Security and privacy
No new data class. Rebook token as in 2-03 (hashed, expiring). Never log message text with names.

## 13. Compliance
Same as 2-03 (TCPA, CAN-SPAM transactional). Counsel question under KI-002: whether a no-show follow-up text stays within the booking consent.

## 14. Observability
Metrics: no-show rate (2-09), rebook messages sent, rebook conversion (link opened and rebooked within 14 days). No separate alert.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-2-06-A1 | integration | `tests/integration/no-show.test.ts` | marking no-show plans exactly one rebook message when enabled, none when disabled |
| SPEC-2-06-A2 | integration | same | marking twice or duplicate event plans one |
| SPEC-2-06-A3 | flow | same | undoing the no-show before the delay sends nothing |
| SPEC-2-06-A4 | integration | same | future appointment cannot be marked no-show |
| SPEC-2-06-A5 | integration | same | message obeys consent and quiet hours (held) |
| SPEC-2-06-A6 | integration | same | auto-close marks completed only, never no-show |
| SPEC-2-06-A7 | integration | same | rebook link prefills only that contact's page and expires after 14 days |
| SPEC-2-06-I1, I2 | isolation | section 4 | |

## 16. Acceptance
1. A no-show triggers at most one rebook message and counts in reports (A1, A2).
2. Reverting the status cancels the pending message (A3).
3. The system never labels a customer a no-show on its own (A6).
4. The message obeys the gate (A5).

## 17. Rollout and rollback
Ships with 2-03. Settings default off. Rollback: flags off, code revert, drop columns. Data lost: the status-changed stamps.

## 18. Open questions
OQ-8 (defaults and auto-close choice). See `OPEN-QUESTIONS.md`.
