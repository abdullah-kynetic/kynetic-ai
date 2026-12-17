# Trigger

## Inputs
A hook delivery for `deal.stage_changed` or `approval.decided`, with its `x-kynetic-*` headers.

## Process
1. Check `x-kynetic-signature` over `timestamp.body` and reject a timestamp older than 300 seconds.
2. Use `x-kynetic-run-id` and `x-kynetic-correlation-id` for this run; if there is no run id, open one with `POST /api/service/runs`.
3. Drop the event if the new stage is not one the client chose.

## Outputs
A verified event tied to one portal run, or a recorded rejection.

## Human check
None per run. Repeated rejections mean a secret mismatch: tell Abdullah, do not change the check.
