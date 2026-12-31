# Operations runbooks

Every procedure here that touches the server, a bucket, a provider or a client's data needs Abdullah's explicit yes on that exact step first (`CLAUDE.md` hard rules). Reading status is always fine. Run server commands from the Mac with `ssh kynetic-vps "<command>"`, one command per call. Cloud sessions cannot reach port 22.

| Runbook | Use it when |
|---|---|
| [deploy.md](deploy.md) | Shipping a `main` commit (full 40-character sha only, KI-043) to portal.kyneticai.com |
| [p0-14-deploy-checklist.md](p0-14-deploy-checklist.md) | The first big deploy (P0-14): production catches up from `9574f06a` to `main`, 90 migrations, prepared 2026-12-31 |
| [rollback.md](rollback.md) | A deploy went bad, or the last good app and worker images must come back |
| [restore.md](restore.md) | The database must be recovered, or the restore drill is due |
| [incident.md](incident.md) | Something may have leaked, sent wrongly, or broken for clients |
| [offboarding.md](offboarding.md) | A client leaves |
| [client-onboarding.md](client-onboarding.md) | A new client must be live in one day |
| [monitoring.md](monitoring.md) | An alert fired, or alert settings need checking |
| [demo-clients-seed.md](demo-clients-seed.md) | Loading or removing the demo workspaces |
| [custom-domains.md](custom-domains.md) | A client's own domain is added, stuck, or must be turned off (SPEC-7-05; off until Abdullah approves the edge change) |
| [load-test.md](load-test.md) | Running the SPEC-7-10 load test on a local database or staging, or reading the per-client cost report |
| [staging.md](staging.md) | Bringing up staging on the Oracle box, the flow run, the observability drill and the uptime check (Phase 0) |

Facts these runbooks lean on, each checked against the code on 2026-11-13 and reconciled 2026-12-16 (the live commit is `9574f06a`; `main` is the single line; backups now reach R2, see KI-034; Twenty is gone or read-only, so skip any Twenty step):

- The live stack is `/opt/portal-new` (postgres, app, worker). The app listens on `127.0.0.1:3021`; host Caddy is outside the project.
- Deploy tooling is `crm/deploy/portal-new/portal-new-deploy`, installed at `/usr/local/sbin/portal-new-deploy`.
- Migrations only go forward. A rollback restores app and worker images, never the database.
- `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` are the live values at the time of writing. Nothing here changes them.
