# Phase 4 specs index (thread S4, drafted 2026-12-15)

Status: **approved by Abdullah 2026-12-15 (7:15 PM PT)**, with Q1 and Q2 answered below. Nothing is built. Nothing here is built. Evidence tags: [code] read from the repo, [web] read from public docs, [K] unverified, [proposal] a design choice for Abdullah to accept.

| File | Spec id | What it covers |
|---|---|---|
| SPEC-4-S1-01-gated-send-endpoint.md | SPEC-4-S1-01 | `POST /api/service/messages/send`, scope `messages:send`, idempotent, returns allow or deny with rule code and version, dry run |
| SPEC-4-S1-02-signed-event-hook.md | SPEC-4-S1-02 | Hardens `integrations/n8n.ts` push: timestamped HMAC, run and correlation headers, wider event catalog, delivery log |
| SPEC-4-S1-03-recipe-settings.md | SPEC-4-S1-03 | Per-client recipe settings read (and owner write), registry, versioning, built on `automations.config` |
| SPEC-4-S1-04-run-log-back.md | SPEC-4-S1-04 | n8n execution reports into the O-1 Runs viewer, scope `runs:write` |
| ../../COMPOSIO-SPEC.md | SPEC-COMP | Full Composio spec (path unchanged). Verified facts vs [K] listed in section 9 |
| SPEC-4-07-agent-runtime.md | SPEC-4-07 | Bounded JSON-protocol agent loop on OpenRouter, caps, tool allow-list |
| SPEC-4-08-human-checkpoints.md | SPEC-4-08 | Approvals inbox, mandatory kinds, machines cannot approve |
| SPEC-4-09-evaluation.md | SPEC-4-09 | Fixed eval set per recipe gates approval |
| SPEC-4-10-mcp-api-parity.md | SPEC-4-10 | MCP tools for every new route, parity test |
| DEFERRED-4-01-to-4-06-portal-engine.md | SPEC-4-01..06 | Short deferred-design note (DN-06) |
| OPEN-QUESTIONS.md | | Questions for Abdullah, none blocks the draft |

## Dependencies
- Needs O-1 run recorder (S1 thread, `docs/saas/specs/phase-1/O-1-run-recorder.md`) for S1-04, 4-07, 4-08. Needs the Phase 1 autonomy-settings spec for S1-01.
- Build threads: T4-A (S1-01..04), T4-B (COMPOSIO), T4-C (4-07..4-10), T4-D (recipe SOPs). Each starts only after this spec is approved.

## Findings worth Abdullah's attention
1. A signed n8n push already exists (`crm/src/server/integrations/n8n.ts`) but signs the body only (no timestamp, replayable) and covers three events. S1-02 upgrades it.
2. The OpenRouter adapter has no native tool-calling; 4-07 uses a JSON action protocol.
3. The gate returns a reason code but no rule version; S1-01 adds `GATE_RULES_VERSION`.
4. Existing n8n workflows hold their own Gmail and Sheets credentials, which conflicts with Stage 1 rule 1 if reused for client sends.
5. `messages:send` does not exist yet; the Messages scope group text says "Sending is not offered yet".
6. Composio: deleting a session does not delete connected accounts [web], so offboarding needs an explicit revoke.

## Decisions recorded 2026-12-15
- **Q1:** migrations for Phase 4 use the range fixed in `BUILD-EXECUTION.md` section 1b: **1190 to 1219**. Order of use: 1190 recipe `config_version` columns (S1-03), 1191 `messages.source_*` and send support (S1-01), 1192 `event_hook_deliveries` (S1-02), 1193 run source columns only if O-1 does not own them (S1-04, Q10), 1195 to 1197 Composio tables, 1200 to 1205 agent runs, approvals, eval reports [proposal; the build thread may renumber inside the range].
- **Q2:** client tokens only; the owner admin key may **not** send (S1-01-A10, 4-10 `send_message`).
- Remaining open questions in OPEN-QUESTIONS.md keep their recommendations as the working answer unless Abdullah says otherwise.
