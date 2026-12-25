import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapHeaders, parseCsv } from '@/server/outreach/csv';
import { addDays, batchOf, normalizePhone } from '@/server/outreach/service';
import { DEFAULT_TOUCH_PLAN, renderMessage } from '@/server/outreach/templates';

describe('outreach csv', () => {
  it('reads quotes, commas, escaped quotes and CRLF', () => {
    const rows = parseCsv('a,b\r\n"x, y","say ""hi"""\r\n\r\n');
    expect(rows).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"']
    ]);
  });
  it('maps aliases and reports unknown columns', () => {
    const { index, unknown } = mapHeaders(['Company', 'Owner Cell', 'Metro Rank', 'Weird']);
    expect(index).toEqual({ business_name: 0, owner_phone: 1, rank: 2 });
    expect(unknown).toEqual(['Weird']);
  });
});

describe('outreach helpers', () => {
  it('normalizes US numbers and rejects toll free and bad numbers', () => {
    expect(normalizePhone('(214) 555-0142')).toBe('+12145550142');
    expect(normalizePhone('1-214-555-0142')).toBe('+12145550142');
    expect(normalizePhone('800-555-0142')).toBeNull();
    expect(normalizePhone('555-0142')).toBeNull();
  });
  it('adds days and groups ranks into batches of five', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect([1, 5, 6, 10, 11].map((r) => batchOf(r, 5))).toEqual([1, 1, 2, 2, 3]);
    expect(batchOf(null, 5)).toBe(1);
  });
});

describe('outreach messages', () => {
  const vars = {
    ownerName: 'Dana Reyes',
    businessName: 'Sample Remodeling Co.',
    mainProblem: 'slow replies to web leads',
    customProjectUrl: 'https://example.com/p',
    loomUrl: 'https://example.com/l'
  };
  it('fills the placeholders', () => {
    const { text, missing } = renderMessage(DEFAULT_TOUCH_PLAN[1]!.template, vars);
    expect(text).toContain('Hi Dana,');
    expect(text).toContain('See your free custom project: https://example.com/p');
    expect(missing).toEqual([]);
  });
  it('keeps a visible marker for anything missing', () => {
    const { text, missing } = renderMessage(DEFAULT_TOUCH_PLAN[2]!.template, {
      ...vars,
      loomUrl: null
    });
    expect(text).toContain('[loom_url missing]');
    expect(missing).toEqual(['loom_url']);
  });
  it('uses plain voice: no em dashes, locked terms intact', () => {
    const all = DEFAULT_TOUCH_PLAN.map((t) => t.template).join('\n');
    expect(all).not.toMatch(/[\u2014\u2013]/);
    expect(all).toContain('See your free custom project');
    expect(all).toContain('Kynetic Remodel, by Kynetic AI');
  });
});

/** The tracker never sends. It must not import any send path. */
describe('outreach no-send guard', () => {
  const roots = ['src/server/outreach', 'src/app/admin/prospecting/outreach'];
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : [p];
    });
  it('imports no adapter, messaging, outbound, email or provider code', () => {
    const banned =
      /from ['"][^'"]*(adapters|messaging|outbound|\/email|providers|twilio|resend|elevenlabs|retell|held-sends)[^'"]*['"]/;
    for (const f of roots.flatMap(files)) expect(readFileSync(f, 'utf8'), f).not.toMatch(banned);
  });
});
