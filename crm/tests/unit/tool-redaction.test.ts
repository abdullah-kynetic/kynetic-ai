import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { redact, REDACTED, signState, verifyState } from '@/server/tool-connections';

const dir = join(__dirname, '../../src/server/tool-connections');
const sources = readdirSync(dir).filter((f) => f.endsWith('.ts'));

describe('tool connections redaction', () => {
  it('SPEC-COMP-A7 masks secret keys and key-looking values anywhere', () => {
    const out = JSON.stringify(
      redact({
        a: 1,
        headers: { 'x-api-key': 'ck_abcdef123456' },
        nested: [{ token: 'abc', note: 'use Bearer abcdefghij now', ok: 'fine' }],
        text: 'key ck_zzzzzzzzzz inside'
      })
    );
    expect(out).not.toMatch(/ck_[a-z]/);
    expect(out).not.toMatch(/abcdefghij/);
    expect(out).toContain(REDACTED);
    expect(out).toContain('fine');
  });

  it('SPEC-COMP-A8 session headers and URLs never appear in the module surface', () => {
    for (const f of sources) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/mcp\.headers|mcp\.url|x-api-key|x-user-api-key/);
      expect(src, f).not.toMatch(/COMPOSIO_API_KEY/);
    }
    const idx = readFileSync(join(dir, 'index.ts'), 'utf8');
    expect(idx).not.toMatch(/headers/i);
  });

  it('SPEC-COMP-A8 nothing outside the module imports the provider internals', () => {
    const { execSync } = require('node:child_process') as typeof import('node:child_process');
    const hits = execSync(
      `grep -rl "tool-connections/provider\\|tool-connections/stub-provider" ${join(__dirname, '../../src')} || true`
    ).toString();
    expect(hits.trim()).toBe('');
  });

  it('signs and verifies the connect state, rejecting tampering and expiry', () => {
    const t = signState({ tenantId: 't1', toolkit: 'calendar' }, 'secret', 1000);
    expect(verifyState(t, 'secret', 1000)).toEqual({ tenantId: 't1', toolkit: 'calendar' });
    expect(verifyState(t, 'other', 1000)).toBeNull();
    expect(verifyState(t, 'secret', 1000 + 11 * 60 * 1000)).toBeNull();
    expect(verifyState(t.replace(/.$/, 'x'), 'secret', 1000)).toBeNull();
  });
});
