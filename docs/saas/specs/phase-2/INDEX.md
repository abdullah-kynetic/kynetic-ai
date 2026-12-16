# Phase 2 specs: booking and reviews (index)

Thread S2, drafted 2026-12-16. Status of every spec below: **draft** (not approved). No code until Abdullah approves each spec (`PROTOCOL.md`). Source plan: `../../PHASE-2-BOOKING-REVIEWS.md`. Template: `../../SPEC-TEMPLATE.md` (all 18 sections present in every file). Open questions: `OPEN-QUESTIONS.md`.

Assumption carried from the phase plan: **DN-01 recommendation A** (own scheduler; Cal.com adapter kept behind a flag). DN-01 has no recorded answer in `DECISIONS-NEEDED.md` yet. If it is answered B or C, only SPEC-2-02 and SPEC-2-05 change.

## Specs

| Spec | File | Module | Depends on | Build thread |
|---|---|---|---|---|
| SPEC-2-01 | `2-01-availability-engine.md` | Services, resources, availability rules, DB double-booking constraint | Phase 1 exit | T2-A |
| SPEC-2-02 | `2-02-public-booking-page.md` | Tenant-branded public page, intake, anti-abuse | 2-01, 2-10 | T2-B |
| SPEC-2-03 | `2-03-confirmations-reminders.md` | Confirmations, reminders, signed manage links | 2-01, Phase 1 messaging | T2-A |
| SPEC-2-04 | `2-04-staff-calendar-ui.md` | Day, week, agenda, drag to reschedule | 2-01 | T2-B |
| SPEC-2-05 | `2-05-external-calendar-sync.md` | Google Calendar two-way; Cal.com adapter flagged; retire KI-027 | 2-01 | T2-C |
| SPEC-2-06 | `2-06-no-show-followup.md` | No-show marking, rebook message, counts | 2-03 | T2-A |
| SPEC-2-07 | `2-07-review-requests.md` | Review requests to every customer, no star filtering | Phase 1 messaging | T2-C |
| SPEC-2-08 | `2-08-google-business-profile.md` | Review link storage, optional feed | 2-07 | T2-C |
| SPEC-2-09 | `2-09-booking-analytics.md` | Source to booked, no-show rate, time to first contact | 2-01, 2-06 | T2-C |
| SPEC-2-10 | `2-10-host-mapping-and-ask-endpoint.md` | Hostname to tenant table, resolver, Caddy `ask` endpoint (DN-10) | none | T2-A |
| SPEC-2-11 | `2-11-kynetic-audit-booking-page.md` | Kynetic's own audit and close call page (tenant zero) | 2-01, 2-02, 2-03 | T2-B |

SPEC-2-10 and SPEC-2-11 are additions to the plan's nine ids: the plan's DN-10 note and `AGENCY-SIDE-SPEC.md` (row 4 of the scaling list) each need a spec of their own.

## Shared conventions (every Phase 2 spec relies on these)

1. **Migration numbers.** Phase 2 owns migration numbers 1140 to 1159 only (`BUILD-EXECUTION.md` section 1b, settled 2026-12-16). Planned use: 1140 services and resources (2-01), 1141 appointments extension and exclusion constraint (2-01), 1142 reminders and booking links (2-03), 1143 hosts (2-10), 1144 review request extensions (2-07), 1145 external calendar connections (2-05), 1146 review profile and feed (2-08), 1147 booking metric views (2-09). 2-04 and 2-06 may add small a-suffixed pieces that the build thread folds into the numbers above. Numbers stay inside the range, so threads never collide with other phases. Every migration has a written down path.
2. **Tenant isolation.** Every new table has `tenant_id uuid not null references tenants(id) on delete restrict`, RLS enabled and forced, policy `tenant_id = app_tenant_id()`, same pattern as `appointments`. One test per table in `crm/tests/integration/isolation.test.ts` style: tenant A cannot read or write tenant B.
3. **Public (unauthenticated) access.** Nothing public reads tables directly. Public routes call a small set of `SECURITY DEFINER` functions owned by the migration owner, each taking a tenant resolved from the hostname or slug, each returning only public-safe columns (see 2-02 section 4). A new DB role value `public_booking` is added to the allowed `app.role` values for these calls only; it has no policy on any table. The resolver functions check `app_role() = 'public_booking'` themselves, like the platform roll-up functions do [`withPlatform.ts`].
4. **Rate limits.** Reuse `crm/src/server/security/rate-limit.ts`. Public endpoints key on tenant plus client IP and, for writes, also on the contact phone or email hash.
5. **Clock.** Every function that depends on "now" takes an injected clock, and tests freeze it (the same freeze that Phase 0 adds for the spend-cap date tests).
6. **Outbound.** Everything that sends goes through `outbound/gate.ts`. The Phase 2 default is that nothing sends: `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`. Stub sends are recorded in the message log only.
7. **Flags.** New env flags (all default false, registered in the Phase 0 flag registry): `BOOKING_PUBLIC_ENABLED`, `BOOKING_REMINDERS_ENABLED`, `GOOGLE_CALENDAR_SYNC_ENABLED`, `CUSTOM_DOMAINS_ENABLED`. Existing: `CALCOM_SYNC_ENABLED`, `REVIEW_REQUESTS_ENABLED`. New per-tenant module keys in `tenant_modules`: `booking`, `reviews`.
8. **Appointment states.** `scheduled`, `completed`, `no_show`, `cancelled` (existing check). Nothing in Phase 2 adds a state; "rescheduled" is an update of times with an activity row.
9. **Public copy rule.** No invented counts, ratings, "most popular" labels or testimonials on any public page. Page text comes from tenant settings only.
10. **No real data.** Build and tests use fake tenants. No AA Auto Body changes. Smoke tests use a test tenant only under a named yes.

## Exit gate (from the phase plan)

A stranger can book on a public page and the portal, the confirmation and the calendar agree; no double booking under a concurrency test. Every claim there is a numbered acceptance line in a spec below.
