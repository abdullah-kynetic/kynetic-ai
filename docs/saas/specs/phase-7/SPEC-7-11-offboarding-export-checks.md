# SPEC-7-11 (S1-22): offboarding export checks and retention legal hold

No new module and no schema change. Extends `tenant.export` and `retention.purge`.

| Id | Type | Test file | Acceptance |
|---|---|---|---|
| SPEC-7-11-A1 | integration | tests/integration/offboarding-export-s122.test.ts | The export zip holds contacts, companies, deals, notes, tasks, appointments, activities, calls, messages, consents, a file list (`files.csv`, names and keys only) and `manifest.json` with the row count of every file |
| SPEC-7-11-A2 | integration | tests/integration/offboarding-export-s122.test.ts | Before an export is marked ready each file's row count is compared with an independent database count; a mismatch marks the export failed |
| SPEC-7-11-A3 | integration | tests/integration/offboarding-export-s122.test.ts | `consents.csv` carries every consent row of the client, revoked ones included, with wording version and revoked time |
| SPEC-7-11-A4 | integration | tests/integration/offboarding-export-s122.test.ts | The export holds nothing of another client |
| SPEC-7-11-A5 | integration | tests/integration/offboarding-export-s122.test.ts | The retention purge skips a client whose `legal_hold_at` is set and runs normally once the hold is cleared |

KI-043: the `portal-ops.test.ts` retention test passes on current main (checked 2026-12-23), so the issue is closed.
