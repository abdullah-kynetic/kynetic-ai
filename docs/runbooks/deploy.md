# Deploy

Merging to `main` is not a deploy. A deploy needs Abdullah's yes naming the commit.

## Before you start

1. `git fetch origin` and pick the exact 40-character commit on `main`. CI must be green on it.
2. Read the commit's migrations in `crm/drizzle/`. They run before the switch and cannot be undone.
3. Check the live state (read-only):

   ```sh
   ssh kynetic-vps "sudo /usr/local/sbin/portal-new-deploy status"
   ```

   It prints the running containers, `health=200` and the current commit and tag. If health is not 200 now, stop and fix that first (see [incident.md](incident.md)).
4. Get the yes. State the commit, the migrations it contains, and that a database dump is taken automatically first.

## Deploy

From a clean checkout of that commit on the Mac:

```sh
git archive <sha>:crm | ssh kynetic-vps "sudo /usr/local/sbin/portal-new-deploy deploy <sha>"
```

What the tool does, in order: refuses a second run (lock), saves and checks the tar (no links, no absolute or `..` paths), writes `/var/backups/portal-new-pre-deploy-<tag>-<time>.dump`, saves the current compose file for rollback, builds the app, worker and tools images, runs migrations as the owner role, switches only the app and worker, then waits up to about 90 seconds for `/api/health`. If health fails it puts the previous images back by itself and exits 1. Migrations are not reversed.

If a migration fails, the app and worker are untouched and the exit is 1. Read `/var/log/portal-new-deploy.log`.

## After it says `deploy ok`

Run the nine checks (read-only, never deploys or rolls back):

```sh
APPLIED_CMD='<prints the count of rows in the applied-migrations table>' \
FAILED_JOBS_CMD='<prints the count of failed jobs since the deploy started>' \
scripts/verify-deploy.sh <sha>
```

`APPLIED_CMD` and `FAILED_JOBS_CMD` have no default because they need a database query on the VPS; the script fails checks 6 and 9 if they are unset. The checks: 1 health 200 `status ok`; 2 `database: ok`; 3 `worker: ok` (a stale worker is a 503; it beats every 30 seconds and counts as dead after 180); 4 `portal-new-deploy status` shows the target sha; 5 the newest pre-deploy dump in `/var/backups` exists and is not empty; 6 applied migrations equal the repo journal; 7 `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` in `/opt/portal-new/runtime.env`; 8 `/sign-in` and `/admin/operations` respond; 9 no new failed jobs. It prints PASS or FAIL per check and exits 1 on any FAIL. CI runs `scripts/verify-deploy.sh --rehearsal` against a local fake stack.

Then record the deploy in `docs/progress.md` and `docs/STATUS.md` (commit, date, migrations). A staff sign-in and a look at `/admin/operations` for a failed-job notice is still worth doing once.

If any check fails, follow [rollback.md](rollback.md).

## What a deploy never touches

Caddy, DNS, Twenty, n8n, secrets, the Postgres data directory beyond migrations. It never uses `--remove-orphans`. It does not change `PROVIDER_MODE` or `OUTBOUND_ENABLED`; those live in `/opt/portal-new/runtime.env` and changing them is its own yes.
