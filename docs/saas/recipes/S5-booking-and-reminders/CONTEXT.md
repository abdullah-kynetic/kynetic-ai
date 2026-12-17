---
id: S5
name: Booking and reminders
niche: remodelers
runs_in: portal
built: yes
recipe_key: none
module: crm
trigger_events: [appointment.booked, appointment.updated, appointment.cancelled]
send_modules: [crm]
agent: false
---
# S5 Booking and reminders

One job: a customer books a site visit or estimate from a link, gets a confirmation and reminders, and can move or cancel without calling, so fewer visits are missed. Read `../_shared/guardrails.md` and `../_shared/portal-contract.md` first.

## Trigger
A booking from the public booking page (SPEC-2-02) or by staff emits `appointment.booked`. The reminder planner subscribes to `appointment.booked`, `appointment.updated` and `appointment.cancelled` and plans, moves or cancels reminder rows (`crm/src/server/appointments/reminders.ts`, SPEC-2-03).

## Perception inputs
The appointment (service, start time, status), the contact and consent rows, availability (SPEC-2-01), the tenant's reminder settings (`booking_reminder_settings`: offsets, default 24 hours and 2 hours before; channel preference; templates).

## Reasoning step
None, linear.

## Actions and tool allow-list
Confirmation, reminder, rescheduled and cancelled messages by text or email through the gate, module `crm`. Each message carries a signed link to move or cancel. Nothing else: no calls, no marketing content.

## Feedback and error handling
The send handler re-reads the appointment first and skips a reminder when the visit was cancelled, moved, completed, or is more than 30 minutes past due. Provider failures retry with backoff, then mark the row failed and notify staff. With `BOOKING_REMINDERS_ENABLED=false` the rows are still planned and each is skipped with the reason `disabled` when due, so the schedule stays visible.

## Human checkpoint
The owner approves the services, hours, offsets and wording at setup. No per-run approval.

## Consent basis
The customer gave their contact details for this appointment and ticked the text box on the booking form. Email goes from the system address as a transactional message.

## Evaluation set
`cases.md` S5-C1 to S5-C7. Portal side: flow rows D1, D2, D4 and D5 and the SPEC-2-03 tests.

## KPIs
Visits booked, share booked from the link, no-show rate before and after, reschedules done by link.

## What we may tell a client
"Customers can book a site visit from your link, get a confirmation and reminders, and move or cancel from the text." Only after the go-live yes and the reminder flag is on for that client.

## Remodeler notes
Residential books a site visit or estimate. Commercial books a walkthrough, often with several people; book the decision maker as the contact. Give services enough length for travel between job sites. Note: the registry key `appointment_reminders` (module `alex_core`) is not the path these reminders use (open question 4 in `../CONTEXT.md`).

## Stages
`01_setup/` then `02_trigger/`, `03_gate/`, `04_act/`, `05_record/`. Test cases: `cases.md`.
