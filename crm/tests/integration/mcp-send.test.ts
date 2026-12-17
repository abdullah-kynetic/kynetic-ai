import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setLlmProvider } from '@/server/adapters/llm';
import type { Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { issueServiceToken } from '@/server/service-auth';
import { GET as getAgentRun } from '@/app/api/service/agents/runs/[id]/route';
import { GET as listAgentRuns } from '@/app/api/service/agents/runs/route';
import { POST as runAgent } from '@/app/api/service/agents/[recipe]/runs/route';
import { GET as getContact } from '@/app/api/service/contacts/[id]/route';
import { POST as sendMessage } from '@/app/api/service/messages/send/route';
import { GET as getRun } from '@/app/api/service/runs/[runId]/route';
import { GET as listToolConnections } from '@/app/api/service/tools/connections/route';
import { PUT as setToolAllowed } from '@/app/api/service/tools/allowed/route';
import { TOOLS } from '../../../mcp/tools';
import { handleRequest, type ServerConfig } from '../../../mcp/server';
import { ctx, IDS } from '../helpers/fixtures';
import { type MoneyEnv } from '../helpers/money';
import { finish, script, setupAgents } from '../helpers/agents';
import type { FakeLlmProvider } from '@/server/adapters/llm/fake';

// SPEC-4-10 A4, A5: the MCP server, driven end to end against the real route handlers. The fetch below
// stands in for the network: it hands each portal call to the route the URL names.

type Handler = (req: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>;
const ROUTES: [RegExp, string, Handler, string[]][] = [
  [/^\/api\/service\/agents\/runs$/, 'GET', listAgentRuns as Handler, []],
  [/^\/api\/service\/agents\/runs\/([^/]+)$/, 'GET', getAgentRun as Handler, ['id']],
  [/^\/api\/service\/agents\/([^/]+)\/runs$/, 'POST', runAgent as Handler, ['recipe']],
  [/^\/api\/service\/contacts\/([^/]+)$/, 'GET', getContact as Handler, ['id']],
  [/^\/api\/service\/messages\/send$/, 'POST', sendMessage as Handler, []],
  [/^\/api\/service\/runs\/([^/]+)$/, 'GET', getRun as Handler, ['runId']],
  [/^\/api\/service\/tools\/connections$/, 'GET', listToolConnections as Handler, []],
  [/^\/api\/service\/tools\/allowed$/, 'PUT', setToolAllowed as Handler, []]
];
const portalCalls: string[] = [];
const portalFetch = (async (url: string, init: RequestInit) => {
  const u = new URL(String(url));
  portalCalls.push(`${init.method} ${u.pathname}`);
  for (const [re, method, handler, names] of ROUTES) {
    const m = re.exec(u.pathname);
    if (!m || method !== init.method) continue;
    const params = Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1]!)]));
    return handler(new Request(u, init), { params: Promise.resolve(params) });
  }
  return new Response('{"error":"no route in test"}', { status: 599 });
}) as unknown as typeof fetch;

let env: MoneyEnv & { fake: FakeLlmProvider };
let cfg: ServerConfig;
let contactA: string;
let contactB: string;
let agentRunB: string;
let runB: string;

const call = async (name: string, args: Record<string, unknown>) => {
  const reply = (await handleRequest(cfg, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: { client: 'client-a', ...args } }
  })) as { result: { content: { text: string }[]; isError?: boolean } };
  return reply.result;
};

beforeAll(async () => {
  env = await setupAgents();
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = env.appDb;
  const { token } = await issueServiceToken(
    ctx.ownerA(),
    {
      label: 'mcp-parity',
      scopes: [
        'contacts:read',
        'messages:send',
        'agents:read',
        'agents:run',
        'runs:read',
        'tools:read',
        'tools:write'
      ]
    },
    { db: env.appDb }
  );
  cfg = {
    portalUrl: 'https://portal.example.test/',
    tokens: { 'client-a': token },
    fetch: portalFetch
  };
  const one = async (tenant: string, sql: 'contact' | 'agent' | 'run') => {
    const q =
      sql === 'contact'
        ? env.tdb.admin`select id from contacts where tenant_id = ${tenant} limit 1`
        : sql === 'agent'
          ? env.tdb.admin`select id from agent_runs where tenant_id = ${tenant} limit 1`
          : env.tdb
              .admin`insert into runs (tenant_id, kind, source, status, correlation_id, client_safe)
              values (${tenant}, 'service.send', 'job', 'ok', gen_random_uuid(), true) returning id`;
    const [r] = await q;
    return r!.id as string;
  };
  contactA = await one(IDS.tenantA, 'contact');
  contactB = await one(IDS.tenantB, 'contact');
  agentRunB = await one(IDS.tenantB, 'agent');
  runB = await one(IDS.tenantB, 'run');
});
afterAll(async () => {
  setLlmProvider(undefined);
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await stopJobs();
  await env?.tdb.drop();
});

describe('SPEC-4-10 MCP and API parity', () => {
  it('SPEC-4-10-A4: MCP cannot send while sending is off', async () => {
    // No MCP tool reaches the send route, and asking for one is refused before any portal call.
    expect(TOOLS.filter((t) => t.route?.path === '/api/service/messages/send')).toEqual([]);
    portalCalls.length = 0;
    const asked = await call('send_message', {
      contactId: contactA,
      channel: 'sms',
      body: 'Hi'
    });
    expect(asked.isError).toBe(true);
    expect(asked.content[0]!.text).toContain('Unknown tool');
    expect(portalCalls).toEqual([]);
    // Even the client's own token, with messages:send, is denied by the gate while the flag is off.
    const [before] = await env.tdb.admin`select count(*)::int as n from messages
      where tenant_id = ${IDS.tenantA} and status = 'sent'`;
    const res = await portalFetch('https://portal.example.test/api/service/messages/send', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${cfg.tokens['client-a']}`,
        'idempotency-key': 'mcp-parity-send-1',
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        contactId: contactA,
        channel: 'sms',
        body: 'Checking in.',
        module: 'quote_followup',
        purpose: 'quote_followup',
        recipe: 'quote_followup'
      })
    });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({
      decision: 'denied',
      reason: 'outbound_disabled'
    });
    const [after] = await env.tdb.admin`select count(*)::int as n from messages
      where tenant_id = ${IDS.tenantA} and status = 'sent'`;
    expect(after!.n).toBe(before!.n);
  });

  it('SPEC-4-10-A5: a client token cannot reach another client through MCP (404)', async () => {
    const own = await call('get_contact', { id: contactA });
    expect(own.isError).toBeUndefined();
    for (const [name, args] of [
      ['get_contact', { id: contactB }],
      ['get_agent_run', { id: agentRunB }],
      ['get_run', { runId: runB }]
    ] as const) {
      const res = await call(name, args);
      expect(res.isError, name).toBe(true);
      expect(res.content[0]!.text, name).toContain('404');
    }
    const list = await call('list_agent_runs', {});
    expect(list.isError).toBeUndefined();
    expect(list.content[0]!.text).not.toContain(agentRunB);
  });

  it("SPEC-4-10 run_agent starts an approved recipe for the token's own client and stops at approval", async () => {
    script(env.fake, [finish({ note: 'nothing to do' })]);
    const res = await call('run_agent', {
      recipe: 'quote_draft',
      inputs: {
        contactId: contactA,
        jobDescription: 'Swap a faucet.',
        priceList: [{ item: 'Faucet swap', unitPriceMinor: 24000 }]
      },
      idempotencyKey: 'mcp-run-agent-0001'
    });
    expect(res.isError).toBeUndefined();
    const body = JSON.parse(res.content[0]!.text) as { data: { agentRunId: string } };
    const again = await call('run_agent', {
      recipe: 'quote_draft',
      inputs: {
        contactId: contactA,
        jobDescription: 'Swap a faucet.',
        priceList: [{ item: 'Faucet swap', unitPriceMinor: 24000 }]
      },
      idempotencyKey: 'mcp-run-agent-0001'
    });
    expect(JSON.parse(again.content[0]!.text).data.agentRunId).toBe(body.data.agentRunId);
    const [row] = await env.tdb
      .admin`select tenant_id from agent_runs where id = ${body.data.agentRunId}`;
    expect(row!.tenant_id).toBe(IDS.tenantA);
    // A recipe Kynetic has not approved is refused with its reason.
    const refused = await call('run_agent', {
      recipe: 'no_such_recipe',
      inputs: {},
      idempotencyKey: 'mcp-run-agent-0002'
    });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain('unknown_recipe');
  });

  it('SPEC-4-10 set_tool_allowed can never turn on a send tool', async () => {
    await env.tdb.admin`insert into tool_catalog_snapshot (toolkit, tool_slug, access_class)
      values ('gmail', 'GMAIL_SEND_EMAIL', 'send')
      on conflict do nothing`;
    const res = await call('set_tool_allowed', {
      toolSlug: 'GMAIL_SEND_EMAIL',
      enabled: true,
      idempotencyKey: 'mcp-tool-allowed-0001'
    });
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain('403');
    const list = await call('list_tool_connections', {});
    expect(list.isError).toBeUndefined();
  });
});
