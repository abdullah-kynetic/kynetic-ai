# Setup for one client

## Inputs
- Client intake: business number, hours, when the owner calls people back.
- Reference: `../../_shared/guardrails.md`.

## Process
1. Turn on module `missed_call_textback` (it also comes free with `after_hours`).
2. Confirm calls to the business number reach the portal, so `call.completed` fires with the right outcome.
3. Write the text with the owner: who they are, when they will call back, "Reply STOP to opt out". No link.
4. Leave delay and window at the defaults unless the owner asks.

## Outputs
Module on and text saved. Nothing sent.

## Human check
The owner approves the wording. A2P approval is recorded before any real send. Abdullah gives the per-client go-live yes.
