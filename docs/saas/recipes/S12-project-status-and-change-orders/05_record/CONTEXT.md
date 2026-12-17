# Record and review

## Inputs
Each run's steps: event check, settings version, gate decision, send result.

## Process
Report every run with `POST /api/service/runs/{runId}/report`: recipe, settings version, status and steps, with ids not message text. Each week, read updates sent, inbound status questions per job and change orders signed.

## Outputs
A run in the portal Runs viewer per event; the weekly note to the owner.

## Human check
Kynetic staff read failed and `no_report` runs weekly and the note before it goes out.
