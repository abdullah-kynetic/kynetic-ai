# SPEC-2-07: Review requests

```
Module: Review requests             Spec id: SPEC-2-07
Phase: 2                            Status: draft
PRD ids: reviews                    Known issues touched: KI-030
Depends on: Phase 1 messaging, SPEC-2-06 (completed status)   Amends: INFORMATION-FLOW-MAP E1, E2, E3
Approved by / date: (not approved)
```

## 1. Purpose and non-goals
When a job or an appointment is completed, the customer gets one request with the client's Google review link. **Every customer gets the request. There is no star filtering, no pre-survey, no "how was it" gate, and no routing of unhappy customers away from the public link** (decision 2026-11-24, flow row E3). The only reasons a request is not sent are consent, opt-out, DNC, quiet hours, the one-per-window rule, the kill switches, and a missing link.

Non-goals: no rating collection in the portal, no follow-up nag sequence in v1, no incentives or discounts for reviews (platform rules), no review "gating" of any kind, no replying to reviews (2-08 reads only), no multi-link A/B tests.

## 2. Information flow
Rows **E1** (request queued after completion), **E2** (goes out through the gate), **E3** (rule). Today (read from `reviews/index.ts` and `reviews/send.ts`): requests are only queued by hand through `requestReview`, the send worker exists behind `REVIEW_REQUESTS_ENABLED`, and the link is `review_url` in the `opm` module config. Nothing queues a request automatically. This spec adds the automatic trigger.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Completion event arrives | subscriber `review-auto-request` | `review_requests` | none | module `reviews`, tenant setting `auto_request_enabled` | `review.requested` |
| Delay then send | queue `review.send` (existing) | `review_requests`, `messages` | SMS or email | gate, `REVIEW_REQUESTS_ENABLED`, `OUTBOUND_ENABLED` | `review.sent` |
| Link click tracking (optional) | redirect route | `review_requests` | none | rate limit | none |

Trigger events: `appointment.updated` with `status=completed` (2-06) always; `job.completed` when the jobs module exists (Phase 3 or the shop module; OQ-14 asks which event name and table). One request per contact per window, even if both fire.

## 3. Data model
Migration 1144 `review_requests_auto`.
**review_requests** (existing: id, tenant_id, contact_id, channel, status in queued/sent/completed/cancelled, requested_at, completed_at, created_by) gains: `source text not null default 'manual' check in ('manual','appointment','job','api')`, `source_ref uuid null` (appointment or job id), `send_after timestamptz null`, `sent_at timestamptz null`, `clicked_at timestamptz null`, `cancel_reason text null`, `link_token_hash text null`. Unique partial index on `(tenant_id, contact_id)` where `status in ('queued','sent') and requested_at > ...` cannot reference now(), so the window rule is enforced by a **window guard function** inside the insert transaction (advisory lock on contact id, then check) plus a unique index `(tenant_id, source, source_ref)` so the same completion never queues twice.
**review_settings** `tenant_id pk`, `auto_request_enabled bool default false`, `delay_minutes int default 1440 check between 0 and 20160`, `window_days int default 90 check between 7 and 730`, `channel_preference text default 'sms_then_email'`, `message_template text null (max 400, variables {first_name} {business} {link})`, `updated_at`. Defaults are OQ-10.
The review link itself stays in `opm.config.review_url` until 2-08 moves it to `review_profile` (read order: `review_profile` then the legacy key).
Backfill: existing rows get `source='manual'`. Rollback: drop columns and table.

## 4. Tenant isolation and RLS
Standard tenant policy; `review_settings` write for owner, admin, manager. Click redirect route reads by token hash through a definer function returning only the target URL. Tests SPEC-2-07-I1 (settings), I2 (requests for tenant A invisible to B), I3 (redirect token of A never resolves on B's host).

## 5. API surface
| Surface | Method and path | Auth | Notes |
|---|---|---|---|
| Manual request | existing server action `requestReview` | staff | unchanged; now also subject to the window rule (returns 409 `already_requested` with the earlier date) |
| Service API | `POST /api/review-requests` | `reviews:write` (new scope in `service-auth/scopes.ts`) | input `{contactId, channel?}`; same rules |
| List | `GET /api/review-requests` | `reviews:read` (new) | filters status, date |
| Redirect | `GET /r/[token]` | public | 302 to the review link, records `clicked_at` once; unknown token 404; no PII in URL |
| Settings | server action | owner, admin, manager | zod |
MCP: `request_review`, `list_review_requests` (names tentative; `get_review_summary` exists). Rate limit 60 per minute per token. Idempotency: `(tenant, source, source_ref)` unique; manual and API calls accept an `Idempotency-Key`.

## 6. Events and jobs
Emits `review.requested`, `review.sent`, `review.cancelled` (ids and reason only, in the transaction). Subscriber `review-auto-request` [key `review:<source>:<ref>`]: on completion, checks setting, contact still exists and not merged, window rule, link present (else request is created `queued` with `cancel_reason` empty and a staff notice "Add your review link", it is held, not dropped), then enqueues `review.send` with `startAfter = completion + delay` (pg-boss `startAfter`, singleton key request id). Duplicate event: unique index makes the second insert a no-op. Retry policy of `review.send`: existing worker, 5 attempts backoff; held states (quiet hours, kill switch) return `held` and the sweep (`sweepQueuedReviewRequests`) retries; request older than 30 days still queued is cancelled with `cancel_reason='expired'`. Exhausted failures create a staff notification.

## 7. Outbound and consent
Every send passes `outbound/gate.ts` with purpose `review_request` (existing). Gate checks: stored consent for the channel, DNC, opt-out, quiet hours 8am to 9pm local plus state rules, tenant kill switches, spend cap. Consent basis: a review request is a **marketing-adjacent** message, so it uses the contact's general consent for that channel; the 2-02 booking-page text checkbox covers the appointment only and does not authorize review texts (OQ-7). A contact with only appointment-scoped consent gets email if email consent exists, else the request is cancelled `no_consent`. Opt-out respected permanently (existing PERMANENT set).

## 8. Flags and kill switches
`REVIEW_REQUESTS_ENABLED` (existing env, default false), module `reviews`, `review_settings.auto_request_enabled` (default false per tenant), `OUTBOUND_ENABLED`. The owner or Kynetic staff turns on per tenant after a named yes; stub mode records messages only. Kill switch tests SPEC-2-07-A7.

## 9. Provider contract
Uses existing `SmsProvider` and `EmailProvider`. Marketing-category email sends from the marketing sending address (DN-05) with the unsubscribe footer. Timeouts and error mapping as 2-03.

## 10. UI states
Screens: Reviews page (existing, `reviews/index.ts` data), settings card "Ask customers for a review", request detail on the contact timeline.

| State | Copy |
|---|---|
| Loading | skeleton |
| Empty | "No review requests yet. When a job is finished, we ask the customer automatically if you turn this on." |
| Error | "Could not load review requests." |
| Partial | list loaded, counts failed: counts omitted |
| Success | "Request queued for {first name}. It goes out {when}." |
| Held | "Waiting for quiet hours to end." / "Add your review link to send." / "Texts are off for this account." |
| Cancelled | reason in plain words (no consent, opted out, expired, already asked on {date}) |
| No permission | settings read only |
| Module or flag off | "Review requests are not turned on for this account." |
| Phone width | cards instead of table |

The settings card says plainly: "Every customer is asked, whatever they thought of the job." No toggle for filtering exists, and tests prove none can be added by data (no rating field is read anywhere in send paths).

## 11. Failure modes
| What fails | User sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Provider down | held then failed after retries, notification | `review.failed` | backoff | notification | resend by hand |
| Duplicate completion event | nothing | `review.dup` | none | none | none |
| Worker crash mid-job | none | job log | singleton key and sweep | monitor if queued older than 2 days | none |
| Customer already asked in window | request skipped, note on timeline | `review.window` | none | none | staff may override manually with a reason (audited) |
| Over spend cap or suspended | held | gate | next window | owner | raise cap, resume |
| Missing or non-https link | held, staff notice | `review.no_link` | after link set | notification | add link |
| Clock edge (send_after at DST) | correct instant | none | n/a | none | n/a |

## 12. Security and privacy
Data: contact reference and message log. Redirect tokens: 128-bit random, stored hashed, link carries no PII. Retention follows messages. Deletion with contact. Never log message bodies with names. Click tracking is first-party only (no third-party pixel).

## 13. Compliance
TCPA and CAN-SPAM apply (marketing category: unsubscribe, sender identity). Google's review policies prohibit "review gating" and incentives; this module enforces no gating by design and has no incentive field. FTC rule on reviews (consumer review and testimonial rule) bars suppressing or conditioning; counsel to confirm (KI-002). State rules for texts as in Phase 1.

## 14. Observability
Metrics: requests queued, sent, held, cancelled by reason, click rate. Alert: queued older than 2 days; send failure rate above 10% per hour. Screen: Reviews page and Integrations health.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-2-07-A1 | flow | `tests/integration/review-auto.test.ts` | every completed appointment queues exactly one request regardless of prior ratings, notes or complaints |
| SPEC-2-07-A2 | flow | same | opted-out contact gets none, request cancelled with reason |
| SPEC-2-07-A3 | integration | same | second completion within the window queues nothing; after the window it queues |
| SPEC-2-07-A4 | integration | same | duplicate event queues once |
| SPEC-2-07-A5 | integration | same | no code path reads a rating, sentiment or review score to decide sending (static test greps send path and the subscriber for rating fields) |
| SPEC-2-07-A6 | integration | same | missing link holds the request and creates a staff notice |
| SPEC-2-07-A7 | integration | same | each flag off sends nothing and calls no adapter |
| SPEC-2-07-A8 | integration | same | quiet hours hold; next window sends |
| SPEC-2-07-A9 | integration | same | appointment-only consent cannot authorize a review text |
| SPEC-2-07-A10 | integration | `tests/integration/review-redirect.test.ts` | redirect records one click, unknown token 404 |
| SPEC-2-07-A11 | integration | `tests/integration/outbound-bypass.test.ts` | no send in this module bypasses the gate |
| SPEC-2-07-I1..I3 | isolation | section 4 | |

## 16. Acceptance
1. Every completed job or appointment gets one request regardless of how the customer rated them earlier (A1, A5).
2. An opted-out contact gets none (A2).
3. A contact is asked at most once per window (A3, A4).
4. Nothing sends without consent, the gate, and all flags (A7 to A9, A11).
5. A missing link never loses the request (A6).

## 17. Rollout and rollback
Migration 1144, code, flags off. Stage with stubs. First real send is a named yes per tenant plus counsel (KI-002) and the Phase 1 sending registration. AA Auto Body is not touched by this work. Rollback: `auto_request_enabled` off, code revert, migration down; queued requests remain as manual rows.

## 18. Open questions
OQ-7 (consent scope), OQ-10 (delay and window defaults), OQ-14 (job completion event). See `OPEN-QUESTIONS.md`.
