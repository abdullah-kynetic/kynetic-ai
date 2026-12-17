# Gate

## Inputs
The contact's consent rows, DNC, quiet hours, tenant pauses and caps.

## Process
Each step calls the send path, which runs `checkOutbound` with module `quote_followup` at send time.

## Outputs
Allowed, or denied with a reason on the contact.

## Human check
None per run.
