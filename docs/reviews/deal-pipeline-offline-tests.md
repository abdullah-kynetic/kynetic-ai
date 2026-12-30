# Deal pipeline offline tests (KOS-185)

Date: 2026-12-30. Branch: `t3/deal-pipeline-offline-tests`, from `origin/main`. Only tests and this
document changed. No application code, flag defaults or migrations were touched.

## What was added

| File | Covers | Needs |
|---|---|---|
| `crm/tests/unit/deal-money-scope-offline.test.ts` | `deals/money.ts` (rounding, ceiling, formatting, schema limits) and `deals/scope.ts` (`dealsScope`) | nothing (no database) |
| `crm/tests/integration/deal-pipeline-offline.test.ts` | `deals/service.ts` and `deals/stages.ts` with two synthetic tenants | a throwaway local Postgres 16 (`TEST_DATABASE_ADMIN_URL`) |

"Offline" means no network beyond localhost Postgres. Both files replace `fetch` with a stub that
throws, and the integration file asserts it was never called. Provider mode and outbound are left at
their stub/off defaults; shop status texts are not reachable from these moves.

Synthetic data only: fixed fake UUIDs, tenants `tenant-one` and `tenant-two`, deals named after the
test.

## Coverage against the done-means list

- Example case: a deal moved to a valid stage of its own pipeline succeeds (audit row and
  `deal.stage_changed` event written). The same deal moved to another tenant's stage is refused with
  a validation error and the stored row is identical before and after (compared column by column
  through the superuser connection), with no new audit row or event.
- Two tenants: cross-tenant move, read, list, board, update, delete, filter by foreign ids, foreign
  owner, foreign stage ids in `updateStage`, `deleteStage`, `reorderStages`, `createStage`.
- Invalid stages: unknown id, malformed id, empty id, self anchor, anchor outside the stage, unknown
  key, stage of a second pipeline of the same tenant, Lost without or with a blank reason, Won and
  Lost cannot be deleted, duplicate names in any letter case, probability out of range, staff role,
  read-only view-as, soft-deleted deal.
- Concurrency: five parallel moves of one deal, move racing delete, move racing deletion of its
  stage, parallel `createStage` (distinct and same names), parallel moves and creates into one column.
- Money: parser rounding (float-drift cases such as 0.29 and 1.15, half cents refused, not rounded),
  ceiling 2,147,483,647 cents exactly, formatting round trips, deal schema limits, service refusal of
  fractional, negative and over-ceiling values, exact integer column totals on the board after a move
  and after a delete.

## Commands and results

Run from `crm/` (Postgres started with `service postgresql start`, password set for the local
`postgres` user, then `export TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres`):

```
bunx vitest run tests/unit/deal-money-scope-offline.test.ts tests/unit/deals-money-position.test.ts tests/unit/deal-form.test.ts
  Test Files  3 passed (3)   Tests  27 passed (27)

bunx vitest run --config vitest.integration.config.ts \
  tests/integration/deal-pipeline-offline.test.ts tests/integration/deals.test.ts \
  tests/integration/stages.test.ts tests/integration/pipeline-board.test.ts \
  tests/integration/pipeline-deals.test.ts tests/integration/service-api-deals.test.ts \
  tests/integration/service-api-deal-stage.test.ts
  Test Files  7 passed (7)   Tests  79 passed | 2 expected fail (81)
```

New file alone: 24 passed, 2 expected fail (the two defect probes below).
`bunx tsc --noEmit` reported nothing for the new files. The repo has no ESLint config, so lint was
not run; Prettier was applied to both files.

## Defects found (reported, not fixed)

**D-1. Duplicate position keys under concurrent moves and creates (confirmed).**
`moveDeal` and `createDeal` compute the next card position with `nextPosition` from an unlocked read
of the target column (`crm/src/server/deals/service.ts`). The deal row is locked, but the column is
not, so parallel moves or creates into one column read the same "last" key and write the same
position. Observed: 6 parallel moves into one column produced 3 distinct keys. Cards still render
(order ties fall back to id) but the manual order is not guaranteed. Likely user impact is small
(two people dragging into one column in the same moment). A fix would lock the pipeline row, as
`stages.ts` already does with `lockPipeline`. Two tests, `D-1 ...` in the integration file, use
`it.fails`, so the suite stays green today and goes red when the defect is fixed; remove `.fails`
then.

**Observations, not defects**
- `createStage` in `stages.ts` serialises correctly: parallel creates produced contiguous positions
  and exactly one winner for a duplicate name.
- Settings-driven moves through `deleteStage` emit no `deal.stage_changed` event, as documented in
  the source (DC-105); the test pins that.

## Not verified

- Tests ran against a local Postgres 16 in a cloud container, not CI and not production.
- `sendShopStatusText` (the only network-capable path off `moveDeal`) was not exercised with a
  shop module on; these tenants have only the `crm` module. Existing `shop-*` integration tests cover it.
- Concurrency results depend on timing; the file ran green several times but is not a proof of
  absence of races.
