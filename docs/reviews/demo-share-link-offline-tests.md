# Demo share link and worker queue offline tests (KOS-116)

Branch: `t3/demo-share-link-offline-tests`, created from `origin/feature/demo-generator` (origin/work is stale and lacks this code). Only tests and this doc changed. No application code, flag or default was touched (PROVIDER_MODE=stub and OUTBOUND_ENABLED=false are unchanged; the demo-generator sources contain no reference to either).

## Commands and results

Run from `crm/` (after `bun install --frozen-lockfile`):

```
npx vitest run tests/unit/demo-share-link-offline.test.ts tests/unit/demo-worker-queue-offline.test.ts
  Test Files 2 passed (2), Tests 24 passed (24)

npx vitest run tests/unit/demo-generator-*.test.ts tests/unit/demo-share-link-offline.test.ts tests/unit/demo-worker-queue-offline.test.ts
  Test Files 7 passed (7), Tests 116 passed (116)

npx tsc --noEmit -p .   -> no errors mentioning the new files
```

`npx eslint` could not run: the repo has no `eslint.config.*` on this branch (tooling gap, not a test failure). Files were formatted with prettier.

## What is covered

`tests/unit/demo-share-link-offline.test.ts` (share.ts, plus `lookupShare` and `revokeDemo` in store.ts through a fake transaction):
- Fixed clock: default expiry is exactly 30 days; a link is live 1 ms before expiry, expired at and after expiry; revocation beats a valid expiry; ISO strings work.
- Key parsing rejects malformed, upper-case, short, non-hex and path-traversal keys; tokens are unique; `tokensMatch` rejects wrong length and empty.
- `lookupShare`: unknown slug and wrong token both give `not_found`; expired, revoked, archived and expired-status links give `ended`; a non-ready demo or one with invalid outputs gives `not_found`.
- Two synthetic tenants: each token opens only its own slug, crossed tokens fail, lookups are scoped by the requested slug, revoking one demo leaves the other live.

`tests/unit/demo-worker-queue-offline.test.ts` (queue-policy.ts, worker-core.ts, an in-memory fake queue):
- Retries: failing build is retried with 5 then 10 minute back-off and fails at attempt 3; fail-then-succeed ends done with one outputs post; a usage limit does not consume an attempt and waits for reset (+1 min) or 30 minutes.
- Duplicates: duplicate enqueue ignored; a second claim finds nothing; processing the same job twice posts identical outputs; stale heartbeat is requeued, fresh one is left.
- Failures: a failing `fail` API call does not throw; invalid custom values fail with no outputs posted; a claude error keeps the deterministic build; low brand confidence pauses and builds nothing.

Both files stub `fetch` and `net.Socket.prototype.connect` to throw and assert after the run that no network call was attempted.

## Defects

None found in the application code. Observations:
1. Tenant isolation is by slug plus token only. `lookupShare` has no tenant argument, so isolation depends on slugs being globally unique (enforced by `uniqueSlug`) and the 128-bit token. Tests prove this behaviour, not a tenant column filter.
2. The fake queue models the portal's job table using the pure policy functions. The real SQL claim, duplicate-job guard and stale reaping in store.ts are not exercised here (they need Postgres; the existing integration tests are the place). Marked not verified.
3. The fake transaction reads the bound parameter of `eq(...)`. If drizzle changes its internals the helper would need an update.
4. ESLint config missing on this branch (see above).
