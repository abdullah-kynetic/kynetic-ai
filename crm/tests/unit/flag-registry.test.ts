import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { envFlags, FLAG_META, REGISTRY_PATH, renderRegistry } from '../../scripts/flag-registry';

describe('P0-11 flag registry equals env.ts', () => {
  it('every flag in env.ts is described, and no description is stale', () => {
    expect(envFlags().map((f) => f.key)).toEqual(Object.keys(FLAG_META).sort());
  });
  it('the committed docs/saas/FLAG-REGISTRY.md equals the generated text', () => {
    expect(readFileSync(REGISTRY_PATH, 'utf8')).toBe(renderRegistry());
  });
  it('no outbound flag defaults to on', () => {
    for (const f of envFlags()) if (f.key !== 'PROVIDER_MODE') expect(f.default).toBe('false');
  });
});
