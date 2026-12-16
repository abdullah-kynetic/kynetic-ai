# CI runner on the Oracle VPS

Purpose: run `crm-ci` on a free self-hosted runner so GitHub's free Actions minutes are not used (about 1,800 minutes in the 30 days before 2026-12-09, mostly `crm-ci`). Box: Oracle VPS, aarch64, 4 cores, 24 GB RAM, 193 GB disk, no Docker at install time (reported 2026-12-09).

## Preconditions
1. Repo private, or outside-contributor workflow runs set to require approval (a runner on a public repo executes strangers' pull request code).
2. Port 5432 free on the box (the script checks).

## Install
`scripts/ci-runner/setup.sh`, run once with sudo. Creates user `ci-runner` (no sudo, cannot read `/home/ubuntu`), installs Docker and the Postgres 16 client, installs the runner as a service with label `oracle`, adds a weekly Docker prune. The registration token is typed at the terminal and never stored.

## Switching a workflow (separate step, needs a yes)
Change `runs-on: ubuntu-latest` to `runs-on: [self-hosted, oracle]` in `crm-ci.yml`, first on a test branch only. Known fixes needed on that branch:
- `check` job installs Postgres client with `sudo`; the runner user has no sudo, so guard those steps to skip when the client is already installed.
- `e2e` job runs `playwright install --with-deps` (needs sudo); install the browser dependencies once by hand or keep e2e on GitHub's runners at first.
- The production image build runs on arm64 here; confirm the Dockerfile builds on arm64 before relying on it. `crm-image.yml` stays on GitHub's runners.
- Persistent runner: state leaks between jobs. Clean `crm/node_modules` and stop leftover containers at job end.

## Rollback
Change `runs-on` back to `ubuntu-latest`. To remove the runner: `sudo ./svc.sh stop && sudo ./svc.sh uninstall` in `/home/ci-runner/actions-runner`, then `./config.sh remove` as `ci-runner`.

## Verify
Settings, Actions, Runners shows `oracle-1` Idle. A test branch run of `crm-ci` completes on it and shows the runner name in the job log.
