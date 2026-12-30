// KOS-140: offline tests for client isolation and permission checks in the portal MCP server.
// Synthetic slugs and dummy tokens only. Every portal call goes to a fake fetch; the real global fetch
// is replaced with a function that fails the test, so an unmocked network call cannot pass.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOOLS, type ToolDefinition } from '../../../mcp/tools';
import { callTool, handleRequest, listTools, type ServerConfig } from '../../../mcp/server';

const TOKEN_A = 'dummy-token-synthetic-a-0123456789';
const TOKEN_B = 'dummy-token-synthetic-b-0123456789';
const UUID = '11111111-1111-4111-8111-111111111111';
const KEY = 'idem-key-0001';

type Call = { url: string; init: RequestInit };
const realFetch = globalThis.fetch;

function harness(status = 200, body = '{"ok":true}') {
  const calls: Call[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(body, { status });
  }) as unknown as typeof fetch;
  // Only synthetic-a has a token. synthetic-b is deliberately unregistered.
  const cfg: ServerConfig = {
    portalUrl: 'https://portal.invalid/',
    tokens: { 'synthetic-a': TOKEN_A, 'synthetic-c': TOKEN_B },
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

/** Builds valid arguments for a tool from its own schema. */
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
  else if (t.name !== 'list_clients') args.client = client;
  return args;
}
const clientTools = TOOLS.filter((t) => t.name !== 'list_clients');
const writes = TOOLS.filter((t) => t.access === 'write');

describe('guard: the network is blocked unless a test supplies a fake', () => {
  it('the global fetch fails the test when called', async () => {
    await expect(globalThis.fetch('https://example.invalid/')).rejects.toThrow('Unmocked network call');
  });
  it('a config without a fake fetch would reach the blocked global, never the network', async () => {
    const cfg: ServerConfig = { portalUrl: 'https://portal.invalid', tokens: { 'synthetic-a': TOKEN_A } };
    const res = await handleRequest(cfg, {
      id: 1,
      method: 'tools/call',
      params: { name: 'get_client', arguments: { client: 'synthetic-a' } }
    });
    expect(JSON.stringify(res)).toContain('failed before a portal response was read');
    expect(JSON.stringify(res)).not.toContain(TOKEN_A);
  });
});

describe('guard: client isolation', () => {
  it.each(clientTools.map((t) => [t.name, t] as const))(
    '%s refuses unregistered client synthetic-b before any fetch',
    async (_n, tool) => {
      const { cfg, calls } = harness();
      const res = await callTool(cfg, tool.name, validArgs(tool, 'synthetic-b'));
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain('synthetic-b');
      expect(calls).toHaveLength(0);
    }
  );

  it('get_kpi_summary with one unknown client in the list makes no call for the known one', async () => {
    const { cfg, calls } = harness();
    const res = await callTool(cfg, 'get_kpi_summary', { clients: ['synthetic-a', 'synthetic-b'] });
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('a call for synthetic-a carries only synthetic-a token, never the other client token', async () => {
    const { cfg, calls } = harness();
    await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TOKEN_A}`);
    expect(JSON.stringify(calls[0])).not.toContain(TOKEN_B);
  });

  it.each(['', 'Synthetic-A', 'synthetic a', '../synthetic-a', 'synthetic-a/../x', 'synthetic-a?x=1', '-a'])(
    'malformed client slug %j is refused before any fetch',
    async (slug) => {
      const { cfg, calls } = harness();
      const res = await callTool(cfg, 'get_client', { client: slug });
      expect(res.isError).toBe(true);
      expect(calls).toHaveLength(0);
    }
  );

  it('non-string client values are refused before any fetch', async () => {
    const { cfg, calls } = harness();
    for (const bad of [null, 5, ['synthetic-a'], { a: 1 }]) {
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

  // DEFECT D-1: the registry is a plain object, so inherited names pass the token lookup.
  it.fails('inherited object keys such as "constructor" are not treated as registered clients (D-1)', async () => {
    const { cfg, calls } = harness();
    for (const slug of ['constructor', 'valueof', 'tostring']) {
      await callTool(cfg, 'get_client', { client: slug });
    }
    await callTool(cfg, 'get_client', { client: 'constructor' });
    expect(calls).toHaveLength(0);
  });
});

describe('guard: writes need an idempotency key', () => {
  it('there are write tools to test', () => {
    expect(writes.length).toBeGreaterThanOrEqual(5);
  });

  it.each(writes.map((t) => [t.name, t] as const))('%s without idempotencyKey is refused before any fetch', async (_n, tool) => {
    const { cfg, calls } = harness();
    const args = validArgs(tool);
    delete args.idempotencyKey;
    const res = await callTool(cfg, tool.name, args);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('idempotencyKey');
    expect(calls).toHaveLength(0);
  });

  it.each(writes.map((t) => [t.name, t] as const))('%s with a valid key sends it as Idempotency-Key and keeps it out of the body', async (_n, tool) => {
    const { cfg, calls } = harness();
    const res = await callTool(cfg, tool.name, validArgs(tool));
    expect(res.isError).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect((calls[0].init.headers as Record<string, string>)['Idempotency-Key']).toBe(KEY);
    expect(String(calls[0].init.body ?? '')).not.toContain(KEY);
  });

  it('a repeated valid write sends the same Idempotency-Key each time, one fetch per call', async () => {
    const { cfg, calls } = harness();
    const args = { client: 'synthetic-a', title: 'Synthetic task', idempotencyKey: 'repeat-key-42' };
    await callTool(cfg, 'create_task', args);
    await callTool(cfg, 'create_task', args);
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect((c.init.headers as Record<string, string>)['Idempotency-Key']).toBe('repeat-key-42');
      expect(c.init.method).toBe('POST');
    }
    expect(calls[0].init.body).toBe(calls[1].init.body);
  });

  it('reads never send an Idempotency-Key', async () => {
    const { cfg, calls } = harness();
    await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    expect((calls[0].init.headers as Record<string, string>)['Idempotency-Key']).toBeUndefined();
  });

  // DEFECT D-2: the schema pattern (8 to 128 URL-safe characters) is advertised but never enforced.
  it.fails('a malformed idempotency key is refused before any fetch (D-2)', async () => {
    const { cfg, calls } = harness();
    for (const bad of ['short', 'has space!!', 'x'.repeat(129), 12345678, '']) {
      await callTool(cfg, 'create_task', { client: 'synthetic-a', title: 't', idempotencyKey: bad });
    }
    expect(calls).toHaveLength(0);
  });
});

describe('guard: no tool can change the runtime flags', () => {
  const FLAGS = /provider[_-]?mode|outbound[_-]?enabled/i;

  it('no tool name, title, route, input name or input description targets PROVIDER_MODE or OUTBOUND_ENABLED', () => {
    for (const t of TOOLS) {
      const surface = [t.name, t.title, t.route?.path ?? '', ...Object.keys(t.inputSchema.properties)].join(' ');
      expect(surface, t.name).not.toMatch(FLAGS);
      if (t.access === 'write') {
        expect(JSON.stringify(t.inputSchema.properties), t.name).not.toMatch(FLAGS);
      }
    }
  });

  it('no tool route is a flags, runtime or provider route', () => {
    for (const t of TOOLS) expect(t.route?.path ?? '', t.name).not.toMatch(/flag|runtime|provider|outbound/i);
  });

  it.each(['PROVIDER_MODE', 'OUTBOUND_ENABLED', 'providerMode', 'outboundEnabled'])(
    'passing %s as an argument to any tool is refused before any fetch',
    async (key) => {
      const { cfg, calls } = harness();
      for (const t of TOOLS) {
        const res = await callTool(cfg, t.name, { ...validArgs(t), [key]: 'live' });
        expect(res.isError, t.name).toBe(true);
        expect(res.content[0].text).toContain(`Unknown argument "${key}"`);
      }
      expect(calls).toHaveLength(0);
    }
  );

  it('there is no tool named after the flags in tools/list', () => {
    for (const t of listTools()) expect(t.name).not.toMatch(FLAGS);
  });
});

describe('guard: unknown arguments and tools are refused', () => {
  it.each(TOOLS.map((t) => [t.name, t] as const))('%s refuses an unknown argument before any fetch', async (_n, tool) => {
    const { cfg, calls } = harness();
    const res = await callTool(cfg, tool.name, { ...validArgs(tool), surprise: 1 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toBe('Unknown argument "surprise".');
    expect(calls).toHaveLength(0);
  });

  it('an unknown tool name is refused before any fetch', async () => {
    const { cfg, calls } = harness();
    for (const name of ['', 'run_sql', 'toString', '__proto__', 'set_provider_mode']) {
      const res = await callTool(cfg, name, { client: 'synthetic-a' });
      expect(res.isError, name).toBe(true);
    }
    expect(calls).toHaveLength(0);
  });

  it('body params outside the tool schema never reach the request body', async () => {
    const { cfg, calls } = harness();
    await callTool(cfg, 'create_task', { client: 'synthetic-a', title: 't', idempotencyKey: KEY, tenantId: 'other' });
    expect(calls).toHaveLength(0);
  });
});

describe('guard: the dummy token never leaks', () => {
  it('tools/list and initialize contain no token', async () => {
    const { cfg } = harness();
    const out = JSON.stringify([
      await handleRequest(cfg, { id: 1, method: 'initialize' }),
      await handleRequest(cfg, { id: 2, method: 'tools/list' })
    ]);
    expect(out).not.toContain(TOKEN_A);
    expect(out).not.toContain(TOKEN_B);
  });

  it('list_clients returns slugs only', async () => {
    const { cfg } = harness();
    const res = await callTool(cfg, 'list_clients', {});
    expect(res.content[0].text).not.toContain('dummy-token');
  });

  it('a portal error with a clean body is reported without the token', async () => {
    const { cfg } = harness(403, '{"error":"missing scope"}');
    const res = await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('403');
    expect(JSON.stringify(res)).not.toContain(TOKEN_A);
  });

  it('a thrown fetch error that contains the token is replaced by a generic message', async () => {
    const cfg: ServerConfig = {
      portalUrl: 'https://portal.invalid',
      tokens: { 'synthetic-a': TOKEN_A },
      fetch: (async () => {
        throw new Error(`boom Bearer ${TOKEN_A}`);
      }) as unknown as typeof fetch
    };
    const res = await handleRequest(cfg, {
      id: 1,
      method: 'tools/call',
      params: { name: 'get_client', arguments: { client: 'synthetic-a' } }
    });
    expect(JSON.stringify(res)).not.toContain(TOKEN_A);
    expect(JSON.stringify(res)).toContain('failed before a portal response was read');
  });

  it('nothing is written to the console while handling calls, and no log contains a token', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const { cfg } = harness(500, 'upstream failure');
    await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    await callTool(cfg, 'get_client', { client: 'synthetic-b' });
    await callTool(cfg, 'create_task', { client: 'synthetic-a', title: 't' });
    for (const s of spies) {
      expect(JSON.stringify(s.mock.calls)).not.toContain('dummy-token');
    }
  });

  // DEFECT D-3: a portal error body is passed through (capped at 2000 chars) with no redaction,
  // so a portal or proxy that echoes the Authorization header would hand the token to the caller.
  it.fails('a portal error body that echoes the token is redacted (D-3)', async () => {
    const { cfg } = harness(401, `Invalid credentials: Bearer ${TOKEN_A}`);
    const res = await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    expect(JSON.stringify(res)).not.toContain(TOKEN_A);
  });

  it('error text from the portal is capped', async () => {
    const { cfg } = harness(500, 'e'.repeat(10_000));
    const res = await callTool(cfg, 'get_client', { client: 'synthetic-a' });
    expect(res.content[0].text.length).toBeLessThan(2100);
  });
});

describe('guard: contact and task tools stay within their routes', () => {
  const contactTask = TOOLS.filter((t) => /contact|task/.test(t.name) && t.route);
  it('there are contact and task tools', () => expect(contactTask.length).toBeGreaterThanOrEqual(10));

  it.each(contactTask.map((t) => [t.name, t] as const))('%s calls only its own /api/service route on the portal host', async (_n, tool) => {
    const { cfg, calls } = harness();
    await callTool(cfg, tool.name, validArgs(tool));
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0].url);
    expect(url.origin).toBe('https://portal.invalid');
    expect(url.pathname.startsWith('/api/service/')).toBe(true);
    expect(calls[0].init.method).toBe(tool.route!.method);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN_A}`);
  });

  it('the destructive tools are writes and need a key', () => {
    for (const n of ['delete_contact', 'delete_task', 'merge_contacts', 'bulk_contact_action']) {
      const t = TOOLS.find((x) => x.name === n)!;
      expect(t.access).toBe('write');
      expect(t.inputSchema.required).toContain('idempotencyKey');
    }
  });
});
