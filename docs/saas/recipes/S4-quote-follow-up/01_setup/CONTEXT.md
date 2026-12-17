# Setup for one client

## Inputs
- Client intake: how they send quotes today, how long customers take to decide.
- Reference: `../../_shared/guardrails.md`.

## Process
1. Turn on module `quote_followup` (or `followup_bundle`).
2. Make sure the residential pipeline has a stage named exactly "Quoted".
3. Write each step's text with the owner: short, no price, no pressure, no link, "Reply STOP to opt out" on the first one.
4. Set the timing the owner wants. Default day 1, 3, 7, 14.

## Outputs
Module on, stage present, steps saved. Nothing sent.

## Human check
The owner approves every step's wording and timing. Abdullah gives the per-client go-live yes.
