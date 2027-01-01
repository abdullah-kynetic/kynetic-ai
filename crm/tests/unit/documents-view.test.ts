import { describe, expect, it } from 'vitest';
import {
  DOCUMENTS_PAGE_SIZE,
  DOCUMENTS_PATH,
  documentsHref,
  documentsPage,
  documentsState
} from '@/lib/documents-view';

const doc = (id: number, kind: string, title: string) => ({
  id: String(id),
  kind,
  title,
  createdAt: new Date(Date.UTC(2026, 0, 100 - id)).toISOString()
});
// Newest first, as listTenantDocuments returns them.
const library = [
  doc(1, 'report', 'Sample monthly report'),
  doc(2, 'agreement', 'Sample Service Agreement'),
  doc(3, 'proposal', 'Sample kitchen estimate'),
  doc(4, 'agreement', 'Sample signed contract')
];
const state = (params: Record<string, string | string[]> = {}) => documentsState(params);

describe('documents screen choices', () => {
  it('reads safe defaults from the address bar', () => {
    expect(state()).toEqual({ q: '', kind: '', view: 'grid', page: 1 });
    expect(
      state({ q: ['  contract ', 'x'], view: 'nonsense', page: '-3', kind: 'agreement' })
    ).toEqual({ q: 'contract', kind: 'agreement', view: 'grid', page: 1 });
    expect(state({ page: '2.5' }).page).toBe(1);
    expect(state({ q: 'x'.repeat(500) }).q).toHaveLength(200);
  });

  it('keeps the other choices in a link and goes back to page 1 unless told otherwise', () => {
    const at = state({ q: 'sample', kind: 'agreement', view: 'list', page: '3' });
    expect(documentsHref(at, { kind: 'report' })).toBe(
      `${DOCUMENTS_PATH}?q=sample&kind=report&view=list`
    );
    expect(documentsHref(at, { page: 4 })).toBe(
      `${DOCUMENTS_PATH}?q=sample&kind=agreement&view=list&page=4`
    );
    expect(documentsHref(state(), {})).toBe(DOCUMENTS_PATH);
  });
});

describe('documents grouping, search and paging', () => {
  it('makes one folder per kind that has documents, with the newest date', () => {
    const shown = documentsPage(library, state());
    expect(shown.folders.map((f) => [f.name, f.count])).toEqual([
      ['Agreements', 2],
      ['Proposals', 1],
      ['Reports', 1]
    ]);
    expect(shown.folders[0]!.newest).toBe(library[1]!.createdAt);
    expect(shown.newest).toBe(library[0]!.createdAt);
    expect(shown.items.map((d) => d.id)).toEqual(['1', '2', '3', '4']);
  });

  it('searches titles without caring about case and counts folders from the matches', () => {
    const shown = documentsPage(library, state({ q: 'CONTRACT' }));
    expect(shown.items.map((d) => d.id)).toEqual(['4']);
    expect(shown.folders.map((f) => [f.kind, f.count])).toEqual([['agreement', 1]]);
    expect(shown.found).toBe(1);
    expect(documentsPage(library, state({ q: 'nothing here' }))).toMatchObject({
      found: 0,
      total: 0,
      folders: [],
      items: [],
      from: 0,
      to: 0,
      pages: 1
    });
  });

  it('opens a folder, and shows nothing for a folder that does not exist', () => {
    expect(documentsPage(library, state({ kind: 'agreement' })).items.map((d) => d.id)).toEqual([
      '2',
      '4'
    ]);
    expect(documentsPage(library, state({ kind: 'nope' })).items).toEqual([]);
  });

  it('puts at most one page of 1,000 documents on screen and clamps the page', () => {
    const many = Array.from({ length: 1000 }, (_, i) => doc(i, 'other', `Sample file ${i}`));
    const first = documentsPage(many, state());
    expect(first.items).toHaveLength(DOCUMENTS_PAGE_SIZE);
    expect(first).toMatchObject({ page: 1, pages: 42, total: 1000, from: 1, to: 24 });
    const last = documentsPage(many, state({ page: '999' }));
    expect(last).toMatchObject({ page: 42, from: 985, to: 1000 });
    expect(last.items).toHaveLength(16);
  });
});
