# MCP permission tests on main (KOS-183)

Date: 2026-12-30. Branch: `t3/mcp-permissions-main-offline-tests`, created from `origin/main` (not `origin/work`, which is stale: Nov 18, 1,153 commits behind). Only tests and this doc changed. No application code, flag defaults or migrations.

Ported from KOS-140 (`t3/mcp-tool-guard-offline-tests:crm/tests/unit/mcp-tool-guard.test.ts`), adapted to main. Synthetic slugs and dummy tokens only; the global `fetch` is replaced by a function that fails the test, and each call goes to a fake fetch.

## What changed from KOS-140 because main differs

- Main has three auth modes (`client`, `agency`, `platform`) and an optional admin key. KOS-140's "unregistered client is refused" holds only with no admin key; with one, the admin key acts for the client (`X-Kynetic-Client`). Both cases are tested.
- Client tools on main number 71 read plus 66 write; there are also 11 agency read, 22 agency write, 20 platform read, 24 platform write (214 tools). Per-tool cases are generated from `TOOLS`, so the original 181 per-tool cases are replaced by cases that follow main's tool set.
- `get_client` routes to `/api/service/tenant` on main.
- Added HTTP front-door tests for `mcp/http-handler.ts` (`mcp/http.ts` is only a `Bun.serve` entry point and is not unit-testable without starting a server; its logic lives in `http-handler.ts`).

## Commands and results

Run in `crm/` after `bun install --frozen-lockfile`:

```
bunx vitest run tests/unit/mcp-permissions-main.test.ts tests/unit/mcp-server.test.ts tests/unit/mcp-http.test.ts tests/unit/mcp-tools.test.ts tests/unit/mcp-parity.test.ts
```

Result: 5 files passed; 804 passed, 3 expected-fail (807). The new file has 753 tests (3 of them `it.fails`). Existing `mcp-server`, `mcp-http`, `mcp-tools`, `mcp-parity` tests still pass unchanged.

## Findings

**D-1 exists on main: "constructor" is not refused.** `cfg.tokens` is a plain object and `constructor` matches the slug pattern, so `cfg.tokens['constructor']` is the `Object` function. A `get_client` call for `constructor` reaches the fake portal with `Authorization: Bearer function Object() { [native code] }`. It reaches the portal for every client-auth tool, in `get_kpi_summary` lists, over HTTP (after the access token), and it takes precedence over the admin key (no `X-Kynetic-Client` is sent). No real token is exposed (the bearer is the function's source text), so impact is low: the portal should answer 401. It is still a bypass of the "registered clients only" check and `list_clients` does not list it. It is the only inherited name that matches the pattern (verified against `Object.getOwnPropertyNames(Object.prototype)`); the rest, e.g. `toString`, `__proto__`, are refused. Fix would be `Object.hasOwn(cfg.tokens, slug)` or a null-prototype registry.

**D-2 exists on main: idempotency key format is not enforced.** The schema advertises `^[A-Za-z0-9_-]{8,128}$` but the server only checks the key is present. `short`, `has space!!`, 129 characters and the number `12345678` are forwarded as the `Idempotency-Key` header. A related edge: an empty string `''` passes the presence check, then the header is skipped because `''` is falsy, so that write goes out with no `Idempotency-Key` header at all.

**D-3 exists on main: portal error bodies are not redacted.** Error text is capped at 2000 characters but passed through. A portal or proxy that echoes `Authorization` returns the client token, or the admin key, to the MCP caller. Tested for both.

## Other behavior confirmed

- Only `synthetic-a` registered: a `get_client` call for `synthetic-a` reaches the fake portal with only its token; `synthetic-b` is refused before any fetch for all 71 client tools.
- Unknown client in a `get_kpi_summary` list: no call is made for the known ones. Two known clients use their own tokens; a duplicate is queried twice with the same token.
- Admin key: registered token wins; fallback uses admin key plus `X-Kynetic-Client` (slug must be 3 to 40 characters, stricter than the general slug); agency tools always use the admin key and refuse without one; platform tools take no client; the admin key never appears in results, lists or errors (except via D-3).
- No tool exposes `PROVIDER_MODE` or `OUTBOUND_ENABLED`, and passing them is refused as an unknown argument.
- HTTP: missing, wrong or admin-key bearer gives 401; path token only with `allowPathToken`; batches over 50 and oversized bodies are refused.

## Not verified

- Behavior of the real portal when it receives the `constructor` bearer (no live calls allowed); expected 401, not confirmed.
- `mcp/http.ts` startup itself (`Bun.serve`) was not run.
