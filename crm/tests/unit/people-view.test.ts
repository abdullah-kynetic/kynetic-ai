import { describe, expect, it } from 'vitest';
import { initials, pageOf, peopleView } from '@/lib/people-view';

describe('Part 7 people screens', () => {
  it('keeps a saved layout and starts a phone on cards', () => {
    expect(peopleView('table', 'Mozilla/5.0 (iPhone) Mobile/15E148')).toBe('table');
    expect(peopleView('grid', 'Mozilla/5.0 (X11; Linux)')).toBe('grid');
    expect(peopleView(undefined, 'Mozilla/5.0 (iPhone) Mobile/15E148')).toBe('grid');
    expect(peopleView(undefined, 'Mozilla/5.0 (X11; Linux)')).toBe('table');
    expect(peopleView('nonsense', null)).toBe('table');
  });

  it('pages a list and holds the page number inside it', () => {
    const list = Array.from({ length: 45 }, (_, i) => i);
    expect(pageOf(list, 0)).toMatchObject({ page: 0, pages: 3 });
    expect(pageOf(list, 2).items).toEqual([40, 41, 42, 43, 44]);
    expect(pageOf(list, 9).page).toBe(2);
    expect(pageOf([], 3)).toMatchObject({ items: [], page: 0, pages: 1 });
  });

  it('makes initials from a name or an email', () => {
    expect(initials('Sample Owner')).toBe('SO');
    expect(initials('new.person@example.test')).toBe('NP');
    expect(initials('')).toBe('?');
  });
});
