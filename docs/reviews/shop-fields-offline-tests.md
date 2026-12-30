# Shop custom-field setup: offline tests (KOS-144)

Branch `t3/shop-fields-offline-tests`, created from `origin/shop/fields-cli`. Only tests and this doc changed.

## What was added
- `crm/tests/unit/shop-fields-offline.test.ts`: runs `ensureShopFields` against an in-memory fake of the `postgres` client. Synthetic tenants only. `fetch` and `net.Socket.connect` are replaced so any network call fails the test. The fake throws on any query shape it does not know.
- `crm/tests/unit/shop-fields-cli-offline.test.ts`: runs `shop-fields-cli.ts` with `postgres` and `./shop-fields` mocked, with chosen argv and env.

Covered: default run reports all missing fields and writes nothing (no `begin`, no insert); apply twice creates each field once; positions and options; append after existing positions; unknown tenant (with and without apply); default slug; module off and module row absent; client-renamed or edited field left unchanged and not duplicated; partial existing set; other tenants untouched; CLI dry-run default and message, `--apply`, `--slug`, missing `DATABASE_URL_SEED` (no connection), connection closed on error.

## Commands and results
| Command (in `crm/`) | Result |
|---|---|
| `bunx vitest run tests/unit/shop-fields` | 2 files, 17 tests passed |
| `bunx vitest run` (whole unit suite) | 106 files, 731 tests passed |
| `TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres bunx vitest run --config vitest.integration.config.ts tests/integration/shop-fields-cli.test.ts` (existing test, local Postgres) | 1 file, 2 tests passed |
| `bunx tsc --noEmit` | no errors |

The first run of one new test failed because of a bug in the test itself (a default parameter turned `undefined` into a URL). It was fixed in the test, and no application code changed.

## Defects (reported, not fixed)
1. `shop-fields-cli.ts`: `--slug` as the last argument gives `slug` undefined, so the command silently targets the default tenant `aa-auto-body-shop`. Pinned by a test.
2. `--slug --apply` takes `--apply` as the slug (the value is not checked), and `--apply` is still read as a flag. The command would then report `no-tenant` for the slug `--apply` while applying nothing. Low risk, but surprising.
3. The fake cannot prove the real SQL (the `on conflict` clause, types). The existing integration test covers that, and it passes.

## Difference from current main
Compared `origin/main` (7c9c531d) with `origin/shop/fields-cli`: `shop-fields.ts`, `shop-fields-cli.ts`, `server/shop/custom-fields.ts` and `tests/integration/shop-fields-cli.test.ts` are byte-identical, so the tested code still exists on main unchanged. The branches have diverged in history (the branch is 328 commits behind main and 1520 not on main by commit count), so no merge was attempted or is implied.
