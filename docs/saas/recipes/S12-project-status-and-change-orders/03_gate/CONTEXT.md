# Gate

## Inputs
The recipe settings read, the contact id, the template for the stage.

## Process
1. Read settings; stop if `enabled` is false or the read fails.
2. Call `POST /api/service/messages/send` with `dryRun: true`. The portal gate answers allowed or denied with a reason and `ruleVersion`.
3. Stop on denied. Record the reason.

## Outputs
An allowed dry-run decision, or a stopped run with the reason.

## Human check
None per run. n8n never decides consent, quiet hours or pauses itself.
