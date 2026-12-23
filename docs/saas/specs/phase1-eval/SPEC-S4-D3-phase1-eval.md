# SPEC-S4-D3: Phase 1 eval runner (checklist step S4-D3)

```
Module: Phase 1 eval (script, no runtime code)   Spec id: SPEC-S4-D3
Phase: 1 (stage 4)                                Status: built
Migrations: none                                  Flag: none (stub mode only, sends nothing)
Depends on: S4-D1 tables                          Source: docs/BUILD-CHECKLIST.md S4-D3
```

## 1. Purpose and non-goals

`crm/scripts/phase1-eval.ts` reads the tables in `docs/phase1-tests/`, runs the tests each row names in stub mode, and writes `docs/phase1-tests/REPORT.md`. An AI step that cannot pass its launch-blocking bar reliably is flagged cut. Non-goals: it adds no behavior tests of its own for the systems, and it never calls a provider.

## 2. Acceptance (each is a test title)

- SPEC-S4-D3-A1 parsing: rows, named test files, `good:` files, `[ai]` tags and `to build` markers are read from a table.
- SPEC-S4-D3-A2 a failing test gives a FAIL row, a non-zero exit code and a FAIL line in the report.
- SPEC-S4-D3-A3 passing tests give PASS; rows still `to build` are UNPROVEN, not failed; `--strict` fails on unproven.
- SPEC-S4-D3-A4 an `[ai]` row that fails or flakes across repeats is flagged CUT.
- SPEC-S4-D3-A5 an `[ai]` row with no test is CUT.
- SPEC-S4-D3-A6 a runner crash gives ERROR, never a silent pass.
