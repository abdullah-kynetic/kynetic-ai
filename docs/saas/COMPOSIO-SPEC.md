# Composio spec: per-client tool connections (DN-24)

Status: approved by Abdullah 2026-12-15 as part of the build plan. Planning only until its build thread (T4-B) runs.

## Decision
One Composio sub-account per client. The AI reaches each client's connected tools over MCP through Composio. Only the tools a client actually uses are enabled. **Anything that sends (SMS, email, calls) never goes through Composio directly: it goes through the portal's outbound gate and `OUTBOUND_ENABLED`.**

## Why
Clients use different tools (calendars, accounting, CRMs, spreadsheets-free storage, project tools). Building each integration ourselves is slow; Composio gives OAuth, token storage and a tool catalog. Per-client isolation keeps one client's credentials and data away from another's.

## Rules (each becomes a test)
1. **One sub-account per client.** The mapping `tenant_id -> composio_sub_account_id` lives in the portal (`client_tool_connections`). A tenant can never call a tool through another tenant's sub-account (test: tenant A token with tenant B sub-account id is refused).
2. **Allowed-tools list per client.** A table `client_allowed_tools(tenant_id, toolkit, tool, enabled, enabled_by, enabled_at)`. Default is none. The AI runtime only receives tools on the list. A call to a tool not on the list is refused and logged as a run step.
3. **Read and write tools are separate toggles.** Write tools (create, update, delete in the client's systems) start disabled and need the owner's explicit toggle plus an audit row.
4. **Sends are blocked here.** Composio tools whose effect is to send a message, email or place a call to a person (Gmail send, Slack post to a customer, SMS, voice) are never enabled for the AI. The same effect is only available through portal send endpoints, which apply `checkOutbound` (kill switch, pauses, caps, consent, DNC, quiet hours) and `OUTBOUND_ENABLED`. A test lists the toolkit's send-type tools and asserts none are in any allowed list.
5. **Secrets stay out of the portal DB and logs.** Composio holds the OAuth tokens. The portal stores ids and status only. The Composio API key lives in the environment (never in git, never printed). Step payloads are redacted (`OBSERVABILITY-AND-DATA-VIEWER-SPEC.md`, section 7).
6. **Every tool call is a Run step** with toolkit, tool, tenant, duration, redacted input and output, and result status, so the client and Abdullah can see it.
7. **Disconnect and offboarding:** removing a client revokes the sub-account connections and clears the mapping; verified by a test and a runbook step.
8. **Cost and rate limits** per client (calls per day), shown in usage; exceeding stops the AI and alerts.
9. **Failure modes:** Composio down (AI continues without that tool, shows "tool unavailable", queues nothing that sends), expired OAuth (status "needs reconnect", client sees it), toolkit removed (disabled automatically).

## Data model (migration in Phase 4 only)
`client_tool_connections(id, tenant_id, composio_sub_account_id, status, created_at)`, `client_allowed_tools(...)` as above, RLS forced, tenant-scoped, append-only change history through `audit_log`.

## Screens
Client settings, "Connected tools": list of toolkits, connect button (Composio OAuth), per-tool toggles with read/write groups and a plain-language note. Owner view shows all clients' connections and last failure. Nothing here shows a secret.

## Acceptance
- SPEC-COMP-A1 tenant isolation of sub-accounts; A2 default no tools; A3 disallowed tool refused and logged; A4 no send-type tool can be enabled (test over the catalog); A5 offboarding revokes; A6 Composio outage degrades without sending; A7 no secret in DB, logs or step payloads (property test).

## Open items to verify before the build thread
Composio's current API for sub-accounts (called "entities" or "users" in their docs), MCP transport, pricing at our volume, and the tool names in each toolkit [K]. Facts are unverified until read from current Composio documentation.
