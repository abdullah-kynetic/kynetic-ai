# SPEC-2-01: Availability engine

```
Module: Availability engine         Spec id: SPEC-2-01
Phase: 2                            Status: draft
PRD ids: booking (see PRD)          Known issues touched: KI-027 (indirectly)
Depends on: Phase 1 exit            Amends: INFORMATION-FLOW-MAP D1, D2
Approved by / date: (not approved)
```

## 1. Purpose and non-goals
One engine decides which start times can be booked for a service and a resource, and the database, not application code, guarantees that two bookings never overlap. It replaces `crm/src/server/appointments/availability.ts`, which today knows only tenant business hours, one flat duration and a flat buffer, and the application-level collision query in `service.ts` (guarded by an advisory lock).

Non-goals: no public page (2-02), no reminders (2-03), no UI (2-04), no external calendars (2-05), no round-robin assignment across staff (parked, OQ-11), no travel-time modelling for on-site visits, no recurring appointments.

## 2. Information flow
Rows touched: **D1** (appointment created by staff, Alex or API) and **D2** (availability uses hours and existing appointments). D1 gains `resource_id`, `service_id`, `source`; D2 gains rules, exceptions, notice and horizon. Status moves from WIRED, UNPROVEN to WIRED, UNPROVEN until the flow test passes.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Staff defines services and resources | staff server action | `services`, `resources`, `service_resources` | none | module `booking` | `service.updated` |
| Staff sets weekly rules and exceptions | staff server action | `availability_rules`, `availability_exceptions` | none | module `booking` | `availability.updated` |
| Slot query | any caller (page, Alex, MCP, staff UI) | read only | none | none | none |
| Book | `bookAppointment` | `appointments` | none | none | `appointment.booked` (existing) |

## 3. Data model
Migration 1140 (`services_resources_availability`) and 1141 (`appointments_resource_exclusion`). All tables carry `tenant_id` (see INDEX 2).

**resources** `id uuid pk default gen_random_uuid()`, `tenant_id`, `kind text not null check in ('staff','room','crew','calendar') default 'calendar'`, `name text not null check length(btrim(name))>0`, `user_id uuid null` (staff member, fk `users`), `timezone text null` (valid IANA; null means tenant timezone), `active boolean not null default true`, `created_at`, `updated_at`. Unique `(tenant_id, name)`. Unique `(tenant_id, id)` for composite fks.

**services** `id`, `tenant_id`, `slug text not null check ~ '^[a-z0-9-]{2,40}$'`, `name text not null`, `description text null max 2000`, `duration_minutes int not null check between 5 and 1440`, `buffer_before_minutes int not null default 0 check between 0 and 240`, `buffer_after_minutes int not null default 0 check between 0 and 240`, `slot_step_minutes int not null default 15 check between 5 and 240`, `min_notice_minutes int not null default 120 check >= 0`, `max_horizon_days int not null default 60 check between 1 and 365`, `public boolean not null default false`, `active boolean not null default true`, `intake_questions jsonb not null default '[]'` (schema in 2-02), `sort int not null default 0`, timestamps. Unique `(tenant_id, slug)`.

**service_resources** `tenant_id`, `service_id`, `resource_id`; pk `(service_id, resource_id)`; composite fks on `(tenant_id, id)` for both sides so a row cannot cross tenants.

**availability_rules** `id`, `tenant_id`, `resource_id`, `weekday smallint not null check between 1 and 7` (ISO, Monday 1), `start_time time not null`, `end_time time not null check end_time > start_time`, `effective_from date null`, `effective_to date null check effective_to >= effective_from`, `created_at`. Index `(tenant_id, resource_id, weekday)`. Overlapping windows on the same resource and weekday are rejected by the server action and by a deferred exclusion constraint on `(resource_id, weekday, timerange(start_time,end_time))` (needs `btree_gist`, OQ-1).

**availability_exceptions** `id`, `tenant_id`, `resource_id uuid null` (null means the whole business, for holidays), `on_date date not null`, `kind text not null check in ('closed','custom')`, `start_time time null`, `end_time time null`, `reason text null`, `source text not null default 'manual' check in ('manual','holiday_seed')`. Check: `custom` rows need both times with end after start; `closed` rows need neither. Index `(tenant_id, on_date)`.

**appointments** (extended, not replaced) adds: `resource_id uuid not null` (after backfill), `service_id uuid null`, `blocks_from timestamptz not null`, `blocks_until timestamptz not null`, `source text not null default 'staff' check in ('staff','alex','api','public_page','calendar_sync','agency_page')`, composite fks `(tenant_id, resource_id)` and `(tenant_id, service_id)`. Check `blocks_from <= starts_at and blocks_until >= ends_at`.

`blocks_from` and `blocks_until` hold start minus buffer-before and end plus buffer-after, written by `bookAppointment` and `updateAppointment` in the same statement. They are plain columns because an expression such as `starts_at - interval` is not immutable in Postgres and cannot sit inside an exclusion constraint.

**The constraint (the double-booking guard):**
```
alter table appointments add constraint appointments_no_overlap
  exclude using gist (
    tenant_id with =, resource_id with =,
    tstzrange(blocks_from, blocks_until, '[)') with &&
  ) where (status <> 'cancelled');
```
Requires `create extension if not exists btree_gist` (OQ-1: needs the migration owner role; checked on staging first).

**Backfill.** For each tenant: insert one resource named "Main calendar", kind `calendar`, no rules. Set `resource_id` of every existing appointment to it, `blocks_from = starts_at`, `blocks_until = ends_at`, `source` from `booked_by` (`alex`→`alex`, `user`→`staff`, `automation`→`api`, `client_portal`→`staff`; any other value → `staff`). **Before adding the constraint**, run a read-only query for overlapping non-cancelled rows per tenant (OQ-2). If any exist, the migration stops with the list, and a person decides which to cancel. Nothing is deleted automatically. A resource with no rules uses the tenant business hours.

**Rollback (1141):** drop constraint, drop the new columns. Rollback (1140): drop the four new tables. Data lost: services, rules and exceptions entered after the migration; appointment resource assignment.

## 4. Tenant isolation and RLS
All five tables (`resources`, `services`, `service_resources`, `availability_rules`, `availability_exceptions`): select, insert, update, delete allowed when `tenant_id = app_tenant_id()`. Writes are further limited in the server action to roles owner, admin, manager (same as business hours today [verify against settings actions]). Roles reading: app, worker, service-token. Roles writing: app via server actions; service tokens with `appointments:write`. Public pages read only through the 2-02 definer functions.

Isolation tests (in `tests/integration/isolation.test.ts` style): SPEC-2-01-I1 through I5, one per table. SPEC-2-01-I6: a `service_resources` insert linking tenant A's service to tenant B's resource is refused by the composite foreign key. SPEC-2-01-I7: the exclusion constraint does not fire across tenants (same resource id value cannot exist across tenants, and two tenants may hold the same wall time).

## 5. API surface
| Surface | Method and path | Auth | Input | Output | Errors | Limit | Idempotency |
|---|---|---|---|---|---|---|---|
| Slots | `GET /api/appointments/availability` (existing, extended) | service token `appointments:read` or staff session | `serviceId`, optional `resourceId`, `from`, `to` (max 31 days) | `{slots:[{startsAt,endsAt,resourceId}]}` | 400 invalid range, 404 service, 403 module off | 60 per minute per token | read only |
| Book | `POST /api/appointments/book` (existing, extended) | `appointments:write` | adds `serviceId`, `resourceId?` | `{ok,appointment}` | 409 `slot_taken` (carries `nextSlots`), 422 outside hours or notice | 30 per minute | `externalEventId` if given (existing) |
| Services, resources, rules, exceptions CRUD | server actions in `crm/src/app/dashboard/settings/booking/` | staff owner, admin, manager | zod schemas per table | row | 422 per field | n/a | by id |

No new service scope is needed (`appointments:read` and `appointments:write` exist). MCP: `get_appointment_availability` and `book_appointment` gain the optional `serviceId` and `resourceId` inputs without changing existing required inputs. New MCP tools `list_services`, `list_resources` are read only (names tentative, added with the T2-A thread and the MCP parity rule).

## 6. Events and jobs
Emitted (same transaction as the write): `appointment.booked` and `appointment.updated`, `appointment.cancelled` (existing, payload gains `resourceId`, `serviceId`, `source`, version bump to `v2` with `v1` fields unchanged); `service.updated`, `availability.updated` (payload `{id}` only). No new queue. Subscribers unchanged. A subscriber that sees `v1` fields keeps working.

## 7. Outbound and consent
Not applicable because this module sends nothing. Booking events feed 2-03, which owns sending.

## 8. Flags and kill switches
Module key `booking` in `tenant_modules` (default off; staff in Kynetic turn it on per tenant). No env flag; the engine is internal. The existing business-hours behavior stays for tenants with the module off (the old function remains callable through `availableSlots`, kept and tested).

## 9. Provider contract
Not applicable because the engine calls no provider.

## 10. UI states
Settings screens are specified here, the calendar itself in 2-04. Screen "Booking settings" (`/dashboard/settings/booking`): tabs Services, Resources, Hours and exceptions. States:

| State | Copy |
|---|---|
| Loading | skeleton rows |
| Empty services | "No services yet. Add the first thing customers can book, such as an estimate visit." |
| Empty exceptions | "No days off. Add holidays or closures here." |
| Error | "We could not save that. Nothing was changed." with the field message |
| Partial | rules saved, exception failed: show per-row errors |
| No permission | read only, "Ask an owner or manager to change booking settings." |
| Module off | "Booking is not turned on for this account." with owner contact |
| Flag off | n/a |
| Phone width | single column, tabs become a select |

Design tokens from `docs/DESIGN_SYSTEM.md`; WCAG 2.2 AA; time inputs have visible labels and 24 px minimum targets.

## 11. Failure modes
| What fails | User sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Two requests for one slot | second gets 409 and the next free slots | `booking.conflict` info | client picks a slot | none | none needed |
| Exclusion constraint missing in an environment | boot check fails health | `booking.constraint_missing` error | none | `monitor.check` red | run migration |
| DST gap (nonexistent local time) | slot not offered | none | n/a | none | n/a |
| DST overlap (repeated hour) | slot offered once, first occurrence | none | n/a | none | n/a |
| Client edits hours with bookings already made | existing bookings stay; list of "now outside hours" shown | `availability.orphans` | n/a | none | staff moves or keeps them |
| Resource deactivated with future bookings | blocked with the list of bookings | audit | n/a | none | staff reassigns |
| Tenant suspended | booking refused 403 | audit | none | none | resume tenant |
| Bad input | field errors | none | none | none | none |
| Worker crash | not applicable, all writes are single transactions | | | | |

## 12. Security and privacy
Data classes: staff names (resource names), no customer PII in these tables. Appointment rows already hold contact references. Retention follows the contact. Deletion: deleting a resource is refused while appointments exist; deactivate instead. Nothing secret is stored. Never log customer phone or email in availability queries.

## 13. Compliance
No law attaches to slot calculation. Business hours remain the outbound call window input (existing `dayBounds`); this spec does not change that, and a test (SPEC-2-01-A9) proves resource rules never widen the outbound call window.

## 14. Observability
Metrics: slot query latency (p95), conflicts per day, bookings per source. Log events: `booking.conflict`, `availability.orphans`. Alert: constraint check via `monitor.check` at boot and daily. Admin health screen lists the check.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-2-01-A1 | integration | `tests/integration/booking-concurrency.test.ts` | 20 parallel requests for one slot: exactly one row, 19 get `slot_taken` |
| SPEC-2-01-A2 | unit | `tests/unit/availability-engine.test.ts` | 2027-03-14 US spring-forward day: slots at correct local times, 02:30 not offered |
| SPEC-2-01-A3 | unit | same | 2027-11-07 fall-back day: 01:30 offered once |
| SPEC-2-01-A4 | unit | same | minimum notice hides slots before `now + notice` (frozen clock) |
| SPEC-2-01-A5 | unit | same | maximum horizon hides slots beyond it |
| SPEC-2-01-A6 | unit | same | buffers block neighbours but a booking may end exactly where another's block begins |
| SPEC-2-01-A7 | integration | `tests/integration/booking-constraint.test.ts` | direct SQL insert of an overlapping row fails with `23P01`, bypassing all application code |
| SPEC-2-01-A8 | unit | availability-engine | exception `closed` removes a day; `custom` replaces windows; resource rules intersect tenant hours |
| SPEC-2-01-A9 | unit | `tests/unit/contact-window.test.ts` | outbound call window unchanged by resource rules |
| SPEC-2-01-A10 | integration | `tests/integration/booking-backfill.test.ts` | migration backfill yields one resource per tenant and refuses to add the constraint when overlaps exist |
| SPEC-2-01-A11 | integration | `tests/integration/service-api-appointments.test.ts` | existing booking calls without `serviceId` still work |
| SPEC-2-01-I1..I7 | isolation | `tests/integration/isolation.test.ts` | section 4 |

## 16. Acceptance
1. Two concurrent requests for one slot create exactly one appointment (A1).
2. A slot across a DST change is offered at the correct local time, and nonexistent or repeated local times are handled (A2, A3).
3. A direct database insert of an overlapping appointment on the same resource fails (A7).
4. Minimum notice, maximum horizon, buffers, exceptions and resource rules each change the slot list as specified (A4 to A6, A8).
5. Existing callers that pass no service or resource keep working (A11).
6. Backfill gives every existing appointment a resource and never deletes data (A10).
7. Tenant A cannot read or write tenant B's services, resources, rules or exceptions (I1 to I7).

## 17. Rollout and rollback
Order: 1140, backfill check on a staging copy, 1141 constraint, code. Flags: module `booking` off for all tenants at deploy; turned on for the test tenant first. Runbook: `docs/runbooks/deploy.md`. Rollback: code first (old function still present), then 1141 down, then 1140 down. Data lost on full rollback: items in section 3. A deploy is a live step and needs a named yes.

## 18. Open questions
OQ-1 (btree_gist privilege, blocking for the build thread, not for approval), OQ-2 (legacy overlaps, answered by the staging read), OQ-11 (round robin, parked). See `OPEN-QUESTIONS.md`.
