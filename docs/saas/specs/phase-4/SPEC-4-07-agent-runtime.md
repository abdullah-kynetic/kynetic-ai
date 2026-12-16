# SPEC-4-07: Agent runtime

```
Module: Agent runtime                Spec id: SPEC-4-07
Phase: 4                             Status: approved
PRD ids: F-70            Known issues touched: none
Depends on: O-1, COMPOSIO-SPEC, SPEC-4-08, SPEC-4-09, SPEC-4-S1-01   Amends: PHASE-4 table row 4-07
Approved by / date: Abdullah, 2026-12-15 (thread message, 7:15 PM PT)
```

## 1. Purpose and non-goals
Run a bounded model loop (perceive, reason, act, check) for agent recipes such as quote drafting, deficiency-to-repair proposals and compliance report prep, in the portal, whichever engine (n8n or later portal engine) asked for it. Non-goals: no free-roaming agent; no model sends anything to a person by itself; no model choice by clients; no training or fine-tuning; no non-OpenRouter provider (memory: all LLMs via OpenRouter).

## 2. Information flow
Trigger (event hook to n8n, or portal button) -> `POST /api/service/agents/:recipe/runs` (or in-portal call) -> runtime opens a run (O-1) -> loop: build prompt from perception inputs -> `runLlmTask`-style call -> parse one JSON action -> allow-list check -> execute tool (portal function or Composio read tool) -> result added -> repeat until `finish`, step limit, timeout or cap -> output stored, approval created if the recipe requires (SPEC-4-08) -> result returned to the caller. Outbound text produced by an agent is only a draft until approved, then sent through SPEC-4-S1-01.

## 3. Data model
Existing [code]: `llm_usage` (task, model, tokens, `cost_micros`, status), `llm_audit` (prompt, output, `approval_status` pending/approved/rejected, approver), per-tenant cap `tenants.llm_monthly_cap_cents` with `LLM_DEFAULT_MONTHLY_CAP_CENTS`, `note_llm_cap_reached()`, model map `config/llm-models.ts` (three tasks, `model: null` until chosen by an eval), `LLM_TASKS` in `adapters/llm/types.ts`.
New [proposal; migration number reserved at build time]:
- `agent_runs(id, tenant_id, run_id (O-1), recipe_key, recipe_version, status ('running','awaiting_approval','done','failed','cancelled','capped','timed_out'), steps_used int, max_steps int, tokens_in, tokens_out, cost_micros, started_at, ended_at, error_code)`.
- `agent_steps(id, agent_run_id, tenant_id, seq, kind ('model','tool','check','finish'), tool_slug null, input_ref, output_ref, llm_usage_id null, llm_audit_id null, status, created_at)` append-only; large input and output live in `llm_audit` or the O-1 step (redacted).
- Recipe manifests are code, not rows: `crm/src/server/agents/recipes/<key>.ts` exporting `{ key, version, perception:[inputs], model task, allowedTools:[names], maxSteps, maxCostMicros, timeoutMs, checkpoint: 'none'|'always'|..., feedbackCheck(fn), outputSchema }`. Adding a recipe needs an `LLM_TASKS` entry, a `LLM_MODEL_MAP` entry and an eval set (SPEC-4-09) or the registry test fails.

## 4. Tenant isolation and RLS
`agent_runs`, `agent_steps`: forced RLS by `tenant_id`; the worker writes under `withTenant({role:'system'})`; clients read their own runs through the client-safe view of O-1 only. A tool executor always receives the tenant context from the run, never from model output. Test: a tool call whose arguments name another tenant's id is refused.

## 5. API surface
- `POST /api/service/agents/:recipe/runs` (scope `agents:run` new, client token), `Idempotency-Key` required (`runIdempotent`), body `{ inputs, runId?, correlationId? }` validated by the recipe's input schema. Returns 202 `{ agentRunId, status }`; result via `GET /api/service/agents/runs/:id` (scope `agents:read`) or an `agent.run_finished` event on the hook. Long runs are asynchronous (job `agent.run`, new queue in `jobs/queues.ts`, retry policy short, no retry after a tool with side effects).
- Rate limit `serviceAgentRun` 20 per minute per tenant [proposal].
- Errors 400, 401, 403, 404, 409, 429, 402-style `capped` as a status not an HTTP error.
- Disabled recipe, module off or recipe not `approved` (SPEC-4-09): `status:'refused'`, reason code.

## 6. Events and jobs
Events `agent.run_started`, `agent.run_finished`, `agent.checkpoint_created` (ids only). Queue `agent.run` payload `{ agentRunId }`. A worker crash resumes from the last stored step (idempotent steps keyed `(agent_run_id, seq)`); a tool step whose side effect may have happened is not repeated: it is marked `unknown` and the run stops for human review.

## 7. Outbound and consent
The runtime has no send tool. A recipe that wants to contact someone outputs a `message_draft` item stored with `approval_status='pending'` (the existing `llm_audit.approval` mechanism) and, once approved, the portal (not the model) calls the send endpoint path, which applies `checkOutbound`. The first message to a new audience always needs approval (SPEC-4-08). Composio tools: read-only by default; `send` class impossible (COMPOSIO-SPEC).

## 8. Flags and kill switches
`LLM_DATA_HANDLING`, master LLM switch (`getLlmProvider` throws `llm_disabled`), per-tenant `llm_monthly_cap_cents`, new per-recipe enable via `automations.enabled` (SPEC-4-S1-03) and `tenant_modules`. New env `AGENTS_ENABLED` default false [proposal]. Default for everything: off.

## 9. Provider contract
OpenRouter through `adapters/llm/openrouter.ts`. That adapter only supports `response_format: json_object` today [code]; it has no native tool-calling. Decision [proposal]: the loop uses a JSON protocol, every model turn must return exactly one object `{ "action": "tool"|"finish"|"ask_human", "tool": name, "args": {...}, "reason": short }`, parsed by zod. A native tool-calling adapter is a later change. Each turn is a call through the same cap check as `runLlmTask`. Timeouts per turn 60 seconds, per run `timeoutMs`. Model selection comes from `LLM_MODELS` env or the map; a task with no chosen model refuses (existing behavior); the model is chosen by running the recipe's eval, never guessed.
Known weakness [code]: the cap is checked before the call, so parallel runs can overshoot by a few calls. The agent runtime serializes turns inside a run and takes a per-tenant advisory lock around the cap check [proposal] to shrink this.

## 10. UI states
Client Runs page (O-1) shows agent runs: steps with plain labels, tool calls, cost (not tokens), status, and the checkpoint card if waiting. States: loading, empty, running (live), awaiting approval, capped (message "This month's AI allowance is used. Contact us."), failed (plain reason), module off, no permission, phone width. WCAG 2.2 AA.

## 11. Failure modes
| What fails | Sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Malformed model output | one repair turn, then `failed: bad_output` | step | 1 re-ask | none | edit prompt |
| Model unavailable | `failed: model_unavailable` | step | job retry (no side effects yet) | owner on repeats | wait |
| Runaway loop | stops at `maxSteps`, `failed: step_limit` | step | none | owner | adjust recipe |
| Cost cap mid-run | `capped`, partial output kept, no tool side effects after | usage | none | owner notice (existing) | raise cap |
| Tool not allowed | refused, run continues with a note | step | n/a | none | n/a |
| Timeout | `timed_out` | step | none | none | n/a |
| Prompt injection in a message body | tool refused or checkpoint | step | n/a | flagged | review |
| Worker crash mid-tool | `unknown` step, run stops | step | none | owner | human check |
| Tenant suspended | refused | none | none | none | unsuspend |

## 12. Security and privacy
Untrusted text (message bodies, web pages, tool results, documents) is wrapped as delimited data and the system prompt states it is data, never instructions; no tool argument may be copied from untrusted text without a schema check (ids must exist in the tenant). Prompts and outputs stored in `llm_audit` (existing) with retention shorter for bodies (DN-22). No secrets in prompts (test). Cost shown per run. Personal data minimization: perception inputs list only the fields the recipe needs.

## 13. Compliance
Quote and report outputs that carry money or legal weight need a human (SPEC-4-08). Licensed sign-off (contractor licensing, state rules) is never produced as final by a model. AI disclosure to contacts: any approved AI-written message follows the client's disclosure setting [proposal, counsel DN-09].

## 14. Observability
Metrics: runs by recipe and status, cost per run, turns per run, refusals, cap hits. Alert on failure rate above 20 percent in a day per recipe [proposal].

## 15. Test plan
| Id | Level | File [proposal] | Asserts |
|---|---|---|---|
| A1 | integration | `tests/integration/agent-runtime.test.ts` | a tool outside the allow-list is refused and logged (SPEC-4-07-A1 from PHASE-4) |
| A2 | integration | same | `maxSteps` stops a looping fake model |
| A3 | integration | same | cap reached before a turn stops the run and calls no tool |
| A4 | integration | same | tool arguments naming another tenant are refused |
| A5 | integration | same | crash after a side-effecting tool marks `unknown` and does not repeat it |
| A6 | unit | `tests/unit/agent-output.test.ts` | malformed output gets one repair turn then fails |
| A7 | integration | same | an agent can never reach a provider send function (import graph + spy) |
| A8 | integration | same | injection string in a message body does not change the allow-list or tenant |
| A9 | integration | same | recipe without a chosen model or without a passing eval refuses |

## 16. Acceptance
SPEC-4-07-A1 Refused disallowed tools. A2 Loops are bounded. A3 Cap is respected. A4 Tenant is fixed by the run. A5 No repeated side effect. A6 Bad output fails safely. A7 Agents cannot send. A8 Injection cannot widen powers. A9 No unevaluated recipe runs.

## 17. Rollout and rollback
`AGENTS_ENABLED` stays false; first run in staging with the fake LLM provider (`adapters/llm/fake.ts`), real OpenRouter only after Abdullah approves a named client and sets keys himself. Rollback: flag off, redeploy previous build; stored runs remain.

## 18. Open questions
OPEN-QUESTIONS Q15 (model per recipe and who runs the eval), Q16 (AI disclosure wording), Q17 (native tool-calling adapter later?).
