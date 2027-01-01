import type { MyTasks, TaskPriority, TaskRow } from '@/server/tasks';
import type { TaskStatus } from './constants';
import type { TaskView } from './search-params';

// The table and the grouped view of /dashboard/tasks: filter, sort and page the groups that
// listMyTasks returns. Done on the server so a long list is never sent to the browser whole.

export type ListedTask = TaskRow & { status: TaskStatus };

const PRIORITY_RANK: Record<TaskPriority, number> = { low: 0, normal: 1, high: 2 };

export function listView(mine: MyTasks, view: TaskView) {
  // Group order (overdue, today, upcoming) is due order, with undated tasks last.
  const all: ListedTask[] = (['overdue', 'today', 'upcoming'] as const).flatMap((status) =>
    mine[status].map((t) => ({ ...t, status }))
  );
  const q = view.q?.toLowerCase();
  const matched = all.filter(
    (t) =>
      (!q || `${t.title} ${t.contactName ?? ''}`.toLowerCase().includes(q)) &&
      (!view.statuses || view.statuses.includes(t.status)) &&
      (!view.priorities || view.priorities.includes(t.priority as TaskPriority))
  );

  // The grouped view is always in group order.
  const { field, desc } = view.view === 'groups' ? { field: 'due', desc: false } : view.sort;
  if (field === 'title') matched.sort((a, b) => a.title.localeCompare(b.title));
  if (field === 'priority') {
    matched.sort(
      (a, b) =>
        PRIORITY_RANK[a.priority as TaskPriority] - PRIORITY_RANK[b.priority as TaskPriority]
    );
  }
  if (desc) matched.reverse();

  const count = (rows: ListedTask[], key: 'status' | 'priority') =>
    rows.reduce<Record<string, number>>((acc, t) => {
      acc[t[key]] = (acc[t[key]] ?? 0) + 1;
      return acc;
    }, {});

  const pageCount = Math.max(1, Math.ceil(matched.length / view.perPage));
  const page = Math.min(view.page, pageCount);
  return {
    rows: matched.slice((page - 1) * view.perPage, page * view.perPage),
    /** Every open task in scope, before filters. */
    open: all.length,
    total: matched.length,
    page,
    pageCount,
    statusCounts: count(all, 'status'),
    priorityCounts: count(all, 'priority'),
    /** How many filtered tasks each group has, across all pages. */
    groupTotals: count(matched, 'status')
  };
}
