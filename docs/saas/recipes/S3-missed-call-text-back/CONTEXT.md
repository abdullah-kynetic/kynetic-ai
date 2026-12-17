---
id: S3
name: Missed-call text-back
niche: remodelers
runs_in: portal
built: yes
recipe_key: missed_call_textback
module: missed_call_textback
trigger_events: [call.completed]
send_modules: [missed_call_textback]
agent: false
---
# S3 Missed-call text-back

One job: a caller who does not reach the office gets one text back a minute later, so the job is not lost while the owner is on a site. Read `../_shared/guardrails.md` and `../_shared/portal-contract.md` first.

## Trigger
`call.completed` for an inbound call with outcome `no_answer` or `voicemail`. Subscriber `missed-call-textback-v2` records one decision per call and schedules the delayed `messaging.missed_call` job (`crm/src/server/automations/missed-call-textback.ts`, `crm/src/server/missed-call/service.ts`). `call.missed` is in `HOOK_EVENTS` but nothing emits it yet; S3 does not use it.

## Perception inputs
The call (direction, outcome, caller number), the contact if one matches, the tenant's text-back settings (delay, default 60 seconds; window, default 240 minutes), earlier text-backs to this caller.

## Reasoning step
None, linear.

## Actions and tool allow-list
One text through `sendSms` and the gate, module `missed_call_textback`. Nothing else: no call back, no second text inside the window.

## Feedback and error handling
One text per caller per window. The gate runs at send time, not at decision time, so a STOP that arrives during the delay still blocks it. A denied send writes a "blocked: reason" activity. A provider failure marks the message failed and is visible on the contact.

## Human checkpoint
The owner approves the text wording at setup. No per-run approval.

## Consent basis
The caller phoned the business. The text answers that call and says how to stop. The gate still applies DNC, opt-out and quiet hours. A text-back is never sent to a number that did not call.

## Evaluation set
`cases.md` S3-C1 to S3-C6. Portal side: flow row C6 and the missed-call service tests.

## KPIs
Missed calls per week, texts sent, replies within an hour, missed callers who later booked.

## What we may tell a client
"When you miss a call, the caller gets one text from your business number a minute later." Only after the client's number is approved for texting (A2P) and the go-live yes.

## Remodeler notes
Same for residential and commercial. Owners miss most calls while on a job; the text should say when they will call back, using their real hours.

## Stages
`01_setup/` then `02_trigger/`, `03_gate/`, `04_act/`, `05_record/`. Test cases: `cases.md`.
