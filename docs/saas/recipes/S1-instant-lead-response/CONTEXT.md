---
id: S1
name: Instant lead response
niche: remodelers
runs_in: portal
built: yes
recipe_key: speed_to_lead
module: alex_core
trigger_events: [lead.created]
send_modules: [alex_core]
agent: false
---
# S1 Instant lead response

One job: a new inbound lead gets a text and a call back within about a minute, so the remodeler is the first to answer. Read `../_shared/guardrails.md` and `../_shared/portal-contract.md` first.

## Trigger
`lead.created` from a web form, a booking page, the signed lead webhook or a manual add. Two portal subscribers act on it: `automation-speed-to-lead` enrolls the contact in the `speed_to_lead` text sequence, and the outbound call subscriber queues call attempt 1 (`crm/src/server/automations/worker.ts`, `crm/src/server/calls/outbound.ts`).

## Perception inputs
The contact (name, phone, timezone, consent rows), the deal if one was created, the tenant's business hours and timezone, the Alex call windows and retry cadence (`alex_configs`), the recording disclosure text, earlier calls to this contact.

## Reasoning step
None, linear. The voice conversation itself runs in the voice adapter; this recipe only decides whether and when to start it.

## Actions and tool allow-list
- Text: the `speed_to_lead` sequence step, sent by `sendSms` through the gate, module `alex_core`.
- Call: one call per attempt through the voice path, after `checkOutbound` with channel `phone_call`, module `alex_core`, purpose `speed_to_lead`.
- Nothing else. n8n has no part in S1 and cannot place calls (SPEC-4-S1-01 non-goal).

## Feedback and error handling
A blocked attempt writes a "blocked: reason" activity. Quiet hours and the global pause defer the attempt; any other deny ends the sequence. No recording disclosure stops the call with `no_disclosure`. A call row is written before dialing, so a crash cannot dial twice. A reply, a booking, or the deal being won or lost stops the text sequence.

## Human checkpoint
The owner approves the text wording and the recording disclosure at setup. No per-run approval: the gate (consent, DNC, quiet hours, caps, kill switches) decides each send.

## Consent basis
The lead's own inquiry with the consent the form or webhook stored. A contact with no stored consent is refused by the gate. Old lists are never loaded as leads to start S1; loading leads needs Abdullah's yes.

## Evaluation set
`cases.md` S1-C1 to S1-C6. Portal side is covered by the flow rows A1, A2, A3 and A5 and the outbound call tests.

## KPIs
Median seconds from lead to first call start (`avg_speed_to_lead_s` in `metrics.daily`), share of leads reached, share of leads booked for a site visit, blocked attempts by reason.

## What we may tell a client
"New web leads get a text and a call back within about a minute, inside your calling hours, when they have agreed to be contacted." Do not promise more bookings or a set number of jobs. Until a per-client go-live is approved, say it is set up and not yet switched on.

## Remodeler notes
Residential is the main use: the first responder often wins. Commercial inquiries get the same response; bid invitations from general contractors usually arrive by email and are not leads for S1. Remodelers are on job sites, so set call windows to office hours they can cover.

## Stages
`01_setup/` then `02_trigger/`, `03_gate/`, `04_act/`, `05_record/`. Test cases: `cases.md`.
