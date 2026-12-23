# SPEC-RR-01: Referral requests (checklist step S4-A4)

```
Module: referral_requests              Spec id: SPEC-RR-01
Phase: 1 system (catalog row referral_requests, draft price)   Status: draft, built to Abdullah's Dec 23 build yes
Migrations: 1590 (range 1590-1599)     Flag: REFERRAL_REQUESTS_ENABLED (default false) + module key referral_requests (default off)
Depends on: S2-01 catalog row, the referrals module (client_referrals), the outbound gate   Sends: stub providers only
```

## 1. Purpose and non-goals

A client asks a small, chosen group of happy past customers whether they know someone who needs the same kind of work. The reply is logged in the existing referrals module. Every message goes through the outbound gate. Nothing is sent while the flag is off.

Non-goals: no automatic trigger from a job or review; no reading of ratings, survey scores or sentiment to decide who is "happy" (a person decides, and the portal never infers it); no incentive, discount or reward in the message (rewards stay in the referrals module and are owner-only); no follow-up nag sequence; no AI-written message; no star filtering of reviews (unrelated, review requests ask everyone).

## 2. Rules

1. **Audience is chosen by a person.** A staff user marks a contact "happy client" (`referral_audience`, with a short note). Only marked contacts can be asked. Removing the mark cancels any queued request for that contact.
2. **Past client.** The contact has a won deal, or a completed appointment, at least `min_days_since_job` (default 14) days ago. Otherwise `not_past_client`.
3. **Documented consent.** The newest consent row for the channel is a grant (not opt-out, not DNC), not revoked, and has stored wording (`captured_text` not empty). Otherwise `no_documented_consent`. This is checked when queuing and again by the gate at send time (opt-out, DNC, quiet hours, kill switches, caps).
4. **One ask per window.** At most one request per contact per `window_days` (default 180, range 30 to 730) counting queued, sent and completed. Otherwise `window`.
5. **Channel.** First allowed channel in the tenant preference order (`sms_then_email`, `email_then_sms`, `sms`, `email`). None allowed gives `no_documented_consent`.
6. **Human in the loop.** Queueing is one explicit action by a staff user or service key for named contacts, at most 25 per action. There is no bulk "everyone" and no automatic queueing.
7. **Message** is the tenant template (max 400 chars, variables `{first_name}` `{business}`) or the default. The default says thanks, asks if they know someone who needs help, says no pressure, and promises nothing in return. It never names a reward.
8. **Tracking.** A referral created in the referrals module can be linked to the request that prompted it (`client_referrals.request_id`); linking marks the request `completed` once.
9. **Flags.** `REFERRAL_REQUESTS_ENABLED` off: requests may be queued and listed but the send worker returns `flag_off` and nothing is enqueued. `OUTBOUND_ENABLED` and `PROVIDER_MODE=stub` keep their repo-wide meaning. Module `referral_requests` off: every surface returns the module-disabled response.

## 3. Data (migration 1590)

- Module key `referral_requests` added to `module_catalog` (check constraint widened, row inserted, default off).
- `referral_request_settings` (tenant_id pk): `min_days_since_job` 0..365, `window_days` 30..730, `channel_preference`, `message_template` null or <= 400 chars, `updated_at`.
- `referral_audience` (id, tenant_id, contact_id, marked_by, marked_at, note <= 200, removed_at); one live row per contact.
- `referral_requests` (id, tenant_id, contact_id, channel sms/email, status queued/sent/completed/cancelled, source manual/api, requested_at, send_after, sent_at, completed_at, cancel_reason, consent_id, created_by).
- `client_referrals.request_id` (nullable, same-tenant foreign key).
- Tenant RLS on all three new tables (`app_enable_tenant_rls`), `GRANT SELECT, DELETE` to `kynetic_rollup`, hidden data-viewer registry entries, listed in the isolation baseline.

## 4. Surfaces

Dashboard page `/dashboard/reputation/referral-requests` (module-gated): audience list, queue form, request list with reasons, settings card. Service API `GET` and `POST /api/service/referral-requests` (scope `referral_requests:write`, idempotency key on POST). MCP tools `list_referral_requests`, `request_referrals`. Every write writes an audit row and a contact activity.

## 5. UI states

Empty: "No referral requests yet. Mark a happy past customer, then ask." Module off: standard upgrade notice. Held: "Waiting for quiet hours to end." / "Texts are off for this account." Cancelled: the reason in plain words. Success: "Request queued for {first name}."

## 6. Acceptance (each is a test title)

- SPEC-RR-01-A1 audience: only a contact marked happy can be queued; unmarked gives `not_in_audience`; removing the mark cancels the queued request.
- SPEC-RR-01-A2 past client: a won deal or completed appointment older than the minimum qualifies; a recent job, an open deal or no job gives `not_past_client`.
- SPEC-RR-01-A3 documented consent: no consent row, consent without stored wording, a revoked grant, an opt-out and a DNC contact are each refused with their reason and write no request; a grant with wording queues.
- SPEC-RR-01-A4 window: a second request inside the window is refused with `window`; after the window it queues; cancelled requests do not count.
- SPEC-RR-01-A5 channel order: the preference order picks the first channel with documented consent and falls back to the other.
- SPEC-RR-01-A6 batch: more than 25 contacts is a validation error; duplicates in one batch queue once; one refused contact does not stop the others and each gets its own outcome.
- SPEC-RR-01-A7 flag off: with `REFERRAL_REQUESTS_ENABLED` false the send worker returns `flag_off`, nothing is enqueued and no message row exists.
- SPEC-RR-01-A8 gated send (stub): with the flag on, a queued request sends through the stub provider once as an outbound message with the template text, marks `sent`, and a replay sends nothing twice.
- SPEC-RR-01-A9 blocks: opt-out between queue and send cancels the request with the reason; quiet hours keep it queued and reschedule to the window opening; kill switch or `OUTBOUND_ENABLED` off keeps it queued.
- SPEC-RR-01-A10 message: the default and a custom template fill the variables, never exceed 400 characters of template, and the default contains no reward, discount or payment wording.
- SPEC-RR-01-A11 tracking: linking a referral to a request marks it completed once, refuses another tenant's request, and the referral list is unchanged otherwise.
- SPEC-RR-01-A12 module and roles: module off refuses every function; a read-only context cannot queue, mark or edit settings.
- SPEC-RR-01-A13 isolation: tenant B cannot read or change tenant A's audience, requests or settings; the data viewer lists the three tables as hidden.
- SPEC-RR-01-A14 service API: scope required, idempotency key required on POST, a repeat creates no second request, module off gives the module-disabled response.
- SPEC-RR-01-A15 no outbound path outside the gate: the send code calls only the shared SMS and email senders (a source test), and no code in the module reads a rating, sentiment or score.
- SPEC-RR-01-A16 flag registry: `REFERRAL_REQUESTS_ENABLED` is in the flag registry, default false, and the module is default off in the catalog.
