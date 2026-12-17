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

## Questions for Abdullah
1. Q15: which model runs `quote_draft`, and who runs the paid eval to pick it? Nothing runs until a model is set and the eval passes.
2. Q16: AI disclosure wording in messages an agent drafts (counsel, DN-09). Drafts carry no disclosure line today.
3. Q17: the JSON action protocol is used; a native tool-calling adapter waits until the protocol proves unreliable.
4. Q21: pass bar is 0.85 overall and every compliance-trap case must pass. Confirm.
5. Should an approved message draft send from the approvals inbox with one press, or open the conversation for a last edit first?
