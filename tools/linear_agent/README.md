# Linear agent runner (Kynetic OS)
Polls Linear team KOS every 60s. Card in Next + label `agent-ready` -> Doing -> OpenCode on a free model -> eval check
(`EVALS.md`) -> result as a comment -> Waiting + label `waiting-on-abdullah`. Move a card back to Next with a new comment to rerun it.
- Free models only, in order: muse-ember-1.1, hy4-flash, nemotron-3.5-super-vl (spares in `runner.py`). No work cap.
- Every attempt is logged to `runs.jsonl` (model, card, outcome, seconds, `free_limit_hit`). Use it to decide on extra models or paid credits.
- Linear access: reuses the Composio key OpenCode already has (`~/.config/opencode/opencode.json`) or env `COMPOSIO_API_KEY`. Never printed.
- Push: set NTFY_TOPIC (unguessable name) in the service env file to get a phone alert when a card lands in Waiting (ntfy app). Optional NTFY_SERVER.
- Dry run by default. `python3 runner.py --once` then `--once --apply` then `--loop --apply`.
- Not a live-system change by itself, but starting the loop is: needs Abdullah's yes.
