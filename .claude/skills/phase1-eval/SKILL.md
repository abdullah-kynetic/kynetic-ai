---
name: phase1-eval
description: Run the Phase 1 test tables in docs/phase1-tests against stub mode, write REPORT.md with pass/fail per row and per bar, and flag AI steps that must be cut. Use for "run the phase 1 eval", "are the Phase 1 systems launch-ready", or after adding or changing a table or a Phase 1 system.
---

# phase1-eval

Stub mode only. Nothing is sent, no provider is called, no deploy. The runner forces `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false`.

## Run it
1. Postgres must be up for the integration tests: `service postgresql start`, then `export TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres` (set the postgres password first if needed).
2. From `crm/`: `bun run phase1:eval` (about 45 s). Options: `--strict` also fails on unproven rows; `--ai-repeats N` reruns AI rows N times (default 3).
3. It rewrites `docs/phase1-tests/REPORT.md`. Exit code 1 means a fail, error or cut.

## How the tables feed it
Each row in `docs/phase1-tests/<system>.md` has five columns. The runner reads the last one:
- backticked `*.test.ts` names (full path or bare name) are the tests that prove the launch-blocking bar;
- `to build` anywhere in the cell means part of the check is missing, so the row is UNPROVEN even if the existing tests pass;
- `good: \`file.test.ts\`` after the launch tests names the test for the good-enough bar; without it the good-enough bar shows `manual`;
- `[ai]` at the end of "Must get right" marks an AI reasoning step.

## Read the report
- PASS: every named test passed. FAIL: a named test failed; fix the code, never the test. ERROR: a test file was missing or the runner could not run (often no database).
- UNPROVEN: no test, or only part of one, exists yet. This is not a failure. Build the test, then change `to build` to `exists` in the table.
- CUT: an `[ai]` row failed, flaked on any of its repeats, or has no test. Flag it for cutting from the launch scope and tell Abdullah. Do not ship it and do not loosen the bar to make it pass.

## Maintenance
When a Phase 1 system or table changes, update the table first, then re-run. After the five new systems get tables (S4-D2), re-run and commit the new REPORT.md. Never edit REPORT.md by hand.
