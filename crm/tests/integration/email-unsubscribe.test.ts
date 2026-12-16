import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import {
  applyEmailEvent,
  createUnsubscribeToken,
  isEmailSuppressed,
  recordUnsubscribe
} from '@/server/email';
import { IDS, seedTwoTenants, type SeededTenant } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

const SECRET = 'integration-unsub-secret-0123456789';
let db: TestDatabase;
let workerDb: ReturnType<typeof createDb>;
let a: SeededTenant;

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  ({ a } = await seedTwoTenants(db.admin));
  workerDb = createDb(db.worker);
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = db.urls.app;
  process.env.DATABASE_URL_WORKER = db.urls.worker;
  process.env.DATABASE_URL_AUTH = db.authUrl;
  process.env.BETTER_AUTH_SECRET = 'x'.repeat(32);
  process.env.APP_ENCRYPTION_KEY = 'y'.repeat(32);
});
afterAll(async () => {
  await db?.drop();
});

async function sent(providerId: string, to: string) {
  await db.admin`insert into messages (tenant_id, contact_id, channel, direction, actor_type, from_address,
    to_address, provider, provider_message_id, status) values (${IDS.tenantA}, ${a.contactId}, 'email',
    'outbound', 'system', 'biz@mail.example.test', ${to}, 'resend', ${providerId}, 'sent')`;
}

describe('SPEC-6-04 unsubscribe and bounces (database)', () => {
  it('SPEC-6-04-A4 a valid token suppresses marketing only; a repeat changes nothing', async () => {
    const token = createUnsubscribeToken(SECRET, {
      tenantId: IDS.tenantA,
      address: 'Unsub@Example.test'
    });
    expect((await recordUnsubscribe(SECRET, token, { db: workerDb }))?.created).toBe(true);
    expect((await recordUnsubscribe(SECRET, token, { db: workerDb }))?.created).toBe(false);
    const rows =
      await db.admin`select scope, reason, source from email_suppressions where address = 'unsub@example.test'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      scope: 'marketing',
      reason: 'unsubscribed'
    });
    expect(
      await isEmailSuppressed(IDS.tenantA, 'unsub@example.test', {
        db: workerDb,
        stream: 'marketing'
      })
    ).toBe(true);
    // SPEC-6-04-A5: system stream (appointment confirmation) still allowed
    expect(
      await isEmailSuppressed(IDS.tenantA, 'unsub@example.test', {
        db: workerDb
      })
    ).toBe(false);
    expect(await recordUnsubscribe(SECRET, token + 'x', { db: workerDb })).toBeNull();
  });

  it('SPEC-6-04-A8 unsubscribing in tenant A leaves tenant B unaffected', async () => {
    expect(
      await isEmailSuppressed(IDS.tenantB, 'unsub@example.test', {
        db: workerDb,
        stream: 'marketing'
      })
    ).toBe(false);
  });

  it('SPEC-6-04-A1 a hard bounce suppresses scope all and upgrades a marketing row', async () => {
    await sent('em_h1', 'unsub@example.test');
    await applyEmailEvent(
      {
        providerId: 'em_h1',
        kind: 'bounced',
        address: 'unsub@example.test',
        bounceType: 'Permanent'
      },
      { db: workerDb }
    );
    const [r] =
      await db.admin`select scope, reason from email_suppressions where address = 'unsub@example.test'`;
    expect(r.scope).toBe('all');
    expect(
      await isEmailSuppressed(IDS.tenantA, 'unsub@example.test', {
        db: workerDb
      })
    ).toBe(true);
  });

  it('SPEC-6-04-A6 soft bounces count; the third suppresses', async () => {
    for (const n of [1, 2]) {
      await sent(`em_s${n}`, 'soft@example.test');
      await applyEmailEvent(
        {
          providerId: `em_s${n}`,
          kind: 'bounced',
          address: 'soft@example.test',
          bounceType: 'Temporary'
        },
        { db: workerDb }
      );
      expect(
        await isEmailSuppressed(IDS.tenantA, 'soft@example.test', {
          db: workerDb
        })
      ).toBe(false);
    }
    await sent('em_s3', 'soft@example.test');
    await applyEmailEvent(
      {
        providerId: 'em_s3',
        kind: 'bounced',
        address: 'soft@example.test',
        bounceType: 'Temporary'
      },
      { db: workerDb }
    );
    expect(
      await isEmailSuppressed(IDS.tenantA, 'soft@example.test', {
        db: workerDb
      })
    ).toBe(true);
  });
});
