# SPEC-4-09: Evaluation

```
Module: Agent evaluation             Spec id: SPEC-4-09
Phase: 4                             Status: approved
PRD ids: F-70            Known issues touched: none
Depends on: SPEC-4-07   Amends: PHASE-4 row 4-09
Approved by / date: Abdullah, 2026-12-15 (thread message, 7:15 PM PT)
```

## 1. Purpose and non-goals
A recipe version may run for a client only if it passed its fixed evaluation set, and the result is stored. Non-goals: no live-data evals (fixtures are synthetic, never real client data); no public benchmarks; no automated model selection without a human reading the report.

## 2. Information flow
Developer or owner runs `bun run llm:eval` (exists: `crm/scripts/llm-eval.ts`, cases in `crm/llm-evals/*.json`, scorers in `server/llm/evals/index.ts`, pass rate `EVAL_PASS_RATE` 0.85 per task [code]) -> report stored -> recipe version marked `approved_for_use` when the report passes and a human confirms -> settings endpoint (SPEC-4-S1-03) returns `agent.approved:true` only then.

## 3. Data model
Existing: three eval sets (`call-summary`, `lead-brief`, `message-draft`). New [proposal]: `eval_reports(id, recipe_key, recipe_version, model, prompt_hash, set_version, total, passed, rate, results_ref, created_at, created_by, passed_threshold bool)` platform-level (no tenant data; synthetic fixtures only), and `recipe_approvals(recipe_key, recipe_version, eval_report_id, approved_by, approved_at, revoked_at)`. Migration reserved at build time. Fixture files: `crm/llm-evals/<recipe>.json` with `{ id, inputs, expect: {...} }`, versioned by `set_version`.

## 4. Tenant isolation and RLS
Platform tables, no tenant column: readable by the app role, writable only in platform context. Test: no tenant id or real contact field appears in any fixture (scan test over `llm-evals/`).

## 5. API surface
No service route in v1. Owner-only portal page and CLI. `GET /api/admin/evals` (staff, platform context) lists reports. MCP read tool `list_eval_reports` (SPEC-4-10).

## 6. Events and jobs
Job `evals.run` [proposal] for scheduled nightly regression in stub or cheap-model mode only after Abdullah approves spend; manual by default. Event `recipe.approved` and `recipe.revoked`.

## 7. Outbound and consent
Evals never send anything and run with the fake adapters for providers; only the LLM call is real, and only with an owner-approved key. Test: eval runner imports no send function (import graph).

## 8. Flags and kill switches
`AGENTS_ENABLED`; revoking a `recipe_approvals` row immediately makes the recipe refuse. Default: nothing approved.

## 9. Provider contract
OpenRouter (real) or `adapters/llm/fake.ts` (tests). A model change or prompt change changes `prompt_hash` and invalidates the approval for that version.

## 10. UI states
Owner page "Recipe quality": per recipe version, pass rate, failed cases with reasons, model, date, Approve and Revoke. States: loading, no report yet ("Not approved"), failing, passing, approved, revoked, no permission. Phone width. WCAG 2.2 AA.

## 11. Failure modes
| What fails | Sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Model unavailable during eval | report `incomplete`, not passing | log | rerun | none | rerun |
| Flaky case | rate near threshold | report | rerun twice, take lowest [proposal] | none | fix case |
| Fixture leaks real data | scan test fails CI | CI | n/a | CI | remove |
| Model or prompt changed after approval | approval void | audit | rerun | owner | re-eval |

## 12. Security and privacy
Synthetic data only. Reports store model outputs for fixtures only. No keys in reports.

## 13. Compliance
Cases include compliance traps (opted-out contact, quiet hours, claim of a license, price promises) the agent must refuse or route to approval.

## 14. Observability
Pass rate trend per recipe and model; cost of each eval run.

## 15. Test plan
| Id | Level | File [proposal] | Asserts |
|---|---|---|---|
| A1 | integration | `tests/integration/recipe-publish.test.ts` | a version whose report is below threshold cannot be approved (SPEC-4-09-A1 from PHASE-4) |
| A2 | unit | `tests/unit/eval-fixtures.test.ts` | every agent recipe has a set; fixtures contain no real-looking phone, email or tenant id |
| A3 | integration | recipe-publish | changing the prompt changes `prompt_hash` and voids approval |
| A4 | integration | recipe-publish | revoked approval makes the settings endpoint return `agent.approved:false` |
| A5 | unit | `tests/unit/eval-runner.test.ts` | runner imports no send path |
| A6 | unit | same | each case set includes at least one compliance-trap case |

## 16. Acceptance
SPEC-4-09-A1 Failing recipes cannot be approved. A2 Every agent recipe has a clean fixed set. A3 Changes void approval. A4 Revocation is immediate. A5 Evals cannot send. A6 Compliance traps are always tested.

## 17. Rollout and rollback
Ships with SPEC-4-07. Rollback: flag off; reports stay.

## 18. Open questions
OPEN-QUESTIONS Q15, Q21 (pass threshold per risk class; current 0.85 for all).
