# SPEC-2-02: Public booking page

```
Module: Public booking page         Spec id: SPEC-2-02
Phase: 2                            Status: draft
PRD ids: booking, intake            Known issues touched: none
Depends on: SPEC-2-01, SPEC-2-10    Amends: INFORMATION-FLOW-MAP D4 (MISSING today), A (intake)
Approved by / date: (not approved)
```

## 1. Purpose and non-goals
A customer of a client opens a tenant-branded page, picks a service and a time, answers the intake questions, and books. The page creates the contact and the appointment through the same intake path as Flow A, so the booking is in the portal, not in a separate tool.

Non-goals: no payment or deposit at booking (Phase 3), no multi-person group bookings, no accounts or logins for customers, no embedded widget for other sites (iframe/JS embed is a follow-up), no star-filtered or promotional content, no custom domain DNS screens (Phase 7; the host mapping is SPEC-2-10).

## 2. Information flow
Changes **D4** (MISSING → WIRED, UNPROVEN) and adds a write into Flow A (contact intake).

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Page load resolves tenant | host or slug resolver | reads `tenant_hosts`, `tenants` | none | `BOOKING_PUBLIC_ENABLED`, module `booking` | none |
| Slot list | `public_list_slots()` | reads only | none | rate limit | none |
| Submit | `public_book()` definer function, calls intake then `bookAppointment` | `contacts`, `appointments`, `consent_records` (existing consent table [verify name]) | none | honeypot, rate limit | `lead.created` (existing intake event [verify]), `appointment.booked` |
| Confirmation | 2-03 | | | gate | |

The intake function used is the one behind the existing lead webhook (`src/app/api/hooks/…` and the shared contact intake service). The build thread must reuse it, not copy it; if no shared function exists, extracting one is the first commit (OQ-5).

## 3. Data model
Migration 1142 shares tables with 2-03. Page-specific additions:

**services.intake_questions** (column already added by 2-01) holds a JSON array validated by zod: items `{id, label (max 120), type: 'short_text'|'long_text'|'choice'|'yes_no', required, options? (max 10, each max 60)}`, max 8 items. Fixed fields are never configurable away: name, phone or email (at least one; phone required if the SMS box is ticked), preferred language is out of scope.

**booking_page_settings** `tenant_id pk`, `headline text null max 120`, `intro text null max 600`, `confirmation_text text null max 600`, `show_phone boolean default true`, `require_phone boolean default false`, `sms_consent_text text not null` (default from a reviewed template; counsel gate KI-002), `updated_at`. Logo and primary color come from `tenants.logo_url` and `tenants.primary_color` (existing, color check enforced).

**booking_submissions** `id`, `tenant_id`, `idempotency_key text not null`, `contact_id`, `appointment_id`, `ip_hash text` (HMAC with a server secret, never the raw IP), `user_agent_hash`, `outcome text check in ('booked','conflict','rejected_spam','rate_limited','invalid')`, `created_at`. Unique `(tenant_id, idempotency_key)`. Retention 90 days (OQ-12 sets the number).

Rollback: drop the two tables, remove the column default. Backfill: none.

## 4. Tenant isolation and RLS
No policy is added for `public_booking`. The page only calls these `SECURITY DEFINER` functions (each sets `search_path = pg_catalog, public`, checks `app_role() = 'public_booking'`, takes the tenant from the resolver, and returns public-safe columns only):

- `public_resolve_page(host text, slug text)` → tenant name, logo url, primary color, timezone, page settings, active public services (id, slug, name, description, duration, intake questions). Never returns tenant id to the browser; the server component holds it.
- `public_list_slots(tenant_id, service_id, from, to)` → start times only, no appointment details, no customer data.
- `public_book(tenant_id, payload)` → creates contact and appointment, returns appointment public token reference for 2-03.

Staff tables stay under normal RLS. Tests: SPEC-2-02-I1 page for tenant A never lists tenant B services (by slug, by host, and with a forged service id from B); I2 `public_list_slots` leaks no appointment rows (output type check); I3 `public_booking` role cannot `select` from any base table (catalog test over every table).

## 5. API surface
| Route | Method | Auth | Input | Output | Errors | Limit | Idempotency |
|---|---|---|---|---|---|---|---|
| `/book/[tenantSlug]` and `/book/[tenantSlug]/[serviceSlug]` | GET | public | none | server-rendered page | 404 unknown or module off (same body, no enumeration) | CDN cache off; 120 per minute per IP | n/a |
| same host paths `/` and `/[serviceSlug]` on a mapped host | GET | public | | same page | | | |
| `/api/public/booking/slots` | GET | public | `service`, `from`, `to` (max 14 days), tenant from host or `t` slug | `{slots:[ISO]}` | 400, 404, 429 | 30 per minute per IP and tenant | read |
| `/api/public/booking/book` | POST | public, origin check (`security/origin.ts`), honeypot field, optional Turnstile token if enabled (OQ-6) | name, phone?, email?, answers, sms_consent bool, slot start, service, `idempotencyKey` (client uuid) | `{ok, manageUrl? omitted, status}` | 409 `slot_taken` with next slots, 422 field errors, 429 | 5 per hour per IP+tenant, 3 per day per phone or email | same key returns the first result |

No service scope. No MCP tool. Honeypot: hidden `website` input; any value → respond 200 with a fake success page, record `rejected_spam`, create nothing.

## 6. Events and jobs
Emits `lead.created` (only when the contact is new; payload ids only), `appointment.booked` (source `public_page`), `booking.submitted` (payload `{submissionId, outcome}`) inside the same transaction. Subscribers: 2-03 confirmation job (idempotency key `confirm:<appointmentId>`; a duplicate event enqueues nothing), existing notification subscriber (staff see "New appointment booked"), analytics (2-09). No queue is added here.

## 7. Outbound and consent
The page itself sends nothing. It captures consent: an **unticked** checkbox "Text me about this appointment" with the stored text (`sms_consent_text`), recorded as a consent row with source `booking_page`, timestamp, hash of the consent text version, IP hash. Without the tick, no text goes to that contact; email confirmation uses the email given for this appointment's transactional purpose only and does not make the contact marketable. Marketing consent is never bundled. Texts and emails that follow pass the gate in 2-03.

## 8. Flags and kill switches
`BOOKING_PUBLIC_ENABLED` (env, default false): when false every public route returns 404. Per-tenant module `booking` plus per-service `public` flag (default false). Who turns it on: Kynetic staff per tenant, after a named yes. Kill switch: set the env flag false; tested (SPEC-2-02-A9).

## 9. Provider contract
Not applicable because the page uses no provider. Turnstile (Cloudflare) is optional and listed in OQ-6; if used, the adapter interface is `verifyChallenge(token, ip): Promise<boolean>` with a stub that returns true in test, timeout 2 s, failure mode fail-closed for submits.

## 10. UI states
Screens: service list, date and time picker, details form, success, "slot just taken". Mobile first, 390 px is the primary layout. Brand: tenant logo and primary color, falling back to the portal default; text contrast is computed and the button text switches between white and espresso to keep 4.5:1 (SPEC-2-02-A12).

| State | Copy |
|---|---|
| Loading | "Finding open times." with skeleton |
| Empty (no open slots in horizon) | "No open times in the next {n} days. Call {business phone}." (phone from tenant settings; if none, "Please check back soon.") |
| Error | "Something went wrong. Your booking was not made. Try again or call us." |
| Partial | slots loaded but service list failed: show retry on the failed part |
| Success | "You're booked for {weekday, date, time, timezone}. We sent details to {email or phone}." Only claims a send if the stub or real send was queued; in stub mode says "Details are saved with your booking." |
| Slot taken | "That time was just taken. Here are the next open times." |
| No permission | not applicable (public) |
| Module off or flag off | 404 page |
| Phone width | single column, sticky confirm button |

Times display in the **business timezone with its abbreviation**, with a "your time" line when the browser zone differs. Accessibility: WCAG 2.2 AA, full keyboard use of the picker, labels on all inputs, errors tied with `aria-describedby`, no time-limit traps.

## 11. Failure modes
| What fails | User sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Duplicate submit (double tap) | same success | `booking.duplicate` | idempotency key | none | none |
| Slot race | slot taken message | conflict | user | none | none |
| Provider down (later sends) | success page unchanged; send retried by 2-03 | in 2-03 | 2-03 | 2-03 | 2-03 |
| Worker crash after booking | booking exists; confirmation retried | job log | pg-boss | monitor if stuck | requeue |
| Tenant over spend cap or suspended | page 404 or "Booking unavailable" for suspended | audit | none | admin sees | resume |
| Bot flood | 429 | `rate_limited` | none | alert at 100 per hour per tenant | block by IP hash |
| Bad input | field errors | `invalid` | user | none | none |
| Clock edge (booking at DST change) | correct local time shown | none | n/a | none | n/a |

## 12. Security and privacy
Data: name, phone, email, intake answers (customer PII). No payment data. Retention: with the contact; submissions rows 90 days. Deletion: contact deletion path (existing). No raw IP stored. Never log phone, email, or answers; log ids and hashes. Origin check and CSRF-safe design: POST accepts only same-origin or mapped-host origin. Content-Security-Policy on the page restricts scripts to self (and Turnstile if enabled). No third-party analytics or fonts loaded from other origins.

## 13. Compliance
TCPA: the consent checkbox and stored proof (enforcement: gate refuses text without a consent row; SPEC-2-02-A6). CAN-SPAM: confirmations are transactional; marketing is not sent from this module. Quiet hours: handled by the gate for reminders (2-03). Counsel: the exact consent wording and whether booking-page consent covers reminder texts, KI-002 (counsel review planned after the Phase 1 design). Until counsel answers, no real sends (DN-13 note).

## 14. Observability
Metrics: page views (server count, no third-party), submissions by outcome, slot-taken rate, p95 slot query. Alert rules: spam rate above threshold, zero bookings for an active tenant for 14 days (informational). Admin screen: booking health tab under Integrations.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-2-02-A1 | isolation | `tests/integration/public-booking-isolation.test.ts` | tenant A page never shows B services |
| SPEC-2-02-A2 | integration | `tests/integration/public-booking.test.ts` | submit creates exactly one contact and one appointment via the Flow A intake function |
| SPEC-2-02-A3 | integration | same | same idempotency key twice returns the first result, one appointment |
| SPEC-2-02-A4 | integration | same | honeypot filled: 200, nothing created |
| SPEC-2-02-A5 | integration | same | 6th submit within an hour from one IP returns 429 |
| SPEC-2-02-A6 | integration | same | text not queued when consent box unticked; consent row stored when ticked |
| SPEC-2-02-A7 | integration | same | slot race returns `slot_taken` with next slots |
| SPEC-2-02-A8 | integration | same | disabled service or `public=false` is not bookable by a forged id |
| SPEC-2-02-A9 | integration | same | `BOOKING_PUBLIC_ENABLED=false` makes every public route 404 |
| SPEC-2-02-A10 | e2e | `tests/e2e/public-booking.spec.ts` | 390 px and 1280 px flows complete, success copy correct in stub mode |
| SPEC-2-02-A11 | e2e | same | axe scan has no serious or critical violations; keyboard-only booking works |
| SPEC-2-02-A12 | unit | `tests/unit/brand-contrast.test.ts` | button text color chosen keeps 4.5:1 for any valid tenant primary color |
| SPEC-2-02-I1..I3 | isolation | section 4 | |

## 16. Acceptance
1. The public page for tenant A never shows tenant B services (A1, I1).
2. A submitted booking creates one contact and one appointment through the shared intake path, and shows in the staff calendar (A2).
3. Double submits and slot races never create a second appointment (A3, A7).
4. Bots hit the honeypot or rate limit and create nothing (A4, A5).
5. No text is queued without stored consent (A6).
6. The kill switch turns the page off (A9).
7. The page passes the accessibility scan and works at 390 px (A10, A11).

## 17. Rollout and rollback
Migration 1142, code, flag off. Test tenant first, with the module on and the env flag on in staging only. Production flag is a named yes. Rollback: set flag false (instant), then code, then migration down; data lost is submissions and page settings.

## 18. Open questions
OQ-5 (shared intake function), OQ-6 (Turnstile or not), OQ-7 (consent wording, counsel), OQ-12 (submission retention). See `OPEN-QUESTIONS.md`.
