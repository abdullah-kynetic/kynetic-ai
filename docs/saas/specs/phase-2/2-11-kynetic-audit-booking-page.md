# SPEC-2-11: Kynetic's own audit and close call booking page

```
Module: Kynetic audit booking page  Spec id: SPEC-2-11
Phase: 2                            Status: draft
PRD ids: agency L3, L4, L5          Known issues touched: none
Depends on: SPEC-2-01, 2-02, 2-03, 2-10   Amends: AGENCY-SIDE-SPEC section 3 (L3) and DN-18; INFORMATION-FLOW-MAP Flow L
Approved by / date: (not approved)
```

## 1. Purpose and non-goals
Tenant zero uses what it sells. Kynetic's two calls (call 1: the audit; call 2: scope, pitch and close, per the two-call process) are booked on a Kynetic-hosted page instead of Cal.com (DN-18, answered 2026-12-10). The page is the SPEC-2-02 page configured for the agency workspace, plus the agency-specific wiring below. Agency use line (required by the plan): this is the first real use of the booking engine, reminders and analytics, and the first agency KPI input ("calls to audit booked", DN-17).

Non-goals: no new page technology (it is SPEC-2-02), **no cold texts or cold emails to prospects** (outreach stays phone only by a human until three clients are signed, D-007; the page is used after a person has spoken with the prospect or the prospect arrives on their own), no round-robin across partners in v1 (OQ-11), no payment, no pricing shown anywhere (pricing is not set, DN-19), no AI call handling, no promised results or fabricated proof on the page.

## 2. Information flow
New agency rows **L3b** (audit call booked on our page) and **L5b** (close call booked from the audit follow-up). Today L3 reads: "Dial (human), log outcome, book the audit call. No public booking page." This spec closes that gap.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Prospect picks a time | public page (2-02) | `appointments` in the agency tenant | none | `BOOKING_PUBLIC_ENABLED`, module `booking` on the agency tenant | `appointment.booked` (source `agency_page`) |
| Prospect or lead record | agency intake function behind `create_agency_lead` / `createAgencyProspect` [verify name] (reused, not duplicated) | `agency_prospects` or `agency_leads` | none | DNC check first (a number on the internal DNC list may book but no reminder text is sent) | `agency.lead.created` or matched to existing |
| Deal moves | subscriber `agency-audit-booked` | agency deal | none | none | `agency.deal.moved` to Audit pending [stage per client-stage model] |
| Reminder | 2-03 | | SMS or email | gate | |
| After the call | staff marks completed or no show (2-06) | `appointments` | none | none | feeds 2-09 and the Today tile |

Match rule: if the submitted phone or email already belongs to a prospect, attach to it; otherwise create a lead with source `booking_page`. Never merge automatically across different people (same rule as the contact merge decision: opt-outs and DNC carry over, consent grants never do).

## 3. Data model
No new tables beyond 2-01, 2-02, 2-03 and 2-10. Configuration data only (rows, not code):
- Resource rows in the agency tenant: one per partner who takes calls (Abdullah first; others added by the owner), each linked to the user.
- Two services: **AI audit call** (slug `audit`, duration and buffers set by Abdullah; default 30 minutes as a proposal, OQ-16) and **Scope and close call** (slug `close`, set to `public=false` and bookable only from a signed link that staff send after call 1, so strangers cannot jump straight to close). Intake questions are short: business name, trade, city, best number, "what takes most of your time" (optional free text). No questions about revenue.
- `host` row for the Kynetic booking address, added by a named action (section 17).
- Settings: headline and intro text written by Abdullah; consent text template from counsel review.
Addition: `appointments.deal_id` already exists and is set by the subscriber so the call appears on the deal. `booking_links.purpose` gains `'close'` (signed, 14 days, single service, prefilled) for the call-2 link.
Rollback: delete configuration rows; no schema change.

## 4. Tenant isolation and RLS
The agency workspace is an ordinary tenant (DN-15). The public page uses only the 2-02 definer functions, resolved from the Kynetic host or slug. Tests: SPEC-2-11-I1 a booking made on the Kynetic page lands only in the agency tenant and never shows in any client tenant; I2 the agency page never lists a client tenant's services; I3 staff of a client tenant cannot see agency appointments. AA Auto Body and all client records are not read or written by this work.

## 5. API surface
No new routes. Uses `/book/[tenantSlug]` and mapped-host paths (2-02), `/b/[token]` (2-03). Staff action "Send close-call link" (server action, agency roles owner, admin, manager): creates a `booking_links` row purpose `close` and returns the URL for the human to send **by phone, in person or in a reply the prospect asked for**; the portal does not send it by itself in Phase 2 (no cold-outbound path). Optional later: send through 2-03 to a prospect who booked call 1 and ticked SMS consent. No new service scope. MCP: existing `book_appointment`, `get_appointment_availability` work on the agency tenant.

## 6. Events and jobs
Reuses 2-02 and 2-03 events. New subscriber `agency-audit-booked` [key `agency-book:<appointmentId>`]: attach to prospect, create or move the deal to Audit pending, notify the call owner ("New audit call: {business}, {time}"), write an activity row. A duplicate event changes nothing. Reminders to the prospect at 24 h and 2 h (OQ-8 defaults) if consented; **internal reminder to the call owner** always (in-app notification and email to the staff address, which is not an outbound-to-prospect send).

## 7. Outbound and consent
Prospect-facing messages: confirmation and reminders only, through the gate, only when the prospect ticked the consent box on the page (a prospect who books themselves has given contact details for this purpose; texting still needs the box). DNC scrub applies: a prospect on the internal DNC list can still be given a booking confirmation on screen, but no text or email is sent to them. Quiet hours apply. No marketing, no follow-up nag, no review request to a prospect. Kynetic's own prospecting remains human-dialed; the page does not change that rule (DN-13 boundary, 2026-12-15). No Florida or Oklahoma owner outreach rule is a dialing rule and is unchanged; the page does not block those states from booking if they reach it on their own, but no automated message goes to them (their consent box is disabled and email-only confirmation is on screen text) [OQ-16 asks Abdullah to confirm this reading].

## 8. Flags and kill switches
`BOOKING_PUBLIC_ENABLED` (env), module `booking` on the agency tenant, per-service `public`. Turned on by Abdullah after a named yes. Until then Cal.com stays the booking tool (DN-18). Kill switch: flag off returns 404 and the Cal.com link stays in the call script.

## 9. Provider contract
Not applicable beyond 2-02, 2-03 and 2-05 (Abdullah's own Google Calendar connection so busy time blocks his audit slots). Cal.com is not called by this page.

## 10. UI states
As SPEC-2-02 with agency copy. Brand: Kynetic light-first, burnt orange `#D9662A`, espresso `#281F1C`, gold accents, Cormorant Garamond headings and Inter body, no gradients or glows (the stored tenant color and logo drive it; fonts come from the page theme for the agency tenant).

| State | Copy |
|---|---|
| Loading | "Finding open times." |
| Empty | "No open times in the next {n} days. Reply to the message you got from us or call {phone}." |
| Error | "Something went wrong. Your booking was not made." |
| Success | "You're booked: {Audit call}, {when}. We'll talk about how your business runs today and where time or money is leaking." (copy by Abdullah; no results promised, no fabricated numbers) |
| Slot taken | as 2-02 |
| Close link expired | "This link has expired. Ask {name} for a new one." |
| Module or flag off | 404 |
| Phone width | primary layout |

No pricing, no testimonials, no client logos unless a real client approves in writing.

## 11. Failure modes
| What fails | User sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Slot race | next slots | `booking.conflict` | user | none | none |
| Google Calendar disconnected | slots ignore Google busy time until reconnect | `gcal.reauth` | n/a | staff notification (visible to Abdullah) | reconnect |
| Prospect already booked | existing booking shown, not a second | dedupe on phone and day | none | none | none |
| Reminder provider failure | staff notified | 2-03 | 2-03 | 2-03 | call the prospect |
| Prospect on DNC | on-screen confirmation only | `dnc.suppressed` | none | none | none |
| Tenant zero suspended or over cap | not applicable in practice; page shows "Booking unavailable" | audit | none | owner | resume |
| Bad input, DST | as 2-02 | | | | |

## 12. Security and privacy
Prospect PII (name, phone, email, business, free text). Retention: with the prospect record and the agency retention policy; submissions 90 days. Free-text answers are treated as untrusted text (rendered escaped; never fed to an AI prompt without sanitization in a later phase). The close-call link is a capability: random, hashed, expiring.

## 13. Compliance
TCPA and the DNC rules (stored consent, internal DNC, quiet hours) apply to anything sent. State recording and call-handling rules are unchanged (calls are human). Counsel items under KI-002: consent wording on the page and whether a booking tick covers reminder texts. No claim on the page may state results Kynetic does not have.

## 14. Observability
Feeds 2-09: calls to audit booked, booked-to-held, no-show rate for audit calls, and the Today tile "calls to audit booked" (DN-17). Alert: booking page 5xx; zero audit bookings for 21 days is informational on the Today screen.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-2-11-A1 | integration | `tests/integration/agency-booking.test.ts` | a booking on the Kynetic page creates one appointment in the agency tenant, attaches to an existing prospect by phone, or creates one lead |
| SPEC-2-11-A2 | integration | same | the deal moves to Audit pending once, a duplicate event does nothing |
| SPEC-2-11-A3 | integration | same | the close service cannot be booked without a valid close link |
| SPEC-2-11-A4 | integration | same | a prospect on the internal DNC list gets no reminder text or email |
| SPEC-2-11-A5 | integration | same | no message is sent unless the consent box was ticked |
| SPEC-2-11-A6 | integration | same | nothing the page does sends an unsolicited message to a prospect (outbound bypass grep plus gate test) |
| SPEC-2-11-A7 | e2e | `tests/e2e/agency-booking.spec.ts` | 390 px booking completes; copy contains no price and no result claims (string assertion against a banned-word list) |
| SPEC-2-11-A8 | integration | same | Google busy time blocks slots when the connection exists (fake provider) |
| SPEC-2-11-A9 | integration | `tests/integration/agency-metrics.test.ts` | "calls to audit booked" counts only audit-service appointments created through the page or by staff, by week |
| SPEC-2-11-I1..I3 | isolation | section 4 | |

## 16. Acceptance
1. A prospect can book an audit call on a Kynetic-hosted page and the call appears on Abdullah's calendar and on the deal (A1, A2).
2. Call 2 cannot be booked without a link a person sends (A3).
3. Nothing is sent to a prospect without consent, DNC clear and quiet hours (A4 to A6).
4. The page promises nothing and shows no price (A7).
5. The Today tile counts audit calls booked (A9).
6. Cal.com stays the tool until Abdullah turns this on (flag default off, process check).

## 17. Rollout and rollback
Order: build behind flag off; agency configuration rows created in staging; then, each a named yes by Abdullah: (1) DNS record and the 2-10 Caddy change for a Kynetic booking address (suggested name in OQ-16; until then the page runs at a path on the portal host), (2) flag on in production, (3) swap the link in the call script (`/mnt/project-files/edwin/call-script.md` is for AA and is not edited; the agency cold-calling script artifact is updated by Abdullah), (4) Google Calendar connect. Rollback: flag off and restore the Cal.com link in the script. No data lost except page settings.

## 18. Open questions
OQ-11 (partner round robin), OQ-16 (host name, default durations, state-rule reading), OQ-8 (reminder defaults), OQ-7 (consent wording). See `OPEN-QUESTIONS.md`.
