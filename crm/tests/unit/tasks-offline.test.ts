import { describe, expect, it, vi } from 'vitest';
import net from 'node:net';
import { blockedNetworkCalls, installNoNetworkGuard } from '../helpers/no-network';
import {
  createTaskSchema,
  listEntityTasksSchema,
  listMyTasksSchema,
  updateTaskSchema
} from '@/server/tasks/schemas';
import { instantToLocal, localToInstant } from '@/server/tasks/time';
import { groupTasks, type TaskRow } from '@/server/tasks/service';

// KOS-187: offline tests for task schemas, time conversion and grouping. Synthetic data only.
installNoNetworkGuard();

const enqueue = vi.hoisted(() => vi.fn(async () => 'job-1'));
vi.mock('@/server/jobs', () => ({ enqueue, registerWorker: vi.fn() }));

const LA = 'America/Los_Angeles';
const U1 = '11111111-1111-4111-8111-111111111111';
const row = (id: string, dueAt: string | null) => ({ id, dueAt }) as unknown as TaskRow;

describe('offline guard', () => {
  it('fails unmocked fetch and non-loopback sockets', async () => {
    await expect(fetch('https://example.com/x')).rejects.toThrow(/Offline test/);
    expect(() => net.connect({ host: 'example.com', port: 443 })).toThrow(/Offline test/);
    expect(blockedNetworkCalls).toEqual(['fetch https://example.com/x', 'socket example.com']);
  });
});

describe('createTaskSchema', () => {
  it('accepts a minimal task and defaults priority to normal', () => {
    const v = createTaskSchema.parse({ title: '  Call back  ' });
    expect(v).toEqual({ title: 'Call back', priority: 'normal' });
  });
  it.each(['', '   '])('rejects a blank title %j', (title) => {
    expect(createTaskSchema.safeParse({ title }).success).toBe(false);
  });
  it('rejects unknown keys (no tenantId smuggling) and bad priority', () => {
    expect(createTaskSchema.safeParse({ title: 'x', tenantId: U1 }).success).toBe(false);
    expect(createTaskSchema.safeParse({ title: 'x', priority: 'urgent' }).success).toBe(false);
  });
  it('accepts an assignee uuid or null and rejects a non-uuid', () => {
    expect(createTaskSchema.safeParse({ title: 'x', assigneeId: U1 }).success).toBe(true);
    expect(createTaskSchema.safeParse({ title: 'x', assigneeId: null }).success).toBe(true);
    expect(createTaskSchema.safeParse({ title: 'x', assigneeId: 'bob' }).success).toBe(false);
  });
  it.each([
    ['2026-10-27T09:30:00Z', true],
    ['2026-10-27T09:30:00+05:30', true],
    ['2026-10-27', false],
    ['2026-10-27T09:30', false],
    ['2026-02-30T09:30:00Z', false],
    ['2026-13-01T09:30:00Z', false],
    ['2026-10-27T25:00:00Z', false],
    ['not a date', false],
    ['', false]
  ])('dueAt %j valid=%s', (dueAt, ok) => {
    expect(createTaskSchema.safeParse({ title: 'x', dueAt }).success).toBe(ok);
  });
  it('allows dueAt null to mean no due date', () => {
    expect(createTaskSchema.parse({ title: 'x', dueAt: null }).dueAt).toBeNull();
  });
});

describe('updateTaskSchema, list schemas', () => {
  it('is a strict partial: empty is fine, unknown keys are not', () => {
    expect(updateTaskSchema.safeParse({}).success).toBe(true);
    expect(updateTaskSchema.safeParse({ dueAt: null }).success).toBe(true);
    expect(updateTaskSchema.safeParse({ completedAt: '2026-10-27T09:30:00Z' }).success).toBe(false);
  });
  it('defaults list scope to mine and rejects other scopes', () => {
    expect(listMyTasksSchema.parse({}).scope).toBe('mine');
    expect(listMyTasksSchema.safeParse({ scope: 'everyone' }).success).toBe(false);
  });
  it('requires exactly one of contactId or dealId and bounds completedLimit', () => {
    expect(listEntityTasksSchema.safeParse({}).success).toBe(false);
    expect(listEntityTasksSchema.safeParse({ contactId: U1, dealId: U1 }).success).toBe(false);
    expect(listEntityTasksSchema.parse({ contactId: U1 }).completedLimit).toBe(5);
    expect(listEntityTasksSchema.safeParse({ contactId: U1, completedLimit: 51 }).success).toBe(
      false
    );
    expect(listEntityTasksSchema.safeParse({ contactId: U1, completedLimit: -1 }).success).toBe(
      false
    );
  });
});

describe('time.ts around daylight saving (America/Los_Angeles)', () => {
  it('spring forward 2026-03-08: times either side of the gap are exact', () => {
    expect(localToInstant('2026-03-08T01:59', LA)?.toISOString()).toBe('2026-03-08T09:59:00.000Z');
    expect(localToInstant('2026-03-08T03:00', LA)?.toISOString()).toBe('2026-03-08T10:00:00.000Z');
  });
  it('spring forward: a time inside the gap (02:30) keeps the same local DATE', () => {
    const d = localToInstant('2026-03-08T02:30', LA)!;
    expect(instantToLocal(d.toISOString(), LA).slice(0, 10)).toBe('2026-03-08');
  });
  it('fall back 2026-11-01: ambiguous 01:30 resolves to the first (PDT) occurrence, same date', () => {
    const d = localToInstant('2026-11-01T01:30', LA)!;
    expect(d.toISOString()).toBe('2026-11-01T08:30:00.000Z');
    expect(instantToLocal(d.toISOString(), LA)).toBe('2026-11-01T01:30');
  });
  it('a due time keeps its local date and clock across the change', () => {
    expect(instantToLocal(localToInstant('2026-11-01T09:00', LA)!.toISOString(), LA)).toBe(
      '2026-11-01T09:00'
    );
    expect(localToInstant('2026-10-31T09:00', LA)?.toISOString()).toBe('2026-10-31T16:00:00.000Z');
    expect(localToInstant('2026-11-01T09:00', LA)?.toISOString()).toBe('2026-11-01T17:00:00.000Z');
  });
  it('round-trips every half hour of both change days', () => {
    for (const day of ['2026-03-08', '2026-11-01']) {
      for (let m = 0; m < 24 * 60; m += 30) {
        const hh = String(Math.floor(m / 60)).padStart(2, '0');
        const mm = String(m % 60).padStart(2, '0');
        const out = instantToLocal(localToInstant(`${day}T${hh}:${mm}`, LA)!.toISOString(), LA);
        expect(out.slice(0, 10)).toBe(day);
      }
    }
  });
  it('works in a southern-hemisphere zone and a half-hour-offset zone', () => {
    expect(localToInstant('2026-10-04T12:00', 'Australia/Sydney')?.toISOString()).toBe(
      '2026-10-04T01:00:00.000Z'
    );
    expect(localToInstant('2026-06-01T12:00', 'Asia/Kolkata')?.toISOString()).toBe(
      '2026-06-01T06:30:00.000Z'
    );
  });
  it('returns null for malformed text', () => {
    for (const bad of ['tomorrow', '', '2026-10-27', '2026-10-27 09:30', '2026-10-27T09:30:00']) {
      expect(localToInstant(bad, LA)).toBeNull();
    }
  });
});

describe('groupTasks on a daylight-saving day', () => {
  it('a 23-hour spring-forward day ends at 07:00Z the next day (tenant midnight)', () => {
    const at = new Date('2026-03-08T18:00:00Z'); // 11:00 PDT
    const tomorrow = new Date('2026-03-09T07:00:00Z'); // 00:00 PDT on the 9th
    const g = groupTasks(
      [row('late', '2026-03-09T06:59:00Z'), row('next', '2026-03-09T07:00:00Z')],
      at,
      tomorrow
    );
    expect(g.today.map((t) => t.id)).toEqual(['late']);
    expect(g.upcoming.map((t) => t.id)).toEqual(['next']);
  });
  it('a 25-hour fall-back day ends at 08:00Z the next day', () => {
    const at = new Date('2026-11-01T18:00:00Z'); // 10:00 PST
    const tomorrow = new Date('2026-11-02T08:00:00Z');
    const g = groupTasks(
      [row('late', '2026-11-02T07:59:00Z'), row('next', '2026-11-02T08:00:00Z')],
      at,
      tomorrow
    );
    expect(g.today.map((t) => t.id)).toEqual(['late']);
    expect(g.upcoming.map((t) => t.id)).toEqual(['next']);
  });
  it('a task due exactly now is Today, one second earlier is Overdue', () => {
    const at = new Date('2026-10-27T18:00:00Z');
    const g = groupTasks(
      [row('now', '2026-10-27T18:00:00Z'), row('past', '2026-10-27T17:59:59Z')],
      at,
      new Date('2026-10-28T07:00:00Z')
    );
    expect(g.overdue.map((t) => t.id)).toEqual(['past']);
    expect(g.today.map((t) => t.id)).toEqual(['now']);
  });
});

describe('scheduleTaskDue (fake job queue)', () => {
  it('queues nothing without a due date and queues at the due instant otherwise', async () => {
    const { scheduleTaskDue } = await import('@/server/tasks/due');
    const tx = {} as never;
    expect(await scheduleTaskDue(tx, { id: 't1', tenantId: 'x', dueAt: null })).toBeNull();
    expect(enqueue).not.toHaveBeenCalled();
    const dueAt = '2026-10-27T20:00:00.000Z';
    await scheduleTaskDue(tx, { id: 't1', tenantId: 'tenant-a', dueAt } as never);
    expect(enqueue).toHaveBeenCalledWith(
      'task.due',
      { tenantId: 'tenant-a', taskId: 't1' },
      { tx, startAfter: new Date(dueAt), singletonKey: `task-due:t1:${dueAt}` }
    );
  });
});
