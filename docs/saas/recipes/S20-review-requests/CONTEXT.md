---
id: S20
name: Reviews with no star filtering
niche: remodelers
runs_in: portal
built: yes
recipe_key: none
module: opm
trigger_events: [appointment.updated]
send_modules: [opm]
agent: false
---
# S20 Review requests with no star filtering

One job: every customer whose job or visit is completed gets one request with the client's Google review link, with no filtering by how happy they are. Read `../_shared/guardrails.md` and `../_shared/portal-contract.md` first.

## Trigger
`appointment.updated` with status `completed` (SPEC-2-06). Subscriber `review-auto-request` queues one request (`crm/src/server/reviews/auto.ts`, SPEC-2-07). It also listens for `appointment.completed`, which nothing emits today. A job-completion trigger waits for the jobs module. Staff can also request a review by hand.

## Perception inputs
The completed appointment, the contact and consent rows, the review link (`opm` config `review_url`), the tenant's review settings (auto on or off, delay default 1440 minutes, one request per contact per 90 days, channel preference, template), earlier requests to this contact.

## Reasoning step
None, linear.

## Actions and tool allow-list
One request by text or email through the gate, module `opm`, carrying the client's own review link. Nothing else: no rating question, no survey first, no reminder nag, no discount or gift for a review.

## Feedback and error handling
One request per contact per window, and the same completion never queues twice. A missing review link stops the request with the reason `no_link`. A denied send writes a "blocked: reason" activity. With `REVIEW_REQUESTS_ENABLED=false` nothing is sent.

## Human checkpoint
The owner approves the wording and the review link at setup. No per-run approval, and no human picks which customers get asked: every customer does.

## Consent basis
The customer's own contact details from their job or visit, with stored consent for texts. The gate refuses texts to contacts without it; email follows the transactional and unsubscribe rules.

## Evaluation set
`cases.md` S20-C1 to S20-C6. Portal side: flow rows E1, E3 and E4 and the SPEC-2-07 tests.

## KPIs
Requests sent, link clicks, new reviews on the Google profile per month (read only, SPEC-2-08), average rating over time as reported by Google.

## What we may tell a client
"Every finished job gets one review request with your Google link." Never promise a number of reviews or a rating, and never offer to send requests only to happy customers.

## Remodeler notes
Residential asks after the final walkthrough or the visit marked complete. Commercial uses it lightly: one request to the decision maker after closeout. Long jobs have many visits; mark only the final one complete, or the request goes out mid-job.

## Stages
`01_setup/` then `02_trigger/`, `03_gate/`, `04_act/`, `05_record/`. Test cases: `cases.md`.
