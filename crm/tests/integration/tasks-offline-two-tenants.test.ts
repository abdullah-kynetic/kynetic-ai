import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { AppError, ValidationError } from '@/server/errors';
import { stopJobs } from '@/server/jobs';
import {
  completeTask,
  createTask,
  deleteTask,
  deliverTaskDue,
  getTask,
  instantToLocal,
  listEntityTasks,
  listMyTasks,
  localToInstant,
  reopenTask,
  restoreTask,
  TaskNotFoundError,
  updateTask
} from '@/server/tasks';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { blockedNetworkCalls, installNoNetworkGuard } from '../helpers/no-network';

// KOS-187: two synthetic tenants (both America/Los_Angeles, CRM Lite on). No provider is called;
// the guard fails any fetch or non-loopback socket. Only the local throwaway Postgres is used.
installNoNetworkGuard();

let tdb: TestDatabase;
let opts: { db: Db };
let a: Awaited<ReturnType<typeof seedTwoTenants>>['a'];
let b: Awaited<ReturnType<typeof seedTwoTenants>>['b'];

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  ({ a, b } = await seedTwoTenants(tdb.admin));
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level)
    values (${IDS.tenantA}, 'crm', true, 'lite'), (${IDS.tenantB}, 'crm', true, 'lite')`;
  opts = { db: createDb(tdb.app) };
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = tdb.urls.app;
  process.env.DATABASE_URL_WORKER = tdb.urls.worker;
  process.env.DATABASE_URL_AUTH = tdb.authUrl;
  process.env.BETTER_AUTH_SECRET = 'x'.repeat(32);
  process.env.APP_ENCRYPTION_KEY = 'y'.repeat(32);
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
  expect(blockedNetworkCalls).toEqual([]);
});

const titles = (xs: { title: string }[]) => xs.map((x) => x.title);
const taskCount = async (tenantId: string) =>
  (await tdb.admin`select count(*)::int as n from tasks where tenant_id = ${tenantId}`)[0]
    .n as number;

describe('assignment across tenants', () => {
  it("A cannot assign to B's user on create or update, and nothing is written", async () => {
    const before = await taskCount(IDS.tenantA);
    await expect(
      createTask(ctx.ownerA(), { title: 'steal', assigneeId: IDS.ownerB }, opts)
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await taskCount(IDS.tenantA)).toBe(before);
    const t = await createTask(ctx.ownerA(), { title: 'mine' }, opts);
    await expect(
      updateTask(ctx.ownerA(), t.id, { assigneeId: IDS.ownerB }, opts)
    ).rejects.toBeInstanceOf(ValidationError);
    expect((await getTask(ctx.ownerA(), t.id, opts)).assigneeId).toBe(IDS.ownerA);
  });
  it("B cannot assign to A's user (reverse direction)", async () => {
    await expect(
      createTask(ctx.ownerB(), { title: 'x', assigneeId: IDS.ownerA }, opts)
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createTask(ctx.ownerB(), { title: 'x', assigneeId: IDS.staffA }, opts)
    ).rejects.toBeInstanceOf(ValidationError);
  });
  it('an unknown user id is refused, a same-tenant colleague and null are allowed', async () => {
    await expect(
      createTask(
        ctx.ownerA(),
        { title: 'x', assigneeId: 'deadbeef-0000-4000-8000-00000000dead' },
        opts
      )
    ).rejects.toBeInstanceOf(ValidationError);
    const t = await createTask(ctx.ownerA(), { title: 'to staff', assigneeId: IDS.staffA }, opts);
    expect(t.assigneeId).toBe(IDS.staffA);
    const none = await createTask(ctx.ownerA(), { title: 'nobody', assigneeId: null }, opts);
    expect(none.assigneeId).toBeNull();
  });
  it("cannot link the other tenant's contact or deal", async () => {
    await expect(
      createTask(ctx.ownerA(), { title: 'x', contactId: b.contactId }, opts)
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createTask(ctx.ownerA(), { title: 'x', dealId: b.dealId }, opts)
    ).rejects.toBeInstanceOf(ValidationError);
    const own = await createTask(ctx.ownerA(), { title: 'ok', dealId: a.dealId }, opts);
    await expect(
      updateTask(ctx.ownerA(), own.id, { contactId: b.contactId }, opts)
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("reading and completing another tenant's task", () => {
  it("B cannot get, update, complete, reopen, delete or restore A's task; A's row is unchanged", async () => {
    const t = await createTask(ctx.ownerA(), { title: 'A secret', contactId: a.contactId }, opts);
    await expect(getTask(ctx.ownerB(), t.id, opts)).rejects.toBeInstanceOf(TaskNotFoundError);
    await expect(updateTask(ctx.ownerB(), t.id, { title: 'pwn' }, opts)).rejects.toBeInstanceOf(
      TaskNotFoundError
    );
    await expect(completeTask(ctx.ownerB(), t.id, opts)).rejects.toBeInstanceOf(TaskNotFoundError);
    await expect(reopenTask(ctx.ownerB(), t.id, opts)).rejects.toBeInstanceOf(TaskNotFoundError);
    await expect(deleteTask(ctx.ownerB(), t.id, opts)).rejects.toBeInstanceOf(TaskNotFoundError);
    await expect(restoreTask(ctx.ownerB(), t.id, opts)).rejects.toBeInstanceOf(TaskNotFoundError);
    const [row] =
      await tdb.admin`select title, completed_at, deleted_at from tasks where id = ${t.id}`;
    expect(row).toMatchObject({ title: 'A secret', completed_at: null, deleted_at: null });
  });
  it('lists never leak across tenants, for either scope or by entity', async () => {
    const tb = await createTask(ctx.ownerB(), { title: 'B only', contactId: b.contactId }, opts);
    const all = await listMyTasks(ctx.ownerA(), { scope: 'all' }, opts);
    const ids = [...all.overdue, ...all.today, ...all.upcoming];
    expect(ids.map((r) => r.id)).not.toContain(tb.id);
    expect(ids.every((r) => r.tenantId === IDS.tenantA)).toBe(true);
    const viaContact = await listEntityTasks(ctx.ownerA(), { contactId: b.contactId }, opts);
    expect(viaContact).toEqual({ open: [], completed: [] });
  });
  it('a user from no tenant context cannot list "mine"', async () => {
    const err = await listMyTasks({ tenantId: IDS.tenantA, role: 'owner' }, {}, opts).catch(
      (e) => e
    );
    expect(err).toBeInstanceOf(AppError);
  });
  it('a read-only view-as session cannot complete a task', async () => {
    const t = await createTask(ctx.ownerA(), { title: 'view-as target' }, opts);
    await expect(
      completeTask({ ...ctx.adminViewingA(), readOnly: true }, t.id, opts)
    ).rejects.toBeDefined();
    expect((await getTask(ctx.ownerA(), t.id, opts)).completedAt).toBeNull();
  });
});

describe('invalid input', () => {
  it.each([
    ['blank title', { title: '  ' }],
    ['date without offset', { title: 'x', dueAt: '2026-10-27T09:30' }],
    ['date only', { title: 'x', dueAt: '2026-10-27' }],
    ['Feb 30', { title: 'x', dueAt: '2026-02-30T09:30:00Z' }],
    ['hour 25', { title: 'x', dueAt: '2026-10-27T25:00:00Z' }],
    ['unknown priority', { title: 'x', priority: 'urgent' }],
    ['unknown key', { title: 'x', tenantId: IDS.tenantB }]
  ])('createTask rejects %s and writes nothing', async (_n, input) => {
    const before = await taskCount(IDS.tenantA);
    await expect(createTask(ctx.ownerA(), input as never, opts)).rejects.toBeInstanceOf(
      ValidationError
    );
    expect(await taskCount(IDS.tenantA)).toBe(before);
  });
  it('rejects a non-uuid task id and updateTask with a bad dueAt', async () => {
    await expect(getTask(ctx.ownerA(), 'nope', opts)).rejects.toBeInstanceOf(ValidationError);
    const t = await createTask(ctx.ownerA(), { title: 'edit' }, opts);
    await expect(
      updateTask(ctx.ownerA(), t.id, { dueAt: 'tomorrow' }, opts)
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      completeTask(ctx.ownerA(), 'ffffffff-0000-4000-8000-00000000ffff', opts)
    ).rejects.toBeInstanceOf(TaskNotFoundError);
  });
});

describe('completion', () => {
  it('records who completed, stays idempotent, and cannot complete a deleted task', async () => {
    const t = await createTask(ctx.ownerA(), { title: 'finish', assigneeId: IDS.staffA }, opts);
    const done = await completeTask(ctx.staffA(), t.id, opts);
    expect(done.completedBy).toBe(IDS.staffA);
    const again = await completeTask(ctx.ownerA(), t.id, opts);
    expect(again.completedBy).toBe(IDS.staffA);
    expect(again.completedAt).toBe(done.completedAt);
    const del = await createTask(ctx.ownerA(), { title: 'gone' }, opts);
    await deleteTask(ctx.ownerA(), del.id, opts);
    await expect(completeTask(ctx.ownerA(), del.id, opts)).rejects.toBeInstanceOf(
      TaskNotFoundError
    );
  });
  it("a completed task gets no due reminder, and tenant B's job cannot notify for A's task", async () => {
    const t = await createTask(
      ctx.ownerA(),
      { title: 'due then done', dueAt: new Date(Date.now() - 60_000).toISOString() },
      opts
    );
    // Wrong tenant in the job: the task is not visible, nothing is sent.
    expect(await deliverTaskDue({ tenantId: IDS.tenantB, taskId: t.id }, opts)).toBe(false);
    await completeTask(ctx.ownerA(), t.id, opts);
    expect(await deliverTaskDue({ tenantId: IDS.tenantA, taskId: t.id }, opts)).toBe(false);
    const n = await tdb.admin`select count(*)::int as n from notifications
      where link = ${`/dashboard/tasks?task=${t.id}`}`;
    expect(n[0].n).toBe(0);
  });
  it('an unassigned overdue task sends no reminder', async () => {
    const t = await createTask(
      ctx.ownerA(),
      { title: 'orphan', assigneeId: null, dueAt: new Date(Date.now() - 60_000).toISOString() },
      opts
    );
    expect(await deliverTaskDue({ tenantId: IDS.tenantA, taskId: t.id }, opts)).toBe(false);
  });
});

describe('due dates around daylight saving (tenant zone America/Los_Angeles)', () => {
  it('spring-forward day: today ends at tenant midnight (07:00Z), the day is 23 hours', async () => {
    const at = new Date('2026-03-08T18:00:00Z');
    const mk = (title: string, local: string) =>
      createTask(
        ctx.ownerA(),
        { title, dueAt: localToInstant(local, 'America/Los_Angeles')!.toISOString() },
        opts
      );
    await mk('dst-spring late', '2026-03-08T23:59');
    await mk('dst-spring next', '2026-03-09T00:00');
    await mk('dst-spring early', '2026-03-08T01:59');
    const g = await listMyTasks(ctx.ownerA(), {}, { ...opts, now: at });
    expect(titles(g.today)).toContain('dst-spring late');
    expect(titles(g.upcoming)).toContain('dst-spring next');
    expect(titles(g.overdue)).toContain('dst-spring early');
  });
  it('fall-back day: today ends at 08:00Z, the day is 25 hours', async () => {
    const at = new Date('2026-11-01T18:00:00Z');
    const mk = (title: string, local: string) =>
      createTask(
        ctx.ownerA(),
        { title, dueAt: localToInstant(local, 'America/Los_Angeles')!.toISOString() },
        opts
      );
    await mk('dst-fall late', '2026-11-01T23:59');
    await mk('dst-fall next', '2026-11-02T00:00');
    const g = await listMyTasks(ctx.ownerA(), {}, { ...opts, now: at });
    expect(titles(g.today)).toContain('dst-fall late');
    expect(titles(g.upcoming)).toContain('dst-fall next');
  });
  it('a stored due instant reads back as the same local date and clock after a DST change', async () => {
    const dueAt = localToInstant('2026-11-02T09:00', 'America/Los_Angeles')!.toISOString();
    const t = await createTask(ctx.ownerA(), { title: 'monday 9am', dueAt }, opts);
    const back = await getTask(ctx.ownerA(), t.id, opts);
    expect(instantToLocal(new Date(back.dueAt!).toISOString(), 'America/Los_Angeles')).toBe(
      '2026-11-02T09:00'
    );
  });
  it('queues the due job for the stored instant, and none for service-api origin', async () => {
    const dueAt = '2026-12-31T20:00:00.000Z';
    const t = await createTask(ctx.ownerA(), { title: 'queued', dueAt }, opts);
    const s = await createTask(
      ctx.ownerA(),
      { title: 'api', dueAt },
      { ...opts, origin: 'service-api' }
    );
    const jobs = await tdb.admin`select data from pgboss.job where name = 'task.due'
      and data->>'taskId' in (${t.id}, ${s.id})`;
    expect(jobs.map((j) => (j.data as { taskId: string }).taskId)).toEqual([t.id]);
  });
});
