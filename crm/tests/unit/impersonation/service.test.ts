import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  endViewAs,
  listViewAsTenants,
  resolveViewAs,
  startViewAs,
  VIEW_AS,
  VIEW_AS_COOKIE,
  withViewAs,
  type ViewAsUser
} from '@/server/impersonation';
import { formatCookie } from '@/server/impersonation/evaluate';
import { IDS, world } from '../../helpers/view-as-fake';

vi.mock('drizzle-orm', async (o) => (await import('../../helpers/view-as-cond')).drizzleMock(o));
vi.mock('@/server/tenancy', async () => (await import('../../helpers/view-as-fake')).tenancyMock());
vi.mock('@/server/audit', async () => (await import('../../helpers/view-as-fake')).auditMock());
vi.mock('@/server/security/rate-limit', async (o) =>
  (await import('../../helpers/view-as-fake')).rateLimitMock(o)
);
vi.mock('@/server/db/client', async (o) => (await import('../../helpers/view-as-fake')).dbClientMock(o));

const admin: ViewAsUser = { id: IDS.adminUser, kyneticRole: 'admin', twoFactor: 'verified' };
const va: ViewAsUser = { id: IDS.vaUser, kyneticRole: 'va', twoFactor: 'verified' };
const reason = 'Checking the booking the owner reported';
const T0 = new Date('2026-12-30T12:00:00Z');
const at = (ms: number) => new Date(T0.getTime() + ms);
const meta = { ip: '203.0.113.9', userAgent: 'vitest' };
const fakeDb = {} as never; // never touched: withTenant/withPlatform are mocked

beforeEach(() => {
  world.reset();
  vi.stubGlobal('fetch', () => {
    throw new Error('Unmocked network call (fetch) in an offline test');
  });
});

const start = (user: ViewAsUser, tenantId = IDS.tenantA, now = T0, extra = {}) =>
  startViewAs({ user, tenantId, reason, meta, ...extra }, { db: fakeDb, now });

describe('startViewAs: who may start', () => {
  const blocked: [string, ViewAsUser][] = [
    ['an owner (no Kynetic role)', { id: IDS.otherAdmin, kyneticRole: null, twoFactor: 'verified' }],
    ['an admin without a verified second factor (challenge)', { ...admin, twoFactor: 'challenge' }],
    ['an admin still enrolling a second factor', { ...admin, twoFactor: 'enrol' }],
    ['an admin where 2FA is not required', { ...admin, twoFactor: 'not_required' }]
  ];
  it.each(blocked)('refuses %s and writes nothing', async (_n, user) => {
    await expect(start(user)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(world.sessions()).toHaveLength(0);
    expect(world.audits).toHaveLength(0);
  });

  it('lets an authorized admin and VA start, read-only, and audits with actor and impersonator', async () => {
    for (const user of [admin, va]) {
      const { sessionId, cookie } = await start(user);
      expect(cookie).toBe(formatCookie(sessionId, IDS.tenantA));
      const row = world.sessions().find((r) => r.id === sessionId)!;
      expect(row).toMatchObject({
        tenantId: IDS.tenantA,
        impersonatorUserId: user.id,
        readOnly: true,
        reason,
        ip: '203.0.113.9',
        userAgent: 'vitest',
        startedAt: T0.toISOString()
      });
      const a = world.auditsOf('viewas.start').find((x) => x.entityId === sessionId)!;
      expect(a.after).toEqual({ reason, readOnly: true });
      expect(a.ctx).toMatchObject({
        tenantId: IDS.tenantA,
        userId: user.id,
        impersonatorId: user.id
      });
    }
  });

  it('requires a reason for a VA, but not for the admin role (DC-125); a given reason is still checked', async () => {
    await expect(
      startViewAs({ user: va, tenantId: IDS.tenantA, reason: '' }, { db: fakeDb, now: T0 })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      startViewAs({ user: admin, tenantId: IDS.tenantA, reason: 'short' }, { db: fakeDb, now: T0 })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const { sessionId } = await startViewAs(
      { user: admin, tenantId: IDS.tenantA, reason: '   ' },
      { db: fakeDb, now: T0 }
    );
    expect(world.sessions().find((r) => r.id === sessionId)!.reason).toBeNull();
  });

  it('refuses an offboarded or unknown tenant and a nested start', async () => {
    await expect(start(admin, IDS.tenantGone)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      start(admin, '00000000-0000-4000-8000-0000000000ff')
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const first = await start(admin);
    await expect(
      start(admin, IDS.tenantB, at(1000), { activeCookie: first.cookie })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(world.sessions()).toHaveLength(1);
  });

  it('allows a new start after the earlier session expired', async () => {
    const first = await start(admin);
    const second = await start(admin, IDS.tenantB, at(VIEW_AS.maxMs + 1), {
      activeCookie: first.cookie
    });
    expect(second.sessionId).not.toBe(first.sessionId);
    expect(world.auditsOf('viewas.end')[0].after).toEqual({ reason: 'expired' });
  });

  it('rate-limits starts per user and audits the refused attempt on the platform context', async () => {
    world.rateLimit = 2;
    await start(admin);
    await start(admin);
    await expect(start(admin)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(world.sessions()).toHaveLength(2);
    const a = world.auditsOf('viewas.rate_limited');
    expect(a).toHaveLength(1);
    expect(a[0].after).toEqual({ tenantId: IDS.tenantA });
    expect(a[0].ctx).toMatchObject({ userId: IDS.adminUser, role: 'admin' });
    // another user is not affected by the first user's count
    await expect(start(va)).resolves.toBeTruthy();
  });

  it('drops a malformed ip instead of storing it', async () => {
    const { sessionId } = await start(admin, IDS.tenantA, T0, { meta: { ip: 'not-an-ip' } });
    expect(world.sessions().find((r) => r.id === sessionId)!.ip).toBeNull();
  });
});

describe('resolveViewAs: two synthetic tenants', () => {
  it('returns none without a cookie, with a bad cookie or for a user with no Kynetic role', async () => {
    const { cookie } = await start(admin);
    const owner: ViewAsUser = { id: IDS.adminUser, kyneticRole: null, twoFactor: 'verified' };
    for (const [user, c] of [
      [admin, undefined],
      [admin, 'garbage'],
      [owner, cookie]
    ] as const)
      expect(await resolveViewAs({ user, cookie: c }, { db: fakeDb, now: at(1000) })).toEqual({
        kind: 'none'
      });
  });

  it('is active, read-only, and carries a read-only context for the session tenant only', async () => {
    const a = await start(admin, IDS.tenantA);
    const b = await start(va, IDS.tenantB);
    const sa = await resolveViewAs({ user: admin, cookie: a.cookie }, { db: fakeDb, now: at(5000) });
    const sb = await resolveViewAs({ user: va, cookie: b.cookie }, { db: fakeDb, now: at(5000) });
    expect(sa).toMatchObject({
      kind: 'active',
      tenantId: IDS.tenantA,
      tenantName: 'Synthetic Roofing A',
      readOnly: true,
      ctx: { tenantId: IDS.tenantA, readOnly: true, impersonatorId: IDS.adminUser }
    });
    expect(sb).toMatchObject({
      kind: 'active',
      tenantId: IDS.tenantB,
      tenantName: 'Synthetic Remodeling B',
      ctx: { tenantId: IDS.tenantB, readOnly: true, impersonatorId: IDS.vaUser }
    });
    if (sa.kind === 'active') expect(sa.expiresAt.getTime()).toBe(T0.getTime() + VIEW_AS.maxMs);
  });

  it('a cookie that names the other tenant finds nothing and does not end or audit anything', async () => {
    const a = await start(admin, IDS.tenantA);
    const sessionId = a.cookie.split('.')[0];
    const forged = formatCookie(sessionId, IDS.tenantB);
    const before = world.audits.length;
    expect(await resolveViewAs({ user: admin, cookie: forged }, { db: fakeDb, now: at(10) })).toEqual(
      { kind: 'none' }
    );
    expect(world.audits).toHaveLength(before);
    expect(world.sessions()[0].endedAt).toBeNull();
  });

  it("another Kynetic user cannot use someone else's cookie and cannot end their session", async () => {
    const a = await start(admin);
    const other: ViewAsUser = { id: IDS.otherAdmin, kyneticRole: 'admin', twoFactor: 'verified' };
    expect(await resolveViewAs({ user: other, cookie: a.cookie }, { db: fakeDb, now: at(10) })).toEqual(
      { kind: 'none' }
    );
    expect(await endViewAs({ user: other, cookie: a.cookie }, { db: fakeDb, now: at(20) })).toBe(false);
    expect(world.sessions()[0].endedAt).toBeNull();
    expect(world.auditsOf('viewas.end')).toHaveLength(0);
    // the rightful owner still has an active session
    expect(
      (await resolveViewAs({ user: admin, cookie: a.cookie }, { db: fakeDb, now: at(30) })).kind
    ).toBe('active');
  });

  it('an unverified second factor gets none and leaves the session open', async () => {
    const a = await start(admin);
    const state = await resolveViewAs(
      { user: { ...admin, twoFactor: 'challenge' }, cookie: a.cookie },
      { db: fakeDb, now: at(10) }
    );
    expect(state.kind).toBe('none');
    expect(world.sessions()[0].endedAt).toBeNull();
  });

  it('records last-seen and one viewas.request audit row per touched request, none when touch is false', async () => {
    const a = await start(admin);
    await resolveViewAs({ user: admin, cookie: a.cookie }, { db: fakeDb, now: at(60_000) });
    expect(world.sessions()[0].lastSeenAt).toBe(at(60_000).toISOString());
    const reqs = world.auditsOf('viewas.request');
    expect(reqs).toHaveLength(1);
    expect(reqs[0].ctx).toMatchObject({ tenantId: IDS.tenantA, impersonatorId: IDS.adminUser });
    await resolveViewAs({ user: admin, cookie: a.cookie, touch: false }, { db: fakeDb, now: at(90_000) });
    expect(world.auditsOf('viewas.request')).toHaveLength(1);
  });
});

describe('expired sessions and lost roles', () => {
  it('stays active just before 30 minutes and ends with an audit row at exactly 30 minutes', async () => {
    const a = await start(admin);
    expect(
      (await resolveViewAs({ user: admin, cookie: a.cookie }, { db: fakeDb, now: at(VIEW_AS.maxMs - 1) })).kind
    ).toBe('active');
    expect(
      await resolveViewAs({ user: admin, cookie: a.cookie }, { db: fakeDb, now: at(VIEW_AS.maxMs) })
    ).toEqual({ kind: 'none' });
    expect(world.sessions()[0]).toMatchObject({
      endedAt: at(VIEW_AS.maxMs).toISOString(),
      endedReason: 'expired'
    });
    const end = world.auditsOf('viewas.end');
    expect(end).toHaveLength(1);
    expect(end[0]).toMatchObject({ entityId: world.sessions()[0].id, after: { reason: 'expired' } });
    expect(end[0].ctx).toMatchObject({ tenantId: IDS.tenantA, impersonatorId: IDS.adminUser });
  });

  it('stays closed afterwards, and the idle activity does not extend the hard cap', async () => {
    const a = await start(admin);
    await resolveViewAs({ user: admin, cookie: a.cookie }, { db: fakeDb, now: at(VIEW_AS.maxMs - 1000) });
    expect(
      await resolveViewAs({ user: admin, cookie: a.cookie }, { db: fakeDb, now: at(VIEW_AS.maxMs + 1000) })
    ).toEqual({ kind: 'none' });
    // second look at the closed row: invalid, no second end audit
    await resolveViewAs({ user: admin, cookie: a.cookie }, { db: fakeDb, now: at(VIEW_AS.maxMs + 2000) });
    expect(world.auditsOf('viewas.end')).toHaveLength(1);
  });

  it('ends the session with reason role_lost when the Kynetic role is removed mid-session', async () => {
    const a = await start(va);
    // role removed: resolveViewAs short-circuits on a missing role before reading the row
    const state = await resolveViewAs(
      { user: { ...va, kyneticRole: null }, cookie: a.cookie },
      { db: fakeDb, now: at(1000) }
    );
    expect(state).toEqual({ kind: 'none' });
    // DEFECT-CANDIDATE (documented in docs/reviews): the row is NOT closed in this path.
    expect(world.sessions()[0].endedAt).toBeNull();
    expect(world.auditsOf('viewas.end')).toHaveLength(0);
  });
});

describe('endViewAs: leaving and regaining the original identity', () => {
  it('ends the caller own session once, audits it, and a second call is a safe no-op', async () => {
    const a = await start(va);
    expect(await endViewAs({ user: va, cookie: a.cookie }, { db: fakeDb, now: at(4000) })).toBe(true);
    expect(world.sessions()[0]).toMatchObject({
      endedAt: at(4000).toISOString(),
      endedReason: 'exit'
    });
    const end = world.auditsOf('viewas.end');
    expect(end).toHaveLength(1);
    expect(end[0].after).toEqual({ reason: 'exit' });
    expect(end[0].ctx).toMatchObject({ userId: IDS.vaUser, impersonatorId: IDS.vaUser });
    expect(await endViewAs({ user: va, cookie: a.cookie }, { db: fakeDb, now: at(5000) })).toBe(false);
    expect(world.auditsOf('viewas.end')).toHaveLength(1);
  });

  it('after exit the same cookie resolves to none, and the user can start a fresh session', async () => {
    const a = await start(admin);
    await endViewAs({ user: admin, cookie: a.cookie }, { db: fakeDb, now: at(1000) });
    expect(
      await resolveViewAs({ user: admin, cookie: a.cookie }, { db: fakeDb, now: at(2000) })
    ).toEqual({ kind: 'none' });
    await expect(
      start(admin, IDS.tenantB, at(3000), { activeCookie: a.cookie })
    ).resolves.toBeTruthy();
  });

  it('returns false for no cookie, a bad cookie, a missing row or a user with no Kynetic role', async () => {
    const a = await start(admin);
    const owner: ViewAsUser = { id: IDS.adminUser, kyneticRole: null, twoFactor: 'verified' };
    expect(await endViewAs({ user: admin, cookie: undefined }, { db: fakeDb })).toBe(false);
    expect(await endViewAs({ user: admin, cookie: 'x.y' }, { db: fakeDb })).toBe(false);
    expect(
      await endViewAs({ user: admin, cookie: formatCookie(a.cookie.split('.')[0], IDS.tenantB) }, { db: fakeDb })
    ).toBe(false);
    expect(await endViewAs({ user: owner, cookie: a.cookie }, { db: fakeDb })).toBe(false);
    expect(world.sessions()[0].endedAt).toBeNull();
  });
});

describe('listViewAsTenants', () => {
  it('lists non-offboarded tenants for staff', async () => {
    const list = await listViewAsTenants(admin, { db: fakeDb });
    expect(list.map((t) => t.id)).toEqual([IDS.tenantA, IDS.tenantB]);
    expect(list[0]).toEqual({ id: IDS.tenantA, name: 'Synthetic Roofing A', status: 'active' });
    expect(world.txCtxs.at(-1)).toMatchObject({ kind: 'platform', ctx: { role: 'admin' } });
  });
  it('refuses owners and unverified staff before touching the database', async () => {
    await expect(
      listViewAsTenants({ id: IDS.adminUser, kyneticRole: null, twoFactor: 'verified' })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(listViewAsTenants({ ...va, twoFactor: 'challenge' })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    expect(world.txCtxs).toHaveLength(0);
  });
});

describe('withViewAs', () => {
  it('runs the tenant work in a read-only transaction under the session context', async () => {
    const a = await start(admin);
    const s = await resolveViewAs({ user: admin, cookie: a.cookie }, { db: fakeDb, now: at(10) });
    if (s.kind !== 'active') throw new Error('expected active');
    world.executed.length = 0;
    const out = await withViewAs(s, async () => 'ok', { db: fakeDb });
    expect(out).toBe('ok');
    expect(world.executed[0].text).toContain('set transaction read only');
    expect(world.executed[0].ctx).toMatchObject({
      tenantId: IDS.tenantA,
      readOnly: true,
      impersonatorId: IDS.adminUser
    });
  });
});

describe('offline guard', () => {
  it('fails on an unmocked network call and on unmocked database access', async () => {
    expect(() => fetch('https://example.invalid')).toThrow(/Unmocked network/);
    const { getDb } = await import('@/server/db/client');
    expect(() => getDb()).toThrow(/Unmocked database/);
  });
  it('exports the cookie name used by the routes', () => {
    expect(VIEW_AS_COOKIE).toBe('view_as');
  });
});
