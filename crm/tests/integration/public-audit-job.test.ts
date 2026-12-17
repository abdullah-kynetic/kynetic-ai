import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { createConsentWording, publishForm, saveFormDraft } from '@/server/forms';
import { stopJobs } from '@/server/jobs';
import { createLandingPage, publishLandingPage } from '@/server/pages';
import { runPublicAudit } from '@/server/pages/audit';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-5-07 step 3: the weekly public.audit job.

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let workerDb: ReturnType<typeof createDb>;
const pages: Record<'a' | 'b', string> = { a: '', b: '' };

const SMS = (name: string) =>
  `I agree that ${name} may text me about my project. Message frequency varies. Message and data rates may apply. Reply STOP to cancel and HELP for help. See our Privacy Policy and Terms. Consent is not a condition of purchase.`;

type Owner = { tenantId: string; userId: string; role: 'owner' };

async function publishedPage(owner: Owner, name: string): Promise<string> {
  await createConsentWording(
    owner,
    { key: 'sms_marketing', channel: 'sms', text: SMS(name), businessName: name },
    { db: appDb }
  );
  const def = {
    fields: [
      { key: 'name', type: 'text', label: 'Your name', required: true, mapsTo: 'firstName' },
      { key: 'phone', type: 'phone', label: 'Phone', required: true, mapsTo: 'phone' }
    ],
    consent: { blocks: [{ wordingKey: 'sms_marketing', channel: 'sms' }] },
    antispam: { minFillSeconds: 3, challenge: 'off' }
  };
  const f = await saveFormDraft(
    owner,
    { slug: 'quote', name: 'Quote', definition: def },
    { db: appDb }
  );
  await publishForm(owner, { formId: f.formId, expectedVersion: 1 }, { db: appDb });
  const p = await createLandingPage(
    owner,
    {
      slug: 'roofs',
      name: 'Roofs',
      template: 'remodeler-lead',
      blocks: [
        { type: 'hero', headline: 'Roofs done right', ctaLabel: 'Get a quote', ctaTarget: 'form' },
        { type: 'proof', items: [{ kind: 'stat', text: 'Serving the valley since 2009' }] },
        { type: 'form', formId: f.formId },
        {
          type: 'footer',
          businessName: name,
          phone: '+1 555 010 0199',
          privacyUrl: '/privacy',
          termsUrl: '/terms'
        }
      ]
    },
    { db: appDb }
  );
  await publishLandingPage(
    owner,
    { pageId: p.pageId, expectedVersion: 1, seoTitle: name },
    { db: appDb }
  );
  return p.pageId;
}

const weeklyRows = async (pageId: string) =>
  Number(
    (
      await db.admin`select count(*)::int as n from page_check_results
        where surface_id = ${pageId} and detail->>'source' = 'weekly'`
    )[0]!.n
  );

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  await seedTwoTenants(db.admin);
  appDb = createDb(db.app);
  workerDb = createDb(db.worker);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: db.urls.app,
    DATABASE_URL_WORKER: db.urls.worker,
    DATABASE_URL_AUTH: db.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    FORMS_PUBLIC_ENABLED: 'true',
    PAGES_PUBLIC_ENABLED: 'true'
  });
  resetEnvCacheForTests();
  await db.admin`insert into module_catalog (module_key, label, always_on) values ('forms','Forms',false), ('sites','Landing pages',false) on conflict do nothing`;
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantA}, 'forms', true), (${IDS.tenantA}, 'sites', true), (${IDS.tenantB}, 'forms', true), (${IDS.tenantB}, 'sites', true)`;
  await db.admin`update tenants set primary_color = '#B34D14' where id in (${IDS.tenantA}, ${IDS.tenantB})`;
  pages.a = await publishedPage(ctx.ownerA(), 'Tenant A Remodeling');
  pages.b = await publishedPage(ctx.ownerB(), 'Tenant B Remodeling');
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

describe('SPEC-5-07-A9 weekly public.audit job', () => {
  it('SPEC-5-07-A9 writes results for live pages, is safe to run twice, and skips suspended businesses', async () => {
    await db.admin`update tenants set status = 'suspended' where id = ${IDS.tenantB}`;
    const now = new Date('2026-12-14T09:30:00Z');
    const first = await runPublicAudit({ db: workerDb, now: () => now });
    expect(first).toMatchObject({ pages: 1, checked: 1, skipped: 0, failed: 0 });
    const n = await weeklyRows(pages.a);
    expect(n).toBeGreaterThan(0);
    const [{ statuses }] = await db.admin`select array_agg(distinct status) as statuses
      from page_check_results where surface_id = ${pages.a} and detail->>'source' = 'weekly'`;
    expect(statuses).not.toContain('fail');
    expect(await weeklyRows(pages.b)).toBe(0);

    // A second run the same week (a retry, or the schedule firing twice) adds nothing.
    const again = await runPublicAudit({
      db: workerDb,
      now: () => new Date(now.getTime() + 3600_000)
    });
    expect(again).toMatchObject({ pages: 1, checked: 0, skipped: 1 });
    expect(await weeklyRows(pages.a)).toBe(n);

    // Next week checks again; the earlier results stay (append only).
    const next = await runPublicAudit({
      db: workerDb,
      now: () => new Date(now.getTime() + 7 * 86_400_000)
    });
    expect(next).toMatchObject({ checked: 1 });
    expect(await weeklyRows(pages.a)).toBe(2 * n);

    // Once the business is no longer suspended its page is checked too.
    await db.admin`update tenants set status = 'active' where id = ${IDS.tenantB}`;
    const back = await runPublicAudit({
      db: workerDb,
      now: () => new Date(now.getTime() + 8 * 86_400_000)
    });
    expect(back).toMatchObject({ pages: 2, checked: 1, skipped: 1 });
    expect(await weeklyRows(pages.b)).toBeGreaterThan(0);
  });

  it('SPEC-5-07-A9 only the worker system role may list pages across businesses', async () => {
    await expect(
      db.app.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${IDS.tenantA}, true), set_config('app.role', 'owner', true)`;
        return tx`select * from public_audit_pages()`;
      })
    ).rejects.toThrow(/permission denied|system only/);
  });
});
