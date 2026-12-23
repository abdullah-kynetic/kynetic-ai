import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { recordConsent } from '@/server/consent';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import {
  a2pTrackingSummary,
  canTransitionA2pPart,
  getA2pTracking,
  sendSms,
  setA2pTrackingStatus
} from '@/server/messaging';
import { withTenant } from '@/server/tenancy';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-1-21. A2P 10DLC status tracking per client brand. Records status only; the gate still reads the
// number's own approval and no provider is called.

let tdb: TestDatabase;
let db: Db;
const adminA = {
  tenantId: IDS.tenantA,
  userId: IDS.admin,
  role: 'admin' as const
};
const adminB = {
  tenantId: IDS.tenantB,
  userId: IDS.admin,
  role: 'admin' as const
};
const T1 = new Date('2026-12-01T10:00:00Z');
const T2 = new Date('2026-12-05T10:00:00Z');

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    PROVIDER_MODE: 'stub',
    OUTBOUND_ENABLED: 'false'
  });
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

describe('SPEC-1-21 A2P brand and campaign tracking', () => {
  it('SPEC-1-21-A1 a client with no row reads as not started on both parts', async () => {
    const t = await getA2pTracking(adminA, db);
    expect(t.brand).toMatchObject({
      status: 'not_started',
      submittedAt: null,
      reason: null
    });
    expect(t.campaign.status).toBe('not_started');
    expect(a2pTrackingSummary(t)).toMatch(/not been started/);
  });

  it('SPEC-1-21-A2 the allowed moves are not_started to submitted to approved or rejected, and rejected to submitted', () => {
    expect(canTransitionA2pPart('not_started', 'submitted')).toBe(true);
    expect(canTransitionA2pPart('submitted', 'approved')).toBe(true);
    expect(canTransitionA2pPart('submitted', 'rejected')).toBe(true);
    expect(canTransitionA2pPart('rejected', 'submitted')).toBe(true);
    expect(canTransitionA2pPart('not_started', 'approved')).toBe(false);
    expect(canTransitionA2pPart('approved', 'rejected')).toBe(false);
    expect(canTransitionA2pPart('approved', 'submitted')).toBe(false);
  });

  it('SPEC-1-21-A3 submitting the brand stamps the submitted date and an illegal jump is refused', async () => {
    await expect(
      setA2pTrackingStatus(adminA, { part: 'brand', status: 'approved' }, { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const t = await setA2pTrackingStatus(
      adminA,
      { part: 'brand', status: 'submitted' },
      { db, now: () => T1 }
    );
    expect(t.brand.status).toBe('submitted');
    expect(new Date(t.brand.submittedAt!).toISOString()).toBe(T1.toISOString());
    expect(t.brand.decidedAt).toBeNull();
  });

  it('SPEC-1-21-A4 a rejection needs a reason, keeps it with the date, and resubmitting clears it', async () => {
    await expect(
      setA2pTrackingStatus(adminA, { part: 'brand', status: 'rejected' }, { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const r = await setA2pTrackingStatus(
      adminA,
      {
        part: 'brand',
        status: 'rejected',
        reason: 'Business name did not match the tax record'
      },
      { db, now: () => T2 }
    );
    expect(r.brand).toMatchObject({
      status: 'rejected',
      reason: 'Business name did not match the tax record'
    });
    expect(new Date(r.brand.decidedAt!).toISOString()).toBe(T2.toISOString());
    expect(a2pTrackingSummary(r)).toMatch(/Brand rejected: Business name/);
    const again = await setA2pTrackingStatus(
      adminA,
      { part: 'brand', status: 'submitted' },
      { db, now: () => T2 }
    );
    expect(again.brand).toMatchObject({
      status: 'submitted',
      reason: null,
      decidedAt: null
    });
  });

  it('SPEC-1-21-A5 the campaign cannot be submitted until the brand is approved', async () => {
    await expect(
      setA2pTrackingStatus(adminA, { part: 'campaign', status: 'submitted' }, { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await setA2pTrackingStatus(
      adminA,
      { part: 'brand', status: 'approved' },
      { db, now: () => T2 }
    );
    const t = await setA2pTrackingStatus(
      adminA,
      { part: 'campaign', status: 'submitted' },
      { db, now: () => T2 }
    );
    expect(t.campaign.status).toBe('submitted');
    expect(a2pTrackingSummary(t)).toMatch(/Brand approved. Campaign is with the carriers/);
    const done = await setA2pTrackingStatus(
      adminA,
      { part: 'campaign', status: 'approved' },
      { db, now: () => T2 }
    );
    expect(a2pTrackingSummary(done)).toMatch(/Brand and campaign approved/);
  });

  it('SPEC-1-21-A6 only a Kynetic admin can change it, and the database refuses other roles too', async () => {
    await expect(
      setA2pTrackingStatus(ctx.ownerA(), { part: 'brand', status: 'submitted' }, { db })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const touched = await withTenant(
      ctx.ownerA(),
      async (tx) =>
        Array.from(
          await tx.execute(
            sql`update a2p_brand_tracking set brand_status = 'rejected' where tenant_id = ${IDS.tenantA} returning tenant_id`
          )
        ),
      { db }
    ).catch(() => []);
    expect(touched).toHaveLength(0);
    expect((await getA2pTracking(adminA, db)).brand.status).toBe('approved');
  });

  it('SPEC-1-21-A7 a client sees only its own row and each change is audited', async () => {
    await setA2pTrackingStatus(adminB, { part: 'brand', status: 'submitted' }, { db });
    const own = await getA2pTracking(ctx.ownerB(), db);
    expect(own.brand.status).toBe('submitted');
    const a = await getA2pTracking(ctx.ownerA(), db);
    expect(a.brand.status).toBe('approved');
    const rows =
      await tdb.admin`select count(*)::int as n from audit_log where action = 'a2p_tracking.changed' and tenant_id = ${IDS.tenantA}`;
    expect(rows[0].n).toBeGreaterThanOrEqual(5);
  });

  it('SPEC-1-21-A8 approved tracking never opens the gate: texts stay blocked until the number is approved, and no provider is called', async () => {
    await tdb.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose, a2p_status)
      values (${IDS.tenantA}, '+15555550177', 'twilio', 'PNt21', 'sms', 'not_registered')`;
    const [c] =
      await tdb.admin`insert into contacts (tenant_id, first_name, primary_phone_e164, timezone)
      values (${IDS.tenantA}, 'Tracking', '+15555556001', 'America/Los_Angeles') returning id`;
    await recordConsent(
      ctx.ownerA(),
      {
        contactId: c.id,
        channel: 'sms',
        source: 'form',
        capturedText: 'ok to text',
        capturedAt: new Date('2026-10-01')
      },
      { db: createDb(tdb.worker) }
    );
    const sms = new FakeSmsProvider();
    const r = await sendSms(
      { tenantId: IDS.tenantA, role: 'system' as const },
      {
        contactId: c.id,
        module: 'alex_core',
        body: 'Hello',
        idempotencyKey: 't21',
        purpose: 'booking_confirmation'
      },
      {
        provider: sms,
        now: new Date('2026-11-05T20:00:00Z'),
        gate: { outboundEnabled: true }
      }
    );
    expect(r).toMatchObject({ status: 'blocked', reason: 'sms_not_approved' });
    expect(sms.sent).toHaveLength(0);
    const [n] = await tdb.admin`select a2p_status from phone_numbers where provider_sid = 'PNt21'`;
    expect(n.a2p_status).toBe('not_registered');
  });
});
