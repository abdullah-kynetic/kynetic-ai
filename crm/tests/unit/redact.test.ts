import { describe, expect, it } from 'vitest';
import { redact } from '@/server/runs/redact';

const hex = (n: number, seed: number) =>
  Array.from({ length: n }, (_, i) => ((seed * 31 + i * 7) % 16).toString(16)).join('');

describe('SPEC-O1-A4 redact never leaks secrets', () => {
  it('SPEC-O1-A4 removes secret keys at any depth, in any case', () => {
    for (let seed = 1; seed < 40; seed++) {
      const tok = `tok_${hex(24, seed)}`;
      const out = JSON.stringify(
        redact({
          Authorization: `Bearer ${tok}`,
          nested: { deep: [{ API_KEY: tok, password: tok, 'x-twilio-signature': tok }] },
          note: `use Bearer ${tok} please`
        })
      );
      expect(out).not.toContain(tok);
    }
  });
  it('SPEC-O1-A4 masks SIDs, 32-hex strings and Luhn-valid card numbers', () => {
    for (let seed = 1; seed < 20; seed++) {
      const sid = `AC${hex(32, seed)}`;
      const out = JSON.stringify(redact({ a: sid, b: `card 4242 4242 4242 4242 sid ${sid}` }));
      expect(out).not.toContain(sid);
      expect(out).not.toContain('4242 4242 4242 4242');
      expect(out).toContain('[card]');
    }
  });
  it('SPEC-O1-A4 masks emails and phones and replaces bodies by length', () => {
    const out = redact({ to: '+14155550123', who: 'jane.doe@example.com', body: 'hello there' });
    const s = JSON.stringify(out);
    expect(s).not.toContain('4155550123');
    expect(s).not.toContain('jane.doe');
    expect(s).toContain('example.com');
    expect(s).not.toContain('hello there');
    expect((out as { body: { length: number } }).body.length).toBe(11);
  });
  it('SPEC-O1-A4 truncates oversized payloads and survives cycles', () => {
    expect(redact({ big: 'x'.repeat(20000) })).toMatchObject({ _truncated: true });
    const cyc: Record<string, unknown> = {};
    cyc.self = cyc;
    expect(typeof redact(cyc)).toBeDefined();
  });
});
