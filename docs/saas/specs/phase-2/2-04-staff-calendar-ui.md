# SPEC-2-04: Staff calendar UI

```
Module: Staff calendar UI           Spec id: SPEC-2-04
Phase: 2                            Status: draft
PRD ids: calendar                   Known issues touched: none
Depends on: SPEC-2-01               Amends: INFORMATION-FLOW-MAP D1, D6 (staff side)
Approved by / date: (not approved)
```

## 1. Purpose and non-goals
Staff see and manage appointments in day, week and agenda views, create and move them, see conflicts before saving, and see the reminder and sync state of each appointment. Today the dashboard has an appointments list (`/dashboard/appointments`) only.

Non-goals: no month grid in v1, no multi-tenant (agency-wide) calendar overlay, no resource-column scheduling board for crews beyond the resource filter, no customer-facing view (2-02, 2-03), no drag-create from an empty cell on phone width.

## 2. Information flow
D1 (staff creates) and D6 (staff reschedules or cancels). The UI writes only through `bookAppointment`, `updateAppointment`, `cancelAppointment`; it adds no new write path. Event emitted: existing appointment events.

| Step | Writer | Table | Provider | Gate | Event |
|---|---|---|---|---|---|
| Create from a cell | server action → `bookAppointment` | `appointments` | none | module `booking` | `appointment.booked` |
| Drag to move | server action → `updateAppointment` | `appointments` | none | same | `appointment.updated` |
| Mark completed, no show, cancel | server action | `appointments` | none | same | `.updated` / `.cancelled` |

## 3. Data model
No new tables. One read model: `listAppointments` (existing) gains `resourceId`, `serviceId`, `status` filters and returns `serviceName`, `resourceName`, reminder summary (`pending`, `sent`, `failed` counts) and sync state (`linked`, `error`) through joins. A per-user preference `calendar_prefs` (`user_id`, `tenant_id`, `default_view`, `week_start`, `resource_filter jsonb`) is stored in the existing user settings JSON if one exists; if not, migration 1143a adds a small table with the same RLS pattern (OQ-13 asks the build thread to check). Rollback: drop table. Backfill none.

## 4. Tenant isolation and RLS
Reads use the existing `appointments` policy. The preference table (if added) uses tenant plus `user_id = app_user_id()` policy. Tests SPEC-2-04-I1 (staff of tenant A cannot load tenant B's range by tampering the query), I2 (preferences are per user).

## 5. API surface
Server components and server actions only; staff session auth; roles: all staff view, owner/admin/manager/agent create and move, viewer read only. Input schemas reuse `appointmentInput` and `availabilityInputSchema`. Errors: `CONFLICT` shown as the conflict banner, `ValidationError` as field text. Rate limit: the app default. Idempotency: moves send the expected `updatedAt`; a stale version returns `CONFLICT_VERSION` and the UI reloads (add optimistic concurrency to `updateAppointment`, tested in A5). No service scope or MCP change.

## 6. Events and jobs
No new events or queues. The page subscribes to nothing live; it revalidates after each action and polls every 60 s while visible (no websocket in v1).

## 7. Outbound and consent
Not applicable because the UI sends nothing itself. Cancelling or moving causes 2-03 messages, and the confirm dialog says so: "{Customer} will be notified." (shown only when notifications are enabled for the tenant, otherwise "No message is sent.").

## 8. Flags and kill switches
Module key `booking`. With it off, the existing appointments list stays and the new calendar route redirects to it. No env flag.

## 9. Provider contract
Not applicable because no provider is called from the UI.

## 10. UI states
Route `/dashboard/calendar` with `?view=day|week|agenda&date=YYYY-MM-DD&resource=`.

| State | Copy or behavior |
|---|---|
| Loading | skeleton grid, header stays |
| Empty (range has no appointments) | "Nothing booked {today / this week}." with "Add appointment" |
| Error | "Could not load the calendar. Retry." |
| Partial | appointments loaded, reminder summary failed: badge omitted, small notice |
| Success | toast "Moved to {time}" with Undo for 8 s (undo issues the reverse update) |
| Conflict | on drop: block snaps back, banner "That time overlaps {name} at {time}. Pick another time." Before drop the target cell shades red when it would overlap (client check; the database is the authority) |
| Outside hours | cells outside hours are hatched; drop allowed only if tenant policy allows, otherwise refused with the 2-01 error |
| No permission | read only, drag disabled, tooltip "You can view but not change the calendar." |
| Module off or flag off | redirect with notice |
| Phone width | agenda view only plus day view; no drag; tap opens the drawer with Move, Complete, No show, Cancel as buttons |

Drag has a keyboard equivalent: focus a card, press Enter, choose a new time in a dialog (WCAG 2.2 dragging movements, 2.5.7). Colors never carry status alone (icons and text too). Times in the tenant timezone with the zone shown in the header. Design tokens from `docs/DESIGN_SYSTEM.md`; Frappe-CRM-influenced layout per the design direction note (2026-11-26).

## 11. Failure modes
| What fails | User sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Save race with another staff member | "This appointment changed. Reloaded." | `calendar.stale` | user | none | none |
| Drop onto taken slot | snap back plus banner | conflict | user | none | none |
| Network drop on move | toast error, card returns | client log | user | none | none |
| Tenant suspended | read only banner | none | none | none | resume |
| Bad input | field errors | none | none | none | none |
| DST day | correct local blocks, 23 or 25 hour column handled | none | n/a | none | n/a |
| Provider and worker | not applicable | | | | |

## 12. Security and privacy
Shows customer names and phone numbers to staff already allowed to see contacts; viewer role sees names only (matches contact permissions). Nothing is cached in shared caches (`Cache-Control: private`). CSV or ICS export is out of scope.

## 13. Compliance
Not applicable because the screen does not send or record anything new. Accessibility: WCAG 2.2 AA is the compliance target.

## 14. Observability
Metrics: calendar load p95, move success rate, conflicts. Log events as above. No alert rule.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-2-04-A1 | unit | `tests/unit/calendar-layout.test.ts` | overlapping cards lay out in columns; DST day has correct hour rows |
| SPEC-2-04-A2 | e2e | `tests/e2e/calendar.spec.ts` | drag to a free slot moves the appointment and updates the list |
| SPEC-2-04-A3 | e2e | same | drag onto a taken slot snaps back with the conflict banner |
| SPEC-2-04-A4 | e2e | same | keyboard-only move works |
| SPEC-2-04-A5 | integration | `tests/integration/appointments-version.test.ts` | stale `updatedAt` update is refused |
| SPEC-2-04-A6 | e2e | same | 390 px shows agenda and day, no drag, drawer actions work |
| SPEC-2-04-A7 | e2e | same | viewer role cannot move; axe scan clean on all three views |
| SPEC-2-04-I1, I2 | isolation | `tests/integration/isolation.test.ts` | section 4 |

## 16. Acceptance
1. Staff can see day, week and agenda for a date range and filter by resource (A1, A2).
2. A move onto an overlapping time is refused and shown (A3).
3. Moving works without a mouse (A4).
4. Two staff editing one appointment cannot overwrite each other silently (A5).
5. Phone width works without drag (A6).
6. Read-only roles cannot change anything; accessibility scan passes (A7).

## 17. Rollout and rollback
No migration unless the preference table is added. Ships behind module `booking`. Rollback: redirect route to the old list and revert code; no data lost.

## 18. Open questions
OQ-13 (preferences storage). See `OPEN-QUESTIONS.md`.
