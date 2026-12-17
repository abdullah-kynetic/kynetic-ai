import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { walk } from './lib';

// SPEC-3-10-A5. Sales tax is the client's responsibility. No text in the product may claim that the
// portal works out, files or pays tax for anyone. Negative statements ("does not decide ... or file or
// pay tax") are fine; this catches a verb immediately followed by "tax" or "taxes".
const src = fileURLToPath(new URL('../../src', import.meta.url));
export const TAX_CLAIM =
  /\b(?:calculates?|calculating|computes?|files?|filing|remits?|remitting)\s+(?:your\s+|the\s+|all\s+)?(?:sales\s+)?tax(?:es)?\b/i;

export function taxClaims(root: string): string[] {
  const hits: string[] = [];
  for (const f of walk(root)) {
    if (!/\.(?:ts|tsx|md|json)$/.test(f)) continue;
    const lines = readFileSync(f, 'utf8').split('\n');
    lines.forEach((l, i) => {
      if (TAX_CLAIM.test(l)) hits.push(`${relative(root, f)}:${i + 1}`);
    });
  }
  return hits;
}

describe('SPEC-3-10-A5 the product never claims to compute, file or remit tax', () => {
  it('SPEC-3-10-A5 no source string makes a tax claim', () => {
    expect(taxClaims(src)).toEqual([]);
  });

  it('SPEC-3-10-A5 the pattern catches a claim and leaves the disclaimer alone', () => {
    expect(TAX_CLAIM.test('We calculate and remit sales tax for you')).toBe(true);
    expect(TAX_CLAIM.test('Kynetic files your taxes')).toBe(true);
    expect(TAX_CLAIM.test('Automatically calculates tax')).toBe(true);
    expect(
      TAX_CLAIM.test(
        'It does not decide what is taxable, which rate applies, or file or pay tax for you.'
      )
    ).toBe(false);
  });
});
