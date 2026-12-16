# Phase 4: Workflow builder and agents

Goal: replace the SMS-only automation steps with a real trigger, condition and action model that clients and staff can edit, and run AI agents inside it with human checkpoints. Estimate 5 to 7 weeks [proposal].

Entry: Phases 1 to 3 exit (the actions it orchestrates must exist and be proven); DN-06 (in-portal engine vs n8n). Assumes recommendation C.

## Why this is late

An engine over unproven actions hides failures behind a nice canvas. By now the actions (send text, send email, create appointment, create invoice, tag, task, webhook) each have specs and smoke tests.

## Agentic versus linear (project principle)

Linear automation = event, condition, fixed steps (missed call, text back, wait, check reply). Agentic = a model reasons, calls tools, loops, and self-checks (quote drafting, deficiency-to-repair proposals, compliance report prep). The engine supports both; each agent step declares its perception inputs, reasoning model, allowed actions (tool allow-list), and feedback check, and states its human checkpoint.

## Specs

| Spec id | Module | Summary |
|---|---|---|
| SPEC-4-01 | Trigger catalog | Events already emitted (`lead.created` and others), plus schedule, inbound message, form submit, payment, appointment state, tag change, webhook in; each with a typed payload |
| SPEC-4-02 | Action catalog | Send text, send email, call, create task, tag, move deal stage, book, create invoice (checkpoint), webhook out, wait, branch, stop; each action goes through the gate where it contacts someone |
| SPEC-4-03 | Workflow data model | Versioned definitions, draft vs published, run records, per-step results, idempotency key per (workflow, trigger event, contact) |
| SPEC-4-04 | Runner | Extends `automation.step`; delays via pg-boss; exactly-once effect through idempotency; cancel on contact reply or opt-out; loop guard; per-tenant concurrency |
| SPEC-4-05 | Builder UI | Visual editor, test mode with a dry run that shows what would send and why the gate would block, version history, rollback |
| SPEC-4-06 | Templates | The niche recipes (S1 to S22) as importable definitions, part of snapshots |
| SPEC-4-07 | Agent runtime | OpenRouter only [memory]; model per step; token and cost caps per tenant (LLM cap exists [code]); prompt and output stored; tool allow-list enforced server side; refusal and timeout paths |
| SPEC-4-08 | Human checkpoints | Inbox of pending approvals; mandatory for money, legal exposure, licensed sign-off, first message to a new audience |
| SPEC-4-09 | Evaluation | A fixed test set per agent recipe with expected behavior, run before publishing a version |
| SPEC-4-10 | MCP and API parity | Workflows readable and togglable through the service API and MCP with scopes |

## Data model sketch

`workflows`, `workflow_versions`, `workflow_runs`, `workflow_run_steps`, `approvals`, `agent_runs` (model, tokens, cost, tool calls). The existing `automations` rows migrate to workflow definitions with a one-way migration and a rollback copy.

## Acceptance (examples)

| Id | Acceptance | Level |
|---|---|---|
| SPEC-4-04-A1 | A trigger delivered twice runs the workflow once | flow |
| SPEC-4-04-A2 | A contact reply cancels pending delayed steps | flow |
| SPEC-4-02-A1 | A "send text" action to an opted-out contact is refused by the gate and the run shows the reason | flow |
| SPEC-4-07-A1 | An agent calling a tool outside its allow-list is refused and logged | integration |
| SPEC-4-08-A1 | A workflow reaching a money action pauses until approved and does nothing if not approved | flow |
| SPEC-4-09-A1 | A recipe version whose evaluation set fails cannot be published | integration |

## Failure modes

Model returns malformed output; model unavailable; runaway loop (step limit); cost cap hit mid-run; definition edited while runs are in flight (runs pin their version); trigger storms from an import (backpressure).

## Exit gate

A client-built automation runs end to end with every action gated and a visible run log; all niche recipes imported and dry-run clean.

## Stage 1: n8n runs, portal gates (added 2026-12-11, from DN-06)
Decision: for the first clients, n8n runs the automations and the portal decides whether anything may go out. The portal engine (SPEC-4-01 to 4-06) is built later and the recipes move into it. SPEC-4-07 to 4-10 (agents, human checkpoints, evaluation, parity) still apply to whichever engine runs them.

**Four rules (do not break):**
1. n8n holds no provider keys (no Twilio, Resend, Stripe or processor keys). Every send, call, charge and booking goes through a portal endpoint that applies `checkOutbound` (kill switch, pauses, caps, consent, DNC, quiet hours).
2. The SOP is written first (the ICM stage folder for that niche system), then the workflow is built from it. No workflow without a written SOP and test cases.
3. Shared parameterized workflows, not one hand-built workflow per client. A recipe takes the client's settings as inputs; the settings and the run logs live in the portal, not in n8n.
4. n8n never writes client data directly to the database. It reads and writes through the service API with a per-client token and scopes.

**Portal work this needs (each becomes a spec before any build):**
- A send endpoint with a new `messages:send` scope that wraps the gate, with idempotency keys and a returned decision (allowed or denied, rule code, rule version).
- A signed outbound event hook so n8n starts from portal events instead of polling.
- A recipe-settings read endpoint per client.
- A run log-back endpoint so each n8n execution appears in the Runs viewer (`OBSERVABILITY-AND-DATA-VIEWER-SPEC.md`, O-6), carrying the `run_id` and correlation id.
- Tests: n8n cannot send around the gate (a flow test with no keys in n8n); a denied send leaves a visible reason; a duplicate trigger runs once.
Estimate from the Dec 10 code read: about one to two weeks of portal work. Not committed until the spec is approved.

**License check before the third client.** n8n's Sustainable Use License allows internal business use and consulting, but hosting several clients' workflows on one n8n instance as a service probably needs a commercial license. Ask n8n (license@n8n.io) in writing, with the exact setup, before the third client goes on it. Until the answer arrives, keep each client's recipes within what we operate for them under our own account and do not give clients n8n logins. Facts are [K] until the reply is in hand.

**Move trigger (when to move recipes into the portal engine).** Move when any one of these is true: (a) the n8n license answer requires a paid plan that costs more than building the engine, (b) three or more clients run the same recipe and the parameterization is stable, (c) n8n execution failures or restarts cause a missed send twice in one month, or (d) clients need to edit their own automations in the portal. Until then, do not build the portal engine. The first recipes to move are the ones with the most volume.
