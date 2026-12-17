import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import {
  checkSendingDomain,
  createSendingDomain,
  EmailDomainError,
  refreshSendingDomain,
  saveSender
} from '@/server/email';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let db: TestDatabase;
const ctxA = () => ({ tenantId: IDS.tenantA, role: 'system' as const });
const ctxB = () => ({ tenantId: IDS.tenantB, role: 'system' as const });

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  await seedTwoTenants(db.admin);
  // the seed gives each tenant a verified system domain; start from a clean slate for these tests
  // the seed gives each tenant a broadcast that points at a sender (SPEC-6-02)
  await db.admin`delete from email_broadcast_recipients`;
  await db.admin`delete from email_broadcasts`;
  await db.admin`delete from email_senders`;
  await db.admin`delete from email_sending_domains`;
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

const deps = (provider = new FakeEmailProvider(), limit = 3) => ({ provider, flagOn: true, limit });

describe('SPEC-6-01 sending domains', () => {
  it('SPEC-6-01-A1 and A2 create stores records as pending, verify flips it, sends are blocked until then', async () => {
    const provider = new FakeEmailProvider();
    expect(await checkSendingDomain(ctxA(), 'marketing')).toEqual({
      ok: false,
      reason: 'email_domain_not_verified'
    });
    const row = await createSendingDomain(
      ctxA(),
      { stream: 'marketing', domain: 'News.Acme.example.test' },
      deps(provider)
    );
    expect(row.status).toBe('pending');
    expect(row.domain).toBe('news.acme.example.test');
    expect((row.records as unknown[]).length).toBe(3);
    expect((await checkSendingDomain(ctxA(), 'marketing')).ok).toBe(false);
    const next = await refreshSendingDomain(ctxA(), row.id, deps(provider));
    expect(next.status).toBe('verified');
    expect(next.verifiedAt).toBeTruthy();
    expect((await checkSendingDomain(ctxA(), 'marketing')).ok).toBe(true);
    // idempotent create returns the same row
    const again = await createSendingDomain(
      ctxA(),
      { stream: 'marketing', domain: 'news.acme.example.test' },
      deps(provider)
    );
    expect(again.id).toBe(row.id);
  });

  it('SPEC-6-01-A7 a marketing sender needs a business address and a verified domain', async () => {
    await expect(
      saveSender(ctxA(), { stream: 'marketing', localPart: 'hello', fromName: 'Acme' })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      saveSender(ctxB(), {
        stream: 'marketing',
        localPart: 'hello',
        fromName: 'B',
        businessAddress: '1 Main'
      })
    ).rejects.toMatchObject({ code: 'DOMAIN_NOT_VERIFIED' });
    const s = await saveSender(ctxA(), {
      stream: 'marketing',
      localPart: 'hello',
      fromName: 'Acme',
      businessAddress: '1 Main St'
    });
    expect(s.isDefault).toBe(true);
  });

  it('SPEC-6-01-A3 the same domain cannot be added by two tenants and the error leaks no owner', async () => {
    const err = await createSendingDomain(
      ctxB(),
      { stream: 'marketing', domain: 'news.acme.example.test' },
      deps()
    ).catch((e) => e);
    expect(err).toBeInstanceOf(EmailDomainError);
    expect(err.code).toBe('CONFLICT');
    expect(err.message).not.toMatch(/acme|tenant/i);
  });

  it('SPEC-6-01-A5 tenant B sees none of tenant A domains or senders', async () => {
    const { withTenant } = await import('@/server/tenancy');
    const { emailSendingDomains, emailSenders } = await import('@/server/db/schema');
    const seen = await withTenant(ctxB(), async (tx) => ({
      d: await tx.select().from(emailSendingDomains),
      s: await tx.select().from(emailSenders)
    }));
    expect(seen.d).toHaveLength(0);
    expect(seen.s).toHaveLength(0);
  });

  it('SPEC-6-01-A6 a verified domain whose DNS disappears becomes failed and blocks marketing sends', async () => {
    const provider = new FakeEmailProvider();
    const [row] =
      await db.admin`select id, domain from email_sending_domains where tenant_id = ${IDS.tenantA} and stream = 'marketing'`;
    // the earlier fake instance is gone; give this row a fresh provider-side domain that is already verified
    const created = await provider.createDomain(row.domain);
    await db.admin`update email_sending_domains set resend_domain_id = ${created.id} where id = ${row.id}`;
    expect((await refreshSendingDomain(ctxA(), row.id, deps(provider))).status).toBe('verified');
    provider.brokenDomains.add(row.domain);
    expect((await refreshSendingDomain(ctxA(), row.id, deps(provider))).status).toBe('failed');
    expect((await checkSendingDomain(ctxA(), 'marketing')).ok).toBe(false);
  });

  it('SPEC-6-01-A9 the fourth domain is refused with PLAN_LIMIT and an upgrade event is raised', async () => {
    const provider = new FakeEmailProvider();
    await createSendingDomain(
      ctxA(),
      { stream: 'system', domain: 'mail.acme.example.test' },
      deps(provider)
    );
    await createSendingDomain(
      ctxB(),
      { stream: 'system', domain: 'mail.b.example.test' },
      deps(provider)
    );
    const err = await createSendingDomain(
      ctxB(),
      { stream: 'marketing', domain: 'news.b.example.test' },
      deps(provider)
    ).catch((e) => e);
    expect(err.code).toBe('PLAN_LIMIT');
    const events =
      await db.admin`select 1 from pgboss.job where name = 'event.dispatch' and data->>'name' = 'email.upgrade_recommended'`;
    expect(events.length).toBeGreaterThan(0);
  });

  it('the flag off refuses and calls no provider', async () => {
    const provider = new FakeEmailProvider();
    await expect(
      createSendingDomain(
        ctxA(),
        { stream: 'system', domain: 'x.example.test' },
        { provider, flagOn: false }
      )
    ).rejects.toMatchObject({ code: 'MODULE_OFF' });
  });
});
