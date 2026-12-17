# T4-B build notes (Composio per-client connections)

- Provider: only the stub exists (`getToolProvider()`); the real Composio adapter waits for the key and Abdullah's approval (SPEC-COMP section 17).
- Callback route (`POST /api/tools/connections/callback`) is not built: it needs an HMAC secret env var (env.ts and secrets are a stop item). `signState`/`verifyState` are built and tested.
- `tools.health` cron, `tools:read`/`tools:write` service scopes and the MCP tools (SPEC-4-10) are not built here (shared files / other threads).
- No nav link: `config/area-nav.ts` is off limits for this thread. Page lives at `/dashboard/settings/tools`; add the link when nav is open.
- Step recording: calls go through an injectable `recordStep`; wire to O-1 once it lands. Daily cap uses table `tool_call_usage` (extra table, replaces run-step counting until O-1).
- Catalog rows (`tool_catalog_snapshot`) are written by a platform admin; none are seeded, so every tool is blocked until classified.
- Allowed-tool access class is taken from the catalog at toggle time; the wrapper re-checks the class on every call.

## T4-B2 follow-ups (2026-12-17)

- Callback route built: `GET` and `POST /api/tools/connections/callback`. The provider's return is a browser redirect [K], so `GET` is the main path; it redirects to `/dashboard/settings/tools?connect=done|pending|failed`. Off behind `COMPOSIO_CALLBACK_ENABLED` (404). `COMPOSIO_CALLBACK_SECRET` (32+ characters) signs the state; env validation refuses the flag without it. The value is Abdullah's to set (docs/STATUS.md). The connection turns active only when the provider itself reports it active, so a replayed or prefetched link cannot fake a connection. The path is a machine path in the Origin check (signed state, like unsubscribe).
- With the flag off, `POST /api/tools/connections` still sends the provider back to the settings page, as before.
- `tools.health` job: hourly (`7 * * * *`), migration 1320 adds `tool_health_tenants()` (system role only). An `auth` error or a `needs_reconnect`/`revoked` answer flips an active connection to `needs_reconnect` with an audit row and one `action_needed` notice; `down`/`rate` changes nothing. The owner alert after 3 outages in 10 minutes (section 11) is not built.
- Nav: Settings has a Connected tools tab.
- Still open: `tools:read`/`tools:write` service scopes and the SPEC-4-10 MCP tools (T4-C2), the real Composio adapter (needs the key and Abdullah's approval), `tool.*` events (audit rows only for now).
