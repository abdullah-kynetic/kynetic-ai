# Demo build worker

Builds demo clients queued in the portal. Runs on the Oracle T3 server with `claude -p` on Abdullah's Claude subscription login. It is **not installed and not started** by this repo. Turning it on is a separate yes.

## How it works

1. The portal queues a build job when a demo is created (admin form or a scan batch).
2. The worker asks `POST /api/demo-worker/claim` for the next job. One job runs at a time (the database refuses a second running job).
3. It screenshots the prospect's homepage (Playwright, free) and runs an automatic brand check with `claude -p`:
   - high or medium: it builds right away;
   - low: the demo goes to `needs_brand_review`, the job pauses, and an in-app notification is created;
   - screenshots or `claude -p` unavailable: recorded as `not_checked`, and it continues.
4. It builds the demo outputs. The deterministic build always works; `claude -p` only polishes the Loom script, and the result is kept only if it passes the guardrails.
5. It posts the outputs (`/outputs`). The portal checks them again, marks the demo ready and creates the in-app "Demo ready" notification.
6. Usage limit: it reports `/limit` with the reset time when known. The job waits (`waiting_for_reset`; 30 minutes when no reset time is known). The worker never switches to an API key: the key variables are removed from the child environment.
7. A failure: `/fail`. Up to 3 attempts, then the demo is `failed` and a notification is created.

Endpoints: `claim`, `brand-check`, `outputs`, `limit`, `fail`, `heartbeat`. All need `Authorization: Bearer <DEMO_WORKER_TOKEN>`, and all answer 404 while `DEMO_GENERATOR_ENABLED` is off.

## Setup on T3 (when Abdullah says yes)

1. Portal side, set by Abdullah (not by this repo): `DEMO_GENERATOR_ENABLED=true`, `DEMO_WORKER_TOKEN=<32+ random characters>`, and `DEMO_SHARE_LINKS_ENABLED=true` on a preview or staging environment only.
2. On T3: clone the repo, `cd crm && bun install`, make sure `claude` is logged in with the subscription (`claude` then `/login`) and **not** an API key, and that Playwright's Chromium is installed (`PLAYWRIGHT_CHROMIUM_PATH` if it is not on the default path).
3. Try one job by hand:
   ```
   DEMO_PORTAL_URL=https://<preview address> DEMO_WORKER_TOKEN=... DEMO_WORKER_ONCE=1 bun scripts/demo-worker/worker.ts
   ```
4. Only then, optionally, run it as a service (for example a systemd unit on T3). There is no GitHub Actions schedule for this.

## Job guardrails (also in every claude -p prompt)

Write outputs only for that demo client. Never touch production data. Never send anything. Never touch Nora, Emily, the live Alex agent, or the Kynetic Restoration Demo. No API key. No secrets. No named assistant. No invented numbers.

## Option B (backup only)

A Claude Code GitHub Action with `claude_code_oauth_token` (from `claude setup-token`) could run the same `processJob` from a `workflow_dispatch` job. It needs the portal worker endpoints to be reachable from GitHub, a repo secret, and scheduled runs can start late. It is documented here as a backup. No workflow for it is in this repo, and no scheduled workflow should be added.
