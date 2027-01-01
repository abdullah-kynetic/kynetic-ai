// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

// The toolbar, filters and table of Studio Admin's tasks screen on the portal's table primitives.
// Search, filters, sort and page size live in the address (nuqs) under the keys the portal's data
// table writes, and the server does the filtering and paging. components/data-table itself is not
// used: its toolbar and hook add over 100 KB of JavaScript to this route (target P4).

import { Badge, StatusBadge, type StatusTone } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { EmptyState } from '@/components/ui/states';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import type { Assignee, TaskPriority } from '@/server/tasks';
import {
  IconChevronDown,
  IconChevronUp,
  IconDots,
  IconFilter,
  IconSearch,
  IconSelector,
  IconSettings,
  IconX
} from '@tabler/icons-react';
import Link from 'next/link';
import { debounce, parseAsString, useQueryStates } from 'nuqs';
import * as React from 'react';
import type { ListedTask } from './list';
import { TASK_PAGE_SIZES, type TaskSortField, type TaskStatus } from './constants';
import { TaskItem, TaskList, useTaskActions, type TaskGroup } from './task-list';

const STATUS: Record<TaskStatus, { label: string; group: string; tone: StatusTone }> = {
  overdue: { label: 'Overdue', group: 'Overdue', tone: 'error' },
  today: { label: 'Due today', group: 'Today', tone: 'warning' },
  upcoming: { label: 'Upcoming', group: 'Upcoming', tone: 'neutral' }
};
const PRIORITY: Record<TaskPriority, string> = { low: 'Low', normal: 'Normal', high: 'High' };

const COLUMNS = [
  { id: 'status', label: 'Status' },
  { id: 'due', label: 'Due' },
  { id: 'priority', label: 'Priority' },
  { id: 'assignee', label: 'Assigned to' }
] as const;
type ColumnId = (typeof COLUMNS)[number]['id'];

type Option = { value: string; label: string; count: number };

const keys = {
  title: parseAsString,
  status: parseAsString,
  priority: parseAsString,
  sort: parseAsString,
  perPage: parseAsString,
  page: parseAsString
};

function useListState() {
  const [, startTransition] = React.useTransition();
  return useQueryStates(keys, { shallow: false, history: 'replace', startTransition });
}
type ListState = ReturnType<typeof useListState>;

/** A multi choice filter, as in Studio Admin's task toolbar. */
function FilterMenu({
  label,
  options,
  value,
  onChange
}: {
  label: string;
  options: Option[];
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const selected = value ? value.split(',') : [];
  const chosen = options.filter((o) => selected.includes(o.value));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant='outline' className={cn(chosen.length ? 'bg-muted' : 'border-dashed')} />
        }
      >
        <IconFilter aria-hidden='true' />
        {label}
        {chosen.length > 0 && (
          <Badge variant='neutral'>
            {chosen.length === 1 ? chosen[0]!.label : `${chosen.length} selected`}
          </Badge>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align='start' className='w-48'>
        {options.map((o) => (
          <DropdownMenuCheckboxItem
            key={o.value}
            className='min-h-11'
            checked={selected.includes(o.value)}
            closeOnClick={false}
            onCheckedChange={(on) => {
              const next = options
                .map((x) => x.value)
                .filter((v) => (v === o.value ? on : selected.includes(v)));
              onChange(next.join(',') || null);
            }}
          >
            <span className='flex-1'>{o.label}</span>
            <span className='text-muted-foreground text-xs tabular-nums'>{o.count}</span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Toolbar({
  props,
  state,
  hidden,
  onToggleColumn
}: {
  props: TasksScreenProps;
  state: ListState;
  hidden: ReadonlySet<ColumnId>;
  onToggleColumn: (id: ColumnId) => void;
}) {
  const [query, setQuery] = state;
  const filtered = Boolean(query.title || query.status || query.priority);
  return (
    <div className='flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between'>
      <div className='flex flex-wrap items-center gap-2'>
        <Input
          type='search'
          aria-label='Search tasks'
          placeholder='Search tasks'
          className='w-full sm:w-56'
          value={query.title ?? ''}
          onChange={(e) =>
            void setQuery(
              { title: e.target.value || null, page: null },
              { limitUrlUpdates: debounce(300) }
            )
          }
        />
        <FilterMenu
          label='Status'
          value={query.status}
          onChange={(status) => void setQuery({ status, page: null })}
          options={Object.entries(STATUS).map(([value, s]) => ({
            value,
            label: s.label,
            count: props.counts.status[value] ?? 0
          }))}
        />
        <FilterMenu
          label='Priority'
          value={query.priority}
          onChange={(priority) => void setQuery({ priority, page: null })}
          options={(['high', 'normal', 'low'] as const).map((value) => ({
            value,
            label: PRIORITY[value],
            count: props.counts.priority[value] ?? 0
          }))}
        />
        {filtered && (
          <Button
            variant='outline'
            className='border-dashed'
            aria-label='Reset filters'
            onClick={() => void setQuery({ title: null, status: null, priority: null, page: null })}
          >
            <IconX aria-hidden='true' /> Reset
          </Button>
        )}
      </div>
      <div className='flex items-center gap-2'>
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
        {props.view === 'table' && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant='outline' className='hidden md:inline-flex' />}
            >
              <IconSettings aria-hidden='true' /> Columns
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='w-44'>
              {COLUMNS.map((c) => (
                <DropdownMenuCheckboxItem
                  key={c.id}
                  className='min-h-11'
                  checked={!hidden.has(c.id)}
                  closeOnClick={false}
                  onCheckedChange={() => onToggleColumn(c.id)}
                >
                  {c.label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}

function SortHead({
  field,
  label,
  sort,
  setQuery
}: {
  field: TaskSortField;
  label: string;
  sort: string | null;
  setQuery: ListState[1];
}) {
  const [sortField, direction] = (sort ?? 'due.asc').split('.');
  const active = sortField === field;
  const Icon = !active ? IconSelector : direction === 'desc' ? IconChevronDown : IconChevronUp;
  return (
    <TableHead aria-sort={active ? (direction === 'desc' ? 'descending' : 'ascending') : 'none'}>
      <Button
        variant='ghost'
        size='sm'
        className='text-foreground -ms-2.5 hover:no-underline'
        onClick={() =>
          void setQuery({
            sort: `${field}.${active && direction !== 'desc' ? 'desc' : 'asc'}`,
            page: null
          })
        }
      >
        {label}
        <Icon aria-hidden='true' />
      </Button>
    </TableHead>
  );
}

type RowsProps = {
  rows: ListedTask[];
  dueText: Record<string, string>;
  currentUserId: string;
  actions: ReturnType<typeof useTaskActions>['rowActions'];
};

/** The phone view: the same rows as the grouped list. */
const TaskCards = React.memo(function TaskCards({
  rows,
  dueText,
  currentUserId,
  actions
}: RowsProps) {
  return (
    <ul aria-label='Tasks' className='divide-y rounded-lg border md:hidden'>
      {rows.map((t) => (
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
  );
});

const TaskTable = React.memo(function TaskTable({
  rows,
  dueText,
  currentUserId,
  actions,
  sort,
  setQuery,
  hidden
}: RowsProps & {
  sort: string | null;
  setQuery: ListState[1];
  hidden: ReadonlySet<ColumnId>;
}) {
  return (
    <div className='hidden overflow-hidden rounded-lg border md:block'>
      <Table aria-label='Tasks'>
        <TableHeader className='bg-muted'>
          <TableRow>
            <TableHead className='w-14'>
              <span className='sr-only'>Done</span>
            </TableHead>
            <SortHead field='title' label='Task' sort={sort} setQuery={setQuery} />
            {!hidden.has('status') && <TableHead>Status</TableHead>}
            {!hidden.has('due') && (
              <SortHead field='due' label='Due' sort={sort} setQuery={setQuery} />
            )}
            {!hidden.has('priority') && (
              <SortHead field='priority' label='Priority' sort={sort} setQuery={setQuery} />
            )}
            {!hidden.has('assignee') && <TableHead>Assigned to</TableHead>}
            <TableHead className='w-16'>
              <span className='sr-only'>Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((t) => (
            <TableRow key={t.id}>
              <TableCell>
                <Checkbox
                  aria-label={`Complete: ${t.title}`}
                  checked={false}
                  onCheckedChange={() => void actions.complete(t)}
                />
              </TableCell>
              <TableCell className='w-full whitespace-normal'>
                <button
                  type='button'
                  onClick={() => actions.edit(t)}
                  className='hover:bg-muted/50 flex min-h-11 w-full min-w-40 flex-col items-start justify-center gap-0.5 rounded-md px-2 text-left'
                >
                  <span className='text-sm font-medium break-words'>{t.title}</span>
                  {t.contactName && (
                    <span className='text-muted-foreground text-xs'>{t.contactName}</span>
                  )}
                </button>
              </TableCell>
              {!hidden.has('status') && (
                <TableCell>
                  <StatusBadge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</StatusBadge>
                </TableCell>
              )}
              {!hidden.has('due') && (
                <TableCell className='tabular-nums'>
                  {/* The status column already says "Overdue", so the date stands alone here. */}
                  {(dueText[t.id] ?? '').replace(/^(Overdue: |Due )/, '')}
                </TableCell>
              )}
              {!hidden.has('priority') && (
                <TableCell>
                  {t.priority === 'high' ? (
                    <Badge variant='warning'>High</Badge>
                  ) : (
                    <span className='text-muted-foreground'>
                      {PRIORITY[t.priority as TaskPriority]}
                    </span>
                  )}
                </TableCell>
              )}
              {!hidden.has('assignee') && (
                <TableCell className='text-muted-foreground max-w-40 truncate'>
                  {t.assigneeId === currentUserId ? 'You' : (t.assigneeName ?? 'Unassigned')}
                </TableCell>
              )}
              <TableCell>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button variant='ghost' size='icon' aria-label={`Actions for: ${t.title}`} />
                    }
                  >
                    <IconDots aria-hidden='true' />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align='end' className='w-40'>
                    <DropdownMenuItem className='min-h-11' onClick={() => actions.edit(t)}>
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className='min-h-11'
                      variant='destructive'
                      onClick={() => void actions.remove(t)}
                    >
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
});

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
  const { rows, dueText, currentUserId } = props;
  const actions = useTaskActions(props);
  const state = useListState();
  const [hidden, setHidden] = React.useState<ReadonlySet<ColumnId>>(new Set());
  const toggleColumn = (id: ColumnId) =>
    setHidden((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const visible = React.useMemo(
    () => rows.filter((t) => !actions.done.has(t.id)),
    [rows, actions.done]
  );

  const groups: TaskGroup[] = (Object.keys(STATUS) as TaskStatus[]).map((key) => ({
    key,
    label: STATUS[key].group,
    tone: key === 'overdue' ? 'error' : undefined,
    tasks: rows.filter((t) => t.status === key),
    total: props.groupTotals[key] ?? 0
  }));

  const pager = props.total > TASK_PAGE_SIZES[0] && (
    <div className='flex flex-wrap items-center justify-between gap-2 md:justify-end md:gap-6'>
      <label className='text-muted-foreground flex items-center gap-2 text-sm'>
        Rows per page
        <NativeSelect
          value={String(props.perPage)}
          onChange={(e) => void state[1]({ perPage: e.target.value, page: null })}
        >
          {TASK_PAGE_SIZES.map((n) => (
            <NativeSelectOption key={n} value={String(n)}>
              {n}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </label>
      <nav aria-label='Pages' className='flex items-center gap-2'>
        <PageLink href={props.hrefs.previous} label='Previous' />
        <span className='text-muted-foreground text-sm tabular-nums'>
          Page {props.page} of {props.pageCount}
        </span>
        <PageLink href={props.hrefs.next} label='Next' />
      </nav>
    </div>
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
        <TaskCards
          rows={visible}
          dueText={dueText}
          currentUserId={currentUserId}
          actions={actions.rowActions}
        />
        <TaskTable
          rows={visible}
          dueText={dueText}
          currentUserId={currentUserId}
          actions={actions.rowActions}
          sort={state[0].sort}
          setQuery={state[1]}
          hidden={hidden}
        />
        {pager}
      </>
    );
  }

  return (
    <div className='flex min-w-0 flex-col gap-4'>
      {props.open > 0 && (
        <Toolbar props={props} state={state} hidden={hidden} onToggleColumn={toggleColumn} />
      )}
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
