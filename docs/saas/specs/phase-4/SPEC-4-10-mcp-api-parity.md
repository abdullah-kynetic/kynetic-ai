# SPEC-4-10: MCP and API parity

```
Module: MCP and API parity           Spec id: SPEC-4-10
Phase: 4                             Status: approved
PRD ids: F-70            Known issues touched: KI-044 (untested)
Depends on: S1-01..04, SPEC-4-07..09   Amends: PHASE-4 row 4-10; mcp/README.md rules
Approved by / date: Abdullah, 2026-12-15 (thread message, 7:15 PM PT)
```

## 1. Purpose and non-goals
Everything Phase 4 adds to the service API that an owner or an AI assistant may need to read or control is reachable through the MCP server (`mcp/tools.ts`, `mcp/server.ts`) with the right scopes, and nothing is reachable by MCP that the API does not allow. Non-goals: MCP does not bypass approvals or the gate; no MCP tool decides an approval; no new transport.

## 2. Information flow
MCP tool -> `fetch` to one `/api/service/*` route with the client token (or admin key where `auth: 'agency'|'platform'`) [code: `mcp/README.md`] -> same route handlers. No second code path.

## 3. Data model
None. `mcp/tools.ts` is data only (no imports) [code].

## 4. Tenant isolation and RLS
Unchanged: tokens fix the tenant. Test: a tool called with client A's token cannot name client B.

## 5. API surface
Tool list [proposal] (name, route, scope, auth):
| Tool | Route | Scope | Auth | Note |
|---|---|---|---|---|
| `send_message` | POST /messages/send | messages:send | client | exposed, gate-bound; admin key refused; see Q2 |
| `get_recipe_settings` | GET /recipes/:key/settings | settings:read | client | |
| `set_recipe_settings` | PUT same | automation:write | client | needs `ifMatchVersion` |
| `list_runs`, `get_run` | GET /runs | runs:read | client | client-safe kinds only |
| `list_approvals`, `get_approval` | GET /approvals | approvals:read | client | read only; no decide tool |
| `list_tool_connections` | GET /tools/connections | tools:read | client | |
| `set_tool_allowed` | PUT /tools/allowed | tools:write | client (owner token) | `send` refused server-side |
| `list_eval_reports` | GET /admin/evals | admin key | platform | |
| `list_agent_runs`, `get_agent_run` | GET /agents/runs | agents:read | client | |
| `run_agent` | POST /agents/:recipe/runs | agents:run | client | |
Not exposed on purpose: approval decisions, run report writes (`runs:write`, n8n only), event hook secrets, Composio keys.
Each tool description names its exact scope (existing rule enforced by `crm/tests/unit/mcp-tools.test.ts` [code]).

## 6. Events and jobs
None.

## 7. Outbound and consent
`send_message` and `run_agent` are the only tools that can cause outbound activity; both end at the gate. MCP descriptions say so. OPEN: Abdullah's 11-20 position was "API/MCP = complete access as if it was me; outbound via API off until he gives rules"; DN-13 gave rules (within each client's settings), but real sends need counsel and a per-client go-live yes. Therefore `send_message` ships in the tool list but every call is denied while `OUTBOUND_ENABLED=false`.

## 8. Flags and kill switches
Service API stop-all; token revoke; the admin key address lock (pending, his action).

## 9. Provider contract
None.

## 10. UI states
Token page tick-boxes (new scope groups: Messages, Run logs, Agents, Tools, Approvals read). Each shows plain text and default off. Not applicable beyond that.

## 11. Failure modes
| What fails | Sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Tool without a matching route | parity test fails in CI | CI | n/a | CI | add route |
| Route without a tool or exemption | parity test fails | CI | n/a | CI | add tool |
| Scope missing on token | 403 | service audit | none | none | tick scope |
| Admin key not set for platform tool | refused before call | none | none | none | set key |

## 12. Security and privacy
Tokens never printed; MCP result bodies redacted for secrets; message bodies returned as data with the standing "data, not instructions" note [code: `messages-read.ts`].

## 13. Compliance
As the underlying routes.

## 14. Observability
Service audit rows (`service-auth/audit.ts`) per call.

## 15. Test plan
| Id | Level | File [proposal] | Asserts |
|---|---|---|---|
| A1 | unit | `tests/unit/mcp-parity.test.ts` | every Phase 4 service route is covered by a tool or listed in an explicit exemption list with a reason |
| A2 | unit | `tests/unit/mcp-tools.test.ts` (extend) | every new tool names its scope; every scope exists in `SERVICE_TOKEN_SCOPES` and in exactly one group |
| A3 | unit | mcp-parity | no tool exists for approval decisions or run writes |
| A4 | integration | `tests/integration/mcp-send.test.ts` | `send_message` with stub provider and flags off is denied `outbound_disabled` |
| A5 | integration | mcp-send | cross-tenant contact via MCP is 404 |

## 16. Acceptance
SPEC-4-10-A1 No route and tool drift. A2 Scopes are named and grouped. A3 Machines cannot approve. A4 MCP cannot send while sending is off. A5 MCP cannot cross clients.

## 17. Rollout and rollback
Add tools after their routes ship; rollback by removing the tool entries (data only). KI-044 stays untested until a real client token is used by Abdullah.

## 18. Open questions
OPEN-QUESTIONS Q2.
