// Shared by the server parser and the client table. Kept free of imports: the parser pulls in zod,
// which must not reach the browser on this route (target P4).

export const TASK_STATUSES = ['overdue', 'today', 'upcoming'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_SORT_FIELDS = ['title', 'due', 'priority'] as const;
export type TaskSortField = (typeof TASK_SORT_FIELDS)[number];

export const TASK_PAGE_SIZES = [10, 20, 30, 40, 50] as const;
export const TASK_PAGE_SIZE = 20;
