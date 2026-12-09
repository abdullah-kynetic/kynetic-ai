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
