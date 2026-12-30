# Note sanitization and access: offline tests (KOS-184)

Date: 2026-12-30. Branch: `t3/note-sanitization-offline-tests` (from `origin/main`). Only tests and this doc changed. No application code, flags or migrations were touched. Synthetic data only.

## What was added

| File | Kind | Covers |
|---|---|---|
| `crm/tests/helpers/offline.ts` | helper | `blockNetwork()` replaces `fetch` and `XMLHttpRequest` so an unmocked call throws `NetworkBlockedError` |
| `crm/tests/unit/notes-offline.test.ts` | unit | `sanitize.ts` (21 hostile inputs, idempotence, link rel/target, mention allow-set, `noteText`) and `schemas.ts` (one parent, strict keys, limits) |
| `crm/tests/integration/notes-access-offline.test.ts` | integration (local Postgres 16) | `service.ts` with two tenants, tenant roles (owner, staff) and Kynetic roles (admin view-as, va, read-only): isolation, write rules, sanitize on save and on read |

## Commands and results

```
cd crm && bun install --frozen-lockfile
service postgresql start   # local cluster, postgres password set to a throwaway value
export TEST_DATABASE_ADMIN_URL=postgres://postgres:<throwaway>@localhost:5432/postgres

bunx vitest run tests/unit/notes-offline.test.ts tests/unit/notes-sanitize.test.ts
  -> 2 files, 43 tests passed
bunx vitest run --config vitest.integration.config.ts \
  tests/integration/notes-access-offline.test.ts tests/integration/notes.test.ts tests/integration/service-api-notes.test.ts
  -> 3 files, 39 tests passed (12 are new)
bunx vitest run            # whole unit suite
  -> 204 files, 1383 tests passed
bunx tsc --noEmit          -> no errors
```

`eslint` could not be checked: the installed ESLint rejects the repo config format (environment issue, not related to these tests). Prettier was applied to the new files.

## Acceptance items

- Markup that should be removed renders as harmless text: verified. Script, iframe, object, embed, form, style, meta, base, svg, img, event handlers, inline style, and `javascript:`, `vbscript:`, `data:` and protocol-relative links (including case, entity and tab tricks) all leave no executable markup, and the output is stable when sanitized again.
- A client cannot read an internal note of another tenant: verified for owner, staff, admin view-as and va scoped to the other tenant (list returns nothing; update and delete return NOT_FOUND; the row is unchanged in the database). Checked in both directions.
- Tests use synthetic notes, two tenants, and tenant and Kynetic roles: yes.
- Unmocked network calls fail the tests: verified by a test that calls `fetch` and expects `NetworkBlockedError`. Postgres on localhost uses the driver socket and is not blocked.

## Defects and gaps (reported, not fixed)

1. **No internal vs client-visible note distinction exists.** The `notes` table (`crm/src/server/db/schema/baseline.ts`) has no visibility column, and neither the service nor the schemas have such a field. Every member of a tenant sees every note on a record. The tests therefore prove tenant isolation and role write rules, and prove that input cannot set a `visibility` key (strict schema), but cannot prove "internal notes are hidden from client users within one tenant" because that feature does not exist. If clients (the end customers of a tenant) are meant to see only some notes, that needs a spec and a build, and Abdullah's decision.
2. Staff in a tenant can pin any note (the code comments say this is intended). Not a defect; recorded so the behavior is a known baseline.
3. Mentions: the first sanitize pass runs without an allow-set, then a second pass restricts to tenant members. Tested, no defect found.

## Not verified

- RLS against a role other than the app role, and the HTTP routes and UI that call these services.
- Rendering in a browser (the React component that displays `html`).
- CI behavior of the new integration test (run only locally).
