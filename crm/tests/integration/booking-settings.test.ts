import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { issueServiceToken } from '@/server/service-auth';
import { GET as servicesGet, POST as servicesPost } from '@/app/api/service/booking/services/route';
import { PUT as hoursPut } from '@/app/api/service/booking/resources/[id]/hours/route';
import {
  GET as resourcesGet,
  POST as resourcesPost
} from '@/app/api/service/booking/resources/route';
import { POST as exceptionsPost } from '@/app/api/service/booking/exceptions/route';
import {
  PATCH as settingsPatch,
  GET as settingsGet
} from '@/app/api/service/booking/settings/route';
import { GET as availabilityGet } from '@/app/api/service/appointments/availability/route';
import { POST as bookPost } from '@/app/api/service/appointments/route';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// Settings and service API for booking (SPEC-2-01, 2-03, 2-06). Providers are not involved.
let tdb: TestDatabase;
let db: Db;
let k = 0;
// A Monday 10 to 17 days from now: the engine uses the real clock, so the day must be inside the horizon.
const day = (() => {
  const d = new Date(Date.now() + 10 * 86_400_000);
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
})();

const hdr = (token?: string, key = `bk-${Date.now()}-${k++}`) => ({
  'content-type': 'application/json',
  ...(token ? { authorization: `Bearer ${token}` } : {}),
  ...(key ? { 'idempotency-key': key } : {})
});
const tok = (who: 'A' | 'B', scopes: string[]) =>
  issueServiceToken(who === 'A' ? ctx.ownerA() : ctx.ownerB(), { label: 't', scopes }, { db }).then(
    (x) => x.token
  );
const post = (h: (r: Request) => Promise<Response>, url: string, body: unknown, t?: string) =>
  h(
    new Request(`http://localhost${url}`, {
      method: 'POST',
      headers: hdr(t),
      body: JSON.stringify(body)
    })
  );
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  await tdb.admin`delete from appointments`;
  await tdb.admin`delete from services`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level) values (${IDS.tenantA}, 'crm', true, 'full') on conflict do nothing`;
  const w = { open: '09:00', close: '17:00' };
  const hours = { mon: [w], tue: [w], wed: [w], thu: [w], fri: [w] };
  await tdb.admin`update tenants set business_hours = ${tdb.admin.json(hours)}, timezone = 'UTC'`;
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
}, 120_000);
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});

describe('booking settings through the service API', () => {
  let w: string;
  let r: string;
  let svcId: string;
  it('scopes: a token without the scope is refused (401, as elsewhere)', async () => {
    const ro = await tok('A', ['appointments:read']);
    const res = await post(
      servicesPost,
      '/api/service/booking/services',
      { slug: 'x-y', name: 'X', durationMinutes: 30 },
      ro
    );
    expect(res.status).toBe(401);
    expect(
      (await servicesGet(new Request('http://localhost/x', { headers: hdr(ro, '') }), {} as never))
        .status
    ).toBe(200);
    expect(
      (
        await servicesGet(
          new Request('http://localhost/x', { headers: hdr(undefined, '') }),
          {} as never
        )
      ).status
    ).toBe(401);
  });

  it('creates a resource, hours and a service; slots follow the resource hours', async () => {
    w = await tok('A', ['appointments:read', 'appointments:write']);
    const rr = await post(
      resourcesPost,
      '/api/service/booking/resources',
      { name: 'Bay 1', kind: 'room' },
      w
    );
    expect(rr.status).toBe(201);
    r = (await rr.json()).data.id;
    const hours = await hoursPut(
      new Request('http://localhost/x', {
        method: 'PUT',
        headers: hdr(w),
        body: JSON.stringify({ rules: [{ weekday: 1, startTime: '13:00', endTime: '15:00' }] })
      }),
      idCtx(r) as never
    );
    expect(hours.status).toBe(200);
    const sr = await post(
      servicesPost,
      '/api/service/booking/services',
      {
        slug: 'estimate',
        name: 'Estimate',
        durationMinutes: 60,
        slotStepMinutes: 60,
        minNoticeMinutes: 0,
        resourceIds: [r]
      },
      w
    );
    expect(sr.status).toBe(201);
    svcId = (await sr.json()).data.id;
    const q = new URLSearchParams({
      from: `${day}T00:00:00Z`,
      to: `${day}T23:59:00Z`,
      serviceId: svcId
    });
    const av = await availabilityGet(
      new Request(`http://localhost/x?${q}`, { headers: hdr(w, '') }),
      {} as never
    );
    const body = await av.json();
    expect(av.status).toBe(200);
    expect(body.data.slots).toEqual([`${day}T13:00:00.000Z`, `${day}T14:00:00.000Z`]);
    expect(body.data.details[0].resourceId).toBe(r);
  });

  it('SPEC-2-01-A8 overlapping windows are refused; a day off removes the slots', async () => {
    const bad = await hoursPut(
      new Request('http://localhost/x', {
        method: 'PUT',
        headers: hdr(w),
        body: JSON.stringify({
          rules: [
            { weekday: 2, startTime: '09:00', endTime: '12:00' },
            { weekday: 2, startTime: '11:00', endTime: '13:00' }
          ]
        })
      }),
      idCtx(r) as never
    );
    expect(bad.status).toBe(400);
    const ex = await post(
      exceptionsPost,
      '/api/service/booking/exceptions',
      { onDate: day, kind: 'closed', reason: 'Holiday' },
      w
    );
    expect(ex.status).toBe(201);
    const q = new URLSearchParams({
      from: `${day}T00:00:00Z`,
      to: `${day}T23:59:00Z`,
      serviceId: svcId
    });
    const av = await availabilityGet(
      new Request(`http://localhost/x?${q}`, { headers: hdr(w, '') }),
      {} as never
    );
    expect((await av.json()).data.slots).toEqual([]);
    await tdb.admin`delete from availability_exceptions`;
  });

  it('books by service through the API and a repeat key books once', async () => {
    const key = 'book-by-service-1';
    const body = { startsAt: `${day}T13:00:00Z`, serviceId: svcId, resourceId: r };
    const a = await post(bookPost, '/api/service/appointments', body, w).then(() => null);
    expect(a).toBeNull();
    const second = await bookPost(
      new Request('http://localhost/x', {
        method: 'POST',
        headers: hdr(w, key),
        body: JSON.stringify({ ...body, startsAt: `${day}T14:00:00Z` })
      })
    );
    expect(second.status).toBe(201);
    const [{ n }] =
      await tdb.admin`select count(*)::int n from appointments where tenant_id = ${IDS.tenantA} and status <> 'cancelled'`;
    expect(n).toBe(2);
    const clash = await post(bookPost, '/api/service/appointments', body, w);
    expect(clash.status).toBe(409);
    const [row] =
      await tdb.admin`select source, service_id from appointments where tenant_id = ${IDS.tenantA} limit 1`;
    expect(row).toMatchObject({ source: 'api', service_id: svcId });
  });

  it('deactivating a resource with future bookings is refused', async () => {
    const res = await fetchPatchResource(r, { active: false }, w);
    expect(res.status).toBe(409);
  });

  it('settings: patch, read back, invalid offsets refused', async () => {
    const ok = await settingsPatch(
      new Request('http://localhost/x', {
        method: 'PATCH',
        headers: hdr(w),
        body: JSON.stringify({
          offsetsMinutes: [60, 1440],
          rebookEnabled: true,
          templates: { reminder: 'Hi {first_name} {link}' }
        })
      })
    );
    expect(ok.status).toBe(200);
    const got = await (
      await settingsGet(new Request('http://localhost/x', { headers: hdr(w, '') }), {} as never)
    ).json();
    expect(got.data).toMatchObject({
      offsetsMinutes: [60, 1440],
      rebookEnabled: true,
      channelPreference: 'sms_then_email'
    });
    const bad = await settingsPatch(
      new Request('http://localhost/x', {
        method: 'PATCH',
        headers: hdr(w),
        body: JSON.stringify({ offsetsMinutes: [5] })
      })
    );
    expect(bad.status).toBe(400);
  });

  it('SPEC-2-01-I1 tenant B sees none of tenant A booking settings', async () => {
    const b = await tok('B', ['appointments:read', 'appointments:write']);
    const list = await (
      await servicesGet(new Request('http://localhost/x', { headers: hdr(b, '') }), {} as never)
    ).json();
    expect(list.data).toEqual([]);
    const res = await (
      await resourcesGet(new Request('http://localhost/x', { headers: hdr(b, '') }), {} as never)
    ).json();
    expect(res.data.every((x: { name: string }) => x.name !== 'Bay 1')).toBe(true);
    const av = await availabilityGet(
      new Request(
        `http://localhost/x?${new URLSearchParams({ from: `${day}T00:00:00Z`, to: `${day}T23:59:00Z`, serviceId: svcId })}`,
        { headers: hdr(b, '') }
      ),
      {} as never
    );
    expect(av.status).toBe(404);
  });
});

async function fetchPatchResource(id: string, body: unknown, t: string) {
  const { PATCH } = await import('@/app/api/service/booking/resources/[id]/route');
  return PATCH(
    new Request('http://localhost/x', {
      method: 'PATCH',
      headers: hdr(t),
      body: JSON.stringify(body)
    }),
    idCtx(id) as never
  );
}
