# Offline tests: self-hosted n8n importer, backup script, compose file (KOS-143)

Branch: `t3/n8n-selfhost-offline-tests`, created from `origin/feat/n8n-selfhost` (93325ef8). Only tests and this doc were added. No application code, flags, migrations or workflows changed.

## What was tested

| Target | File | Method |
|---|---|---|
| `tools/n8n_import.py` | `tests/n8n_selfhost/test_n8n_import.py` | Module loaded from path; `ROOT` pointed at a temp dir with synthetic workflows; `load_env` replaced; `urllib.request.urlopen` replaced by an in-memory fake n8n that records every request. |
| `n8n/deploy/backup.sh` | `tests/n8n_selfhost/test_backup_sh.py` | A **copy** of the script with `/var/backups/n8n` and `/opt/n8n` rewritten into a temp dir; fake `docker`, `age`, `rclone` first on PATH (the "age" fake is identity so the archive can be opened and checked). Synthetic env file only. |
| `n8n/deploy/docker-compose.yml` | `tests/n8n_selfhost/test_docker_compose.py` | Parsed with PyYAML; static checks, cross-checks against `Caddyfile.n8n`, `backup.sh` and `.env.example`. Containers are never started. |
| The guards | `tests/n8n_selfhost/conftest.py`, `test_guards.py` | Autouse fixture blocks sockets, DNS and `urlopen`, and refuses any read or open of a file named `.env`. Tests prove each guard fires. |

Key example from the task (all pass): two synthetic workflows, one with an existing name is skipped; without `--apply` only a GET is made and nothing is created; with mocked `--apply` exactly one POST is made, the body has no `active` key, no `/activate` call is made, and the fake answers `active=False`.

## Commands and results

```
python3 -m pytest tests/n8n_selfhost -q -p no:cacheprovider
45 passed, 5 xfailed in 0.50s

python3 -m pytest tests/n8n_selfhost -q -p no:cacheprovider -rx   # lists the 5 defects below
python3 -m py_compile tools/n8n_import.py tools/n8n_backup.py      # compile-ok
bash -n n8n/deploy/backup.sh                                       # run inside test_script_syntax_and_safety_header, passes
```

Environment: Python 3.13, pytest 9.1, PyYAML 6.0. No pre-existing tests cover these files (the repo's other tests are TypeScript under `crm/` and `portal/`), so there were no related existing tests to run. `shellcheck` is not installed; not run.

`xfailed` = a test that asserts the *desired* behaviour and currently fails because of a defect. They are `xfail(strict=True)`, so the suite goes red when someone fixes the defect, as a reminder to remove the marker. D4 and D5 are documented as passing tests of current behaviour.

## Defects found (not fixed, by instruction)

| ID | Where | Defect |
|---|---|---|
| D1 | `n8n_import.py` | Two files with the same workflow name in one run are both created: the `have` set is not updated after a POST. |
| D2 | `n8n_import.py` | If n8n returned `active: true` for a created workflow, the script only prints it. It does not stop or deactivate. The "always inactive" promise relies on n8n ignoring/lacking an `active` field on create (the body never sends one, which the tests confirm). |
| D3 | `n8n_import.py` | Lists only `?limit=250`, no cursor pagination. Past 250 workflows an existing name could be missed and re-created. |
| D4 | `n8n_import.py` | Missing `N8N_SELF_BASE_URL` / `N8N_SELF_API_KEY` gives a bare `KeyError` traceback with no hint. |
| D5 | `n8n_import.py` | `--bucket` as the last argument gives `IndexError`, not a usage message. |
| B1 | `backup.sh` | If `age` fails after creating its output file, a partial `n8n-*.tar.age` can remain in `/var/backups/n8n` and counts as a backup for retention. (Shown with a fake `age` that writes before failing; a real `age` was not run, so how often this happens is not confirmed.) |
| C1 | compose / `.env.example` | Compose says "See .env.example", but `.env.example` has no `N8N_DB_PASSWORD`, `N8N_ENCRYPTION_KEY` or `N8N_SELF_*` entries. |

Observations, not defects: `backup.sh` prints its "no offsite remote" WARNING to stdout, not stderr; an `rclone copy` failure exits non-zero after the local archive is already written (tested; sensible); `load_env` does not handle `export ` prefixes or trailing comments.

## What the tests confirm works

- Dry run makes only the list GET; skipped names are reported; apply creates only missing names; settings are reduced to the allow-list; ids, pinData and `active` are not sent; only GET and POST are ever used; bucket flag and sorted order work; an HTTP error stops the run; all 15 real `n8n/workflows/active/*.json` files parse and dry-run cleanly against the fake server.
- `backup.sh`: archive holds `n8n.dump`, `env`, `n8n-data.tar.gz`; mode 600; docker/age arguments as expected; env contents never printed; offsite copy only when the `n8n-offsite` remote exists; retention deletes only archives older than 14 days that match `n8n-*.tar.age`; docker, age, missing recipient and missing env failures exit non-zero and the temp dir is cleaned.
- Compose: images pinned, only n8n publishes a port and only on 127.0.0.1 (matches the Caddy upstream and host), secrets are `${VAR}` references, no privileged mode, host network or docker.sock, DB health gates n8n, pruning and memory limits set, container name in `backup.sh` matches the compose project and service names.

## Not verified

- Real n8n API behaviour (response shape, whether `active` is ignored on create), real `age`/`rclone`/`docker`/`pg_dump`, cron install, the Caddy config, and `docker compose config` interpolation were not run (offline and no containers, by rule).
- The tests prove the guards work and that the real `.env` is not read; the repo checkout used has no `.env` file, so that is also true by absence.

## How this branch differs from current main

`origin/main` (7c9c531d at time of writing) and `origin/feat/n8n-selfhost` have **no merge base** (unrelated histories), so `feat/n8n-selfhost` is not an ancestor of main.

- `tools/n8n_import.py`, `n8n/deploy/backup.sh`, `n8n/deploy/docker-compose.yml` and `n8n/deploy/Caddyfile.n8n` **do not exist on main**. The code under test exists only on `feat/n8n-selfhost`.
- Main still has `tools/n8n_backup.py` and the `n8n/` docs (`CONTEXT.md`, `CREDENTIALS.md`, `drafts/`, `manifest.json`). A branch-triage doc on main (`docs/saas/BRANCH-TRIAGE-PROPOSAL.md`) lists `feat/n8n-selfhost` with PR #29 closed, so it was not replaced by an equivalent on main; it was left unmerged.
- The tests in this branch therefore cannot run against main as-is; they need the feat branch's files.
