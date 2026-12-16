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

## T2-B public booking page (2026-12-16)
Branch `claude/t2-b-booking-ui`. Migration 1145 (`booking_page_settings`, `booking_submissions`, `public_resolve_page`). Flag `BOOKING_PUBLIC_ENABLED` (default off).
- Routes: `/book/[tenantSlug]`, `/book/[tenantSlug]/[serviceSlug]`, `GET /api/public/booking/slots`, `POST /api/public/booking/book`. Server code in `crm/src/server/booking-public/`.
- Deviation from SPEC-2-02 section 4: `public_book` and `public_list_slots` are not definer functions. The resolver is (it returns only public columns), and slots and the booking run in TypeScript under `withTenant` with role `system`, after the resolver proved the service is active and public. This keeps one tested booking path (`bookAppointment`). The spec's I3 catalog test for a `public_booking` role is not added because that role does not exist yet.
- OQ-5: contact find-or-create is inlined in `booking-public/service.ts`, not extracted from `leads/intake.ts` (that function also creates a deal and needs module alex_core). Extract later if a third caller appears.
- Honeypot and IP rate limit: the IP limit runs first, so bots count against it.
- Not built: mapped-host root paths (`/` on a client's own domain) need a proxy rewrite and Caddy; Turnstile (OQ-6); module `booking` gating (catalog file is shared); `/b/<token>` manage page; booking page settings screen; SPEC-2-11 agency page, close-link and subscriber.
## T2-A follow-up: settings and MCP tools (branch claude/t2-a2-booking-settings, no new migration)
- `crm/src/server/appointments/booking-settings.ts`: tenant-transaction functions for services, resources, weekly hours, days off, reminder and follow-up settings. The booking settings screens (T2-B) should call these functions; they audit and emit `service.updated` / `availability.updated`.
- Service API under `/api/service/booking/*` (scopes `appointments:read` and `appointments:write`, writes need an Idempotency-Key). `GET /api/service/appointments/availability` and `POST /api/service/appointments` also take `serviceId` and `resourceId`.
- MCP tools: `list_services`, `create_service`, `update_service`, `list_resources`, `create_resource`, `update_resource`, `set_resource_hours`, `list_availability_exceptions`, `add_availability_exception`, `remove_availability_exception`, `get_booking_settings`, `update_booking_settings`; `get_appointment_availability` and `book_appointment` gained the optional service inputs.
- Role rule (owner or admin for staff screens) is the screen layer's job; the service API relies on the token scopes.

## T2-B follow-up: browser tests and the close-call link (2026-12-16)
Branch `claude/t2-b-agency-booking`. Migration 1146 (`booking_links.purpose` gains `close`, new `service_id`).
- Built: `tests/e2e/public-booking.spec.ts` (SPEC-2-02-A10, A11: 390 and 1280 px, keyboard only, axe) with a seeded `book-demo` business in `tests/e2e/server.ts`; `createCloseLink` (owner, admin, manager) and the `?l=<token>` close link that opens exactly one non-public service for that visitor (SPEC-2-11-A3, I2); copy and no-send guards (A6, A7).
- Agency page is the same page configured by data: headline, intro and confirmation text come from `booking_page_settings`; the audit and close services are rows. No pricing or result text exists in code.
- Not built (SPEC-2-11): subscriber `agency-audit-booked` (attach to prospect, move deal to Audit pending, notify call owner), DNC suppression of reminders, the Today tile count (A9), Google busy time (A8), a staff button for "Send close-call link" and prefill. These need the agency stage model and prospect matching; build them in a thread that owns agency pipeline code.
- The host name, durations and consent wording are still open (OQ-7, OQ-16). Nothing is turned on: `BOOKING_PUBLIC_ENABLED` stays off.

## T1-F SPEC-2-11 agency wiring (2026-12-16)
Branch `claude/t1-f-agency-booking`. No migration (1138-1139 unused).
- Subscriber `agency-audit-booked` (`crm/src/server/agency/audit-booked.ts`, registered in the worker): on `appointment.booked` in the agency workspace for service slug `audit`, attaches the appointment to the prospect's deal (creates one if the contact has none), moves a New deal to Audit pending (stored stage `Contacted`), writes one activity row and notifies the call owner (every owner if the resource user is not a member). Other stages are left alone, so a duplicate event changes nothing. Nothing is sent to the prospect.
- Reminders (`appointments/reminders.ts`): in the agency workspace a prospect with `do_not_call_at` or an active `dnc_entries` row is skipped with reason `dnc` (SPEC-2-11-A4). Client workspaces are unchanged.
- Today tile "calls to audit booked" now counts non-cancelled `audit` appointments created in the last 7 days (A9); calls logged show beside it.
- Staff button "Create close-call link" on `/admin/sales` under "Audit calls coming up" (`close-call.ts`, `close-link-button.tsx`). Link is `/book/<slug>/close?l=<token>`, 14 days. The portal sends nothing.
- Skipped on purpose: Google busy-time blocking (A8, needs OAuth). Not built: the agency page copy and settings rows (config, Abdullah).
- Open: the subscriber assumes the agency services use slugs `audit` and `close`; set them when the agency config rows are created.
