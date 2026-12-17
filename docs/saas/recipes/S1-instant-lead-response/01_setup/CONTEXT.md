# Setup for one client

## Inputs
- Client intake: business hours, timezone, who answers the phone, lead sources.
- Reference: `../../_shared/guardrails.md`.

## Process
1. Turn on module `alex_core` for the tenant (portal admin). It stays inert while `OUTBOUND_ENABLED=false`.
2. Set the Alex call windows and retry cadence to hours the office can cover.
3. Enter the recording disclosure. Without it no call starts.
4. Write the speed-to-lead text with the owner: plain words, merge fields only, no link, "Reply STOP to opt out".
5. Confirm every lead source stores consent (hosted form or signed webhook).

## Outputs
Module on, call windows, disclosure and text saved in the portal. Nothing sent.

## Human check
The owner reads the text and the disclosure and says yes. Abdullah gives the per-client go-live yes before any real send.
