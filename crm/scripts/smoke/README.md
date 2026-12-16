# Provider smoke harness (P0-10)

Four scripts: `twilio.ts`, `voice.ts` (ElevenLabs), `resend.ts`, `calcom.ts`. Built in Phase 0 and **never run** until a named yes. Never in CI (each script exits 2 when `CI` is set), no credentials in the repo.

## How to run (Phase 1, under a named yes, from your own shell, TEST credentials)

```
SMOKE_YES="Abdullah 2026-12-20" TWILIO_ACCOUNT_SID=... TWILIO_AUTH_TOKEN=... bun scripts/smoke/twilio.ts
```

- `SMOKE_YES` must name who approved and the date, or the script exits 2 before any network call.
- Default steps are read-only (account, list reads). Steps that send need `SMOKE_ALLOW_SEND=1` plus a test recipient you own.
- The voice script never places a call and never touches the live Alex agent.
- Output: a table plus `smoke-results/<provider>-<time>.json` (statuses only, no response bodies, git-ignored).

## Result table (empty until a run)

| Provider | Last run | Account | Reads | Send | Notes |
|---|---|---|---|---|---|
| Twilio | never | | | | |
| Voice (ElevenLabs) | never | | | | |
| Resend | never | | | | |
| Cal.com | never | | | | |
