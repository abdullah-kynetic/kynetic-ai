/** What the documents screen shows: folder, search, view and page, all read from the address bar. */
export const DOCUMENTS_PATH = '/dashboard/help/documents';
/** Divides by 2, 3 and 4, so the last row of a full grid page is never ragged. */
export const DOCUMENTS_PAGE_SIZE = 24;

// The order of the kinds in the database check; anything newer sorts after them.
const KINDS = ['agreement', 'proposal', 'invoice', 'report', 'other'];
const FOLDER_NAMES: Record<string, string> = {
  agreement: 'Agreements',
  proposal: 'Proposals',
  invoice: 'Invoices',
  report: 'Reports',
  other: 'Other'
};

export type DocumentItem = { id: string; kind: string; title: string; createdAt: string | Date };
export type DocumentsView = 'grid' | 'list';
export type DocumentsState = { q: string; kind: string; view: DocumentsView; page: number };
export type DocumentFolder = {
  kind: string;
  name: string;
  count: number;
  newest: string | Date;
};

export function kindLabel(kind: string): string {
  const text = kind.replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const folderName = (kind: string) => FOLDER_NAMES[kind] ?? kindLabel(kind);

const one = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? '';

export function documentsState(
  params: Record<string, string | string[] | undefined>
): DocumentsState {
  const page = Number(one(params.page));
  return {
    q: one(params.q).trim().slice(0, 200),
    kind: one(params.kind),
    view: one(params.view) === 'list' ? 'list' : 'grid',
    page: Number.isInteger(page) && page > 1 ? page : 1
  };
}

/** A link to the same screen with some choices changed. Any change but the page goes back to page 1. */
export function documentsHref(state: DocumentsState, patch: Partial<DocumentsState>): string {
  const next = { ...state, page: 1, ...patch };
  const query = new URLSearchParams();
  if (next.q) query.set('q', next.q);
  if (next.kind) query.set('kind', next.kind);
  if (next.view === 'list') query.set('view', 'list');
  if (next.page > 1) query.set('page', String(next.page));
  const text = query.toString();
  return text ? `${DOCUMENTS_PATH}?${text}` : DOCUMENTS_PATH;
}

const rank = (kind: string) => {
  const at = KINDS.indexOf(kind);
  return at === -1 ? KINDS.length : at;
};

/**
 * Groups, searches and pages the list the server already allowed. Only `items` is rendered, so a
 * large library never puts every row on the screen. `documents` must be newest first.
 */
export function documentsPage<T extends DocumentItem>(documents: T[], state: DocumentsState) {
  const needle = state.q.toLocaleLowerCase('en-US');
  const found = needle
    ? documents.filter((d) => d.title.toLocaleLowerCase('en-US').includes(needle))
    : documents;
  const groups = new Map<string, DocumentFolder>();
  for (const document of found) {
    const folder = groups.get(document.kind);
    if (folder) folder.count++;
    else
      groups.set(document.kind, {
        kind: document.kind,
        name: folderName(document.kind),
        count: 1,
        newest: document.createdAt
      });
  }
  const folders = [...groups.values()].sort((a, b) => rank(a.kind) - rank(b.kind));
  const inFolder = state.kind ? found.filter((d) => d.kind === state.kind) : found;
  const pages = Math.max(1, Math.ceil(inFolder.length / DOCUMENTS_PAGE_SIZE));
  const page = Math.min(state.page, pages);
  const start = (page - 1) * DOCUMENTS_PAGE_SIZE;
  const items = inFolder.slice(start, start + DOCUMENTS_PAGE_SIZE);
  return {
    folders,
    found: found.length,
    newest: found[0]?.createdAt,
    total: inFolder.length,
    items,
    page,
    pages,
    from: items.length ? start + 1 : 0,
    to: start + items.length
  };
}
