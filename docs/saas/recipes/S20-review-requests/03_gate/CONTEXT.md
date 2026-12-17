# Gate

## Inputs
The contact's consent rows, DNC, quiet hours, tenant pauses and caps, `REVIEW_REQUESTS_ENABLED`.

## Process
The send worker calls the send path, which runs `checkOutbound` with module `opm`. The only reasons a request is not sent are consent, opt-out, DNC, quiet hours, the window rule, the switches and a missing link.

## Outputs
Allowed, or denied with a reason.

## Human check
None per run. Nobody removes a customer from the list because they might be unhappy.
