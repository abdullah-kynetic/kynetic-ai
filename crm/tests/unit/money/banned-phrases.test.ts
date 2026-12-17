import { describe, expect, it } from 'vitest';
import { bannedPhrasesIn, BANNED_PHRASES, reminderBody } from '@/server/collections';

// SPEC-3-09-A6: no reminder may threaten. The fixed templates carry none of the banned phrases, and an
// edit that adds one is caught whatever its case or plural.

const vars = {
  firstName: 'Sam',
  business: 'Acme Remodeling',
  invoiceNumber: 'INV-0007',
  balance: '$1,000.00',
  link: '[pay link]'
};

describe('SPEC-3-09-A6 banned phrases', () => {
  it('SPEC-3-09-A6 every fixed reminder template is free of banned phrases', () => {
    for (const step of [1, 2, 3, 4, 5])
      expect(bannedPhrasesIn(reminderBody(step, vars))).toEqual([]);
  });

  it('SPEC-3-09-A6 each banned phrase is found in any case and in the plural', () => {
    for (const p of BANNED_PHRASES) {
      expect(bannedPhrasesIn(`We may file a ${p.toUpperCase()} soon.`)).toContain(p);
      expect(bannedPhrasesIn(`Talk to our ${p}s.`)).toContain(p);
    }
  });

  it('SPEC-3-09-A6 a word that only contains a banned phrase is not flagged', () => {
    expect(bannedPhrasesIn('We never want to alienate a client.')).toEqual([]);
    expect(bannedPhrasesIn('A reliant partner')).toEqual([]);
    expect(bannedPhrasesIn('Please pay when you can.')).toEqual([]);
  });
});
