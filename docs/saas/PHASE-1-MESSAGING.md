# Phase 1: Messaging core

Goal: every client has their own sending number, registered with carriers in their own name, a real two-way text inbox, correct STOP handling, and the missed-call text-back system. Every niche system S1 to S5, S9, S21 and S22 sits on this. Estimate 4 to 6 weeks plus carrier lead time [proposal].

Entry: Phase 0 exit; DN-04 (Twilio structure) and DN-09 (counsel). All Twilio and carrier facts below are [K] until verified against current Twilio documentation, which is the first task of the phase.

## Specs to write (all needed before code)

| Spec id | Module | Summary |
|---|---|---|
| SPEC-1-01 | Twilio subaccount per tenant | Create a subaccount when a tenant goes Building; store its SID and token in `tenant_secrets` (worker role only); suspend and close on offboard |
| SPEC-1-02 | Number purchase and assignment | Search, buy, assign a local number to a tenant; release on offboard; status and cost recorded |
| SPEC-1-03 | A2P 10DLC registration per tenant | Customer profile, brand registration, campaign registration; status machine (not started, submitted, pending, approved, rejected, suspended); rejection reasons shown in the admin build checklist |
| SPEC-1-04 | Inbound SMS | Signed webhook ingest, match to contact by number within tenant, create conversation and message, unknown-sender handling |
| SPEC-1-05 | Delivery receipts | Status callbacks update message state (queued, sent, delivered, failed, undelivered) with provider error codes mapped |
| SPEC-1-06 | Opt-out handling | STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT set opt-out; START and UNSTOP lift it; HELP replies with required text; carrier-level block errors also set opt-out |
| SPEC-1-07 | Two-way inbox UI | Conversation list, thread view, compose, assign, unread, templates, attachments (MMS) policy |
| SPEC-1-08 | Missed-call text-back | Trigger on a missed or abandoned inbound call, send a configured text within the gate; one per caller per window |
| SPEC-1-09 | Quiet hours and state windows | Verify existing `can-contact.ts` state rules against current law with counsel; per-tenant timezone |
| SPEC-1-10 | Call recording and disclosure | Per-state consent, spoken disclosure text, retention; blocked until counsel answers |
| SPEC-1-11 | Messaging cost and caps | Per-message cost capture, monthly cap per tenant, alert at 80%, hard stop at cap |

## Data model sketch (to be finalized in the specs)

New: `tenant_sms_accounts` (subaccount sid, status), `tenant_numbers` (e164, capabilities, subaccount, status, purchased_at, released_at), `a2p_registrations` (tenant, brand id, campaign id, status, rejection reason, submitted_at), `message_attachments` if MMS is approved. Changed: `messages` gains provider message id (unique per provider), error code, segments, cost; `contacts` opt-out fields already exist in `consent/` and are reused. Migration numbers: next free after 1099, assigned when the spec is approved.

## Flows changed

Flow A5, C1 to C6, D5, E2 in `INFORMATION-FLOW-MAP.md`.

## Risks and rules

- Carrier rejection of a campaign is a normal outcome. The state machine must show the reason and the resubmission path, and the client portal must never claim "texting is live" before approval. The gate already requires an approved sending number [code].
- Consent: no marketing text without recorded consent; reactivation texts are gated by the contact-policy rules in `docs/SECURITY.md` 3.8.
- Never dial the AM-1 Roofing number; no Florida or Oklahoma owners in outbound (`CLAUDE.md`).
- One text per automation per contact per window to avoid loops; two-way loop detection with other automated senders.

## Acceptance (examples, finalized per spec)

| Id | Acceptance | Level |
|---|---|---|
| SPEC-1-06-A1 | An inbound "STOP" from a number sets opt-out for that tenant only and sends no marketing text afterward | integration |
| SPEC-1-06-A2 | "START" from the same number lifts the opt-out and is logged | integration |
| SPEC-1-04-A1 | A duplicate inbound webhook creates one message | flow |
| SPEC-1-04-A2 | An inbound from a number that matches contacts in two tenants lands only in the tenant that owns the receiving number | isolation |
| SPEC-1-03-A1 | A rejected campaign shows its reason and blocks sending from that tenant | integration |
| SPEC-1-08-A1 | A missed call produces one text within the configured delay, not two for a second call within the window | flow |
| SPEC-1-11-A1 | At the cap, the gate refuses with a spend-cap reason and an alert is raised | integration |

## Real-provider smoke (needs a named yes)

On a Twilio test subaccount: buy a number, send one text to Abdullah's phone, reply STOP, reply START, confirm receipts. Record outcomes in each spec.

## Exit gate

All specs built with tests; a smoke round trip done; campaign registration submitted for one test client; counsel answers on SPEC-1-09 and 1-10 recorded.

## Rollback

Flags: `OUTBOUND_ENABLED` stays false until exit. Per-tenant module off. Schema additions are additive; rollback statements go in each spec.
