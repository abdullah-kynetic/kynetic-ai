# Trigger

## Inputs
`appointment.updated` with status `completed`.

## Process
Queue one request for the contact unless one was requested inside the window or this completion already queued one.

## Outputs
A `review_requests` row with `send_after` set from the delay.

## Human check
None per run.
