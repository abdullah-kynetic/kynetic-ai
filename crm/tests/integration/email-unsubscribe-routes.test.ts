import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { createUnsubscribeToken, isEmailSuppressed, unsubscribePageContext } from '@/server/email';
import { resetEnvCacheForTests } from '@/server/env';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

const SECRET = 'route-test-unsub-secret-0123456789abcdef';
let db: TestDatabase;
let workerDb: ReturnType<typeof createDb>;

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  await seedTwoTenants(db.admin);
  workerDb = createDb(db.worker);
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = db.urls.app;
  process.env.DATABASE_URL_WORKER = db.urls.worker;
  process.env.DATABASE_URL_AUTH = db.authUrl;
  process.env.BETTER_AUTH_SECRET = 'x'.repeat(32);
  process.env.APP_ENCRYPTION_KEY = 'y'.repeat(32);
  process.env.EMAIL_UNSUB_SECRET = SECRET;
  resetEnvCacheForTests();
});
afterAll(async () => {
  await db?.drop();
});

function post(token: string, body: string) {
  return new Request(`http://localhost:3000/api/email/unsubscribe?t=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-forwarded-for': '203.0.113.9'
    },
    body
  });
}

describe('SPEC-6-04 public unsubscribe routes', () => {
  it('SPEC-6-04-A3 and A2 the page names the tenant, a GET never unsubscribes, the confirm POST does', async () => {
    const { POST } = await import('@/app/api/email/unsubscribe/route');
    const { GET } = (await import('@/app/api/email/unsubscribe/route')) as Record<string, unknown>;
    expect(GET).toBeUndefined(); // no GET handler: a scanner prefetch cannot unsubscribe
    const token = createUnsubscribeToken(SECRET, {
      tenantId: IDS.tenantA,
      address: 'page@example.test'
    });
    const ctx = await unsubscribePageContext(SECRET, token, { db: workerDb });
    expect(ctx?.businessName).toBeTruthy();
    expect(ctx?.maskedAddress).toBe('p***@e***.test');
    expect(
      await isEmailSuppressed(IDS.tenantA, 'page@example.test', {
        db: workerDb,
        stream: 'marketing'
      })
    ).toBe(false);
    const res = await POST(post(token, 'confirm=1'));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toContain('/done');
    expect(
      await isEmailSuppressed(IDS.tenantA, 'page@example.test', {
        db: workerDb,
        stream: 'marketing'
      })
    ).toBe(true);
  });

  it('SPEC-6-04-A4 a one-click POST suppresses marketing; a repeat is still 200', async () => {
    const { POST } = await import('@/app/api/email/unsubscribe/route');
    const token = createUnsubscribeToken(SECRET, {
      tenantId: IDS.tenantA,
      address: 'one@example.test'
    });
    const body = 'List-Unsubscribe=One-Click';
    expect((await POST(post(token, body))).status).toBe(200);
    expect((await POST(post(token, body))).status).toBe(200);
    const rows =
      await db.admin`select source from email_suppressions where address = 'one@example.test'`;
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe('one_click');
  });

  it('SPEC-6-04-A10 a bad token gets 400 and a null page context, same as an unknown one', async () => {
    const { POST } = await import('@/app/api/email/unsubscribe/route');
    expect((await POST(post('garbage', 'List-Unsubscribe=One-Click'))).status).toBe(400);
    expect(await unsubscribePageContext(SECRET, 'garbage', { db: workerDb })).toBeNull();
  });
});
