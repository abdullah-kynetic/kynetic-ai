# Trigger

## Inputs
`lead.created` with `contactId` and, when present, `dealId`.

## Process
The portal enrolls the contact in the `speed_to_lead` sequence and queues call attempt 1 with a singleton key, so a repeated event queues nothing extra.

## Outputs
One sequence run and one queued call job per lead.

## Human check
None per run. If a lead source starts sending duplicates, check the Runs viewer for repeated `lead.created` ids.
