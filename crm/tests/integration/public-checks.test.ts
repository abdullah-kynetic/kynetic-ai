import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FLAG_META } from '../../scripts/flag-registry';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { AppError } from '@/server/errors';
import { createConsentWording, publishForm, saveFormDraft } from '@/server/forms';
import { stopJobs } from '@/server/jobs';
import {
  addCheckWaiver,
  createLandingPage,
  PublishRefusedError,
  publishLandingPage
} from '@/server/pages';
import { runPublicAudit } from '@/server/pages/audit';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-5-07 failure table: a false positive can only be waived by a Kynetic admin, for one check on
// one page, with a reason and an end date; the waiver is audited and expires. No global switch.

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let formId: string;
let n = 0;

const SMS =
  'I agree that Tenant A may text me about my project. Message frequency varies. Message and data rates may apply. Reply STOP to cancel and HELP for help. See our Privacy Policy and Terms. Consent is not a condition of purchase.';
const REASON = 'Contrast tool misreads the brand orange on this page; ticket 42.';
const DAY = 86_400_000;

async function page(): Promise<string> {
  return (
    await createLandingPage(
      ctx.ownerA(),
      {
        slug: `waiver-${n++}`,
        name: 'Waiver page',
        template: 'remodeler-lead',
        blocks: [
          { type: 'hero', headline: 'Roofs', ctaLabel: 'Get a quote', ctaTarget: 'form' },
          { type: 'proof', items: [{ kind: 'stat', text: 'Serving the valley since 2009' }] },
          { type: 'form', formId },
          {
            type: 'footer',
            businessName: 'Tenant A Remodeling',
            phone: '+1 555 010 0199',
            privacyUrl: '/privacy',
            termsUrl: '/terms'
          }
        ]
      },
      { db: appDb }
    )
  ).pageId;
}
const publish = (pageId: string) =>
  publishLandingPage(
    ctx.ownerA(),
    { pageId, expectedVersion: 1, seoTitle: 'Tenant A Remodeling' },
    { db: appDb }
  );
async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    if (e instanceof PublishRefusedError)
      return `refused:${e.problems.map((x) => x.check).join(',')}`;
    if (e instanceof AppError)
      return e.fieldErrors ? `${e.code}:${Object.keys(e.fieldErrors).join(',')}` : e.code;
    throw e;
  }
}
const waive = (
  who: { tenantId: string; userId: string; role: 'owner' | 'staff' | 'admin' },
  pageId: string,
  over: object = {}
) =>
  addCheckWaiver(
    who,
    {
      pageId,
      check: 'contrast',
      reason: REASON,
      expiresAt: new Date(Date.now() + 30 * DAY),
      ...over
    },
    { db: appDb }
  );

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  await seedTwoTenants(db.admin);
  appDb = createDb(db.app);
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
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'forms', true), (${IDS.tenantA}, 'sites', true)`;
  // A pale yellow brand fails the contrast check, so every page here is blocked until waived.
  await db.admin`update tenants set primary_color = '#FFE95C' where id = ${IDS.tenantA}`;
  await createConsentWording(
    ctx.ownerA(),
    { key: 'sms_marketing', channel: 'sms', text: SMS, businessName: 'Tenant A' },
    { db: appDb }
  );
  const f = await saveFormDraft(
    ctx.ownerA(),
    {
      slug: 'quote',
      name: 'Quote',
      definition: {
        fields: [
          { key: 'name', type: 'text', label: 'Your name', required: true, mapsTo: 'firstName' },
          { key: 'phone', type: 'phone', label: 'Phone', required: true, mapsTo: 'phone' }
        ],
        consent: { blocks: [{ wordingKey: 'sms_marketing', channel: 'sms' }] },
        antispam: { minFillSeconds: 3, challenge: 'off' }
      }
    },
    { db: appDb }
  );
  await publishForm(ctx.ownerA(), { formId: f.formId, expectedVersion: 1 }, { db: appDb });
  formId = f.formId;
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

describe('SPEC-5-07-A11 check waivers', () => {
  it('SPEC-5-07-A11 owners and staff cannot waive a check, in the app or in the database', async () => {
    const p = await page();
    expect(await codeOf(publish(p))).toBe('refused:contrast');
    expect(await codeOf(waive(ctx.ownerA(), p))).toBe('FORBIDDEN');
    expect(await codeOf(waive(ctx.staffA(), p))).toBe('FORBIDDEN');
    await expect(
      db.app.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${IDS.tenantA}, true), set_config('app.role', 'owner', true)`;
        await tx`insert into page_check_waivers (tenant_id, surface_kind, surface_id, "check", reason, expires_at, created_by)
          values (${IDS.tenantA}, 'page', ${p}, 'contrast', ${REASON}, now() + interval '1 day', ${IDS.ownerA})`;
      })
    ).rejects.toThrow(/row-level security/);
    expect(await codeOf(publish(p))).toBe('refused:contrast');
  });

  it('SPEC-5-07-A11 a waiver needs a reason and an end date no more than 90 days out', async () => {
    const p = await page();
    const admin = ctx.adminViewingA();
    expect(await codeOf(waive(admin, p, { reason: 'false positive' }))).toBe(
      'VALIDATION_FAILED:reason'
    );
    expect(await codeOf(waive(admin, p, { expiresAt: new Date(Number.NaN) }))).toBe(
      'VALIDATION_FAILED:expiresAt'
    );
    expect(await codeOf(waive(admin, p, { expiresAt: new Date(Date.now() - DAY) }))).toBe(
      'VALIDATION_FAILED:expiresAt'
    );
    expect(await codeOf(waive(admin, p, { expiresAt: new Date(Date.now() + 91 * DAY) }))).toBe(
      'VALIDATION_FAILED:expiresAt'
    );
    // The table refuses an open-ended or business-wide row even outside the app.
    await expect(
      db.admin.begin(async (tx) => {
        await tx`select set_config('app.role', 'admin', true)`;
        await tx`insert into page_check_waivers (tenant_id, surface_kind, surface_id, "check", reason, expires_at, created_by)
          values (${IDS.tenantA}, 'page', null, 'contrast', ${REASON}, now() + interval '1 day', ${IDS.admin})`;
      })
    ).rejects.toThrow(/null value/);
    await expect(
      db.admin.begin(async (tx) => {
        await tx`select set_config('app.role', 'admin', true)`;
        await tx`insert into page_check_waivers (tenant_id, surface_kind, surface_id, "check", reason, expires_at, created_by)
          values (${IDS.tenantA}, 'page', ${p}, 'contrast', ${REASON}, now() + interval '200 days', ${IDS.admin})`;
      })
    ).rejects.toThrow(/check constraint/);
    expect(await codeOf(publish(p))).toBe('refused:contrast');
  });

  it('SPEC-5-07-A11 an admin waiver lets that one page publish, is audited, and cannot be edited', async () => {
    const p = await page();
    const other = await page();
    const w = await waive(ctx.adminViewingA(), p);
    const [row] =
      await db.admin`select created_by, reason from page_check_waivers where id = ${w.id}`;
    expect(row).toMatchObject({ created_by: IDS.admin, reason: REASON });
    const [log] = await db.admin`select action, entity_id, impersonator_user_id, after
      from audit_log where action = 'page_check.waived' and entity_id = ${p}`;
    expect(log).toMatchObject({ entity_id: p, impersonator_user_id: IDS.admin });
    expect(log!.after).toMatchObject({ waiverId: w.id, check: 'contrast', reason: REASON });

    expect(await codeOf(publish(p))).toBe('ok');
    const [res] = await db.admin`select status, detail from page_check_results
      where surface_id = ${p} and "check" = 'contrast' order by checked_at desc limit 1`;
    expect(res).toMatchObject({ status: 'fail' });
    expect(res!.detail).toMatchObject({ waiverId: w.id });
    // The waiver is for that page only.
    expect(await codeOf(publish(other))).toBe('refused:contrast');
    await expect(
      db.app.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${IDS.tenantA}, true), set_config('app.role', 'admin', true)`;
        await tx`update page_check_waivers set expires_at = now() + interval '80 days' where id = ${w.id}`;
      })
    ).rejects.toThrow(/permission denied/);
  });

  it('SPEC-5-07-A11 a waiver expires: publish is refused again and the weekly audit counts the fail', async () => {
    const p = await page();
    // A waiver added 60 days ago that ended yesterday.
    await db.admin.begin(async (tx) => {
      await tx`select set_config('app.role', 'admin', true)`;
      await tx`insert into page_check_waivers (tenant_id, surface_kind, surface_id, "check", reason, expires_at, created_by, created_at)
        values (${IDS.tenantA}, 'page', ${p}, 'contrast', ${REASON}, now() - interval '1 day', ${IDS.admin}, now() - interval '60 days')`;
    });
    expect(await codeOf(publish(p))).toBe('refused:contrast');

    // A live waiver: the page publishes and the weekly audit does not count it, until it ends.
    const live = await page();
    const w = await waive(ctx.adminViewingA(), live, {
      expiresAt: new Date(Date.now() + 10 * DAY)
    });
    expect(await codeOf(publish(live))).toBe('ok');
    const workerDb = createDb(db.worker);
    const during = await runPublicAudit({ db: workerDb, now: () => new Date() });
    expect(during.failed).toBe(0);
    const after = await runPublicAudit({
      db: workerDb,
      now: () => new Date(Date.now() + 11 * DAY)
    });
    expect(after.failed).toBeGreaterThan(0);
    const [res] = await db.admin`select detail from page_check_results
      where surface_id = ${live} and "check" = 'contrast' and detail->>'source' = 'weekly'
      order by checked_at desc limit 1`;
    expect(res!.detail).not.toHaveProperty('waiverId');
    expect(w.id).toBeTruthy();
  });

  it('SPEC-5-07-A11 there is no global switch that turns a check off', () => {
    expect(Object.keys(FLAG_META).filter((k) => /CHECK|WAIVE|ENFORCE|A11Y|BUDGET/.test(k))).toEqual(
      []
    );
  });
});
