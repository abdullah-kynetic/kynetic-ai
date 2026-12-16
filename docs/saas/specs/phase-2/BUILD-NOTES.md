# Phase 2 build notes (thread T2-A)

Written 2026-12-16 by the T2-A build thread. Branch `claude/t2-a-booking-backend`. Migrations 1140 to 1143.

## Built
- SPEC-2-01: `resources`, `services`, `service_resources`, `availability_rules`, `availability_exceptions` (1140); appointment `resource_id`, `service_id`, `blocks_from`, `blocks_until`, `source` and the `appointments_no_overlap` exclusion constraint (1141). Pure engine in `crm/src/server/appointments/availability-engine.ts`, database side in `scheduling.ts`. `bookAppointment` accepts `serviceId`, `resourceId`, `source`; a taken slot is `409 CONFLICT` with message `slot_taken`.
- SPEC-2-03: `booking_reminder_settings`, `appointment_reminders`, `booking_links` (1142); planner `planForEvent`, worker `processDueReminders`, queue `booking.reminders`, flag `BOOKING_REMINDERS_ENABLED` (default off). Every send goes through `sendSms` or `sendEmailToContact`, so the outbound gate decides.
- SPEC-2-06: `booking_followup_settings`, `status_changed_at/by`, rebook links (`purpose = 'rebook'`, 14 days), `autoCloseAppointments` (completed only).
- SPEC-2-10: `tenant_hosts`, `resolve_host`, `host_allowed`, `GET /api/internal/hosts/allow`, flags `CUSTOM_DOMAINS_ENABLED` and `HOST_ASK_SECRET`. Names match SPEC-7-05. **No Caddy, DNS or secret change was made.**

## Decisions the build made (check these)
1. Legacy writers (calendar sync, seeds, shop) insert appointments without a resource. A BEFORE trigger (`appointments_fill_defaults`) assigns the tenant's first active resource, creating "Main calendar" if none, and keeps `blocks_*` in step on reschedule. This keeps SPEC-2-01-A11 true.
2. Public-facing definer functions run as `kynetic_rollup` (BYPASSRLS), the same pattern as 1099. They check `app_role() in ('system','public_booking')`. The app only has role `system` today, so callers use `withSystem`. `public_booking` is accepted but not yet an app role.
3. `public_resolve_booking_link` takes the clock as a parameter so tests can freeze it. Links hold only a sha-256 hash.
4. The update event payload gained `rescheduled` and `status` so the planner knows what changed; `resourceId`, `serviceId`, `source` were added to booked, updated, cancelled payloads. v1 fields are unchanged.
5. `updateAppointment` refuses `no_show` for a future visit (SPEC-2-06-A4).
6. Backfill guard (1141) is a `DO` block that raises when overlapping non-cancelled rows exist. Test SPEC-2-01-A10 runs that block against a constructed overlap; the real-data check (OQ-2) still needs the read-only query on the staging copy.

## Not built here (other threads or later)
- The public pages `/b/<token>` and the booking page (T2-B). The service functions `getLinkView` and `applyLinkAction` are ready for them.
- Settings screens for services, resources, rules, exceptions, reminder and follow-up settings (T2-B/T2-C UI). CRUD today is by SQL or later server actions.
- Module key `custom_domains` and `booking` in `tenant_modules`: the module catalog is a shared file; not added. Spec 2-01 says module `booking`; gating by module is still to do.
- MCP tools `list_services`, `list_resources` and the `serviceId` inputs on MCP (parity rule).
- Caddy block, `HOST_ASK_SECRET`, flags on: each needs a named yes from Abdullah (SPEC-2-10 section 17).
- Gate category for reminder texts (purpose strings `appointment_reminder`, `appointment_rebook` are passed but the gate file is owned by P0-22).

## Open questions
- OQ-1/OQ-2 go-live checks (btree_gist privilege, legacy overlaps) are still read-only checks on staging.
- Should `notify` get a dedicated type for failed booking messages? Used `action_needed`.

## T2-A follow-up: settings and MCP tools (branch claude/t2-a2-booking-settings, no new migration)
- `crm/src/server/appointments/booking-settings.ts`: tenant-transaction functions for services, resources, weekly hours, days off, reminder and follow-up settings. The booking settings screens (T2-B) should call these functions; they audit and emit `service.updated` / `availability.updated`.
- Service API under `/api/service/booking/*` (scopes `appointments:read` and `appointments:write`, writes need an Idempotency-Key). `GET /api/service/appointments/availability` and `POST /api/service/appointments` also take `serviceId` and `resourceId`.
- MCP tools: `list_services`, `create_service`, `update_service`, `list_resources`, `create_resource`, `update_resource`, `set_resource_hours`, `list_availability_exceptions`, `add_availability_exception`, `remove_availability_exception`, `get_booking_settings`, `update_booking_settings`; `get_appointment_availability` and `book_appointment` gained the optional service inputs.
- Role rule (owner or admin for staff screens) is the screen layer's job; the service API relies on the token scopes.
