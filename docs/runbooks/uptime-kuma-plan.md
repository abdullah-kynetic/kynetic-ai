# Uptime Kuma monitoring plan (draft, KOS-16)

Status: **draft only. Nothing is installed, no DNS changed, no alert channel configured.**

## Why

[monitoring.md](monitoring.md) covers the portal's internal rules (worker heartbeat, failed jobs, queue age, backups, disk). It says plainly that `/api/health` is not in that list, because if the database is down nothing can record a notice, and it asks for an external HTTPS monitor. Uptime Kuma is that monitor: free, self-hosted, one container. It watches from outside the thing it watches, so it also sees a dead host or a dead proxy.

It does not replace the in-app rules and must not be pointed at anything that sends outbound messages to clients. Keep `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` untouched.

## Where it should run (recommendation)

Not on the VPS it is watching, or it goes down with it. Preferred: the free Oracle VPS (about 90% empty). Fallback: the main VPS, which still catches app, proxy and cert failures but not a dead host. Which one is Abdullah's call (see approvals).

## Monitor list

| Name | URL / target | Check type | Interval | Retries before alert | Expect | Alert |
|---|---|---|---|---|---|---|
| Portal health | `https://portal.kyneticai.com/api/health` | HTTP(s), keyword `"status":"ok"` | every 60 s | 2 | 200 (the route returns 503 when the database or worker is down) | placeholder for Abdullah |
| Portal TLS certificate | same host | Certificate expiry (same monitor, expiry notification on) | with the check above | n/a | warn at 14 and 7 days | placeholder for Abdullah |
| GBrain health | `https://gbrain.kyneticai.com/<health path>` | HTTP(s) | every 60 s | 2 | 200 | placeholder for Abdullah |
| n8n host | `https://n8n.kyneticai.com/healthz` | HTTP(s) | every 60 s | 2 | 200 | placeholder for Abdullah |

Notes:
- Portal health path and response shape are read from `crm/src/app/api/health/route.ts` (200 `ok`, or 503 `degraded`).
- GBrain health path: **not confirmed**. No health route is recorded in this repo. Confirm the real path, and that the host is publicly reachable, before creating the monitor. Until then use a plain HTTP check on the root URL and accept any 2xx/3xx/401.
- n8n `/healthz` is n8n's standard liveness endpoint: **not confirmed** on this instance (read-only check needed). The monitor is read-only and does not activate or touch any workflow.
- Use HTTP checks only. No monitor may call a webhook, POST, or any endpoint that triggers a workflow or a send.

Example row: `portal.kyneticai.com | HTTPS | every 60 s | alert: placeholder for Abdullah`

## Alert plan

- Channel: **placeholder for Abdullah**. Options Uptime Kuma supports for free: email (needs working SMTP, a yes since email is a live system), Telegram, Discord, ntfy, webhook. Nothing is chosen.
- Down notice after 2 failed retries (about 3 minutes), plus a recovery notice. One notice per incident, not per check.
- Notices contain only the monitor name and status. No secrets in monitor URLs (no tokens in query strings).
- Test alert: send one test notification from the UI after the channel is chosen, and record the date in the table below.

## Install steps (all gated, see approvals)

1. Copy `ops/uptime-kuma/docker-compose.yml` to the chosen host (for example `/opt/uptime-kuma/`).
2. `docker compose up -d`. The service listens on `127.0.0.1:3001` only.
3. Reach the UI over an SSH tunnel (`ssh -L 3001:127.0.0.1:3001 <host>`) and create the admin account. Store the password in Abdullah's password manager, not in this repo.
4. Add the monitors above and the alert channel.
5. Optional: a public status page or a UI hostname through the reverse proxy.
6. Prove it: pause one monitor target or point a test monitor at a closed port, confirm the down and recovery notices arrive, and record below.

## Needs Abdullah's yes

| # | Step | Why it needs a yes |
|---|---|---|
| 1 | Which host runs Uptime Kuma (Oracle free VPS recommended) | Server choice |
| 2 | Server install: copy the compose file and `docker compose up -d` | Live system change |
| 3 | DNS record and Caddy block, only if the UI should be reachable by hostname (recommended: skip, use an SSH tunnel) | DNS and proxy change |
| 4 | Choose the alert channel and enter its credentials in the UI (secrets are his, never in the repo) | Alert channel, possible email send, secrets |
| 5 | Confirm the GBrain health path and the n8n `/healthz` result | Read-only lookups not done here |
| 6 | Pin the exact image tag before install | Version choice |

## Proof log

| Date | Test | Result |
|---|---|---|
| (not run yet) | | |

## Compose file notes

`ops/uptime-kuma/docker-compose.yml` binds `127.0.0.1:3001` only, uses the named volume `uptime-kuma-data`, and holds no secrets. Do not change the bind to `0.0.0.0` or drop the host part.
