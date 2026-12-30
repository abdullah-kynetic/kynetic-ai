// KOS-183: offline permission tests for the portal MCP server on main (mcp/server.ts, mcp/tools.ts,
// mcp/http-handler.ts). Ported from KOS-140 (mcp-tool-guard.test.ts) and adapted to main, which has
// auth modes (client / agency / platform), an optional admin key and an HTTP front door.
// Synthetic slugs and dummy tokens only. The global fetch is replaced with a function that fails the test,
// and every portal call goes to a fake fetch, so an unmocked network call cannot pass.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOOLS, type ToolDefinition } from '../../../mcp/tools';
import { callTool, configFromEnv, handleRequest, type ServerConfig } from '../../../mcp/server';
import { handleHttp, type HttpConfig } from '../../../mcp/http-handler';

const TOKEN_A = 'dummy-token-synthetic-a-0123456789';
const TOKEN_C = 'dummy-token-synthetic-c-0123456789';
const ADMIN = `kad_${'1'.repeat(16)}_${'2'.repeat(64)}`;
const ACCESS = 'dummy-access-token-0123456789abcdef0123';
const UUID = '11111111-1111-4111-8111-111111111111';
const KEY = 'idem-key-0001';

type Call = { url: string; init: RequestInit };
const realFetch = globalThis.fetch;
const hdr = (c: Call) => c.init.headers as Record<string, string>;

function harness(opts: { status?: number; body?: string; admin?: boolean } = {}) {
  const calls: Call[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(opts.body ?? '{"ok":true}', { status: opts.status ?? 200 });
  }) as unknown as typeof fetch;
  // synthetic-a and synthetic-c have tokens. synthetic-b is deliberately unregistered.
  const cfg: ServerConfig = {
    portalUrl: 'https://portal.invalid/',
    tokens: { 'synthetic-a': TOKEN_A, 'synthetic-c': TOKEN_C },
    ...(opts.admin ? { adminKey: ADMIN } : {}),
    fetch: fake
  };
  return { cfg, calls };
}

beforeEach(() => {
  globalThis.fetch = (async (url: unknown) => {
    throw new Error(`Unmocked network call to ${String(url)}`);
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

function sample(prop: Record<string, unknown>): unknown {
  if (Array.isArray(prop.enum)) return prop.enum[0];
  if (prop.type === 'array') return [sample((prop.items ?? { type: 'string' }) as Record<string, unknown>)];
  if (prop.type === 'integer' || prop.type === 'number') return (prop.minimum as number | undefined) ?? 1;
  if (prop.type === 'boolean') return true;
  if (prop.format === 'uuid') return UUID;
  if (prop.format === 'date-time') return '2026-01-01T00:00:00.000Z';
  if (prop.format === 'date') return '2026-01-01';
  if (prop.pattern === '^[A-Za-z0-9_-]{8,128}$') return KEY;
  return 'x';
}
function validArgs(t: ToolDefinition, client = 'synthetic-a'): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const r of t.inputSchema.required) args[r] = sample(t.inputSchema.properties[r]);
  if (t.name === 'get_kpi_summary') args.clients = [client];
  else if (t.auth !== 'platform' && t.name !== 'list_clients') args.client = client;
  return args;
}
const clientAuth = TOOLS.filter((t) => t.auth === 'client' && t.name !== 'list_clients');
const agencyAuth = TOOLS.filter((t) => t.auth === 'agency');
const platformAuth = TOOLS.filter((t) => t.auth === 'platform');
const writes = TOOLS.filter((t) => t.access === 'write');

describe('guard: the network is blocked unless a test supplies a fake', () => {
  it('the global fetch fails the test when called', async () => {
    await expect(globalThis.fetch('https://example.invalid/')).rejects.toThrow('Unmocked network call');
  });
  it('a config without a fake fetch reaches the blocked global, never the network', async () => {
    const cfg: ServerConfig = { portalUrl: 'https://portal.invalid', tokens: { 'synthetic-a': TOKEN_A } };
    const res = await handleRequest(cfg, {
      id: 1,
      method: 'tools/call',
      params: { name: 'get_client', arguments: { client: 'synthetic-a' } }
    });
    expect(JSON.stringify(res)).toContain('failed before a portal response was read');
    expect(JSON.stringify(res)).not.toContain(TOKEN_A);
  });
  it('the tool set is the one this suite was written against', () => {
    expect(TOOLS.length).toBeGreaterThan(200);
    expect(clientAuth.length).toBeGreaterThan(100);
    expect(agencyAuth.length).toBeGreaterThan(0);
    expect(platformAuth.length).toBeGreaterThan(0);
  });
});

describe('client isolation: only synthetic-a (and synthetic-c) registered, no admin key', () => {
  it('get_client for synthetic-a reaches the fake portal with only synthetic-a token', async () => {
    const { cfg, calls } = harness();
    const res = await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    expect(res.isError).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://portal.invalid/api/service/tenant');
    expect(hdr(calls[0]).Authorization).toBe(`Bearer ${TOKEN_A}`);
    expect(hdr(calls[0])['X-Kynetic-Client']).toBeUndefined();
    expect(JSON.stringify(calls[0])).not.toContain(TOKEN_C);
  });

  it.each(clientAuth.map((t) => [t.name, t] as const))(
    '%s refuses unregistered synthetic-b before any fetch',
    async (_n, tool) => {
      const { cfg, calls } = harness();
      const res = await callTool(cfg, tool.name, validArgs(tool, 'synthetic-b'));
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain('synthetic-b');
      expect(calls).toHaveLength(0);
    }
  );

  it.each(['', 'Synthetic-A', 'synthetic a', '../synthetic-a', 'synthetic-a/../x', 'synthetic-a?x=1', '-a', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'])(
    'malformed or inherited-looking client %j is refused before any fetch',
    async (slug) => {
      const { cfg, calls } = harness();
      const res = await callTool(cfg, 'get_client', { client: slug });
      expect(res.isError).toBe(true);
      expect(calls).toHaveLength(0);
    }
  );

  it('non-string client values are refused before any fetch', async () => {
    const { cfg, calls } = harness();
    for (const bad of [null, 5, ['synthetic-a'], { a: 1 }, true]) {
      const res = await callTool(cfg, 'get_client', { client: bad });
      expect(res.isError).toBe(true);
    }
    expect(calls).toHaveLength(0);
  });

  it('path ids are URL-encoded so they cannot escape the route', async () => {
    const { cfg, calls } = harness();
    await callTool(cfg, 'get_contact', { client: 'synthetic-a', id: '../../tenant?x=1#y' });
    expect(calls[0].url).toBe('https://portal.invalid/api/service/contacts/..%2F..%2Ftenant%3Fx%3D1%23y');
  });

  it('list_clients lists the registered slugs, sorted, with no portal call and no token', async () => {
    const { cfg, calls } = harness();
    const res = await callTool(cfg, 'list_clients', {});
    expect(JSON.parse(res.content[0].text)).toEqual({ clients: ['synthetic-a', 'synthetic-c'] });
    expect(res.content[0].text).not.toContain('dummy-token');
    expect(calls).toHaveLength(0);
  });
});

describe('inherited object property names as client identifiers', () => {
  // DEFECT D-1 (observed on main): cfg.tokens is a plain object and "constructor" matches the slug pattern
  // /^[a-z0-9][a-z0-9-]{0,63}$/, so cfg.tokens['constructor'] is Object (truthy) and passes the lookup.
  it('OBSERVED: a call for "constructor" is NOT refused and reaches the fake portal (no admin key)', async () => {
    const { cfg, calls } = harness();
    const res = await callTool(cfg, 'get_client', { client: 'constructor' });
    expect(calls).toHaveLength(1);
    expect(res.isError).toBeUndefined();
  });

  it('OBSERVED: the Authorization header for "constructor" is the stringified Object function, not a token', async () => {
    const { cfg, calls } = harness();
    await callTool(cfg, 'get_client', { client: 'constructor' });
    const auth = hdr(calls[0]).Authorization;
    expect(auth).toMatch(/^Bearer function Object\(\)/);
    expect(auth).not.toContain(TOKEN_A);
    expect(auth).not.toContain(TOKEN_C);
  });

  it('OBSERVED: "constructor" also wins over the admin key (no X-Kynetic-Client header sent)', async () => {
    const { cfg, calls } = harness({ admin: true });
    await callTool(cfg, 'get_client', { client: 'constructor' });
    expect(calls).toHaveLength(1);
    expect(hdr(calls[0]).Authorization).toMatch(/^Bearer function Object/);
    expect(hdr(calls[0])['X-Kynetic-Client']).toBeUndefined();
    expect(JSON.stringify(calls[0])).not.toContain(ADMIN);
  });

  it('OBSERVED: every client-auth tool lets "constructor" through to the fake portal', async () => {
    for (const tool of clientAuth) {
      const { cfg, calls } = harness();
      const res = await callTool(cfg, tool.name, validArgs(tool, 'constructor'));
      expect(res.isError, tool.name).toBeUndefined();
      expect(calls, tool.name).toHaveLength(1);
    }
  });

  it('list_clients does not list "constructor", so the gap is invisible to callers', async () => {
    const { cfg } = harness();
    const res = await callTool(cfg, 'list_clients', {});
    expect(res.content[0].text).not.toContain('constructor');
  });

  // The desired behavior. Marked fails because main does not do it yet.
  it.fails('"constructor" is refused before any fetch (D-1, desired)', async () => {
    const { cfg, calls } = harness();
    const res = await callTool(cfg, 'get_client', { client: 'constructor' });
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('other inherited names do not match the slug pattern and are refused (only lowercase "constructor" matches)', async () => {
    const names = Object.getOwnPropertyNames(Object.prototype);
    const matching = names.filter((n) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(n));
    expect(matching).toEqual(['constructor']);
    for (const n of names.filter((x) => x !== 'constructor')) {
      const { cfg, calls } = harness();
      const res = await callTool(cfg, 'get_client', { client: n });
      expect(res.isError, n).toBe(true);
      expect(calls, n).toHaveLength(0);
    }
  });

  it('agency tools: "constructor" is refused without an admin key; with one it is sent as an admin client name', async () => {
    const agencyTool = agencyAuth.find((t) => t.access === 'read')!;
    const a = harness();
    const r1 = await callTool(a.cfg, agencyTool.name, validArgs(agencyTool, 'constructor'));
    expect(r1.isError).toBe(true);
    expect(a.calls).toHaveLength(0);
    const b = harness({ admin: true });
    await callTool(b.cfg, agencyTool.name, validArgs(agencyTool, 'constructor'));
    expect(hdr(b.calls[0]).Authorization).toBe(`Bearer ${ADMIN}`);
    expect(hdr(b.calls[0])['X-Kynetic-Client']).toBe('constructor');
  });
});

describe('unknown clients and multiple-client requests (get_kpi_summary)', () => {
  it('one unknown client in the list makes no call for the known one', async () => {
    const { cfg, calls } = harness();
    const res = await callTool(cfg, 'get_kpi_summary', { clients: ['synthetic-a', 'synthetic-b'] });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('synthetic-b');
    expect(calls).toHaveLength(0);
  });

  it('two known clients each use their own token, in order', async () => {
    const { cfg, calls } = harness();
    const res = await callTool(cfg, 'get_kpi_summary', { clients: ['synthetic-a', 'synthetic-c'] });
    expect(res.isError).toBeUndefined();
    expect(calls).toHaveLength(2);
    expect(hdr(calls[0]).Authorization).toBe(`Bearer ${TOKEN_A}`);
    expect(hdr(calls[1]).Authorization).toBe(`Bearer ${TOKEN_C}`);
    for (const c of calls) expect(JSON.stringify(c.init.body ?? '')).not.toContain('synthetic');
    const out = JSON.parse(res.content[0].text) as { results: { client: string }[] };
    expect(out.results.map((r) => r.client)).toEqual(['synthetic-a', 'synthetic-c']);
  });

  it('an empty list, a non-array and a missing list are refused before any fetch', async () => {
    const { cfg, calls } = harness();
    for (const bad of [[], 'synthetic-a', null, {}]) {
      const res = await callTool(cfg, 'get_kpi_summary', { clients: bad });
      expect(res.isError).toBe(true);
    }
    expect((await callTool(cfg, 'get_kpi_summary', {})).isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('a non-string or malformed element refuses the whole request before any fetch', async () => {
    const { cfg, calls } = harness();
    for (const bad of [['synthetic-a', 5], ['synthetic-a', null], ['synthetic-a', '../x'], ['synthetic-a', ['synthetic-c']]]) {
      const res = await callTool(cfg, 'get_kpi_summary', { clients: bad });
      expect(res.isError).toBe(true);
    }
    expect(calls).toHaveLength(0);
  });

  it('a duplicate client is queried twice with the same token, never another one', async () => {
    const { cfg, calls } = harness();
    await callTool(cfg, 'get_kpi_summary', { clients: ['synthetic-a', 'synthetic-a'] });
    expect(calls).toHaveLength(2);
    for (const c of calls) expect(hdr(c).Authorization).toBe(`Bearer ${TOKEN_A}`);
  });

  it('a "clients" list for any other tool is an unknown argument', async () => {
    const { cfg, calls } = harness();
    const res = await callTool(cfg, 'get_client', { client: 'synthetic-a', clients: ['synthetic-c'] });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toBe('Unknown argument "clients".');
    expect(calls).toHaveLength(0);
  });

  it('OBSERVED: "constructor" inside a clients list is sent to the fake portal (D-1 reaches the multi-client path)', async () => {
    const { cfg, calls } = harness();
    await callTool(cfg, 'get_kpi_summary', { clients: ['synthetic-a', 'constructor'] });
    expect(calls).toHaveLength(2);
    expect(hdr(calls[1]).Authorization).toMatch(/^Bearer function Object/);
  });

  it('with an admin key, an unregistered client is queried through the admin key and named in the header', async () => {
    const { cfg, calls } = harness({ admin: true });
    await callTool(cfg, 'get_kpi_summary', { clients: ['synthetic-a', 'synthetic-b'] });
    expect(calls).toHaveLength(2);
    expect(hdr(calls[0]).Authorization).toBe(`Bearer ${TOKEN_A}`);
    expect(hdr(calls[1]).Authorization).toBe(`Bearer ${ADMIN}`);
    expect(hdr(calls[1])['X-Kynetic-Client']).toBe('synthetic-b');
  });
});

describe('admin key behavior on main', () => {
  it('a client with no token falls back to the admin key and is named in X-Kynetic-Client', async () => {
    const { cfg, calls } = harness({ admin: true });
    await callTool(cfg, 'get_client', { client: 'synthetic-b' });
    expect(hdr(calls[0]).Authorization).toBe(`Bearer ${ADMIN}`);
    expect(hdr(calls[0])['X-Kynetic-Client']).toBe('synthetic-b');
  });

  it('a registered client token still wins over the admin key, with no client header', async () => {
    const { cfg, calls } = harness({ admin: true });
    await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    expect(hdr(calls[0]).Authorization).toBe(`Bearer ${TOKEN_A}`);
    expect(hdr(calls[0])['X-Kynetic-Client']).toBeUndefined();
  });

  it('with the admin key, a slug shorter than 3 characters is refused (portal header limit), even though SLUG allows it', async () => {
    const { cfg, calls } = harness({ admin: true });
    for (const s of ['a', 'ab', 'a'.repeat(41)]) {
      const res = await callTool(cfg, 'get_client', { client: s });
      expect(res.isError, s).toBe(true);
    }
    expect(calls).toHaveLength(0);
  });

  it('without an admin key, the admin fallback never happens for any unregistered client', async () => {
    const { cfg, calls } = harness();
    for (const tool of clientAuth) await callTool(cfg, tool.name, validArgs(tool, 'synthetic-b'));
    expect(calls).toHaveLength(0);
  });

  it.each(agencyAuth.map((t) => [t.name, t] as const))('agency tool %s needs the admin key (refused without, before any fetch)', async (_n, tool) => {
    const { cfg, calls } = harness();
    const res = await callTool(cfg, tool.name, validArgs(tool));
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('KYNETIC_MCP_ADMIN_KEY');
    expect(calls).toHaveLength(0);
  });

  it.each(agencyAuth.map((t) => [t.name, t] as const))('agency tool %s uses the admin key even when the client has its own token', async (_n, tool) => {
    const { cfg, calls } = harness({ admin: true });
    const res = await callTool(cfg, tool.name, validArgs(tool, 'synthetic-a'));
    expect(res.isError).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(hdr(calls[0]).Authorization).toBe(`Bearer ${ADMIN}`);
    expect(hdr(calls[0])['X-Kynetic-Client']).toBe('synthetic-a');
    expect(JSON.stringify(calls[0])).not.toContain(TOKEN_A);
  });

  it.each(platformAuth.map((t) => [t.name, t] as const))('platform tool %s needs the admin key and sends no client header', async (_n, tool) => {
    const none = harness();
    const r1 = await callTool(none.cfg, tool.name, validArgs(tool));
    expect(r1.isError).toBe(true);
    expect(none.calls).toHaveLength(0);
    const withKey = harness({ admin: true });
    const r2 = await callTool(withKey.cfg, tool.name, validArgs(tool));
    expect(r2.isError).toBeUndefined();
    expect(hdr(withKey.calls[0]).Authorization).toBe(`Bearer ${ADMIN}`);
    expect(hdr(withKey.calls[0])['X-Kynetic-Client']).toBeUndefined();
  });

  it('platform tools take no client argument', async () => {
    const { cfg, calls } = harness({ admin: true });
    const res = await callTool(cfg, platformAuth[0].name, { ...validArgs(platformAuth[0]), client: 'synthetic-a' });
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('the admin key never appears in any result, list, or error, including a portal error that does not echo it', async () => {
    const { cfg } = harness({ admin: true, status: 500, body: 'upstream failure' });
    const out = JSON.stringify([
      await handleRequest(cfg, { id: 1, method: 'initialize' }),
      await handleRequest(cfg, { id: 2, method: 'tools/list' }),
      await callTool(cfg, 'list_clients', {}),
      await callTool(cfg, 'get_client', { client: 'synthetic-b' }),
      await callTool(cfg, platformAuth[0].name, validArgs(platformAuth[0]))
    ]);
    expect(out).not.toContain(ADMIN);
    expect(out).not.toContain('kad_');
  });

  it('configFromEnv: a malformed admin key, short token, bad slug and non-object registry are refused without echoing secrets', () => {
    const bad = 'kad_nothex';
    expect(() => configFromEnv({ KYNETIC_MCP_ADMIN_KEY: bad })).toThrow(/not a valid admin key/);
    try {
      configFromEnv({ KYNETIC_MCP_ADMIN_KEY: bad });
    } catch (e) {
      expect(String(e)).not.toContain(bad);
    }
    expect(() => configFromEnv({ KYNETIC_MCP_TOKENS: JSON.stringify({ 'synthetic-a': 'short' }) })).toThrow(/too short/);
    expect(() => configFromEnv({ KYNETIC_MCP_TOKENS: JSON.stringify({ 'Bad Slug': TOKEN_A }) })).toThrow(/not valid/);
    expect(() => configFromEnv({ KYNETIC_MCP_TOKENS: '[]' })).toThrow(/JSON object/);
    expect(() => configFromEnv({ KYNETIC_MCP_TOKENS: '{nope' })).toThrow(/not valid JSON/);
    const ok = configFromEnv({ KYNETIC_MCP_ADMIN_KEY: ` ${ADMIN} `, KYNETIC_MCP_TOKENS: JSON.stringify({ 'synthetic-a': TOKEN_A }) });
    expect(ok.adminKey).toBe(ADMIN);
  });

  it('configFromEnv: a token registry that names "constructor" is accepted (same gap, config side)', () => {
    const cfg = configFromEnv({ KYNETIC_MCP_TOKENS: JSON.stringify({ constructor: TOKEN_A }) });
    expect(Object.keys(cfg.tokens)).toEqual(['constructor']);
  });
});

describe('writes need an idempotency key', () => {
  it('there are write tools to test', () => expect(writes.length).toBeGreaterThanOrEqual(5));

  it.each(writes.map((t) => [t.name, t] as const))('%s without idempotencyKey is refused before any fetch', async (_n, tool) => {
    const { cfg, calls } = harness({ admin: true });
    const args = validArgs(tool);
    delete args.idempotencyKey;
    const res = await callTool(cfg, tool.name, args);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('idempotencyKey');
    expect(calls).toHaveLength(0);
  });

  it.each(writes.map((t) => [t.name, t] as const))('%s with a valid key sends Idempotency-Key and keeps it out of the body', async (_n, tool) => {
    const { cfg, calls } = harness({ admin: true });
    const res = await callTool(cfg, tool.name, validArgs(tool));
    expect(res.isError).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(hdr(calls[0])['Idempotency-Key']).toBe(KEY);
    expect(String(calls[0].init.body ?? '')).not.toContain(KEY);
  });

  it('reads never send an Idempotency-Key', async () => {
    const { cfg, calls } = harness();
    await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    expect(hdr(calls[0])['Idempotency-Key']).toBeUndefined();
  });

  it('a repeated write sends the same key and the same body each time, one fetch per call', async () => {
    const { cfg, calls } = harness();
    const args = { client: 'synthetic-a', title: 'Synthetic task', idempotencyKey: 'repeat-key-42' };
    await callTool(cfg, 'create_task', args);
    await callTool(cfg, 'create_task', args);
    expect(calls).toHaveLength(2);
    for (const c of calls) expect(hdr(c)['Idempotency-Key']).toBe('repeat-key-42');
    expect(calls[0].init.body).toBe(calls[1].init.body);
  });

  // D-2: the schema pattern (8 to 128 of [A-Za-z0-9_-]) is advertised but the server never enforces it.
  it('OBSERVED (D-2 exists on main): malformed idempotency keys are forwarded to the fake portal', async () => {
    const bads = ['short', 'has space!!', 'x'.repeat(129), 12345678, ''];
    for (const bad of bads) {
      const { cfg, calls } = harness();
      const res = await callTool(cfg, 'create_task', { client: 'synthetic-a', title: 't', idempotencyKey: bad });
      expect(res.isError, String(bad)).toBeUndefined();
      expect(calls, String(bad)).toHaveLength(1);
      // An empty key is falsy, so the write goes out with NO Idempotency-Key header at all.
      expect(hdr(calls[0])['Idempotency-Key']).toBe(bad === '' ? undefined : String(bad));
    }
  });

  it.fails('a malformed idempotency key is refused before any fetch (D-2, desired)', async () => {
    const { cfg, calls } = harness();
    for (const bad of ['short', 'has space!!', 'x'.repeat(129), 12345678, '']) {
      await callTool(cfg, 'create_task', { client: 'synthetic-a', title: 't', idempotencyKey: bad });
    }
    expect(calls).toHaveLength(0);
  });

  it('a missing key as the literal text "undefined" is not produced: undefined is refused as missing', async () => {
    const { cfg, calls } = harness();
    const res = await callTool(cfg, 'create_task', { client: 'synthetic-a', title: 't', idempotencyKey: undefined });
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('the destructive tools are writes and require a key', () => {
    for (const n of ['delete_contact', 'delete_task', 'merge_contacts', 'bulk_contact_action']) {
      const t = TOOLS.find((x) => x.name === n);
      if (!t) continue;
      expect(t.access).toBe('write');
      expect(t.inputSchema.required).toContain('idempotencyKey');
    }
  });
});

describe('no tool can change the runtime flags', () => {
  const FLAGS = /provider[_-]?mode|outbound[_-]?enabled/i;

  it('no tool name, title, route or input name targets PROVIDER_MODE or OUTBOUND_ENABLED', () => {
    for (const t of TOOLS) {
      const surface = [t.name, t.title, t.route?.path ?? '', ...Object.keys(t.inputSchema.properties)].join(' ');
      expect(surface, t.name).not.toMatch(FLAGS);
    }
  });

  it.each(['PROVIDER_MODE', 'OUTBOUND_ENABLED', 'providerMode', 'outboundEnabled'])(
    'passing %s to any tool is refused as an unknown argument before any fetch',
    async (key) => {
      const { cfg, calls } = harness({ admin: true });
      for (const t of TOOLS) {
        const res = await callTool(cfg, t.name, { ...validArgs(t), [key]: 'live' });
        expect(res.isError, t.name).toBe(true);
        expect(res.content[0].text).toContain(`Unknown argument "${key}"`);
      }
      expect(calls).toHaveLength(0);
    }
  );
});

describe('unknown arguments and tools are refused', () => {
  it.each(TOOLS.map((t) => [t.name, t] as const))('%s refuses an unknown argument before any fetch', async (_n, tool) => {
    const { cfg, calls } = harness({ admin: true });
    const res = await callTool(cfg, tool.name, { ...validArgs(tool), surprise: 1 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toBe('Unknown argument "surprise".');
    expect(calls).toHaveLength(0);
  });

  it('an unknown or inherited tool name is refused before any fetch', async () => {
    const { cfg, calls } = harness({ admin: true });
    for (const name of ['', 'run_sql', 'toString', 'constructor', '__proto__', 'set_provider_mode']) {
      const res = await callTool(cfg, name, { client: 'synthetic-a' });
      expect(res.isError, name).toBe(true);
    }
    expect(calls).toHaveLength(0);
  });

  it('a tool named "constructor" through JSON-RPC is a tool error, not a crash', async () => {
    const { cfg } = harness();
    const res = (await handleRequest(cfg, { id: 1, method: 'tools/call', params: { name: 'constructor', arguments: {} } })) as {
      result: { isError: boolean };
    };
    expect(res.result.isError).toBe(true);
  });
});

describe('secrets never leak', () => {
  it('a thrown fetch error that contains the token is replaced by a generic message', async () => {
    const cfg: ServerConfig = {
      portalUrl: 'https://portal.invalid',
      tokens: { 'synthetic-a': TOKEN_A },
      fetch: (async () => {
        throw new Error(`boom Bearer ${TOKEN_A}`);
      }) as unknown as typeof fetch
    };
    const res = await handleRequest(cfg, { id: 1, method: 'tools/call', params: { name: 'get_client', arguments: { client: 'synthetic-a' } } });
    expect(JSON.stringify(res)).not.toContain(TOKEN_A);
    expect(JSON.stringify(res)).toContain('failed before a portal response was read');
  });

  it('a portal error with a clean body is reported without the token', async () => {
    const { cfg } = harness({ status: 403, body: '{"error":"missing scope"}' });
    const res = await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('403');
    expect(JSON.stringify(res)).not.toContain(TOKEN_A);
  });

  it('nothing is written to the console while handling calls', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const { cfg } = harness({ admin: true, status: 500, body: 'upstream failure' });
    await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    await callTool(cfg, 'get_client', { client: 'synthetic-b' });
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toMatch(/dummy-token|kad_/);
  });

  it('error text from the portal is capped at 2000 characters', async () => {
    const { cfg } = harness({ status: 500, body: 'e'.repeat(10_000) });
    const res = await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    expect(res.content[0].text.length).toBeLessThan(2100);
  });

  // D-3: the portal error body is passed through unredacted (capped), so a portal or proxy that echoes
  // the Authorization header would hand the token (or admin key) to the caller.
  it('OBSERVED (D-3 exists on main): an echoed client token in a portal error body is returned to the caller', async () => {
    const { cfg } = harness({ status: 401, body: `Invalid credentials: Bearer ${TOKEN_A}` });
    const res = await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    expect(res.isError).toBe(true);
    expect(JSON.stringify(res)).toContain(TOKEN_A);
  });

  it('OBSERVED (D-3 exists on main): an echoed admin key in a portal error body is returned to the caller', async () => {
    const { cfg } = harness({ admin: true, status: 401, body: `denied Bearer ${ADMIN}` });
    const res = await callTool(cfg, 'get_client', { client: 'synthetic-b' });
    expect(JSON.stringify(res)).toContain(ADMIN);
  });

  it.fails('a portal error body that echoes the token is redacted (D-3, desired)', async () => {
    const { cfg } = harness({ status: 401, body: `Invalid credentials: Bearer ${TOKEN_A}` });
    const res = await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    expect(JSON.stringify(res)).not.toContain(TOKEN_A);
  });
});

describe('HTTP front door (mcp/http-handler.ts)', () => {
  function http() {
    const { cfg, calls } = harness({ admin: true });
    const hc: HttpConfig = { server: cfg, accessToken: ACCESS };
    return { hc, calls };
  }
  const post = (body: unknown, auth?: string, path = '/mcp') =>
    new Request(`https://mcp.invalid${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
      body: JSON.stringify(body)
    });
  const callBody = (client: string) => ({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'get_client', arguments: { client } }
  });

  it('refuses a missing, wrong or admin-key bearer with 401 and makes no portal call', async () => {
    const { hc, calls } = http();
    for (const a of [undefined, 'Bearer nope', `Bearer ${ADMIN}`, `Bearer ${ACCESS}x`, 'Basic abc']) {
      const res = await handleHttp(hc, post(callBody('synthetic-a'), a));
      expect(res.status, String(a)).toBe(401);
    }
    expect(calls).toHaveLength(0);
  });

  it('with the access token, synthetic-a reaches the fake portal with only its own token', async () => {
    const { hc, calls } = http();
    const res = await handleHttp(hc, post(callBody('synthetic-a'), `Bearer ${ACCESS}`));
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(hdr(calls[0]).Authorization).toBe(`Bearer ${TOKEN_A}`);
    const text = await res.text();
    expect(text).not.toContain(TOKEN_A);
    expect(text).not.toContain(ADMIN);
    expect(text).not.toContain(ACCESS);
  });

  it('OBSERVED: "constructor" over HTTP behaves as in stdio (reaches the fake portal) once authenticated', async () => {
    const { hc, calls } = http();
    await handleHttp(hc, post(callBody('constructor'), `Bearer ${ACCESS}`));
    expect(calls).toHaveLength(1);
    expect(hdr(calls[0]).Authorization).toMatch(/^Bearer function Object/);
  });

  it('the path token is refused unless allowPathToken is on', async () => {
    const { hc, calls } = http();
    const off = await handleHttp(hc, post(callBody('synthetic-a'), undefined, `/mcp/${ACCESS}`));
    expect(off.status).toBe(401);
    const on = await handleHttp({ ...hc, allowPathToken: true }, post(callBody('synthetic-a'), undefined, `/mcp/${ACCESS}`));
    expect(on.status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  it('a batch is limited to 50 messages and an oversize body is refused, with no portal call', async () => {
    const { hc, calls } = http();
    const many = Array.from({ length: 51 }, () => callBody('synthetic-a'));
    expect((await handleHttp(hc, post(many, `Bearer ${ACCESS}`))).status).toBe(400);
    const big = await handleHttp({ ...hc, maxBodyBytes: 10 }, post(callBody('synthetic-a'), `Bearer ${ACCESS}`));
    expect(big.status).toBe(413);
    expect(calls).toHaveLength(0);
  });

  it('unknown paths are 404 and /health needs no token and returns no secrets', async () => {
    const { hc } = http();
    expect((await handleHttp(hc, new Request('https://mcp.invalid/other'))).status).toBe(404);
    const h = await handleHttp(hc, new Request('https://mcp.invalid/health'));
    expect(h.status).toBe(200);
    expect(await h.text()).toBe('{"status":"ok"}');
  });
});
