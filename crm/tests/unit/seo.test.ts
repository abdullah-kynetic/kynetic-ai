import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSeoProvider, SEO_DIRECTORIES, StubSeoProvider } from '@/server/adapters/seo';
import { readinessFor } from '@/server/agency/catalog-readiness';
import { resetEnvCacheForTests } from '@/server/env';
import { MODULE_KEYS } from '@/server/modules/keys';
import { SEO_CHECKLIST_TEMPLATE } from '@/server/seo';
import { envFlags } from '../../scripts/flag-registry';
import { TOOLS } from '../../../mcp/tools';

// SPEC-SEO. Pure checks: provider, source scan, registry, MCP, readiness.
const BASE_ENV = {
  APP_BASE_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgres://u:p@localhost:5432/x',
  DATABASE_URL_AUTH: 'postgres://u:p@localhost:5432/x',
  BETTER_AUTH_SECRET: 'unit-only-secret-not-real-000000000000',
  APP_ENCRYPTION_KEY: 'unit-only-encryption-key-not-real'
};
const setEnv = (mode: string) => {
  for (const [k, v] of Object.entries(BASE_ENV)) vi.stubEnv(k, v);
  vi.stubEnv('PROVIDER_MODE', mode);
  resetEnvCacheForTests();
};
afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCacheForTests();
});

describe('SPEC-SEO stub provider', () => {
  it('SPEC-SEO-A7 the stub is deterministic and stays inside its ranges', async () => {
    const p = new StubSeoProvider();
    const a = await p.checkRank('kitchen remodel', 'austin');
    expect(await p.checkRank('Kitchen Remodel ', 'AUSTIN')).toEqual(a);
    for (const k of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      const r = await p.checkRank(k, 'x');
      if (r.position !== null) {
        expect(r.position).toBeGreaterThanOrEqual(1);
        expect(r.position).toBeLessThanOrEqual(100);
      }
    }
    const c = await p.checkCitation('Yelp', 'tenant-1');
    expect(await p.checkCitation('Yelp', 'tenant-1')).toEqual(c);
    expect(['listed', 'missing', 'inconsistent']).toContain(c.status);
    expect(SEO_DIRECTORIES.length).toBeGreaterThan(0);
  });

  it('SPEC-SEO-A7 PROVIDER_MODE=live fails closed and stub returns the stub', () => {
    setEnv('live');
    expect(() => getSeoProvider()).toThrowError(/No live SEO provider/);
    setEnv('stub');
    expect(getSeoProvider().name).toBe('stub');
  });
});

describe('SPEC-SEO sends nothing', () => {
  it('SPEC-SEO-A12 the module and adapter import nothing from messaging, outbound, email, sms or voice', () => {
    const roots = ['src/server/seo', 'src/server/adapters/seo', 'src/server/service-api/seo.ts'];
    const files: string[] = [];
    const walk = (p: string) => {
      try {
        for (const n of readdirSync(p)) walk(join(p, n));
      } catch {
        files.push(p);
      }
    };
    roots.forEach(walk);
    expect(files.length).toBeGreaterThanOrEqual(3);
    const banned =
      /from\s+['"][^'"]*\/(messaging|outbound|email|sms|voice|jobs|held-sends|reviews|automations)(\/[^'"]*)?['"]/;
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(banned);
  });
});

describe('SPEC-SEO registry, MCP and readiness', () => {
  it('SPEC-SEO-A13 SEO_ENABLED is a flag and defaults to false', () => {
    const flag = envFlags().find((f) => f.key === 'SEO_ENABLED');
    expect(flag?.default).toBe('false');
  });

  it('SPEC-SEO-A14 the SEO route has an MCP tool with the scope the route requires', () => {
    const t = TOOLS.find((x) => x.route?.path === '/api/service/seo');
    expect(t?.name).toBe('get_seo_overview');
    expect(t?.scope).toBe('reputation:read');
    expect(t?.route?.method).toBe('GET');
  });

  it('SPEC-SEO-A15 full_seo is existing and names the seo module', () => {
    const r = readinessFor('full_seo')!;
    expect(r.status).toBe('existing');
    expect(r.modules).toEqual(['seo']);
    expect(MODULE_KEYS as readonly string[]).toContain('seo');
  });

  it('SPEC-SEO-A2 the template has 14 unique items across five categories', () => {
    expect(SEO_CHECKLIST_TEMPLATE).toHaveLength(14);
    expect(new Set(SEO_CHECKLIST_TEMPLATE.map((t) => t.key)).size).toBe(14);
    expect(new Set(SEO_CHECKLIST_TEMPLATE.map((t) => t.category)).size).toBe(5);
  });
});
