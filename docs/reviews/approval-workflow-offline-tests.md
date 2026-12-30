# Approval workflow offline tests (KOS-170)

Date: 2026-12-30. Branch: `t3/approval-workflow-offline-tests`, created from `origin/main` (not the stale `origin/work`). Only a test file and this doc changed. No application code, flag defaults or migrations changed.

## What is covered

New file: `crm/tests/integration/approval-send-safeguards.test.ts` (12 tests). It uses synthetic tenants A and B, synthetic contacts, a `FakeSmsProvider`, and replaces `fetch` with a function that records the call and throws. Each test then asserts no fetch call happened.

| Code | Covered by |
|---|---|
| `approvals/index.ts` (`requestApproval`, `decideApproval`, role rules, validation) | pending, rejected, approved, edited payload, owner-only kind refused for VA/staff/no membership, malformed decision, tenant B cannot decide |
| `approvals/schedules.ts` (`runApprovalExpiry`) | an expired approval cannot be sent |
| `approvals/send-approved.ts` (`sendApprovedDraft`) | pending, rejected, expired send nothing; approved reaches the provider once; `OUTBOUND_ENABLED=false` blocks; tenant B cannot send tenant A's approval |

Existing tests that also cover this area and were re-run: `tests/integration/approvals.test.ts`, `tests/integration/agent-checkpoints.test.ts`, `tests/flow/approval-money.test.ts`, `tests/unit/approval-kinds.test.ts`.

## Commands and results

Postgres 16 was started locally (`service postgresql start`), then from `crm/`:

```
TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres \
  bunx vitest run --config vitest.integration.config.ts \
  tests/integration/approval-send-safeguards.test.ts
```
Result: 1 file passed, 10 passed, 2 expected-fail (the two defects below).

```
... same command with tests/integration/approvals.test.ts tests/integration/agent-checkpoints.test.ts tests/flow/approval-money.test.ts
```
Result: 4 files passed, 27 passed, 2 expected-fail (29 total).

```
bunx vitest run tests/unit/approval-kinds.test.ts
```
Result: 3 passed.

`bunx tsc --noEmit -p .` reports no errors in the new file.

## Defects (reported, not fixed)

The two tests below use `it.fails`: they assert the safe behavior, currently fail, and keep the suite green. When the code is fixed they will start failing and must be switched to `it`.

**D-1. An approval does not pin the approved words.** `sendApprovedDraft` reads `payload` (merged with `editedPayload`) at send time and the approval row stores no hash of what was approved. If `payload` changes after approval, the old approval covers the new body. The code does not document this as intended. In the current app no route found edits `payload` after creation, so this needs a direct DB write or a future edit feature, but nothing in the code stops it. Suggested fix: store a content hash at decision time and compare at send.

**D-2. Sending the same approval twice is not clean.** The provider is protected by the idempotency key `approval:<id>`, so the fake provider receives the message once (asserted, passing). But the second call inserts a second queued `messages` row and then throws a unique-key error (`messages_tenant_id_provider_provider_message_id_key`) while recording the send. A route would return a 500 and leave a stray queued row. Suggested fix: look up an existing message by idempotency key before inserting.

## Behavior confirmed

- An approver's `editedPayload` is what gets sent (by design in the code).
- Deciding does not send; only the explicit send call does.
- With the default gate (`OUTBOUND_ENABLED=false`) an approved message is `blocked: outbound_disabled`, the provider is not called and no message row is created.

## Not verified

No real provider, email channel, route layer or browser path was exercised. Email sending through `sendApprovedDraft` is not covered by the new tests. CI was not run.
