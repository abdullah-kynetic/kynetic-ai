# Trigger

## Inputs
`deal.stage_changed` with `toStageId` and `contactId`.

## Process
If the new stage's name is "Quoted" and the move did not come from the service API, enroll the contact in `quote_followup`.

## Outputs
One sequence run with its steps scheduled from enrollment.

## Human check
None per run. If a deal bounces in and out of "Quoted", check the Runs viewer for duplicate enrollments.
