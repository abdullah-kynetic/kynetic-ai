import { describe, expect, it } from 'vitest';
import { listView } from '@/components/tasks/list';
import { isFiltered, readTaskView, taskHref } from '@/components/tasks/search-params';
import type { MyTasks, TaskRow } from '@/server/tasks';

const task = (title: string, priority: string, contactName: string | null = null) =>
  ({ id: title, title, priority, contactName, assigneeName: null }) as unknown as TaskRow;

const mine: MyTasks = {
  overdue: [task('Call about roof', 'low', 'Dana Sample'), task('Send estimate', 'high')],
  today: [task('Book visit', 'normal')],
  upcoming: [task('Order tile', 'high')]
};
const titles = (params: Record<string, string>) =>
  listView(mine, readTaskView(params)).rows.map((t) => t.title);

describe('tasks page list', () => {
  it('keeps the groups and their order when nothing is chosen', () => {
    const list = listView(mine, readTaskView({}));
    expect(list.rows.map((t) => [t.title, t.status])).toEqual([
      ['Call about roof', 'overdue'],
      ['Send estimate', 'overdue'],
      ['Book visit', 'today'],
      ['Order tile', 'upcoming']
    ]);
    expect(list.groupTotals).toEqual({ overdue: 2, today: 1, upcoming: 1 });
    expect(list.priorityCounts).toEqual({ low: 1, high: 2, normal: 1 });
  });

  it('filters by search, status and priority from the address', () => {
    expect(titles({ title: 'dana' })).toEqual(['Call about roof']);
    expect(titles({ status: 'today,upcoming' })).toEqual(['Book visit', 'Order tile']);
    expect(titles({ status: 'overdue', priority: 'high' })).toEqual(['Send estimate']);
  });

  it('sorts the table but never the grouped view', () => {
    expect(titles({ sort: 'priority.desc' })[0]).toBe('Order tile');
    expect(titles({ sort: 'title.asc' })[0]).toBe('Book visit');
    expect(titles({ sort: 'title.asc', view: 'groups' })[0]).toBe('Call about roof');
  });

  it('pages, and clamps a page past the end', () => {
    const many: MyTasks = {
      overdue: [],
      today: [],
      upcoming: Array.from({ length: 1000 }, (_, i) => task(`T${i}`, 'normal'))
    };
    const list = listView(many, readTaskView({ page: '999' }));
    expect(list).toMatchObject({ total: 1000, pageCount: 50, page: 50 });
    expect(list.rows).toHaveLength(20);
  });

  it('falls back to the default for anything malformed', () => {
    const view = readTaskView({
      status: 'done',
      priority: 'urgent',
      sort: 'nope.asc',
      page: '-1',
      perPage: '5000',
      view: 'x',
      scope: 'x'
    });
    expect(view).toEqual({
      scope: 'mine',
      view: 'table',
      sort: { field: 'due', desc: false },
      page: 1,
      perPage: 20
    });
    expect(isFiltered(view)).toBe(false);
  });

  it('builds addresses that keep the rest of the state', () => {
    expect(taskHref('/t', { scope: 'all', page: '3' }, { page: null, view: 'groups' })).toBe(
      '/t?scope=all&view=groups'
    );
    expect(taskHref('/t', { scope: 'all' }, { scope: null })).toBe('/t');
  });
});
