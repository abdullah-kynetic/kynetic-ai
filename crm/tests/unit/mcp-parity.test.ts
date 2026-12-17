import { describe, expect, it } from 'vitest';
import { ROUTES_WITHOUT_TOOLS, TOOLS } from '../../../mcp/tools';
import { SCOPE_GROUPS } from '@/server/service-auth/scope-groups';
import { SERVICE_TOKEN_SCOPES } from '@/server/service-auth/scopes';

// SPEC-4-10. The Phase 4 tools: their scopes, and what MCP must never be able to do.
const PHASE_4_TOOLS = [
  'list_approvals',
  'get_approval',
  'get_recipe_settings',
  'set_recipe_settings',
  'list_runs',
  'get_run',
  'list_agent_runs',
  'get_agent_run',
  'run_agent',
  'list_tool_connections',
  'set_tool_allowed',
  'list_eval_reports'
];
const tool = (name: string) => TOOLS.find((t) => t.name === name);

describe('SPEC-4-10 MCP parity', () => {
  it('SPEC-4-10-A2: every Phase 4 tool names its scope, and every scope is real and in exactly one group', () => {
    for (const name of PHASE_4_TOOLS) {
      const t = tool(name);
      expect(t, name).toBeDefined();
      expect(t!.scope, name).not.toBeNull();
      expect(t!.description, name).toContain(`Requires the portal scope ${t!.scope}.`);
      expect(SERVICE_TOKEN_SCOPES as readonly string[], name).toContain(t!.scope);
      const groups = SCOPE_GROUPS.filter((g) => (g.scopes as string[]).includes(t!.scope!));
      expect(
        groups.map((g) => g.id),
        name
      ).toHaveLength(1);
    }
    for (const s of ['runs:read', 'agents:read', 'agents:run', 'tools:read', 'tools:write']) {
      expect(SERVICE_TOKEN_SCOPES as readonly string[]).toContain(s);
    }
  });

  it('SPEC-4-10-A3: no tool decides an approval, writes a run, or sends', () => {
    // Any tool about the approval queue may only list or get. (approve_agency_referral is the
    // older agency referral payout tool, not the approval queue.)
    for (const t of TOOLS) {
      if (/approval|decision/.test(t.name)) expect(t.name).toMatch(/^(list|get)_/);
    }
    for (const t of TOOLS) {
      if (!t.route) continue;
      const { method, path } = t.route;
      // Approvals are read only: no write of any kind on an approval route.
      if (path.startsWith('/api/service/approvals')) expect(method, t.name).toBe('GET');
      // Run reports and run opening are n8n's, never the assistant's.
      if (path === '/api/service/runs' || path.startsWith('/api/service/runs/')) {
        expect(method, t.name).toBe('GET');
      }
      expect(path, t.name).not.toBe('/api/service/messages/send');
      expect(t.scope, t.name).not.toMatch(/^(approvals:write|runs:write|messages:send)$/);
    }
    const leftOut = ROUTES_WITHOUT_TOOLS.map((r) => `${r.method} ${r.path}`);
    for (const r of [
      'POST /api/service/approvals',
      'POST /api/service/runs',
      'POST /api/service/runs/{runId}/report',
      'POST /api/service/messages/send'
    ]) {
      expect(leftOut).toContain(r);
    }
  });
});
