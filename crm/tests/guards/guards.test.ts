import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { QUEUES } from '@/server/jobs/queues';
import { envSchema } from '@/server/env';
import {
  flagDefaultsOn,
  gateBypass,
  missingIsolation,
  piiInPayloads,
  secretScan,
  staleAllowlist,
  unregisteredQueues
} from './lib';

const srcDir = resolve(__dirname, '../../src');
const serverDir = join(srcDir, 'server');
const plant = (rel: string, text: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-'));
  mkdirSync(join(dir, rel, '..'), { recursive: true });
  writeFileSync(join(dir, rel), text);
  return dir;
};

describe('P0-A2 gate-bypass guard', () => {
  it('P0-A2: passes on main', () => {
    expect(gateBypass(serverDir)).toEqual([]);
    expect(staleAllowlist(serverDir)).toEqual([]);
  });
  it('P0-A2: fails on a planted direct provider call', () => {
    const dir = plant('rogue/send.ts', 'await provider.send({ to: x, body: y });');
    expect(gateBypass(dir)).toEqual([
      { file: 'rogue/send.ts', detail: 'provider send without checkOutbound' }
    ]);
  });
  it('passes when the planted file goes through the gate', () => {
    const dir = plant('ok/send.ts', 'await checkOutbound(a,b,c); await provider.send({});');
    expect(gateBypass(dir)).toEqual([]);
  });
});

describe('unregistered queue guard', () => {
  it('passes on main', () => {
    expect(unregisteredQueues(srcDir, Object.keys(QUEUES))).toEqual([]);
  });
  it('fails on a planted unknown queue', () => {
    const dir = plant('a.ts', "await enqueue('ghost.queue', {});");
    expect(unregisteredQueues(dir, Object.keys(QUEUES))).toHaveLength(1);
  });
});

describe('flag default guard', () => {
  it('passes on the real env defaults', () => {
    const defaults: Record<string, unknown> = {};
    for (const [k, schema] of Object.entries(envSchema.shape)) {
      const r = (
        schema as { safeParse: (v: unknown) => { success: boolean; data?: unknown } }
      ).safeParse(undefined);
      if (r.success) defaults[k] = r.data;
    }
    expect(flagDefaultsOn(defaults)).toEqual([]);
    expect(defaults.OUTBOUND_ENABLED).toBe(false);
  });
  it('fails on a planted default-on outbound flag', () => {
    expect(flagDefaultsOn({ OUTBOUND_ENABLED: true, X_ENABLED: false })).toEqual([
      'OUTBOUND_ENABLED'
    ]);
  });
});

describe('PII in payload guard', () => {
  it('passes on main', () => {
    expect(piiInPayloads(srcDir)).toEqual([]);
  });
  it('fails on a planted payload with an email field', () => {
    const dir = plant('a.ts', 'export type SendJob = { tenantId: string; email: string };');
    expect(piiInPayloads(dir)).toEqual([{ file: 'a.ts', detail: 'SendJob.email' }]);
  });
});

describe('secret scan guard', () => {
  it('passes on every tracked file', () => {
    const root = resolve(__dirname, '../../..');
    const list = execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 1 << 26 })
      .toString()
      .split('\0')
      .filter((p) => p && /\.(ts|tsx|js|json|sh|sql|yml|yaml|env|example|md)$/.test(p));
    const files = list.flatMap((path) => {
      try {
        return [{ path, text: readFileSync(resolve(root, path), 'utf8') }];
      } catch {
        return [];
      }
    });
    expect(secretScan(files)).toEqual([]);
  }, 60_000);
  it('fails on a planted key', () => {
    const planted = 'sk_live_' + 'abcdefghij1234567890';
    expect(secretScan([{ path: 'x.ts', text: `const k = '${planted}'` }])).toHaveLength(1);
  });
});

describe('isolation coverage guard', () => {
  it('fails on a planted table missing from the isolation test', () => {
    expect(missingIsolation(['contacts', 'new_table'], "'contacts'")).toEqual(['new_table']);
  });
});
