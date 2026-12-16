import {
  FILTER_OPS,
  VIEWER_PAGE_SIZES,
  type ViewerFilter,
  type ViewerListInput
} from '@/server/data-viewer';

type Raw = string | string[] | undefined;
export type ViewerSearch = Record<string, Raw>;

const one = (v: Raw) => (Array.isArray(v) ? v[0] : v);

/** Reads the viewer state from the URL. Unknown or malformed pieces are dropped, never trusted. */
export function parseViewerParams(sp: ViewerSearch): {
  input: ViewerListInput | null;
  row: string | undefined;
} {
  const table = one(sp.table);
  const filters: ViewerFilter[] = [];
  for (const f of [sp.f ?? []].flat()) {
    const [column, op, ...rest] = f.split('~');
    if (column && (FILTER_OPS as readonly string[]).includes(op ?? ''))
      filters.push({ column, op: op as ViewerFilter['op'], value: rest.join('~') || undefined });
  }
  // The filter form posts fc0/fo0/fv0 ... fc2/fo2/fv2; shared links use repeated `f`.
  for (let i = 0; i < 5; i++) {
    const column = one(sp[`fc${i}`]);
    const op = one(sp[`fo${i}`]);
    if (column && (FILTER_OPS as readonly string[]).includes(op ?? ''))
      filters.push({ column, op: op as ViewerFilter['op'], value: one(sp[`fv${i}`]) || undefined });
  }
  const limit = Number(one(sp.limit));
  const dir = one(sp.dir);
  const cols = one(sp.cols) ?? ([sp.col ?? []].flat().join(',') || undefined);
  return {
    input: table
      ? {
          table,
          sort: one(sp.sort) || undefined,
          dir: dir === 'asc' ? 'asc' : 'desc',
          filters: filters.slice(0, 5),
          q: one(sp.q) || undefined,
          columns: cols ? cols.split(',').filter(Boolean) : undefined,
          limit: (VIEWER_PAGE_SIZES as readonly number[]).includes(limit) ? limit : 50,
          cursor: one(sp.cursor) || undefined,
          unmask: one(sp.unmask) === '1'
        }
      : null,
    row: one(sp.row)
  };
}

/** Builds a URL for the viewer, carrying the state that should survive. */
export function viewerHref(
  basePath: string,
  state: Record<string, string | string[] | undefined | null>
): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(state)) {
    if (v === undefined || v === null || v === '') continue;
    for (const x of [v].flat()) q.append(k, x);
  }
  const s = q.toString();
  return s ? `${basePath}?${s}` : basePath;
}

export const encodeFilter = (f: ViewerFilter) => `${f.column}~${f.op}~${f.value ?? ''}`;
