import { TASK_PRIORITIES, type TaskPriority } from '@/server/tasks/schemas';
import { getSortingStateParser, parseColumnFilter } from '@/lib/data-table-parsers';

// URL state for /dashboard/tasks. The keys are the ones useDataTable writes (`title`, `status`,
// `priority`, `sort`, `page`, `perPage`) plus `scope` (mine or the whole team) and `view`. A pasted
// address rebuilds the same list; anything malformed falls back to the default.

export const TASK_STATUSES = ['overdue', 'today', 'upcoming'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_SORT_FIELDS = ['title', 'due', 'priority'] as const;
export type TaskSortField = (typeof TASK_SORT_FIELDS)[number];

export const TASK_PAGE_SIZES = [10, 20, 30, 40, 50] as const;
export const TASK_PAGE_SIZE = 20;

export type TaskView = {
  scope: 'mine' | 'all';
  view: 'table' | 'groups';
  q?: string;
  statuses?: TaskStatus[];
  priorities?: TaskPriority[];
  sort: { field: TaskSortField; desc: boolean };
  page: number;
  perPage: number;
};

export type RawSearchParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const sortParser = getSortingStateParser<TaskSortField>(TASK_SORT_FIELDS);

function picks<T extends string>(
  params: RawSearchParams,
  id: string,
  allowed: readonly T[]
): T[] | undefined {
  const raw = first(params[id]);
  if (!raw) return undefined;
  const f = parseColumnFilter(id, 'multiSelect', raw);
  if (f.operator !== 'inArray' || !Array.isArray(f.value)) return undefined;
  const out = allowed.filter((a) => f.value.includes(a));
  return out.length ? out : undefined;
}

export function readTaskView(params: RawSearchParams): TaskView {
  const sort = sortParser.parseServerSide(first(params.sort))?.[0];
  const page = Number(first(params.page));
  const perPage = Number(first(params.perPage));
  return {
    scope: first(params.scope) === 'all' ? 'all' : 'mine',
    view: first(params.view) === 'groups' ? 'groups' : 'table',
    q: first(params.title)?.trim().slice(0, 200) || undefined,
    statuses: picks(params, 'status', TASK_STATUSES),
    priorities: picks(params, 'priority', TASK_PRIORITIES),
    sort: sort ? { field: sort.id, desc: sort.desc } : { field: 'due', desc: false },
    page: Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1,
    perPage: (TASK_PAGE_SIZES as readonly number[]).includes(perPage) ? perPage : TASK_PAGE_SIZE
  };
}

export const isFiltered = (v: TaskView) => Boolean(v.q || v.statuses || v.priorities);

/** An address on the current page that keeps the list's state and applies `change` (null removes). */
export function taskHref(
  path: string,
  params: RawSearchParams,
  change: Record<string, string | null>
): string {
  const next = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    const value = first(v);
    if (value !== undefined && !(k in change)) next.set(k, value);
  }
  for (const [k, v] of Object.entries(change)) if (v !== null) next.set(k, v);
  const query = next.toString();
  return query ? `${path}?${query}` : path;
}
