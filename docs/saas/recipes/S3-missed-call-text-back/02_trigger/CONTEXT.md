# Trigger

## Inputs
`call.completed` with `direction`, `outcome` and `callId`.

## Process
Only inbound calls with outcome `no_answer` or `voicemail` go on. One decision row per call, then a delayed job.

## Outputs
A scheduled `messaging.missed_call` job, or no job when this caller already got a text inside the window.

## Human check
None per run.
