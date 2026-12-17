import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { registerLeadProcessor } from '@/server/leads';
import {
  listScaleTenants,
  scaleName,
  scaleProviderAudit,
  scaleSlug,
  seedScaleTenants
} from '@/server/platform/scale-seed';
import { runDashboardRead, runLeadIntake } from '@/server/platform/scale-run';
import { clearWebhookProcessors } from '@/server/webhooks';
import { seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-7-10 sections 9, 12 and 15: synthetic load-test clients and the in-process scenarios. Runs only
// against this throwaway test database with stub providers and outbound off.
const SLOW = 120_000;
let t: TestDatabase;
let db: Db;
let workerDb: Db;

beforeAll(async () => {
  t = await createTestDatabase({ jobs: true });
  await seedTwoTenants(t.admin);
  db = createDb(t.app);
  workerDb = createDb(t.worker);
  Object.assign(process.env, {
    APP_BASE_URL: 'https://portal.kyneticai.com',
    DATABASE_URL: t.urls.app,
    DATABASE_URL_WORKER: t.urls.worker,
    DATABASE_URL_AUTH: t.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    PROVIDER_MODE: 'stub',
    OUTBOUND_ENABLED: 'false'
  });
  resetEnvCacheForTests();
  clearWebhookProcessors();
  registerLeadProcessor();
}, SLOW);
afterAll(async () => {
  await stopJobs();
  await t?.drop();
});

/** Every value that identifies a person or business in the synthetic clients, without ids or times. */
async function fingerprint(tenantIds: string[]) {
  const tenants = await t.admin<{ slug: string; name: string }[]>`
    select slug, name from tenants where id = any(${tenantIds}::uuid[]) order by slug`;
  const contacts = await t.admin<
    {
      slug: string;
      first_name: string;
      last_name: string;
      phone: string;
      email: string;
      status: string;
    }[]
  >`select t.slug, c.first_name, c.last_name, c.primary_phone_e164 as phone, c.primary_email as email, c.status
     from contacts c join tenants t on t.id = c.tenant_id
    where c.tenant_id = any(${tenantIds}::uuid[]) order by t.slug, c.primary_email`;
  const deals = await t.admin<{ n: number; total: number }[]>`
    select count(*)::int as n, coalesce(sum(value_cents), 0)::bigint::text::int as total
      from deals where tenant_id = any(${tenantIds}::uuid[])`;
  return { tenants, contacts, deals: deals[0] };
}

describe('SPEC-7-10 synthetic load-test clients', () => {
  it(
    'SPEC-7-10-A2: seeding N synthetic clients is deterministic and every value is clearly fake',
    async () => {
      const first = await seedScaleTenants(t.admin, {
        tenants: 3,
        contactsPerTenant: 12,
        seed: 42
      });
      expect(first.created).toBe(3);
      expect(first.tenants.map((x) => x.slug)).toEqual([scaleSlug(0), scaleSlug(1), scaleSlug(2)]);
      const ids = first.tenants.map((x) => x.id);
      const before = await fingerprint(ids);
      expect(before.contacts).toHaveLength(36);

      // A second run with the same options changes nothing.
      const again = await seedScaleTenants(t.admin, {
        tenants: 3,
        contactsPerTenant: 12,
        seed: 42
      });
      expect(again.created).toBe(0);
      expect(again.tenants.map((x) => x.id)).toEqual(ids);

      // A fresh database seeded with the same seed gives the same rows.
      const other = await createTestDatabase();
      try {
        const copy = await seedScaleTenants(other.admin, {
          tenants: 3,
          contactsPerTenant: 12,
          seed: 42
        });
        const tenants = await other.admin<{ slug: string; name: string }[]>`
          select slug, name from tenants where id = any(${copy.tenants.map((x) => x.id)}::uuid[]) order by slug`;
        const contacts = await other.admin`select t.slug, c.first_name, c.last_name,
            c.primary_phone_e164 as phone, c.primary_email as email, c.status
           from contacts c join tenants t on t.id = c.tenant_id
          where t.slug like 'loadtest-%' order by t.slug, c.primary_email`;
        expect(tenants).toEqual(before.tenants);
        expect([...contacts]).toEqual([...before.contacts]);
      } finally {
        await other.drop();
      }

      // Clearly fake: loadtest- slugs, "(synthetic)" names, example.test emails, 555-01xx phones.
      for (const [i, row] of before.tenants.entries()) {
        expect(row.slug).toBe(scaleSlug(i));
        expect(row.name).toBe(scaleName(i));
        expect(row.name.endsWith(' (synthetic)')).toBe(true);
      }
      for (const c of before.contacts) {
        expect(c.email).toMatch(/@example\.test$/);
        expect(c.phone).toMatch(/^\+1\d{3}55501\d{2}$/);
      }
      const providers = await t.admin<{ provider: string }[]>`
        select distinct provider from alex_configs where tenant_id = any(${ids}::uuid[])`;
      expect(providers.map((p) => p.provider)).toEqual(['fake']);
      expect((await listScaleTenants(t.admin)).map((x) => x.id)).toEqual(ids);

      // The size limits hold.
      await expect(
        seedScaleTenants(t.admin, { tenants: 1, contactsPerTenant: 101 })
      ).rejects.toThrow(/contactsPerTenant/);
    },
    SLOW
  );

  it(
    'SPEC-7-10-A3: a run leaves no real provider ids and no outbound sends; clients stay isolated under load',
    async () => {
      const tenants = await listScaleTenants(t.admin);
      const reads = await runDashboardRead(tenants, { db, rounds: 4 });
      expect(reads.errors).toBe(0);
      expect(reads.latency.count).toBe(tenants.length * 4);
      // SPEC-7-10-I2 in miniature: concurrent reads never return another client's rows.
      expect(reads.crossTenantRows).toBe(0);

      const leads = await runLeadIntake(tenants, {
        db,
        workerDb,
        perTenant: 4,
        duplicateRate: 0.25,
        runId: 'a3'
      });
      expect(leads.errors).toBe(0);
      expect(leads.processErrors).toBe(0);
      expect(leads.accepted).toBe(tenants.length * 4);
      expect(leads.processed).toBe(leads.accepted);

      const audit = await scaleProviderAudit(
        t.admin,
        tenants.map((x) => x.id)
      );
      expect(audit).toEqual({ realProviderRows: 0, outboundRows: 0, byTable: {} });

      // The audit does find a real provider value when one is there.
      await t.admin`update alex_configs set provider = 'elevenlabs' where tenant_id = ${tenants[0]!.id}`;
      const dirty = await scaleProviderAudit(t.admin, [tenants[0]!.id]);
      expect(dirty.realProviderRows).toBe(1);
      expect(dirty.byTable).toEqual({ alex_configs: 1 });
      await t.admin`update alex_configs set provider = 'fake' where tenant_id = ${tenants[0]!.id}`;
    },
    SLOW
  );

  it(
    'SPEC-7-10-A6: duplicate webhook deliveries create no duplicate rows',
    async () => {
      const tenants = (await listScaleTenants(t.admin)).slice(0, 2);
      const ids = tenants.map((x) => x.id);
      const count = async (table: string) =>
        Number(
          (
            await t.admin.unsafe(
              `select count(*)::int as n from ${table} where tenant_id = any($1::uuid[])`,
              [ids]
            )
          )[0]!.n
        );
      const before = { events: await count('webhook_events'), deals: await count('deals') };
      // Every lead sent twice (100% replays).
      const first = await runLeadIntake(tenants, {
        db,
        workerDb,
        perTenant: 3,
        duplicateRate: 1,
        runId: 'a6'
      });
      expect(first.sent).toBe(12);
      expect(first.accepted).toBe(6);
      expect(first.duplicates).toBe(6);
      expect(first.processed).toBe(6);
      expect(await count('webhook_events')).toBe(before.events + 6);
      expect(await count('deals')).toBe(before.deals + 6);
      const after = {
        events: await count('webhook_events'),
        contacts: await count('contacts'),
        deals: await count('deals'),
        activities: await count('activities')
      };
      // The same run delivered again in full changes nothing.
      const second = await runLeadIntake(tenants, {
        db,
        workerDb,
        perTenant: 3,
        duplicateRate: 0,
        runId: 'a6'
      });
      expect(second.accepted).toBe(0);
      expect(second.duplicates).toBe(6);
      expect(second.processed).toBe(0);
      expect({
        events: await count('webhook_events'),
        contacts: await count('contacts'),
        deals: await count('deals'),
        activities: await count('activities')
      }).toEqual(after);
      const [dupes] = await t.admin<{ n: number }[]>`
        select count(*)::int as n from (select source, external_id from webhook_events
          group by 1, 2 having count(*) > 1) d`;
      expect(dupes!.n).toBe(0);
    },
    SLOW
  );
});
