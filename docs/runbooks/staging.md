---
name: staging
description: Staging on the Oracle box and the Phase 0 observability drill (P0-09, P0-13). Abdullah runs it.
---
# Staging on the Oracle box and the observability drill

Written 2026-12-16 by T0-C (P0-09, P0-13). **Nothing here has been run.** Cloud sessions cannot reach any server and Docker was not available when this was written, so every command is unverified until you run it; where a step fails, fix this page in the same PR. Decisions behind it: DN-07 (staging on the Oracle box, yes), DN-14 and Phase 0 blocker 3 and 6 (isolation test, one free external uptime check). Each step says who does it. Steps that change a server or an outside service need Abdullah's yes on that exact step, and the approval in `docs/saas/DECISIONS-NEEDED.md` covers staging on Oracle and one free uptime check only.

**Rule that does not bend:** real client data never leaves production before Phase 0 exits (DN-14). Staging runs on the synthetic seed. Section 4 is the optional "restore a real dump" path and stays off unless the identifiers are scrambled first and Abdullah says yes to that step.

Ground facts: the Oracle box has Docker, 4 cores, 24 GB RAM, and also runs Obsidian and (after P0-18) the CI runner. Cap staging so it cannot starve them (section 1).

## 1. What staging is

A long-lived copy of `main` built from the same Dockerfile as production: its own Postgres 16, the same roles (`crm/deploy/db/bootstrap.sql`), migrations applied, the synthetic seed (`demo-a`, `demo-b`, `demo-sales`), app and worker. `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false`, no provider keys, throwaway secrets. It reuses the preview stack (`crm/deploy/preview/`), whose `preview:check` step refuses to start the app if the database holds any tenant that is not a seed tenant. That check is the guard that keeps real data out.

Not exposed to the internet. Reach it with an SSH tunnel (section 3).

## 2. Bring it up (Abdullah, from his terminal on the Oracle box)

1. Check the box first (read-only): `docker ps`, `df -h /`, `free -g`. Need at least 15 GB free disk and 6 GB free RAM. Stop and tell Claude if not.
2. Get the code: `git clone https://github.com/abdullah-kynetic/kynetic-ai.git ~/staging-src` (or `git pull` if it exists), then `git checkout main`. Note the sha: `git rev-parse HEAD`. After the repo goes private use your GitHub login, not a secret in a file.
3. Create the edge network the preview compose expects: `docker network create kynetic-preview-edge` (harmless if it exists).
4. Run the preview script for the branch `main`: `cd ~/staging-src/crm/deploy/preview && ./preview.sh up main`. It generates throwaway secrets, builds the images, runs roles, migrations, seed and `preview:check`, then starts app and worker. `[unverified]` If the script insists on a Cloudflare or Caddy setup that is not there, tell Claude the exact error; do not install the edge Caddy.
5. Cap resources: `docker update --cpus 2 --memory 4g $(docker ps -q --filter label=com.kynetic.preview=true)`. If that fails for any container, note which.
6. Smoke check: `docker ps --filter label=com.kynetic.preview=true` shows postgres, app, worker; the app container health is `healthy`.
7. Record in the table at the bottom: date, sha, result.

Teardown: `./preview.sh down main` (removes the database volume; it is synthetic, so that is fine).

## 3. Run the flow suite against staging (P0-A5)

The flow suite (T0-B, `crm/tests/flow/`) is an integration suite: it creates its own scratch databases, so it needs the staging Postgres superuser, not the app's data.

1. Find the Postgres container and network: `docker ps --filter label=com.kynetic.preview=true --format '{{.Names}}'`.
2. Run the tools image on that network with the repo mounted, from `~/staging-src/crm`:
   `docker run --rm --network <preview internal network> -v "$PWD":/app -w /app -e TEST_DATABASE_ADMIN_URL=postgres://postgres:<PG_SUPER_PW>@postgres:5432/postgres <tools image> bun run test:integration`
   The superuser password is in the env file `preview.sh` wrote; read it on the box, never paste it in chat or a file in git.
3. Expect the same pass count as CI on that sha. Copy the summary lines (not the env) into the table below.
4. To look at the UI, tunnel: `ssh -L 3000:<app container ip>:3000 <oracle host>` from your Mac, then open `http://localhost:3000`. Sign-in needs Google, so use the seed personas only if `DEV_PERSONA_SWITCHING` is on in that env (it is forced off in production builds); otherwise run API-level checks only.

P0-A5 also wants "restore of last night's dump completes". That is section 4, and only after the scramble step is approved. Until then P0-A5 is recorded as "fake-data run green, real-dump restore deferred (DN-14)".

## 4. Optional: restore last night's dump (needs Abdullah's yes on scrambling)

The nightly dump is encrypted in R2 (`docs/runbooks/restore.md`). Real names, phones and emails must never land on the Oracle box. The only acceptable shape: restore into a scratch database **on the production VPS**, scramble there, dump the scrambled copy, move that to Oracle.

1. On the VPS, following `restore.md` section 2, restore into `restore_scratch` (never the live database).
2. Claude will write the scramble SQL when you say yes to this step. It must overwrite, at minimum, `contacts` (names, phones, emails), `users.email`, `calls` transcripts and summaries, `messages` bodies, `consents` identifiers, `tenant_documents` names, and any `*_encrypted` column, then drop `sessions`, `verifications`, `accounts`, API keys. A checker query must show zero rows matching any original email domain or phone pattern before the copy is dumped.
3. Dump the scrambled scratch database, copy it to Oracle, restore it into the staging Postgres, run migrations, run section 3.
4. Drop `restore_scratch` on the VPS (restore.md section 4).

If any check in step 2 shows a leftover real value, delete the dump and stop.

## 5. Observability drill (P0-13)

Purpose: prove each rule in `docs/runbooks/monitoring.md` alerts inside its window. Run it on staging only. Rules and thresholds: `crm/src/server/monitoring/rules.ts` (worker heartbeat 180 s, failed jobs more than 5 in 15 min, oldest ready job 600 s, backup failed, backup stale 26 h, disk 80%). The worker runs `monitor.check` every 5 minutes, so allow up to 10 minutes per drill.

Before: open the staging app's `/admin/operations` through the tunnel and note the existing notices so you can tell new ones.

| # | Induce | How (staging containers only) | Expect | Window |
|---|---|---|---|---|
| D1 | Dead worker (P0-A6) | `docker stop <worker container>`, wait 4 minutes, run the host check or wait for the app `/api/health` | `/api/health` returns 503; notice `Alert: worker_heartbeat`. Start the worker again; health returns 200. | 4 min plus one check |
| D1b | Worker killed mid-job (P0-A6) | Enqueue a slow job if one exists, `docker kill` the worker during it, restart | The job is retried once, no duplicate send (outbound is off, so confirm via the run or `jobs` row: one completion, no second side effect). | 5 min |
| D2 | Failed jobs | Insert 6 failed jobs in the `jobs` table of the staging DB as the owner role (a `psql` one-liner, staging only) | Notice `Alert: failed_jobs` | 10 min |
| D3 | Full queue | Insert one ready job with `start_after` 11 minutes in the past | Notice `Alert: queue_age` | 10 min |
| D4 | Stale backup | On staging nothing has run a backup, so `backup_stale` should already fire. Confirm it appears. | Notice `Alert: backup_stale` | 10 min |
| D5 | Failed backup | Insert a failed `backup_runs` row | Notice `Alert: backup_failed` | 10 min |
| D6 | Disk | Do NOT fill a real disk. Skip, and record "covered by the rule's unit test". | none | - |

After each drill, undo what you induced (restart the worker, delete the rows you inserted). Claude will write the exact SQL for D2, D3 and D5 against the real column names when you ask; they were not checked against a live schema here. Record results in the log below. P0-A6 is met when D1 and D1b pass.

## 6. External uptime check (P0-13, approved: one free monitor)

From the Oracle box, a cron job that fetches `https://portal.kyneticai.com/api/health` every 5 minutes and alerts when it is not HTTP 200. Options, pick one:

- A free hosted check (Better Stack, UptimeRobot) pointed at the health URL, email to Abdullah. No code on the box. Needs you to create the account; Claude does not.
- A cron line on the Oracle box: `*/5 * * * * curl -fsS -m 10 -o /dev/null https://portal.kyneticai.com/api/health || echo "portal health failed $(date -u)" | mail -s "portal down" <your address>` (needs a working `mail` on the box; if not, use the hosted option).

Check it by temporarily pointing at a URL that returns 503 and confirming the alert arrives, then switch it back. Record the date.

## 7. Logs

Staging runs

| Date | Sha | Section | Result | Notes |
|---|---|---|---|---|
| (not run) | | | | |

Drill log

| Date | Drill | Alert arrived (how long) | Undone | Notes |
|---|---|---|---|---|
| (not run) | | | | |

When the tables hold a green run, tell Claude: it will record P0-A5 and P0-A6 in `docs/progress.md` and update the status line in `docs/saas/BUILD-EXECUTION.md`.
