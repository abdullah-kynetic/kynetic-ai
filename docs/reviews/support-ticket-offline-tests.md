# Support request offline tests (KOS-206)

Date: 2026-12-30. Branch: `t3/support-ticket-offline-tests`. Only tests and this doc changed.

## What is covered

`crm/tests/integration/support-ticket-offline.test.ts` (15 tests) covers `crm/src/server/support/index.ts` (re-exports, exercised through every import) and `service.ts`.

- Tenant isolation: a tenant A client's request is stored with tenant A and its own user; tenant B cannot get, list or reply to it (NOT_FOUND, zero rows written). A tenant B actor with a tenant A context is denied on submit, list, get and reply. Same-tenant staff can see and reply; tenant B data stays out of their list.
- Unauthorized callers: VA and admin without view-as, and an actor with no membership, are denied. A read-only view-as session can list, but submit and reply return FORBIDDEN and write two `viewas.write_denied` audit rows. A client role is denied by every staff entry point (queue, alerts, thread, reply, status), with nothing written.
- Invalid input: null, undefined, non-object, missing or wrong-typed fields, bad category, markup-only and control-character-only text, bad uuids, bad status and category filters. Length boundaries: 200 and 5000 accepted, 201 and 5001 rejected. Stored text has `<`, `>` and control characters removed.
- Notifications (fake provider = the local `pgboss.job` table, no worker, so nothing can be sent): a submit raises an in-app staff alert for its own tenant only and queues no email. With `SUPPORT_ALERT_EMAIL_ENABLED` off, a staff reply creates one in-app notification and zero `notification.email` jobs. With it on, exactly one job is queued, for tenant A only. Failed replies create nothing. `OUTBOUND_ENABLED=false`, `PROVIDER_MODE=stub`.
- Offline: `fetch` is replaced by a function that throws, and the suite asserts it was never called. Postgres is a throwaway local server created per run.
- Staff queue: sees both tenants, filters by status and category, status change on B leaves A unchanged, thread read is audited under B.

## Commands and results

Local Postgres 16 started with initdb in `/tmp`, `TEST_DATABASE_ADMIN_URL` set to it.

| Command (in `crm/`) | Result |
|---|---|
| `bunx vitest run --config vitest.integration.config.ts tests/integration/support-ticket-offline.test.ts` | 1 file, 15 passed |
| same config, `support-requests-m20`, `batch-2`, `lane-b-admin-gap-batch-1` tests | 3 files, 14 passed |
| `bunx vitest run tests/unit/batch-2.test.ts` | 8 passed |

Not run: the full suite, `bun run verify`, typecheck and lint of the new file.

## Mutation checks (temporary, reverted, `git status` clean after)

1. Removed the email flag check in `enqueueSupportReplyEmail`: the "flag off" test failed as intended.
2. Removed the tenant filter in `getOwnSupportThread`: all 15 tests still passed. Row-level security still blocks the cross-tenant read, so the app-level filter is redundant defense in depth. The test proves the outcome, not that layer.
3. Raised the subject schema max from 200 to 201: all passed, because a second explicit length check after sanitizing still rejects 201. Same note: the boundary is guarded twice.

## Defects

No application defect found. Observations only:
- `getOwnSupportThread` and `replyToOwnSupportRequest` rely on both the app filter and RLS. Tests can only prove the combination.
- `replyToOwnSupportRequest` does not sanitize non-string input before validation but rejects it. Fine.

## Unverified

Real email delivery and the worker path for `notification.email` (out of scope, covered by KOS-200 work). Staff queue SQL functions were only exercised through the service.
