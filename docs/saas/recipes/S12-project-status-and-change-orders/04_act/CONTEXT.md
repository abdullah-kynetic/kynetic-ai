# Act

## Inputs
An allowed dry-run decision.

## Process
1. Status update: send the same request without `dryRun`, with an `Idempotency-Key` made from the event id. Blocked in v1 until a send module exists.
2. Change order: never sent by n8n. The owner creates it in the portal as a quote linked to the original; if a notice to the customer is needed, ask for an owner approval with `POST /api/service/approvals` and act only on `approval.decided` with approved.

## Outputs
A sent, blocked or failed message per the portal's answer; approval requests.

## Human check
The owner decides every change-order approval in the portal.
