# T4-C2 build notes (agent runtime, evaluation, MCP parity)

## Part 1: SPEC-4-07 runtime and SPEC-4-09 evaluation (migration 1340)

- Code: `crm/src/server/agents/` (loop, protocol, tools, runtime, jobs, evals, eval-runner, recipes). Queue `agent.run`; the worker resumes a run on `approval.decided` and `approval.expired`.
- Flag `AGENTS_ENABLED` (default off). `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` unchanged.
- First recipe `quote_draft` v1 (task `agent_quote_draft`, no model chosen). Tools: `get_contact` (read), `propose_quote` (money checkpoint, then a draft quote), `draft_message` (first-message or other checkpoint; never sent by the agent).
- Eval: `bun scripts/llm-eval.ts agent_quote_draft` runs the 8 synthetic cases; dry run passes 8/8. A live run needs a model in `LLM_MODELS` and Abdullah's yes (it spends money on OpenRouter).
- `sendApprovedDraft` sends an approved message draft through the outbound gate with a person as the actor. No UI or route calls it yet.

### Not built in part 1
- Client Runs page showing agent runs and the owner recipe-quality page (UI).
- Composio read tools inside the runtime.
- `POST /api/service/agents/:recipe/runs` and the MCP tools: part 2 (SPEC-4-10).
- A screen to send an approved message draft.

## Part 2: SPEC-4-10 MCP and API parity (no migration)

- New scopes: `runs:read`, `agents:read`, `agents:run`, `tools:read`, `tools:write`. New scope groups "Agents" and "Tools"; "Run logs" now holds `runs:read` and `runs:write`. The "Everything" preset leaves out `messages:send` and `agents:run`.
- New service routes: `GET /api/service/runs`, `GET /api/service/runs/{runId}` (client-safe runs only, steps without payloads); `GET /api/service/agents/runs`, `GET /api/service/agents/runs/{id}`; `POST /api/service/agents/{recipe}/runs` (Idempotency-Key required, refusal comes back as 409 `agent_refused`); `GET /api/service/tools/connections`; `PUT /api/service/tools/allowed`; platform `GET /api/service/platform/evals`.
- New MCP tools: `get_recipe_settings`, `set_recipe_settings`, `list_runs`, `get_run`, `list_agent_runs`, `get_agent_run`, `run_agent`, `list_tool_connections`, `set_tool_allowed`, `list_eval_reports`.
- `set_tool_allowed` goes through the same rule as a client owner: read tools can be turned on, any tool can be turned off, write tools need Kynetic staff in the portal, and send tools can never be turned on.
- No MCP tool decides an approval, opens or reports a run, or sends a message.

## Questions for Abdullah
1. Q15: which model runs `quote_draft`, and who runs the paid eval to pick it? Nothing runs until a model is set and the eval passes.
2. Q16: AI disclosure wording in messages an agent drafts (counsel, DN-09). Drafts carry no disclosure line today.
3. Q17: the JSON action protocol is used; a native tool-calling adapter waits until the protocol proves unreliable.
4. Q21: pass bar is 0.85 overall and every compliance-trap case must pass. Confirm.
5. Should an approved message draft send from the approvals inbox with one press, or open the conversation for a last edit first?
6. Spec section 7 left a `send_message` MCP tool open. It is not built: every MCP write says "Sends nothing" today and `POST /api/service/messages/send` stays without a tool. Should Claude ever send through MCP, and if so only with a person's yes in the portal?
7. Turning on a write tool (for example a calendar create) is staff-only in the portal and refused through the API. Confirm, or say which write tools a client token may turn on.

## Leftovers thread (2026-12-17): the two screens part 1 left unbuilt

- Client "AI runs" (SPEC-4-07 section 10): Settings > AI runs (`/dashboard/settings/ai-runs`) and one
  run (`/dashboard/settings/ai-runs/{id}`). Steps in plain words, cost in dollars, status, the
  checkpoint card while a run waits, the capped and failed messages, live reload while a run works.
  Anyone who may read the business's data sees it. Read-only: nothing on it approves, sends or
  changes anything.
- Owner "Recipe quality" (SPEC-4-09 section 10): Admin > Settings > Recipe quality
  (`/admin/settings/recipe-quality`). Each recipe version with its model, reports (pass rate, failed
  cases with reasons, model, date, out-of-date marker) and approval. Approve and Revoke call the
  existing `approveRecipeVersion` and `revokeRecipeApproval`; only a Kynetic admin sees the buttons,
  a VA can look. Approve shows only for a passing report run on the current prompt and model, so
  with no model chosen (Q15) nothing can be approved yet.
- Not built, still waiting on Abdullah (question 5 above): the screen that approves or declines a
  checkpoint and the screen that sends an approved message draft. The run page says a person has to
  approve and that nothing has been sent, without a button.
- Tests: `tests/integration/agent-views.test.ts`, `tests/e2e/agent-pages.spec.ts`. Neither spec has an
  acceptance id for these screens, so the titles carry none.
