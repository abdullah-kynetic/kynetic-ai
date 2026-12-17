---
id: S4
name: Quote follow-up
niche: remodelers
runs_in: portal
built: yes
recipe_key: quote_followup
module: quote_followup
trigger_events: [deal.stage_changed]
send_modules: [quote_followup]
agent: false
---
# S4 Quote follow-up

One job: a quote or bid that was sent gets polite follow-up until the customer answers or the deal is won or lost, so quotes stop going quiet. Read `../_shared/guardrails.md` and `../_shared/portal-contract.md` first.

## Trigger
`deal.stage_changed` into a stage named "Quoted". Subscriber `automation-quote-followup` enrolls the contact in the `quote_followup` sequence (`crm/src/server/automations/worker.ts`). A stage move made through the service API never enrolls. `quote.sent` is in `HOOK_EVENTS` but nothing emits it yet; S4 does not depend on it.

## Perception inputs
The deal and its stage, the contact and consent rows, the tenant's sequence steps and timing, replies and bookings from the contact.

## Reasoning step
None, linear. Drafting the quote itself is S6 and is not part of this recipe.

## Actions and tool allow-list
Sequence texts through `sendSms` and the gate, module `quote_followup`. Default timing to confirm with the owner: day 1, 3, 7 and 14 after the quote (`REMODELERS-NICHE-SPEC.md` section 7). Nothing else: no price changes, no discounts, no calls.

## Feedback and error handling
A reply (`message.received`), a booking (`appointment.booked`) or the deal being won or lost stops every waiting step. A denied send writes a "blocked: reason" activity and the sequence moves on by its own clock, not by retries. Steps are measured from enrollment, so a late step never bunches up with the next one.

## Human checkpoint
The owner approves the quote before it is sent (Phase 3, SPEC-3-04) and approves the follow-up wording at setup. Per `NICHE-SYSTEMS-SPEC.md`, the first follow-up runs on its own; later steps are the owner's choice to keep.

## Consent basis
The customer asked for the quote. Follow-up texts go only to contacts with stored SMS consent; the gate refuses the rest.

## Evaluation set
`cases.md` S4-C1 to S4-C7. Portal side: flow rows F1, F2, F3 and G3.

## KPIs
Quotes followed up, replies after a follow-up, quotes won after a follow-up, average days from quote to answer.

## What we may tell a client
"Every quote you mark as sent gets a follow-up text on day 1, 3, 7 and 14 until the customer answers or you close the deal." Only after the go-live yes, and only with the timing the owner chose.

## Remodeler notes
Residential uses the "Quoted" stage. Commercial uses "Bid submitted", which does not enroll today (open question 2 in `../CONTEXT.md`); until that is fixed, commercial bid follow-up is manual. Bid follow-up to a general contractor is usually by email; this recipe sends texts only.

## Stages
`01_setup/` then `02_trigger/`, `03_gate/`, `04_act/`, `05_record/`. Test cases: `cases.md`.
