import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { createDb, type Db } from '@/server/db/client';
import { notificationPreferences } from '@/server/db/schema';
import { AppError } from '@/server/errors';
import {
  deliverNotificationEmail,
  listMyNotifications,
  listMyPreferences,
  notify,
  setMyPreferences,
  type NotificationType
} from '@/server/notifications';
import { withTenant } from '@/server/tenancy';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// KOS-200: preferences and delivery suppression across two synthetic tenants, with the fake email
// provider, a fixed job queue seam and fetch replaced so a real network call fails the test.

let tdb: TestDatabase;
let db: Db;
let workerDb: Db;
const realFetch = globalThis.fetch;
const noQueue = async () => undefined;
const deps = (provider: FakeEmailProvider, supportEnabled = false) => ({
  db: workerDb,
  provider,
  fromAddress: 'notifications@mail.example.test',
  baseUrl: 'https://portal.example.test',
  supportEnabled
});

beforeAll(async () => {
  tdb = await createTestDatabase();
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  workerDb = createDb(tdb.worker);
});
afterAll(async () => {
  await tdb?.drop();
});
beforeEach(() => {
  globalThis.fetch = (() => {
    throw new Error('unmocked network call');
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

type Who = ReturnType<(typeof ctx)[keyof typeof ctx]>;
async function send(who: Who, userId: string | null, type: NotificationType, title: string) {
  const { id } = await withTenant(
    who,
    (tx) => notify(tx, { userId, type, title, body: 'synthetic body' }, { enqueueEmail: noQueue }),
    { db }
  );
  return { tenantId: who.tenantId, notificationId: id };
}
const setPref = (who: Who, kind: NotificationType, emailEnabled: boolean) =>
  setMyPreferences(who, { preferences: [{ kind, emailEnabled }] }, { db });
const prefOf = async (who: Who, kind: NotificationType) =>
  (await listMyPreferences(who, { db })).find((p) => p.kind === kind)!.emailEnabled;
const prefRows = (tenantId: string) =>
  tdb.admin`select user_id, kind, email_enabled from notification_preferences where tenant_id = ${tenantId} order by user_id, kind`;

describe('a user who disables a notification receives nothing', () => {
  it('suppresses the email, keeps the bell row, and leaves the other tenant untouched', async () => {
    const bBefore = await prefRows(IDS.tenantB);
    await setPref(ctx.ownerA(), 'report_ready', false);

    const jobA = await send(ctx.ownerA(), IDS.ownerA, 'report_ready', 'A report');
    const pA = new FakeEmailProvider();
    expect(await deliverNotificationEmail(jobA, deps(pA))).toBe(0);
    expect(pA.sent).toEqual([]);

    // The bell still shows it (F-36: a preference only controls the email).
    const bell = await withTenant(ctx.ownerA(), (tx) => listMyNotifications(tx, { limit: 200 }), {
      db
    });
    expect(bell.some((n) => n.id === jobA.notificationId)).toBe(true);

    // Tenant B: same type, default on, still delivers; its preference rows are unchanged.
    const jobB = await send(ctx.ownerB(), IDS.ownerB, 'report_ready', 'B report');
    const pB = new FakeEmailProvider();
    expect(await deliverNotificationEmail(jobB, deps(pB))).toBe(1);
    expect(pB.sent.map((m) => m.to)).toEqual(['owner-b@example.test']);
    expect(await prefOf(ctx.ownerB(), 'report_ready')).toBe(true);
    expect(await prefRows(IDS.tenantB)).toEqual(bBefore);
  });

  it('only that type is suppressed, and turning it back on delivers again', async () => {
    await setPref(ctx.ownerA(), 'booked', false);
    const other = await send(ctx.ownerA(), IDS.ownerA, 'task_due', 'Due');
    const p1 = new FakeEmailProvider();
    expect(await deliverNotificationEmail(other, deps(p1))).toBe(1);

    const off = await send(ctx.ownerA(), IDS.ownerA, 'booked', 'Booked off');
    const p2 = new FakeEmailProvider();
    expect(await deliverNotificationEmail(off, deps(p2))).toBe(0);

    await setPref(ctx.ownerA(), 'booked', true);
    const p3 = new FakeEmailProvider();
    expect(await deliverNotificationEmail(off, deps(p3))).toBe(1);
    expect(p3.sent).toHaveLength(1);
  });

  it('one user turning email off does not silence a colleague in the same tenant', async () => {
    await setPref(ctx.staffA(), 'mention', false);
    const job = await send(ctx.ownerA(), IDS.ownerA, 'mention', 'To owner');
    const p = new FakeEmailProvider();
    expect(await deliverNotificationEmail(job, deps(p))).toBe(1);
    const toStaff = await send(ctx.ownerA(), IDS.staffA, 'mention', 'To staff');
    const p2 = new FakeEmailProvider();
    expect(await deliverNotificationEmail(toStaff, deps(p2))).toBe(0);
  });

  it('an all-owners notice skips an owner who is off', async () => {
    await setPref(ctx.ownerA(), 'deal_won', false);
    const job = await send(ctx.ownerA(), null, 'deal_won', 'Won');
    const p = new FakeEmailProvider();
    expect(await deliverNotificationEmail(job, deps(p))).toBe(0);
    expect(p.sent).toEqual([]);
  });

  it('a retried job after suppression still sends nothing', async () => {
    await setPref(ctx.ownerA(), 'hot_lead', false);
    const job = await send(ctx.ownerA(), IDS.ownerA, 'hot_lead', 'Hot');
    const p = new FakeEmailProvider();
    await deliverNotificationEmail(job, deps(p));
    await deliverNotificationEmail(job, deps(p));
    expect(p.sent).toEqual([]);
  });
});

describe('two tenants stay separate', () => {
  it('tenant B cannot see tenant A preference rows', async () => {
    await setPref(ctx.ownerA(), 'new_lead', false);
    const seen = await withTenant(ctx.ownerB(), (tx) => tx.select().from(notificationPreferences), {
      db
    });
    expect(seen.every((r) => r.tenantId === IDS.tenantB)).toBe(true);
    expect(await prefOf(ctx.ownerB(), 'new_lead')).toBe(true);
  });

  it('a job that names the other tenant sends nothing, even with preferences on', async () => {
    const jobA = await send(ctx.ownerA(), IDS.ownerA, 'action_needed', 'A only');
    const p = new FakeEmailProvider();
    expect(await deliverNotificationEmail({ ...jobA, tenantId: IDS.tenantB }, deps(p))).toBe(0);
    expect(p.sent).toEqual([]);
  });
});

describe('unauthorized and invalid changes', () => {
  const noUser = { tenantId: IDS.tenantA, role: 'owner' as const };

  it('listing or setting without a user is UNAUTHENTICATED and writes nothing', async () => {
    const before = await prefRows(IDS.tenantA);
    await expect(listMyPreferences(noUser, { db })).rejects.toMatchObject({
      code: 'UNAUTHENTICATED'
    });
    await expect(
      setMyPreferences(noUser, { preferences: [{ kind: 'booked', emailEnabled: false }] }, { db })
    ).rejects.toBeInstanceOf(AppError);
    expect(await prefRows(IDS.tenantA)).toEqual(before);
  });

  it('a payload cannot name another user or tenant', async () => {
    const before = await prefRows(IDS.tenantA);
    for (const extra of [{ userId: IDS.ownerA }, { tenantId: IDS.tenantA }]) {
      await expect(
        setMyPreferences(
          ctx.ownerB(),
          {
            preferences: [{ kind: 'booked', emailEnabled: false, ...extra }]
          } as never,
          { db }
        )
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    await expect(
      setMyPreferences(ctx.ownerB(), { preferences: [], userId: IDS.ownerA } as never, { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await prefRows(IDS.tenantA)).toEqual(before);
  });

  it('a user id from another tenant cannot be written into this tenant (database rejects it)', async () => {
    const before = await prefRows(IDS.tenantB);
    await expect(
      setMyPreferences(
        { tenantId: IDS.tenantB, userId: IDS.ownerA, role: 'owner' },
        { preferences: [{ kind: 'mention', emailEnabled: false }] },
        { db }
      )
    ).rejects.toThrow();
    expect(await prefRows(IDS.tenantB)).toEqual(before);
  });

  it.each([
    ['empty list', { preferences: [] }],
    ['unknown kind', { preferences: [{ kind: 'marketing', emailEnabled: false }] }],
    ['non-boolean', { preferences: [{ kind: 'booked', emailEnabled: 'no' }] }],
    [
      'too many',
      {
        preferences: Array.from({ length: 11 }, () => ({
          kind: 'booked',
          emailEnabled: true
        }))
      }
    ]
  ])('rejects %s and changes nothing', async (_n, input) => {
    const before = await prefRows(IDS.tenantB);
    await expect(setMyPreferences(ctx.ownerB(), input as never, { db })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
    expect(await prefRows(IDS.tenantB)).toEqual(before);
  });

  it("staff changing their own settings never touches the owner's", async () => {
    await setPref(ctx.ownerA(), 'task_due', true);
    await setPref(ctx.staffA(), 'task_due', false);
    expect(await prefOf(ctx.ownerA(), 'task_due')).toBe(true);
    expect(await prefOf(ctx.staffA(), 'task_due')).toBe(false);
  });

  it('a partly invalid set is rolled back as a whole by the transaction wrapper', async () => {
    const before = await prefOf(ctx.ownerB(), 'mention');
    await expect(
      setMyPreferences(
        ctx.ownerB(),
        {
          preferences: [
            { kind: 'mention', emailEnabled: !before },
            { kind: 'bogus', emailEnabled: true }
          ]
        } as never,
        { db }
      )
    ).rejects.toThrow();
    expect(await prefOf(ctx.ownerB(), 'mention')).toBe(before);
  });
});

describe('defaults and disabled sending flags', () => {
  it('lists every type, with support types off by default', async () => {
    // The shared fixture seeds one saved row per owner: booked = off. Everything else is the default.
    const list = await listMyPreferences(ctx.ownerB(), { db });
    const off = list.filter((p) => !p.emailEnabled).map((p) => p.kind);
    expect(list).toHaveLength(10);
    expect(off.sort()).toEqual(['booked', 'support_reply', 'support_request']);
  });

  it('support_reply: flag off blocks even when the person turned it on', async () => {
    await setPref(ctx.ownerA(), 'support_reply', true);
    const job = await send(ctx.ownerA(), IDS.ownerA, 'support_reply', 'Reply');
    const p = new FakeEmailProvider();
    expect(await deliverNotificationEmail(job, deps(p, false))).toBe(0);
    expect(p.sent).toEqual([]);
  });

  it('support_reply: flag on but person default (off) sends nothing', async () => {
    const job = await send(ctx.ownerB(), IDS.ownerB, 'support_reply', 'Reply B');
    const p = new FakeEmailProvider();
    expect(await deliverNotificationEmail(job, deps(p, true))).toBe(0);
  });

  it('support_reply: flag on and person on sends once, and the other tenant stays quiet', async () => {
    await setPref(ctx.ownerA(), 'support_reply', true);
    const jobA = await send(ctx.ownerA(), IDS.ownerA, 'support_reply', 'Reply A2');
    const pA = new FakeEmailProvider();
    expect(await deliverNotificationEmail(jobA, deps(pA, true))).toBe(1);
    const jobB = await send(ctx.ownerB(), IDS.ownerB, 'support_reply', 'Reply B2');
    const pB = new FakeEmailProvider();
    expect(await deliverNotificationEmail(jobB, deps(pB, true))).toBe(0);
  });

  it('support_request never emails a client user, whatever the flag and setting', async () => {
    await setPref(ctx.ownerA(), 'support_request', true);
    const job = await send(ctx.ownerA(), IDS.ownerA, 'support_request', 'New request');
    const p = new FakeEmailProvider();
    expect(await deliverNotificationEmail(job, deps(p, true))).toBe(0);
    expect(p.sent).toEqual([]);
  });

  it('a missing notification id sends nothing', async () => {
    const p = new FakeEmailProvider();
    expect(
      await deliverNotificationEmail(
        {
          tenantId: IDS.tenantA,
          notificationId: '99999999-9999-4999-8999-999999999999'
        },
        deps(p)
      )
    ).toBe(0);
  });
});
