import { recordConsent } from '@/server/consent';
import { createDb, type Db } from '@/server/db/client';
import { ctx, IDS, seedTwoTenants } from './fixtures';
import { createTestDatabase, type TestDatabase } from './db';

// Shared set-up for the quotes, invoices and schedules tests (SPEC-3-04, 3-05, 3-06).
export const NOON = new Date('2026-10-26T19:00:00Z'); // 12:00 Pacific: inside quiet-hours rules
export const NIGHT = new Date('2026-10-27T06:00:00Z'); // 23:00 Pacific: quiet hours
export const GATE_OPEN = { outboundEnabled: true };

export type MoneyEnv = { tdb: TestDatabase; appDb: Db };

export async function setupMoney(): Promise<MoneyEnv> {
  const tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  Object.assign(process.env, {
    APP_BASE_URL: 'https://portal.example.test',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    PROVIDER_MODE: 'stub'
  });
  await tdb.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose, a2p_status)
    values (${IDS.tenantA}, '+15555550100', 'twilio', 'PNa', 'sms', 'approved')`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantA}, 'quotes', true), (${IDS.tenantA}, 'invoices', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  return { tdb, appDb: createDb(tdb.app) };
}

let n = 0;
/** A synthetic customer in tenant A, with consent to the channel unless told not to. */
export async function newCustomer(env: MoneyEnv, opts: { consent?: 'sms' | 'email' | null } = {}) {
  n += 1;
  const [c] = await env.tdb
    .admin`insert into contacts (tenant_id, first_name, primary_phone_e164, primary_email, timezone)
    values (${IDS.tenantA}, ${'Pat' + n}, ${'+1555555' + String(8000 + n)}, ${`pat${n}@example.test`}, 'America/Los_Angeles') returning id`;
  if (opts.consent) {
    await recordConsent(
      ctx.ownerA(),
      {
        contactId: c.id,
        channel: opts.consent,
        source: 'form',
        capturedText: 'ok',
        capturedAt: new Date('2026-10-01')
      },
      { db: env.appDb }
    );
  }
  return c.id as string;
}

export const LINE = { description: 'Roof replacement', quantity: 1, unitPriceMinor: 500000 };
