import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FLOW_ROWS } from './flow-registry';

// P0-01, P0-02, P0-16: the flow map and this registry must agree, and every row must be
// PROVEN (a real test exists and contains the named test), BROKEN with a KI id, or OFF with a flag.
const root = resolve(__dirname, '../..');
const mapText = readFileSync(resolve(root, '../docs/saas/INFORMATION-FLOW-MAP.md'), 'utf8');
const kiText = readFileSync(resolve(root, '../docs/known-issues.md'), 'utf8');
const mapIds = [...mapText.matchAll(/^\| ([A-JL]\d+) \|/gm)].map((m) => m[1]);
const envText = readFileSync(resolve(root, 'src/server/env.ts'), 'utf8');

describe('P0-A1 flow conformance registry', () => {
  it('has exactly one entry per row of the flow map, no unknown cells', () => {
    expect(new Set(FLOW_ROWS.map((r) => r.id)).size).toBe(FLOW_ROWS.length);
    expect([...mapIds].sort()).toEqual(FLOW_ROWS.map((r) => r.id).sort());
  });

  it('the map text states each row status the same as the registry', () => {
    for (const r of FLOW_ROWS) {
      const line = mapText.split('\n').find((l) => l.startsWith(`| ${r.id} |`)) ?? '';
      expect(line, r.id).toContain(`**${r.status}**`);
    }
  });

  it('every PROVEN row names an existing test file that contains its test title', () => {
    for (const r of FLOW_ROWS) {
      if (r.status !== 'PROVEN') continue;
      const f = resolve(root, r.proof);
      expect(existsSync(f), `${r.id} ${r.proof}`).toBe(true);
      expect(readFileSync(f, 'utf8').toLowerCase(), `${r.id} ${r.title}`).toContain(
        r.title.toLowerCase()
      );
    }
  });

  it('every BROKEN row cites a KI id that exists in known-issues.md', () => {
    for (const r of FLOW_ROWS) {
      if (r.status !== 'BROKEN') continue;
      expect(kiText, `${r.id} ${r.ki}`).toContain(`### ${r.ki}`);
    }
  });

  it('every OFF row names a flag, and its proof file exists when given', () => {
    for (const r of FLOW_ROWS) {
      if (r.status !== 'OFF') continue;
      expect(r.flag.length, r.id).toBeGreaterThan(0);
      if (r.proof) expect(existsSync(resolve(root, r.proof)), `${r.id} ${r.proof}`).toBe(true);
    }
  });

  it('every flag named by an OFF row exists in env.ts', () => {
    for (const r of FLOW_ROWS) {
      if (r.status === 'OFF') expect(envText, `${r.id} ${r.flag}`).toContain(r.flag);
    }
  });
});
