# Setup for one client

## Inputs
- Client intake: services offered (site visit, estimate, walkthrough), length, who goes, working hours, travel time.
- Reference: `../../_shared/guardrails.md`.

## Process
1. Create the services and staff hours in the portal; check availability shows real open slots.
2. Turn on the public booking page and check the consent box wording on it.
3. Set reminder offsets (default 24 hours and 2 hours before) and channel preference.
4. Write the confirmation, reminder, rescheduled and cancelled texts with the owner. No link other than the portal's own manage link.

## Outputs
Services, hours, booking page and reminder settings saved. Nothing sent.

## Human check
The owner books a test visit in stub mode and reads every message. Abdullah gives the go-live yes; Kynetic staff then turn on `BOOKING_REMINDERS_ENABLED` for that client.
