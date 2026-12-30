import { beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveViewAs } from '@/server/impersonation/leave';
import { startViewAs, VIEW_AS, VIEW_AS_COOKIE, VIEW_AS_RETURN_COOKIE } from '@/server/impersonation';
import type { ViewAsUser } from '@/server/impersonation';
import { IDS, world } from '../../helpers/view-as-fake';

const jar = vi.hoisted(() => ({ values: new Map<string, string>(), deleted: [] as string[] }));
const sessionUser = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (n: string) => (jar.values.has(n) ? { value: jar.values.get(n) } : undefined),
    delete: (n: string) => {
      jar.deleted.push(n);
      jar.values.delete(n);
    }
  })
}));
vi.mock('@/server/env', () => ({ getEnv: () => ({ APP_BASE_URL: 'https://portal.example.test' }) }));
vi.mock('@/server/auth', async (o) => ({
  ...(await o<Record<string, unknown>>()),
  getSessionUser: async () => sessionUser.current
}));
vi.mock('drizzle-orm', async (o) => (await import('../../helpers/view-as-cond')).drizzleMock(o));
vi.mock('@/server/tenancy', async () => (await import('../../helpers/view-as-fake')).tenancyMock());
vi.mock('@/server/audit', async () => (await import('../../helpers/view-as-fake')).auditMock());
vi.mock('@/server/security/rate-limit', async (o) =>
  (await import('../../helpers/view-as-fake')).rateLimitMock(o)
);
vi.mock('@/server/db/client', async (o) => (await import('../../helpers/view-as-fake')).dbClientMock(o));

const admin: ViewAsUser = { id: IDS.adminUser, kyneticRole: 'admin', twoFactor: 'verified' };
const owner = { id: IDS.otherAdmin, kyneticRole: null, twoFactor: 'verified' };
const hdrs = new Headers();
const fakeDb = {} as never;

async function openSession(now = new Date()) {
  const { cookie } = await startViewAs(
    { user: admin, tenantId: IDS.tenantA, reason: 'Checking the booking the owner reported' },
    { db: fakeDb, now }
  );
  jar.values.set(VIEW_AS_COOKIE, cookie);
  jar.values.set(VIEW_AS_RETURN_COOKIE, '/admin/clients/synthetic-a');
  return cookie;
}
const where = (r: Response) => new URL(r.headers.get('location')!);

beforeEach(() => {
  world.reset();
  jar.values.clear();
  jar.deleted = [];
  sessionUser.current = admin;
  vi.stubGlobal('fetch', () => {
    throw new Error('Unmocked network call (fetch) in an offline test');
  });
});

describe('leaveViewAs exit', () => {
  it('ends the session, audits it, clears both cookies and sends the admin back to their admin page', async () => {
    await openSession();
    const res = await leaveViewAs(hdrs, 'exit');
    expect(res.status).toBe(303);
    expect(where(res).pathname).toBe('/admin/clients/synthetic-a');
    expect(where(res).origin).toBe('https://portal.example.test');
    expect(jar.deleted.sort()).toEqual([VIEW_AS_COOKIE, VIEW_AS_RETURN_COOKIE].sort());
    expect(world.sessions()[0]).toMatchObject({ endedReason: 'exit' });
    expect(world.auditsOf('viewas.end')).toHaveLength(1);
  });

  it('is safe with no cookie: nothing ended, goes to /admin', async () => {
    const res = await leaveViewAs(hdrs, 'exit');
    expect(where(res).pathname).toBe('/admin');
    expect(world.audits).toHaveLength(0);
  });

  it('a non-staff caller with a copied cookie ends nothing and lands on the dashboard', async () => {
    const cookie = await openSession();
    sessionUser.current = owner;
    jar.values.set(VIEW_AS_COOKIE, cookie);
    const res = await leaveViewAs(hdrs, 'exit');
    expect(where(res).pathname).toBe('/dashboard');
    expect(world.sessions()[0].endedAt).toBeNull();
    expect(world.auditsOf('viewas.end')).toHaveLength(0);
  });

  it('a signed-out caller ends nothing and lands on the dashboard', async () => {
    await openSession();
    sessionUser.current = null;
    const res = await leaveViewAs(hdrs, 'exit');
    expect(where(res).pathname).toBe('/dashboard');
    expect(world.sessions()[0].endedAt).toBeNull();
  });

  it('ignores an unsafe return cookie (open redirect) and falls back to /admin', async () => {
    await openSession();
    for (const bad of ['https://evil.example/admin', '//evil.example', '/dashboard', '/admin\\x'] ) {
      jar.values.set(VIEW_AS_COOKIE, jar.values.get(VIEW_AS_COOKIE)!);
      jar.values.set(VIEW_AS_RETURN_COOKIE, bad);
      expect(where(await leaveViewAs(hdrs, 'exit')).pathname).toBe('/admin');
    }
  });
});

describe('leaveViewAs expired', () => {
  it('closes and audits a session whose 30 minutes are up, then returns to the admin page', async () => {
    await openSession(new Date(Date.now() - VIEW_AS.maxMs - 1000));
    const res = await leaveViewAs(hdrs, 'expired');
    expect(where(res).pathname).toBe('/admin/clients/synthetic-a');
    expect(world.sessions()[0].endedReason).toBe('expired');
    expect(world.auditsOf('viewas.end')[0].after).toEqual({ reason: 'expired' });
    expect(jar.deleted).toContain(VIEW_AS_COOKIE);
  });

  it('does not clear cookies or end a still-active session: sends the admin to the dashboard', async () => {
    await openSession(new Date());
    const res = await leaveViewAs(hdrs, 'expired');
    expect(where(res).pathname).toBe('/dashboard');
    expect(world.sessions()[0].endedAt).toBeNull();
    expect(jar.deleted).toHaveLength(0);
    expect(world.auditsOf('viewas.request')).toHaveLength(0); // touch: false
  });
});
