# Setup for one client

## Inputs
- Client intake: the Google Business Profile, when a job counts as finished.
- Reference: `../../_shared/guardrails.md`.

## Process
1. Turn on module `opm` and save the client's own review link.
2. Turn on automatic requests in review settings; keep the delay and 90 day window unless the owner asks.
3. Write the request text with the owner: thank them, ask for an honest review, the link. No rating question, no incentive.
4. Agree which visit counts as the final one for a job.

## Outputs
Module on, link and settings saved. Nothing sent.

## Human check
The owner approves the wording and clicks the link to check it opens their own profile. Abdullah gives the go-live yes; Kynetic staff then turn on `REVIEW_REQUESTS_ENABLED` for that client.
