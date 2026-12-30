# Impersonation (view-as-client) offline tests

KOS-199. Branch `t3/impersonation-offline-tests`, 2026-12-30. Only tests and this doc changed. No application code, flags or migrations were touched.

## What was added

| File | Covers |
|---|---|
| `crm/tests/helpers/view-as-fake.ts` | In-memory fake of the DB, `withTenant`, `withPlatform`, `audit` and the rate limiter. Synthetic ids and names only. |
| `crm/tests/helpers/view-as-cond.ts` | Tiny `drizzle-orm` `eq`/`and`/`isNull` stand-ins so the fake can filter rows. |
| `crm/tests/unit/impersonation/service.test.ts` (27 tests) | `service.ts` |
| `crm/tests/unit/impersonation/leave.test.ts` (7 tests) | `leave.ts` (fake cookie jar, session user and env) |
| `crm/tests/unit/impersonation/index.test.ts` (1 test) | `index.ts` barrel exports and constants |
| `crm/tests/unit/impersonation/evaluate.test.ts` (existing, 7 tests) | `evaluate.ts`, already covered, left as is |

Offline guarantee: `fetch` is stubbed to throw, and `getDb()` is mocked to throw, so an unmocked network or database call fails the test. A test in `service.test.ts` proves both guards fire.

## Scenarios covered

- Unauthorized start: no Kynetic role (owner), 2FA `challenge`, `enrol` and `not_required` all get FORBIDDEN, with no session row and no audit row written.
- Authorized start: admin and VA start a read-only session. The audit row `viewas.start` carries tenant, actor and impersonator.
- Reason rules: VA needs a reason, admin may leave it blank (DC-125), a given reason is still validated.
- Offboarded or unknown tenant: NOT_FOUND. Nested start: CONFLICT. A start after expiry is allowed.
- Rate limit: refused start is audited as `viewas.rate_limited` on the platform context, and another user is unaffected.
- Two synthetic tenants: sessions on A and B resolve to their own tenant, name and read-only context. A cookie naming the wrong tenant finds nothing and writes nothing. Another Kynetic user cannot resolve or end someone else's session.
- Audit records: `viewas.start`, `viewas.request` (once per touched request, none when `touch: false`), `viewas.end` (once, reason `exit` or `expired`).
- Expiry: active at 30 minutes minus 1 ms, ended and audited at exactly 30 minutes, stays closed, activity does not extend the cap.
- Ending: an authorized user ends their own session, the cookie then resolves to none, a second end is a no-op, and they can start a new session (original identity regained). Bad cookie, wrong tenant, non-staff all return false.
- `leave.ts`: exit clears both cookies and redirects to the safe admin return path. Non-staff or signed-out callers with a copied cookie end nothing and go to `/dashboard`. Unsafe return cookies fall back to `/admin`. `expired` mode closes an expired session and leaves an active one alone.
- `withViewAs`: runs under the read-only context and issues `set transaction read only`.

## Commands and results

Run from `crm/`:

```
node_modules/.bin/vitest run tests/unit/impersonation tests/unit/admin-auth-status.test.ts
  Test Files 4 passed (4) | Tests 55 passed (55)

node_modules/.bin/vitest run          # whole unit suite, related existing tests included
  Test Files 206 passed (206) | Tests 1383 passed (1383)

node_modules/.bin/tsc --noEmit -p .   # exit 0, no errors
```

Note: `bunx vitest` did not return within 2 minutes in this container on the first attempt (see the mock deadlock note below, which was the real cause); calling `node_modules/.bin/vitest` directly is fast (about 25 s for the full unit suite).

## Defects and observations (not fixed, per scope)

1. **`role_lost` end is unreachable through the service.** `evaluateSession` returns `{ kind: 'end', reason: 'role_lost' }` when the staff role is gone, but `resolveViewAs` and `endViewAs` return early when `user.kyneticRole` is null, before reading the row. So a session whose owner loses their Kynetic role mid-session is not closed and not audited as `viewas.end`. It stays open in the table until someone resolves it with a role (then it hits the 30-minute cap), or never if the user is never staff again. Impact is low: the user has no role so every check refuses them, and the row expires by time. The audit trail does not record the role loss. A test pins the current behavior (`ends the session with reason role_lost...`) so a fix will show up as an intended test change.
2. **Stale comments.** `service.ts` says `touch` records "last-seen time for the idle expiry", but expiry is a hard 30-minute cap and `lastSeenAt` does not affect it. Documentation only.
3. **`viewas.rate_limited` writes with a platform context**, so that audit row has no tenant. Likely intended, noted for awareness.

## Not verified here

- Postgres behavior: row-level security on `impersonation_sessions`, the READ ONLY transaction actually rejecting writes (25006), audit_log grants and `app_tenant_id()` stamping. The fake only checks which context the service passes. The existing `crm/tests/integration/view-as.test.ts` covers those and needs a local Postgres (`TEST_DATABASE_ADMIN_URL`); it was not run in this session.
- Route-level wiring (`/view-as/exit`, `/view-as/expired` pages and the layouts that call `resolveViewAs`).

## Test-authoring note

A `vi.mock('drizzle-orm')` factory must not import a helper that itself imports `drizzle-orm`; that deadlocks vitest. That is why `view-as-cond.ts` has no imports.
