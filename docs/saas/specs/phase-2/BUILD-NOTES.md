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

## T2-D Phase 2 backend gaps (2026-12-17)
Branch `claude/project-thread-0o9w2d`. Migration 1310 (`external_calendar_connections`, `external_busy_blocks`). New flag `GOOGLE_CALENDAR_SYNC_ENABLED` (default off).
- SPEC-2-05, busy time only (A3, A5, A8, A9, I5). `crm/src/server/external-calendar/`: a provider interface, an in-memory fake, `saveCalendarConnection` (token in `tenant_secrets`, never in a row), `pullConnection` and a 5 minute `calendar.pull` job that copies opaque, not cancelled events into `external_busy_blocks`. The availability engine (`appointments/scheduling.ts`) treats those blocks as blocked time for the connection's resource; they never become appointments. A revoked sign-in sets `needs_reauth` and notifies staff once; the sweep then skips it. `last_error` keeps only `kind:code`, never provider text. In stub mode or with the flag off there is no provider, so nothing calls Google.
- Not built for 2-05: the Google adapter and OAuth connect flow (OQ-3, needs Abdullah's Google OAuth app), push of portal appointments to Google (`external_event_links`), conflict records, the webhook channel, the Cal.com path and the settings screen. A1, A2, A4, A6, A7, A10 and A13 stay pending.
- SPEC-2-09 (A1 to A7). `booking-analytics/metrics.ts` is pure (rates, percentile_cont style median and p90, tenant timezone day ranges, Monday weeks); `report.ts` reads base tables and groups by source, week, service or resource. First contact is the first outbound message or outbound call. Blank sources are "Unknown". Groups under 5 contacts carry `smallSample` and no rate. Route `GET /api/service/reports/booking` (scope `reports:read`, `from` and `to` as local dates, at most 366 days) and MCP tool `get_booking_report`.
- Deviations for 2-09: no SQL views (migration 1147 in the spec); v1 aggregates in code and a rollup table is the follow-up if it gets slow. No module gate (there is no `booking` module key yet). The spec puts these numbers into `get_kpi_summary`; a separate read tool was added instead so every service route has a tool. No business-hours-aware second figure, no reports page cards yet (T2-E screens).
- SPEC-2-01-A9: a unit test proves the outbound gate, consent and business hours code never reads resource availability.
- SPEC-2-11-A5 and A8: tests on the booking page. The subscriber, DNC suppression and Today tile count were already built and tested by T1-F (A1, A2, A4, A9).

## T2-E part 1: review gaps, Google review feed, stale calendar edits (2026-12-17)
Branch `claude/project-thread-r8h0zv`. Migration 1330 (`review_profiles` gains `google_place_id`, `gbp_location_id`, `last_synced_at`, `last_error`; new `review_items`). New flag `GBP_FEED_ENABLED` (default off). Queue `reviews.pull`.
- SPEC-2-04-A5: `updateAppointment` takes `expectedUpdatedAt`; a stale value is refused with `CONFLICT` (`stale_version`) and changes nothing. The calendar screens (part 2) send it.
- SPEC-2-07-A6: with no review link a request stays queued and staff get one action-needed notice (not repeated while unread). A8: a request held by quiet hours is re-queued for the gate's next send time. A11: a static test proves the reviews code sends only through `sendSms` and `sendEmailToContact`.
- SPEC-2-08 A2 to A6: tests for the 1151 backfill and the profile-first link lookup; `reviews/feed.ts` reads Google reviews through a provider interface into `review_items` (idempotent by external id), writes the day's Google snapshot, and treats 401 as `needs_reauth` with one notice and 403 as `denied`. The Reviews page lists every review newest first with no rating filter or sort.
- Not built: the Google Business Profile adapter and OAuth connect flow (OQ-4). With no adapter, even `GBP_FEED_ENABLED=true` calls nothing; stub mode never does. Reviews are read only; nothing replies to or posts on Google.

## T2-E part 2: calendar, manage link, booking settings and review link screens (2026-12-17)
Same branch, no migration, no new flag. Phase 2 has no pending ids left except the Google calendar ones (SPEC-2-05, OQ-3).
- SPEC-2-04-A2, A4: staff drag a scheduled appointment to a new hour in the day or week view. The screen checks for an overlap first, then saves with the version it loaded (A5); an old version reloads with "This appointment changed. Reloaded." A move shows "Moved to {time}" with Undo. Keyboard users use the card's dialog (New date, New start time, Move).
- SPEC-2-04-A6: below 768px the week and month links are hidden and those views say to use the day view or the agenda; cards are not draggable on a phone.
- SPEC-2-04-A7: in view-as the calendar is read only (no drag, no dialog actions, no booking card) and passes axe.
- SPEC-2-03-A6, A7 screens: `/b/<token>` shows the appointment in the business's time zone with Reschedule (only times the booking engine offers, next 14 days) and Cancel, each confirmed. A passed appointment shows "This appointment has passed." with no buttons; an unknown, revoked or expired link shows one page that names nothing. Page views are limited to 30 a minute per connection and changes to 10 an hour per link. `rescheduleByLink` refuses a time the engine does not offer (`slot_taken`).
- SPEC-2-01-A8: Settings > Booking has tabs for services, resources with weekly hours, days off and custom hours, and reminders. Only an owner can change them; view-as and staff see them read only. Below 640px the tabs become a Section select.
- SPEC-2-08-A1, A3: the Reviews page has a "Your Google review link" card. Saving a link also re-sweeps queued review requests. Fixed: saving the link again used to reset a connected Google feed to `link_only`; it now keeps `connected`, `needs_reauth` and `denied`.
