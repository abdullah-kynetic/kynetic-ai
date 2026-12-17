# Act

## Inputs
An allowed gate decision.

## Process
Send the sequence text. Write the call row, then start the call through the voice adapter (stub while `PROVIDER_MODE=stub`). Later attempts follow the retry cadence only while nobody has been reached.

## Outputs
A `messages` row, a `calls` row, activity rows on the contact.

## Human check
None per run. The live Alex agent is not changed by this recipe.
