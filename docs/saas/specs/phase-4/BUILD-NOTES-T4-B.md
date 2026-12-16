# T4-B build notes (Composio per-client connections)

- Provider: only the stub exists (`getToolProvider()`); the real Composio adapter waits for the key and Abdullah's approval (SPEC-COMP section 17).
- Callback route (`POST /api/tools/connections/callback`) is not built: it needs an HMAC secret env var (env.ts and secrets are a stop item). `signState`/`verifyState` are built and tested.
- `tools.health` cron, `tools:read`/`tools:write` service scopes and the MCP tools (SPEC-4-10) are not built here (shared files / other threads).
- No nav link: `config/area-nav.ts` is off limits for this thread. Page lives at `/dashboard/settings/tools`; add the link when nav is open.
- Step recording: calls go through an injectable `recordStep`; wire to O-1 once it lands. Daily cap uses table `tool_call_usage` (extra table, replaces run-step counting until O-1).
- Catalog rows (`tool_catalog_snapshot`) are written by a platform admin; none are seeded, so every tool is blocked until classified.
- Allowed-tool access class is taken from the catalog at toggle time; the wrapper re-checks the class on every call.
