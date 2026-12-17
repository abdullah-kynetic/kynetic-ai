import { describe, expect, it } from 'vitest';
import { buildManifest } from '../../src/lib/pwa/manifest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

describe('SPEC-6-07 manifest', () => {
  const m = buildManifest();
  it('SPEC-6-07-A1: has name, standalone display, in-scope start_url and 192, 512 and maskable icons', () => {
    expect(m.name).toBeTruthy();
    expect(m.short_name.length).toBeLessThanOrEqual(12);
    expect(m.display).toBe('standalone');
    expect(m.start_url.startsWith(m.scope)).toBe(true);
    const sizes = m.icons.map((i) => `${i.sizes}:${i.purpose ?? 'any'}`);
    expect(sizes).toContain('192x192:any');
    expect(sizes).toContain('512x512:any');
    expect(sizes).toContain('512x512:maskable');
    for (const icon of m.icons) expect(existsSync(join('public', icon.src))).toBe(true);
    expect(m.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
