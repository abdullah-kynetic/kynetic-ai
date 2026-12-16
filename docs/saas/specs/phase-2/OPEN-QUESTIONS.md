# Phase 2 open questions (thread S2)

Written 2026-12-16. Each is something a spec needed that is not decided in `DECISIONS-NEEDED.md`, or a fact only a live check can answer. None of these has been decided by this thread; each spec states the default it assumes. "Blocks" says whether it blocks approving the spec, building it, or only going live.

| Id | Question | Used in | Assumed default | Who answers | Blocks |
|---|---|---|---|---|---|
| OQ-1 | May the migration enable `btree_gist`? It needs a role that can create extensions; which role runs migrations on the VPS and on the Oracle staging box? | 2-01 | Yes; check on staging first | Abdullah (live check), build thread reads the migration role | build of 2-01 |
| OQ-2 | Do overlapping non-cancelled appointments exist in the live database today? The constraint cannot be added while they do. | 2-01 | Unknown; a read-only query on a staging copy answers it | read-only query, needs no yes on a copy | go-live of 2-01 |
| OQ-3 | Google OAuth app: who creates it, which scopes are the narrowest that work (`calendar.events` plus free/busy), and is app verification needed for our user count? | 2-05 | Create under the Kynetic Google Cloud project; testing mode until verified | Abdullah (secrets and account), counsel for Privacy page wording | go-live of 2-05 |
| OQ-4 | Will Google grant Business Profile API access to Kynetic, and for clients' profiles? Access requires an approval request. | 2-08 | Part A (link only) ships; Part B waits | Abdullah (apply for access) | Part B only |
| OQ-5 | Is there one shared function for new-contact intake used by the lead webhook, or does each route do its own? Spec 2-02 and 2-11 must reuse it. Also confirm the `contacts.source` values for 2-09. | 2-02, 2-09, 2-11 | Build thread extracts one as its first commit | build thread reads code | build of 2-02 |
| OQ-6 | Use Cloudflare Turnstile on the public form in addition to honeypot and rate limits? | 2-02 | Off in v1 (honeypot and limits only); adapter designed | Abdullah | none |
| OQ-7 | Consent wording on the booking page, and whether a booking-page tick covers reminder texts and no-show rebook texts but **not** review texts. | 2-02, 2-03, 2-06, 2-07, 2-11 | Tick covers appointment reminders only; review texts need general consent | counsel (KI-002, planned after Phase 1 design) | any real send |
| OQ-8 | Reminder defaults: offsets (proposed 24 h and 2 h), change cutoff (proposed none), immediate confirmation outside quiet hours (proposed: email now, no text until the window opens), auto-close behavior (proposed completed only). | 2-03, 2-06, 2-11 | As proposed | Abdullah | none (defaults editable per tenant) |
| OQ-9 | After 2-05, keep the Cal.com adapter code or delete it? DN-01 option C keeps it behind the flag. | 2-05 | Keep, behind `CALCOM_SYNC_ENABLED`, covered by tests | Abdullah with DN-01 | none |
| OQ-10 | Review request defaults: delay after completion (proposed 24 h) and window (proposed 90 days per contact). | 2-07 | As proposed | Abdullah | none |
| OQ-11 | Round-robin or "next available partner" for Kynetic's own calls. | 2-01, 2-11 | Not in v1; one resource per partner, chosen on the page | Abdullah | none |
| OQ-12 | Retention for public booking submissions (spam and idempotency records). | 2-02 | 90 days | Abdullah or counsel | none |
| OQ-13 | Where do per-user calendar preferences live (existing user settings JSON or a new table)? | 2-04 | Build thread checks; add a table only if none exists | build thread | none |
| OQ-14 | What is the job completion event and table for the review trigger? (Shop jobs exist for AA; remodeler jobs arrive in Phase 3.) | 2-07 | Appointment completion only in Phase 2; job trigger added when the jobs module defines its event | Phase 3 spec thread | job trigger only |
| OQ-15 | Caddy version on the VPS, current Caddyfile structure, and whether apex plus `www` variants of a client domain are supported. Caddy's `ask` behavior must be checked against that version. | 2-10 | Subdomain such as `book.theirshop.com` recommended; apex deferred to Phase 7 | read-only check of the VPS, then Abdullah for the Caddy change | Caddy change (a named yes) |
| OQ-16 | Kynetic's booking address (suggest a subdomain such as `book.kyneticai.com`), default call durations, and confirmation that a Florida or Oklahoma owner reaching the page on their own gets on-screen confirmation but no automated message. | 2-11 | Portal path until the DNS yes; durations 30 minutes audit (close set by Abdullah) | Abdullah | going live |
| OQ-17 | DN-01 (own scheduler or Cal.com) has no recorded answer. Specs assume recommendation A. | all | A | Abdullah | approval of 2-02 and 2-05 |

## Things this thread did not verify

- Names marked `[verify]` in specs: the agency lead function, `contacts.source`, the `reports:read` scope, the secrets module API, the user-settings JSON. They are read in code by the build threads before the first commit.
- Live behavior of anything on the VPS (Caddy, database contents). Nothing live was touched.
- Provider behavior (Google, Resend, Twilio): none was called.
