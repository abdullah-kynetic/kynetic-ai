# SPEC-4-01 to SPEC-4-06: portal workflow engine (deferred design note)

Status: **deferred**. DN-06 (answered 2026-12-11, restated 2026-12-15): n8n self-hosted runs the first clients' automations; business logic stays in the portal; n8n only orchestrates and calls portal endpoints and Composio; n8n is replaced by our own code after the first few clients; clients never log into n8n or build workflows. So no full specs now. This note records only what the Stage 1 specs must not make harder.

| Spec | Deferred design stance |
|---|---|
| 4-01 Trigger catalog | The Stage 1 event catalog (SPEC-4-S1-02) is the seed. Every event has a typed payload schema; the portal engine will subscribe to the same `emitEvent` names. |
| 4-02 Action catalog | Actions are service functions (send through gate, tag, task, book, invoice draft). n8n calls them through the service API; the engine will call them in-process. One definition each, so replacing n8n is a transport change. |
| 4-03 Workflow data model | Recipes are code plus `automations.config` (SPEC-4-S1-03), not user-editable graphs. Versioned definitions and per-step run records come from O-1 `runs/run_steps`; a separate `workflow_*` family is only added if recipes outgrow code. |
| 4-04 Runner | Extends `automation.step` (pg-boss `jobs/queues.ts`). Requirements already fixed by PHASE-4: idempotency per (recipe, trigger event, contact), cancel on reply or opt-out (`consent.changed`, `message.received`), loop guard, per-tenant concurrency. |
| 4-05 Builder UI | Not planned. Clients never build workflows (DN-25). An owner-only dry-run view ("what would send and why would the gate block it") is the only part kept, and it is already covered by `dryRun` in SPEC-4-S1-01. |
| 4-06 Templates | The niche recipes (S1 to S22 in NICHE-SYSTEMS-SPEC) are written as SOPs first (ICM stage folders, T4-D), then parameterized recipes. They become importable definitions only when the engine is built. |

**Move trigger** (DN-06 2026-12-15): replace n8n after the first few clients. The earlier numeric triggers in PHASE-4 are superseded. Cheap exit is protected by four rules: no keys in n8n, SOP first, shared parameterized workflows, n8n never writes the database directly.

**n8n license** (still open, [K]): the Sustainable Use License likely limits hosting for multiple clients as a service; get the written answer from n8n before the third client (PHASE-4 note). Existing workflows hold their own Gmail and Sheets credentials (`n8n/CREDENTIALS.md` [code]); those predate rule 1 and must not be reused for client sends.
