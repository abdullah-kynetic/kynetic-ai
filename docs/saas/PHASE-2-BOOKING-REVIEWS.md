# Phase 2: Booking and reviews

Goal: a customer of a client can book on a public, branded page, get a confirmation and reminders, and later get a review request; the appointment lives in one source of truth in the portal. Estimate 3 to 4 weeks [proposal].

Entry: Phase 1 exit; DN-01 (own scheduler vs Cal.com). Spec text assumes recommendation A (own scheduler); if DN-01 is answered differently, SPEC-2-02 and 2-05 change and nothing else.

## Specs

| Spec id | Module | Summary |
|---|---|---|
| SPEC-2-01 | Availability engine | Business hours (`get_opening_hours`), per-staff and per-resource calendars, buffers, minimum notice, maximum horizon, holidays, timezone handling, double-booking prevention by a database constraint, not application checks |
| SPEC-2-02 | Public booking page | Tenant-branded page on a portal path, later on a custom domain; service types, duration, intake questions; honeypot and rate limit; creates contact and appointment through the same intake path as flow A |
| SPEC-2-03 | Confirmations and reminders | Email and text confirmation, reminders at configurable offsets, one-click reschedule or cancel links (signed, expiring) |
| SPEC-2-04 | Staff calendar UI | Day, week, agenda; drag to reschedule; conflict display |
| SPEC-2-05 | External calendar sync | Google Calendar two-way for staff (OAuth, token in `tenant_secrets`); Cal.com adapter kept behind a flag if DN-01 is C. Retire the unverified one-way sync (KI-027) or finish it, never leave it half-live |
| SPEC-2-06 | No-show and follow-up | Mark no-show, trigger a rebook message, count for reports |
| SPEC-2-07 | Review requests | Trigger after job completed or appointment completed; sends the client's Google review link to every customer, **no star filtering** [decision 2026-11-24]; one request per contact per window; opt-out respected |
| SPEC-2-08 | Google Business Profile link and feed | Store the review link; optional read of reviews through the Business Profile API for display (decide feasibility; API access requires approval [K]) |
| SPEC-2-09 | Booking analytics | Source to booked rate, no-show rate, time to first contact |

## Data model sketch

New: `services`, `resources`, `availability_rules`, `availability_exceptions`, `booking_links` (signed tokens for reschedule or cancel), `external_calendar_connections`. Constraint: exclusion constraint on appointment time range per resource (`btree_gist`), so two overlapping bookings cannot exist even under concurrent requests. Existing `appointments` extended, not replaced.

## Flows changed

D1 to D6, E1 to E4.

## Failure modes to specify

Two people book the same slot at once (database refuses the second, the page shows the next free slot); daylight saving change; client edits hours with bookings already made; OAuth token revoked; reminder queued for an appointment since cancelled (handler rechecks the live row, same pattern as `task.due` [code]); provider text failure falls back to email.

## Acceptance (examples)

| Id | Acceptance | Level |
|---|---|---|
| SPEC-2-01-A1 | Two concurrent requests for one slot create exactly one appointment | integration |
| SPEC-2-01-A2 | A slot across a DST change is offered at the correct local time | unit |
| SPEC-2-02-A1 | Public page for tenant A never shows tenant B services | isolation |
| SPEC-2-03-A1 | A reminder for a cancelled appointment sends nothing | flow |
| SPEC-2-07-A1 | Every completed job gets one request regardless of how the customer rated them earlier | flow |
| SPEC-2-07-A2 | An opted-out contact gets none | flow |

## Smoke

A real booking from a phone to a test tenant, a real reminder text and email, one Google Calendar event created and updated.

## Exit gate

A stranger can book on a public page and the portal, the confirmation and the calendar agree; no double booking under a concurrency test.

## Note from DN-10 (2026-12-11)
Booking pages must work on a client's own domain. Design in this phase the hostname-to-tenant mapping and the Caddy permission-check endpoint (see `PHASE-7-PRODUCTIZE.md`, "Custom domains"); the DNS verification screen and polish come in Phase 7. Until then booking pages run on a Kynetic address.
