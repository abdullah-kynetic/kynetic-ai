# Gate

## Inputs
The contact's consent rows, DNC, quiet hours, tenant pauses and caps, `BOOKING_REMINDERS_ENABLED`.

## Process
Each due row calls the send path, which runs `checkOutbound` with module `crm`. A text outside allowed hours is held to the next window, or skipped with `quiet_hours_missed` when that window is too late; a stale reminder is skipped.

## Outputs
Allowed, held, skipped with a reason, or denied with a reason.

## Human check
None per run.
