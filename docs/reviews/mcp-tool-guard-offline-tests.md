# MCP tool guard: offline tests (KOS-140)

Date: 2026-12-30. Branch: `t3/mcp-tool-guard-offline-tests`, created from `origin/claude/b1-mcp-server` (dbce287a).
Only tests and this doc changed. No application code, flags, migrations or workflows.

## What was added

`crm/tests/unit/mcp-tool-guard.test.ts` (181 cases, synthetic slugs `synthetic-a`/`synthetic-b`/`synthetic-c`, dummy tokens).
Every portal call goes to a fake `fetch` passed in the server config. The real `globalThis.fetch` is replaced in
`beforeEach` with a function that throws, so an unmocked network call fails the test (itself tested).

Covered, against `mcp/server.ts` and `mcp/tools.ts`:
- Client isolation: unregistered `synthetic-b` is refused before any fetch for all 47 client tools; mixed list in
  `get_kpi_summary` makes no call; malformed or non-string slugs refused; each call carries only its own client token; path ids are URL-encoded.
- Idempotency: every write tool refuses a missing `idempotencyKey` before any fetch; with a key, the header is sent and
  the key is not in the body; a repeated valid write sends the same `Idempotency-Key` both times; reads send none.
- Flags: no tool name, title, route or input names `PROVIDER_MODE` / `OUTBOUND_ENABLED`; passing those (or camelCase) as arguments to any tool is refused with no fetch.
- Unknown arguments, unknown tool names refused before any fetch.
- Token leakage: not in `initialize`, `tools/list`, `list_clients`, portal errors with clean bodies, thrown fetch errors, or console output; error text is capped.
- Contact and task tools call only their own `/api/service/*` route, method and host with the right bearer.

## Commands and results

```
cd crm && bunx vitest run tests/unit/mcp-tool-guard.test.ts
  Tests 178 passed | 3 expected fail (181)
cd crm && bunx vitest run tests/unit/mcp-tool-guard.test.ts tests/unit/mcp-server.test.ts tests/unit/mcp-tools.test.ts
  Test Files 3 passed (3); Tests 216 passed | 3 expected fail (219)
```

The 3 "expected fail" cases use `it.fails` and document the defects below. They turn red the day the defect is fixed,
which is the signal to flip them to normal tests.

## Defects (reported, not fixed)

- **D-1 (isolation, medium).** `callTool` checks `cfg.tokens[slug]` on a plain object. Slugs such as `constructor` pass
  the slug regex and the lookup, so a fetch is made with `Bearer <function text>`. No other client's token is exposed,
  but the "unregistered client is refused" guarantee has a hole. Fix: `Object.hasOwn(cfg.tokens, slug)` or a `Map`.
  Confirmed by a probe: `get_client` with `client: "constructor"` returned the portal reply.
- **D-2 (permission, low).** The `idempotencyKey` schema pattern (8 to 128 URL-safe chars) is advertised but the server only checks presence.
  A key like `short` or one with spaces is sent to the portal. Fix: validate the pattern in `checkArguments`.
- **D-3 (leak, low).** A portal error body is passed to the caller (capped at 2000 chars) without redaction. If a portal or
  proxy echoed the Authorization header, the dummy token would be returned. Fix: strip the bearer value from error text.
- **Doc drift (info).** The header comment in `tools.ts` still says "No delete, no bulk. Writes are the five below",
  but the file has delete, merge and bulk tools (decision 11-21, full access). `mcp/README.md` mostly says the same. The tests follow the code, not the comment.

## How this branch differs from current main (origin/main 7c9c531d)

`claude/b1-mcp-server` is **not** an ancestor of main (328 commits on main, 1429 on b1 not in main). Main already has
`mcp/server.ts`, `mcp/tools.ts`, `http.ts`, `http-handler.ts` and `deploy/`, but evolved: `tools.ts` is 4052 lines with 214 tool
entries (b1: 1115 lines, 48), `server.ts` is 267 lines (b1: 228) and adds an admin key with an `ADMIN_CLIENT_SLUG` check.
Main still looks up `cfg.tokens[slug]` directly and sets the `Idempotency-Key` header the same way, so D-1 likely still
exists there (by reading only; the tests were not run against main, config shape differs). D-2 and D-3: not confirmed on main.
This test file was written for the b1 shape and would need adapting before use on main.
