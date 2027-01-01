// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { DataTable } from '@/components/data-table/data-table';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';
import { DataTableToolbar } from '@/components/data-table/data-table-toolbar';
import { Badge, StatusBadge, type StatusTone } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/states';
import { useDataTable } from '@/hooks/use-data-table';
import type { DataTableFeatures } from '@/lib/data-table-features';
import { cn } from '@/lib/utils';
import type { Assignee, TaskPriority } from '@/server/tasks';
import { type ColumnDef } from '@tanstack/react-table';
import { IconDots, IconSearch } from '@tabler/icons-react';
import Link from 'next/link';
import { parseAsInteger, useQueryState } from 'nuqs';
import * as React from 'react';
import type { ListedTask } from './list';
import type { TaskStatus } from './search-params';
import { TaskItem, TaskList, useTaskActions, type TaskGroup } from './task-list';

const STATUS: Record<TaskStatus, { label: string; group: string; tone: StatusTone }> = {
  overdue: { label: 'Overdue', group: 'Overdue', tone: 'error' },
  today: { label: 'Due today', group: 'Today', tone: 'warning' },
  upcoming: { label: 'Upcoming', group: 'Upcoming', tone: 'neutral' }
};
const PRIORITY: Record<TaskPriority, string> = { low: 'Low', normal: 'Normal', high: 'High' };

type Row = ListedTask & { due: string };
type Actions = Pick<ReturnType<typeof useTaskActions>, 'complete' | 'edit' | 'remove'>;

function buildColumns(
  actions: Actions,
  currentUserId: string,
  counts: { status: Record<string, number>; priority: Record<string, number> }
): ColumnDef<DataTableFeatures, Row>[] {
  return [
    {
      id: 'done',
      header: () => <span className='sr-only'>Done</span>,
      cell: ({ row }) => (
        <Checkbox
          aria-label={`Complete: ${row.original.title}`}
          checked={false}
          onCheckedChange={() => void actions.complete(row.original)}
        />
      ),
      enableSorting: false,
      enableHiding: false,
      size: 56
    },
    {
      id: 'title',
      accessorKey: 'title',
      header: ({ column }) => <DataTableColumnHeader column={column} label='Task' />,
      cell: ({ row }) => (
        <button
          type='button'
          onClick={() => actions.edit(row.original)}
          className='hover:bg-muted/50 flex min-h-11 w-full min-w-48 flex-col items-start justify-center gap-0.5 rounded-md px-2 text-left whitespace-normal'
        >
          <span className='text-sm font-medium break-words'>{row.original.title}</span>
          {row.original.contactName && (
            <span className='text-muted-foreground text-xs'>{row.original.contactName}</span>
          )}
        </button>
      ),
      enableColumnFilter: true,
      enableHiding: false,
      meta: { label: 'Task', placeholder: 'Search tasks', variant: 'text' },
      size: 320
    },
    {
      id: 'status',
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => (
        <StatusBadge tone={STATUS[row.original.status].tone}>
          {STATUS[row.original.status].label}
        </StatusBadge>
      ),
      enableColumnFilter: true,
      enableSorting: false,
      meta: {
        label: 'Status',
        variant: 'multiSelect',
        options: Object.entries(STATUS).map(([value, s]) => ({
          value,
          label: s.label,
          count: counts.status[value] ?? 0
        }))
      },
      size: 130
    },
    {
      id: 'due',
      accessorKey: 'due',
      header: ({ column }) => <DataTableColumnHeader column={column} label='Due' />,
      cell: ({ row }) => <span className='text-sm tabular-nums'>{row.original.due}</span>,
      meta: { label: 'Due' },
      size: 160
    },
    {
      id: 'priority',
      accessorKey: 'priority',
      header: ({ column }) => <DataTableColumnHeader column={column} label='Priority' />,
      cell: ({ row }) =>
        row.original.priority === 'high' ? (
          <Badge variant='warning'>High</Badge>
        ) : (
          <span className='text-muted-foreground text-sm'>
            {PRIORITY[row.original.priority as TaskPriority]}
          </span>
        ),
      enableColumnFilter: true,
      meta: {
        label: 'Priority',
        variant: 'multiSelect',
        options: Object.entries(PRIORITY)
          .toReversed()
          .map(([value, label]) => ({ value, label, count: counts.priority[value] ?? 0 }))
      },
      size: 110
    },
    {
      id: 'assignee',
      accessorFn: (t) => t.assigneeName ?? '',
      header: 'Assigned to',
      cell: ({ row }) => (
        <span className='text-muted-foreground text-sm'>
          {row.original.assigneeId === currentUserId
            ? 'You'
            : (row.original.assigneeName ?? 'Unassigned')}
        </span>
      ),
      enableSorting: false,
      meta: { label: 'Assigned to' },
      size: 140
    },
    {
      id: 'actions',
      header: () => <span className='sr-only'>Actions</span>,
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant='ghost'
                size='icon'
                aria-label={`Actions for: ${row.original.title}`}
              />
            }
          >
            <IconDots aria-hidden='true' />
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end' className='w-40'>
            <DropdownMenuItem className='min-h-11' onClick={() => actions.edit(row.original)}>
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem
              className='min-h-11'
              variant='destructive'
              onClick={() => void actions.remove(row.original)}
            >
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
      enableSorting: false,
      enableHiding: false,
      size: 64
    }
  ];
}

export type TasksScreenProps = {
  view: 'table' | 'groups';
  /** One page of the filtered list. */
  rows: ListedTask[];
  open: number;
  total: number;
  page: number;
  pageCount: number;
  perPage: number;
  counts: { status: Record<string, number>; priority: Record<string, number> };
  groupTotals: Record<string, number>;
  assignees: Assignee[];
  timezone: string;
  currentUserId: string;
  dueLocal: Record<string, string>;
  dueText: Record<string, string>;
  hrefs: {
    table: string;
    groups: string;
    previous: string | null;
    next: string | null;
    clear: string;
  };
};

export function TasksScreen(props: TasksScreenProps) {
  const { rows, dueText, currentUserId, counts } = props;
  const actions = useTaskActions(props);
  const actionsRef = React.useRef(actions);
  React.useLayoutEffect(() => {
    actionsRef.current = actions;
  });

  const data = React.useMemo<Row[]>(
    () =>
      rows
        .filter((t) => !actions.done.has(t.id))
        // The status column already says "Overdue", so the date stands alone here.
        .map((t) => ({ ...t, due: (dueText[t.id] ?? '').replace(/^(Overdue: |Due )/, '') })),
    [rows, dueText, actions.done]
  );
  // The columns are built once; their handlers reach the latest actions through the ref.
  const handlers = React.useMemo<Actions>(
    () => ({
      complete: (t) => actionsRef.current.complete(t),
      edit: (t) => actionsRef.current.edit(t),
      remove: (t) => actionsRef.current.remove(t)
    }),
    []
  );
  const columns = React.useMemo(
    () => buildColumns(handlers, currentUserId, counts),
    [handlers, currentUserId, counts]
  );
  const [, startTransition] = React.useTransition();
  const { table } = useDataTable({
    data,
    columns,
    pageCount: props.pageCount,
    shallow: false,
    startTransition,
    getRowId: (t) => t.id,
    enableRowSelection: false,
    initialState: {
      sorting: [{ id: 'due', desc: false }],
      pagination: { pageIndex: 0, pageSize: props.perPage }
    }
  });

  // Completing or filtering can leave the address past the last page.
  const [urlPage, setUrlPage] = useQueryState('page', parseAsInteger);
  React.useEffect(() => {
    if (urlPage && urlPage > props.pageCount) void setUrlPage(props.pageCount);
  }, [urlPage, props.pageCount, setUrlPage]);

  const groups: TaskGroup[] = (Object.keys(STATUS) as TaskStatus[]).map((key) => ({
    key,
    label: STATUS[key].group,
    tone: key === 'overdue' ? 'error' : undefined,
    tasks: rows.filter((t) => t.status === key),
    total: props.groupTotals[key] ?? 0
  }));

  const toolbar = (
    <DataTableToolbar table={table} className='flex-col gap-2 p-0 sm:flex-row'>
      <nav aria-label='Task view' className='flex gap-1'>
        {(['table', 'groups'] as const).map((v) => (
          <Link
            key={v}
            href={props.hrefs[v]}
            aria-current={props.view === v ? 'page' : undefined}
            className={cn(
              buttonVariants({ variant: 'outline' }),
              props.view === v && 'bg-muted font-semibold'
            )}
          >
            {v === 'table' ? 'Table' : 'Groups'}
          </Link>
        ))}
      </nav>
    </DataTableToolbar>
  );

  const pager = props.pageCount > 1 && (
    <nav
      aria-label='Pages'
      className={cn(
        'flex items-center justify-between gap-2',
        props.view === 'table' && 'md:hidden'
      )}
    >
      <PageLink href={props.hrefs.previous} label='Previous' />
      <span className='text-muted-foreground text-sm tabular-nums'>
        Page {props.page} of {props.pageCount}
      </span>
      <PageLink href={props.hrefs.next} label='Next' />
    </nav>
  );

  let body: React.ReactNode;
  if (props.open > 0 && props.total === 0) {
    body = (
      <EmptyState
        icon={<IconSearch aria-hidden='true' />}
        title='No tasks match'
        description='Nothing fits this search and these filters.'
        action={
          <Link href={props.hrefs.clear} className={buttonVariants({ variant: 'outline' })}>
            Clear filters
          </Link>
        }
      />
    );
  } else if (props.view === 'groups') {
    body = (
      <>
        <TaskList
          groups={groups}
          assignees={props.assignees}
          timezone={props.timezone}
          currentUserId={currentUserId}
          showContact
          hideAdd
          dueLocal={props.dueLocal}
          dueText={dueText}
        />
        {pager}
      </>
    );
  } else if (props.open === 0) {
    body = (
      <EmptyState
        title="Nothing due. You're caught up."
        description='Add a follow-up so nothing slips.'
      />
    );
  } else {
    body = (
      <>
        <ul aria-label='Tasks' className='divide-y rounded-lg border md:hidden'>
          {data.map((t) => (
            <TaskItem
              key={t.id}
              task={t}
              overdue={t.status === 'overdue'}
              dueText={dueText[t.id]}
              currentUserId={currentUserId}
              showContact
              actions={actions}
            />
          ))}
        </ul>
        {pager}
        <DataTable table={table} aria-label='Tasks' autoHeight className='hidden md:flex' />
      </>
    );
  }

  return (
    <div className='flex min-w-0 flex-col gap-4'>
      {props.open > 0 && toolbar}
      <p className='sr-only' role='status' aria-live='polite'>
        {props.total === 1 ? '1 task' : `${props.total.toLocaleString('en-US')} tasks`}
      </p>
      {body}
      {actions.sheetElement}
    </div>
  );
}

function PageLink({ href, label }: { href: string | null; label: string }) {
  return href ? (
    <Link href={href} className={buttonVariants({ variant: 'outline' })}>
      {label}
    </Link>
  ) : (
    <Button variant='outline' disabled>
      {label}
    </Button>
  );
}
