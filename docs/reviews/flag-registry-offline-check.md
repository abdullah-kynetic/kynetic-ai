# Flag registry offline check (KOS-123)

Branch `t3/flag-registry-offline-check`, created from `origin/main` (the old `origin/work` is stale: Nov 18, 1,153 commits behind). 2026-12-30.

## What was added
- `tools/flag-check/flag_check.py`: stdlib Python, offline, read-only. Compares the flag defaults in `crm/src/server/env.ts`, the table in `docs/saas/FLAG-REGISTRY.md` and the flag keys in `crm/deploy/env.example`.
- `tools/flag-check/test_flag_check.py`: 14 tests. Synthetic fixtures in temp dirs; `socket.socket`, `create_connection` and `getaddrinfo` are patched to fail the test on any call.
- No flag default, application code, CI workflow or env file was changed. The checker refuses any file named `.env`, `.env.*` or `*.env`, and holds a value from `env.example` only when it is `true`/`false` (or PROVIDER_MODE), so a secret value is never read into memory.

## Why Python rather than reusing `crm/scripts/flag-registry.ts`
That script needs `zod` and bun installed, and it regenerates the registry from code (it already has `--check`). The new tool parses text only, so it also runs on synthetic fixtures and on a machine with no `node_modules`. It adds the third file (`env.example`) and reports each kind of drift by name. The existing script is unchanged and still passes.

## Checks reported
Errors (exit 1): `undocumented` (in code, not in registry), `stale-registry`, `registry-default-mismatch`, `example-default-mismatch`, `unknown-in-example` (true/false key in env.example with no flag in code). Notes (no exit change): flags that default to `live` or `true`, and how many code flags env.example omits. Exit 2 = unreadable or refused file.

## Commands and results
| Command | Result |
|---|---|
| `cd tools/flag-check && python3 -m unittest -v` | 14 tests, OK, 0.013 s |
| `python3 tools/flag-check/flag_check.py` (current repo) | 48 flags in code, 48 in registry. NOTE `PROVIDER_MODE defaults to live`. NOTE 43 of 48 flags absent from env.example. ERROR `STAFF_EMAIL_LOGIN: unknown-in-example`. Exit 1 |
| Synthetic fixture with undocumented `NEW_THING_ENABLED` (test `test_undocumented_flag_reported_and_exit_nonzero`) | reported, exit 1 |
| `cd crm && bun install --frozen-lockfile` | installed (untracked node_modules only) |
| `cd crm && bun test tests/unit/flag-registry.test.ts` | 3 pass, 0 fail |
| `cd crm && bun scripts/flag-registry.ts --check` | exit 0 |

## Defects found (reported, not fixed)
1. **D1: `crm/deploy/env.example` line 15 sets `STAFF_EMAIL_LOGIN=false`, but the setting was removed from code** (known-issues KI-033 note, P0-07, 2026-12-16). `docs/known-issues.md` already says removing it from `env.example` and `deploy/prod/compose.yml` is a pending deploy-file change (T0-D). The checker flags it until then. Fix needs a deploy-file edit: left for Abdullah's yes.
2. **D2: `PROVIDER_MODE` defaults to `live`** in code, registry and env.example (consistent, as designed: fail-closed for production). Listed as a note because the task asked for it; not a drift. Staging or tests must set `stub` explicitly.
3. **D3 (coverage gap):** the checker, like the existing generator, only tracks boolean flags and PROVIDER_MODE. Other switch-like enums (`EMAIL_DELIVERABILITY_AUTOPAUSE` defaults `on`, `FORM_SCANNER` defaults `off`, `STRIPE_MODE`) are not in the registry or checked.
4. **D4:** `env.example` omits 43 of 48 flags, so their defaults are only documented in the registry. Not an error.

## Not verified
- Parsing assumes env.ts keeps one flag per line in the form `KEY: booleanString.default(x),`. A reformatted multi-line flag would be silently missed (the count check against the registry would then show a `stale-registry` error, so it fails loud, but this is not tested).
- Not wired into CI by design (no workflow changed).
