# SPEC-4-S1-04: Run log-back endpoint

```
Module: n8n run log-back             Spec id: SPEC-4-S1-04
Phase: 4 (Stage 1, DN-06)            Status: approved
PRD ids: F-70            Known issues touched: none
Depends on: O-1 run recorder (S1 thread: `runs`, `run_steps`, `run_links`, `redact`)   Amends: OBSERVABILITY-AND-DATA-VIEWER-SPEC.md O-6
Approved by / date: Abdullah, 2026-12-15 (thread message, 7:15 PM PT)
```

## 1. Purpose and non-goals
Make each n8n execution appear in the portal Runs viewer, tied to the event that caused it, so the owner (and later the client, DN-20) look in one place. Non-goals: not a copy of n8n's execution store; no raw node payloads; no replay of n8n runs from the portal (n8n keeps deep debugging); not available to clients to write.

## 2. Information flow
Event hook delivers with `x-kynetic-run-id` and `correlation-id` (SPEC-4-S1-02; the portal opens the run when it delivers) -> n8n executes -> n8n posts step reports and a finish report here -> portal redacts and appends -> viewer shows one timeline: portal event, hook delivery, n8n steps, each portal call n8n made (settings read, send decision) because those carry the same `runId` and correlation id.

## 3. Data model
Uses O-1 tables as specified in OBSERVABILITY-AND-DATA-VIEWER-SPEC.md section 3 (`runs`, `run_steps`, `run_links`). Additions [proposal]: `runs.source text` value `'n8n'`; `runs.external_ref text` (n8n execution id) with unique `(tenant_id, source, external_ref)`; `run_steps` unique `(run_id, seq)` so a repeated report is a no-op; `runs.recipe_key`, `runs.settings_version`. Client-visibility flag per kind lives in the O-1 kind registry (`client_safe`), default false for `n8n.*`. Migration reserved at build time.

## 4. Tenant isolation and RLS
O-1 policies apply (forced RLS on tenant). The route resolves tenant from the token. A `runId` belonging to another tenant is 404. Test per table.

## 5. API surface
Scope: new `runs:write` (add to `SERVICE_TOKEN_SCOPES` and a new "Run logs" group in `scope-groups.ts`; the existing tests require each scope in exactly one group). Client token only.
- `POST /api/service/runs/:runId/report` with `Idempotency-Key` (`runIdempotent`). Body (strict): `{ externalRef, recipe, settingsVersion, status:'running'|'ok'|'failed'|'skipped', startedAt, endedAt?, steps:[{ seq, name, status, startedAt, endedAt?, input?, output?, error?, attempt? }], links:[{ entityType, entityId, relation }], costCents? }`. Limits: 100 steps per report, 16 KB per step payload before redaction, 256 KB per request.
- `POST /api/service/runs` to open a run when n8n started without a portal event (schedule recipes): `{ recipe, externalRef, correlationId? }` returns `{ runId, correlationId }`.
- Server behavior: `redact()` on every payload, then store; steps are append-only; a later report may only extend or finish a run, never change an earlier step; `status` transitions only forward (`running` -> terminal).
- Errors: 400, 401, 403 (scope), 404 (run not in tenant), 409 (idempotency conflict, or illegal status move), 413 too large, 429.
- Rate limit: new `serviceRunReport` 300 per minute per tenant [proposal].
- MCP tools: read-only `get_run`, `list_runs` (SPEC-4-10); writing is n8n-only and not an MCP tool.

## 6. Events and jobs
Emits nothing. A scheduled check `runs.stale` (pg-boss cron) marks a run `failed: no_report` when the portal opened it at hook delivery and no report arrived within 15 minutes [proposal] and raises the n8n-missed-run alert.

## 7. Outbound and consent
No send. Redaction rule: message bodies and contact fields are stored as references (ids), not text, unless the O-1 redact policy marks the field safe.

## 8. Flags and kill switches
Service API stop-all and token revoke. New flag none. Default off by scope.

## 9. Provider contract
n8n is the caller; a small "report to portal" sub-workflow in the recipe template does the POST; the sub-workflow is part of the SOP, not of this thread.

## 10. UI states
Runs list and detail from O-1 with kind `n8n.execution`; step timeline shows n8n steps and portal steps interleaved by time; a banner "n8n did not report back" for stale runs. States: loading, empty, error, no permission, phone width. Client Runs page shows only `client_safe` kinds with redacted input and output (DN-20). WCAG 2.2 AA.

## 11. Failure modes
| What fails | Sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| n8n never reports | stale run, `no_report` | run row | none | yes | check n8n |
| Duplicate report | no change | none | n/a | none | n/a |
| Oversize payload | 413 | none | n8n truncates | none | trim |
| Report for another tenant's run | 404 | audit | none | alert on repeats | investigate token |
| Redaction miss | secret stored | n/a | n/a | property test | purge and fix |
| Clock skew | odd timestamps clamped to server time within 5 min | step flag | n/a | none | n/a |

## 12. Security and privacy
Redaction before storage is the control. Property test feeds secrets and PII patterns and asserts none persist. Retention per DN-22: 30 days full detail, 13 months summaries; recordings and bodies shorter.

## 13. Compliance
Supports audit of why a message was or was not sent. No direct rule.

## 14. Observability
Runs viewer is the observability surface. Metrics: n8n runs by status per recipe, stale count.

## 15. Test plan
| Id | Level | File [proposal] | Asserts |
|---|---|---|---|
| A1 | integration | `tests/integration/run-log-back.test.ts` | a report creates steps visible in the run; repeat report adds nothing |
| A2 | integration | same | unknown or foreign `runId` is 404 |
| A3 | unit | `tests/unit/redact-n8n.test.ts` | secret and PII patterns never persist |
| A4 | integration | same | status cannot move backward; earlier steps cannot change |
| A5 | integration | same | stale run is marked `no_report` by the cron |
| A6 | integration | same | oversize request is 413 |
| A7 | isolation | `isolation.test.ts` | tenant isolation for new columns |
| A8 | flow | `tests/flow/n8n-duplicate-trigger.test.ts` | a duplicate trigger delivered twice yields one run |

## 16. Acceptance
- SPEC-4-S1-04-A1 Every n8n execution is visible in the portal with its steps.
- A2 One client cannot write into another client's runs.
- A3 No secret reaches a stored step.
- A4 History cannot be rewritten.
- A5 A silent n8n is noticed.
- A6 Oversize reports are refused.
- A7 New columns are tenant-safe.
- A8 A duplicate trigger runs once.

## 17. Rollout and rollback
Depends on O-1 being merged. Order: columns, routes, cron, then recipes start reporting. Rollback: revoke `runs:write` from tokens, redeploy previous build. Data lost: n8n runs reported since deploy remain in `runs` (harmless).

## 18. Open questions
OPEN-QUESTIONS Q1, Q9 (stale timeout), Q10 (does O-1 put `source`/`external_ref` in its own migration?).
