# Agency proposal pricing display: offline tests (KOS-145)

Date: 2026-12-30. Branch `t3/agency-proposal-pricing-offline-tests`, created from `origin/claude/project-thread-eps3ho` (0f2c3f51). Only a test file and this doc were added. No application code, flags, migrations or workflows changed.

## What is covered

New file: `crm/tests/unit/proposal-pricing-offline.test.ts` (21 tests, synthetic data only).

- `pricingLines` (`crm/src/server/proposals/pdf.ts`): setup $6,000 with installments $3,000 and $3,000 and monthly $1,800 gives `Setup: $6,000`, `Setup paid in 2 parts: $3,000, $3,000`, `Monthly: $1,800`. No terms (null or undefined) gives `Pricing to be confirmed`. Missing monthly fee (null or 0) gives `No monthly fee`. One or zero installments omit the installment line. Non-whole-dollar amounts keep cents.
- `renderProposalPdf`: the real PDF is rendered and its text is checked for the amounts above; with no terms it prints the placeholder and no `Setup:` line; with a null monthly fee it prints `No monthly fee`.
- Pricing retrieval (`getAgencyProposal` in `crm/src/server/proposals/index.ts`): saved terms become `pricing`; non-numeric installment entries are dropped; no terms gives `pricing: null`; a null monthly fee stays null; the terms query is filtered by the proposal's deal.
- Deleted deals: the proposal query is checked to contain `"deals"."deleted_at" is null`; when it returns nothing the call throws `NOT_FOUND` and the terms query never runs. `exportAgencyProposal` also refuses and writes no audit row.
- Unauthorized caller: a synthetic caller with no staff role gets `FORBIDDEN` from the real `inAgency` guard before any database or module access.
- `exportAgencyProposal`: the PDF carries saved pricing (or the placeholder), and the audit entry holds only the byte count.

## How it stays offline

The real `inAgency`, `getAgencyProposal`, `exportAgencyProposal` and `renderProposalPdf` run. The database edge is replaced: `@/server/tenancy`, `@/server/modules`, `@/server/audit` are mocked, and a fake query chain returns queued rows. `getDb` throws if reached. `fetch` and `net.Socket.connect` are stubbed to throw, and every test fails in `afterEach` if either was called. Alex, providers and flags are not touched; the Alex settings page is neither modified nor tested.

## Commands and results

Run from `crm/` after `bun install --frozen-lockfile`.

| Command | Result |
|---|---|
| `bunx vitest run tests/unit/proposal-pricing-offline.test.ts tests/unit/batch-4.test.ts tests/unit/admin/proposal-actions.test.ts` | 3 files, 35 tests passed |
| `bunx vitest run` (whole unit suite) | 740 tests passed |
| `bunx oxfmt <new test file>` | formatted |
| `bunx tsc --noEmit`, filtered to the new file | no errors in the new file (full-repo typecheck output was not reviewed) |

Not run: `tests/integration/proposals-m17.test.ts` (needs a local Postgres) and e2e tests. Integration tests for pricing against a real database remain unverified.

## Defects

None found in the tested behavior. Observations, not changed:

- `pricingLines` treats `monthlyCents: 0` as "No monthly fee" (falsy check). Intended or not, it is now pinned by a test.
- The fake database cannot prove the SQL really returns the right rows; the deleted-deal and deal-scoping checks only inspect the generated `where` text. A real-DB check would need the integration suite.

## Difference from current main

`origin/main` (7c9c531d) is not a descendant of this base; they diverged (1,619 files differ). The tested code exists on main, not replaced. `getAgencyProposal` and `exportAgencyProposal` are identical there. `pdf.ts` on main adds `firstHalfNonRefundable` and `showEstimateLine` options plus lines imported from `./lines` (S1-13), which appear in `pricingLines` output only when those flags are set. The new tests use neither flag, so they should still apply to main, but they were not run against main.
