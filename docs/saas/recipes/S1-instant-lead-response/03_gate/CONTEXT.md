# Gate

## Inputs
The contact, its consent rows, the tenant's pauses and caps, quiet hours for the contact's state.

## Process
`checkOutbound` runs before every text and every call: kill switch, portal pause, tenant kill, suspended tenant, module off, Alex paused, A2P not approved, caps, then consent, DNC and quiet hours. Quiet hours and the global pause defer; any other deny stops.

## Outputs
Allowed, or denied with a reason code written as a "blocked: reason" activity.

## Human check
Review blocked reasons weekly in the first month. A pattern of `no_consent` means a lead source is not storing consent: fix the source, never the gate.
