import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { createConsentWording, issueRenderToken, publishForm, saveFormDraft } from '@/server/forms';
import { stopJobs } from '@/server/jobs';
import {
  createLandingPage,
  PublishRefusedError,
  publishLandingPage,
  saveLandingDraft,
  unpublishLandingPage
} from '@/server/pages';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants, type SeededTenant } from '../helpers/fixtures';
import { GET as getPage } from '../../src/app/(public)/p/[tenantSlug]/[pageSlug]/route';
import { GET as getForm } from '../../src/app/(public)/f/[tenantSlug]/[formSlug]/route';
import { POST as postForm } from '../../src/app/(public)/f/[tenantSlug]/[formSlug]/submit/route';

// SPEC-5-05 landing pages and SPEC-5-07 headers, publish gate and no-JS form post.

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let a: SeededTenant;
let formA: string;
let formB: string;

const SMS =
  'I agree that Tenant A may text me about my project. Message frequency varies. Message and data rates may apply. Reply STOP to cancel and HELP for help. See our Privacy Policy and Terms. Consent is not a condition of purchase.';
const footer = {
  type: 'footer',
  businessName: 'Tenant A Remodeling',
  phone: '+1 555 010 0199',
  privacyUrl: '/privacy',
  termsUrl: '/terms'
};
const hero = {
  type: 'hero',
  headline: 'Roofs done right',
  ctaLabel: 'Get a quote',
  ctaTarget: 'form'
};
const proofReal = {
  type: 'proof',
  items: [{ kind: 'stat', text: 'Serving the valley since 2009' }]
};
const blocksFor = (formId: string, extra: object[] = [proofReal]) => [
  hero,
  ...extra,
  { type: 'form', formId },
  footer
];

const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const get = (url: string) => new Request(url);
const publish = (pageId: string, v = 1, extra = {}) =>
  publishLandingPage(
    ctx.ownerA(),
    { pageId, expectedVersion: v, seoTitle: 'Tenant A Remodeling', ...extra },
    { db: appDb }
  );
let n = 0;
const slug = () => `page-${n++}-test`;
async function mkPage(
  blocks: object[],
  template: 'remodeler-lead' | 'simple-contact' = 'remodeler-lead'
) {
  return createLandingPage(
    ctx.ownerA(),
    { slug: slug(), name: 'Test page', template, blocks },
    { db: appDb }
  );
}
const publishProblems = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof PublishRefusedError)
      return e.problems.map((x) => `${x.block ?? x.check}:${x.problem}`.slice(0, 60));
    throw e;
  }
  return [];
};

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  ({ a } = await seedTwoTenants(db.admin));
  void a;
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
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantA}, 'forms', true), (${IDS.tenantA}, 'sites', true), (${IDS.tenantB}, 'forms', true), (${IDS.tenantB}, 'sites', true)`;
  await db.admin`update tenants set primary_color = '#B34D14' where id in (${IDS.tenantA}, ${IDS.tenantB})`;
  await createConsentWording(
    ctx.ownerA(),
    { key: 'sms_marketing', channel: 'sms', text: SMS, businessName: 'Tenant A' },
    { db: appDb }
  );
  const def = {
    fields: [
      { key: 'name', type: 'text', label: 'Your name', required: true, mapsTo: 'firstName' },
      { key: 'phone', type: 'phone', label: 'Phone', required: true, mapsTo: 'phone' },
      {
        key: 'kind',
        type: 'select',
        label: 'Project',
        mapsTo: 'serviceType',
        options: [
          { value: 'roof', label: 'Roof' },
          { value: 'other', label: 'Other' }
        ]
      },
      { key: 'other_text', type: 'text', label: 'Tell us more' }
    ],
    logic: [{ show: 'other_text', when: { field: 'kind', op: 'eq', value: 'other' } }],
    consent: { blocks: [{ wordingKey: 'sms_marketing', channel: 'sms' }] },
    antispam: { minFillSeconds: 3, challenge: 'off' }
  };
  const fa = await saveFormDraft(
    ctx.ownerA(),
    { slug: 'quote', name: 'Roof quote', definition: def },
    { db: appDb }
  );
  await publishForm(ctx.ownerA(), { formId: fa.formId, expectedVersion: 1 }, { db: appDb });
  formA = fa.formId;
  const fb = await saveFormDraft(
    ctx.ownerB(),
    { slug: 'quote', name: 'B quote', definition: { ...def, consent: { blocks: [] } } },
    { db: appDb }
  );
  await publishForm(ctx.ownerB(), { formId: fb.formId, expectedVersion: 1 }, { db: appDb });
  formB = fb.formId;
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

describe('publish gate', () => {
  it('SPEC-5-05-A2 refuses a page without footer links, a missing form and a missing title, naming each', async () => {
    const p = await mkPage([hero, { ...footer, type: 'footer' }]).catch(() => null);
    expect(p).toBeNull(); // template order requires the form block
    const noFooter = await publishProblems(
      (async () => {
        const made = await mkPage(blocksFor(formA));
        await db.admin`update landing_page_versions set blocks = ${db.admin.json([hero, { type: 'form', formId: formA }])} where page_id = ${made.pageId}`;
        await publish(made.pageId);
      })()
    );
    expect(noFooter.join(' ')).toContain('footer');
    const made = await mkPage(blocksFor(formA));
    const noTitle = await publishProblems(
      publishLandingPage(ctx.ownerA(), { pageId: made.pageId, expectedVersion: 1 }, { db: appDb })
    );
    expect(noTitle.join(' ')).toContain('seo_title');
    await db.admin`update forms set status = 'draft' where id = ${formA}`;
    const draftForm = await publishProblems(publish(made.pageId));
    await db.admin`update forms set status = 'published' where id = ${formA}`;
    expect(draftForm.join(' ')).toContain('form_not_published');
  });

  it('SPEC-5-05-A12 low contrast brand colors fail the publish check', async () => {
    const made = await mkPage(blocksFor(formA));
    await db.admin`update tenants set primary_color = '#D9662A' where id = ${IDS.tenantA}`;
    const problems = await publishProblems(publish(made.pageId));
    await db.admin`update tenants set primary_color = '#B34D14' where id = ${IDS.tenantA}`;
    expect(problems.join(' ')).toContain('contrast');
    expect((await publishProblems(publish(made.pageId))).length).toBe(0);
  });

  it('SPEC-5-05-A6 an unattested review and contact details in proof are refused', async () => {
    const bad = await mkPage(
      blocksFor(formA, [{ type: 'proof', items: [{ kind: 'review', text: 'Best roofer ever' }] }])
    );
    expect((await publishProblems(publish(bad.pageId))).join(' ')).toContain(
      'review_needs_attestation'
    );
    const phone = await mkPage(
      blocksFor(formA, [
        { type: 'proof', items: [{ kind: 'stat', text: 'Call 555 010 0142 now' }] }
      ])
    );
    expect((await publishProblems(publish(phone.pageId))).join(' ')).toContain(
      'contact_detail_in_proof'
    );
  });

  it('SPEC-5-07-A6 refuses every route to a blocked publish, records results on success, and has no override', async () => {
    const made = await mkPage(blocksFor(formA, [proofReal]));
    const ok = await publish(made.pageId);
    expect(ok.checks.every((c) => c.status !== 'fail')).toBe(true);
    const rows =
      await db.admin`select "check", status from page_check_results where surface_id = ${made.pageId}`;
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.every((r) => r.status !== 'fail')).toBe(true);
    // There is no switch that turns the checks off.
    const blocked = await mkPage(
      blocksFor(formA, [{ type: 'proof', items: [{ kind: 'review', text: 'x' }] }])
    );
    await expect(publish(blocked.pageId)).rejects.toBeInstanceOf(PublishRefusedError);
    await expect(
      publishLandingPage(
        ctx.staffA(),
        { pageId: blocked.pageId, expectedVersion: 1 },
        { db: appDb }
      )
    ).rejects.toThrow();
  });
});

describe('isolation and versions', () => {
  it('SPEC-5-05-A1 a page cannot reference another business form or image', async () => {
    await expect(mkPage(blocksFor(formB))).rejects.toMatchObject({
      fieldErrors: { blocks: ['reference_not_in_this_business'] }
    });
    const made = await mkPage(blocksFor(formA));
    await expect(
      saveLandingDraft(
        ctx.ownerA(),
        { pageId: made.pageId, blocks: blocksFor(formB) },
        { db: appDb }
      )
    ).rejects.toMatchObject({ fieldErrors: { blocks: ['reference_not_in_this_business'] } });
    const [bAsset] =
      await db.admin`select id from page_assets where tenant_id = ${IDS.tenantB} limit 1`;
    await expect(
      saveLandingDraft(
        ctx.ownerA(),
        {
          pageId: made.pageId,
          blocks: [
            { ...hero, imageAssetId: bAsset!.id },
            proofReal,
            { type: 'form', formId: formA },
            footer
          ]
        },
        { db: appDb }
      )
    ).rejects.toThrow();
  });

  it('SPEC-5-05-A3 a published version is immutable; edits become version 2 and the live page keeps serving version 1', async () => {
    const made = await mkPage(blocksFor(formA, [proofReal]));
    const live = await publish(made.pageId);
    await expect(
      db.admin`update landing_page_versions set blocks = '[]'::jsonb where id = ${live.versionId}`
    ).rejects.toThrow(/immutable/);
    const draft = await saveLandingDraft(
      ctx.ownerA(),
      {
        pageId: made.pageId,
        blocks: blocksFor(formA, [
          { type: 'proof', items: [{ kind: 'stat', text: 'Brand new claim' }] }
        ])
      },
      { db: appDb }
    );
    expect(draft.version).toBe(2);
    const [pg] = await db.admin`select slug from landing_pages where id = ${made.pageId}`;
    const html = await (
      await getPage(get('http://x.test/p'), params({ tenantSlug: 'tenant-a', pageSlug: pg!.slug }))
    ).text();
    expect(html).toContain('Serving the valley since 2009');
    expect(html).not.toContain('Brand new claim');
    await publish(made.pageId, 2);
    const html2 = await (
      await getPage(get('http://x.test/p'), params({ tenantSlug: 'tenant-a', pageSlug: pg!.slug }))
    ).text();
    expect(html2).toContain('Brand new claim');
  });

  it('SPEC-5-05-A9 the same slug in two businesses resolves to the right one; reserved slugs are refused', async () => {
    const mk = (
      c: { tenantId: string; userId: string; role: 'owner' },
      formId: string,
      name: string
    ) =>
      createLandingPage(
        c,
        {
          slug: 'shared-slug',
          name,
          template: 'remodeler-lead',
          blocks: [
            { ...hero, headline: name },
            proofReal,
            { type: 'form', formId },
            { ...footer, businessName: name }
          ]
        },
        { db: appDb }
      );
    const pa = await mk(ctx.ownerA(), formA, 'Alpha Roofing');
    const pb = await mk(ctx.ownerB(), formB, 'Beta Roofing');
    await publish(pa.pageId);
    await publishLandingPage(
      ctx.ownerB(),
      { pageId: pb.pageId, expectedVersion: 1, seoTitle: 'Beta' },
      { db: appDb }
    );
    const ha = await (
      await getPage(
        get('http://x.test/p'),
        params({ tenantSlug: 'tenant-a', pageSlug: 'shared-slug' })
      )
    ).text();
    const hb = await (
      await getPage(
        get('http://x.test/p'),
        params({ tenantSlug: 'tenant-b', pageSlug: 'shared-slug' })
      )
    ).text();
    expect(ha).toContain('Alpha Roofing');
    expect(ha).not.toContain('Beta Roofing');
    expect(hb).toContain('Beta Roofing');
    for (const bad of ['admin', 'api', 'sitemap'])
      await expect(
        createLandingPage(
          ctx.ownerA(),
          { slug: bad, name: 'x', template: 'remodeler-lead', blocks: blocksFor(formA) },
          { db: appDb }
        )
      ).rejects.toThrow();
  });
});

describe('public rendering', () => {
  let pageSlug: string;
  beforeAll(async () => {
    const made = await mkPage(
      blocksFor(formA, [
        {
          type: 'proof',
          items: [{ kind: 'stat', text: '<script>alert(1)</script> <img src=x onerror=alert(1)>' }]
        }
      ])
    );
    await publish(made.pageId);
    [{ slug: pageSlug }] =
      (await db.admin`select slug from landing_pages where id = ${made.pageId}`) as unknown as [
        { slug: string }
      ];
  });

  it('SPEC-5-05-A4 and SPEC-5-07-A7 escapes content, and sends the specified headers', async () => {
    const res = await getPage(get('http://x.test/p'), params({ tenantSlug: 'tenant-a', pageSlug }));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toMatch(/javascript:/i);
    const csp = res.headers.get('content-security-policy')!;
    expect(csp).toMatch(
      /^default-src 'self'; style-src 'sha256-[A-Za-z0-9+/=]+'; img-src 'self'; script-src 'none'/
    );
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toMatch(/https?:\/\//);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('permissions-policy')).toContain('camera=()');
  });

  it('SPEC-5-05-A8 module off, flag off and suspended tenants return 404, 503 and 404', async () => {
    const call = () =>
      getPage(get('http://x.test/p'), params({ tenantSlug: 'tenant-a', pageSlug }));
    await db.admin`update tenant_modules set enabled = false where tenant_id = ${IDS.tenantA} and module_key = 'sites'`;
    expect((await call()).status).toBe(404);
    await db.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'sites'`;
    await db.admin`update tenants set status = 'suspended' where id = ${IDS.tenantA}`;
    expect((await call()).status).toBe(404);
    await db.admin`update tenants set status = 'active' where id = ${IDS.tenantA}`;
    expect((await call()).status).toBe(200);
    process.env.PAGES_PUBLIC_ENABLED = 'false';
    resetEnvCacheForTests();
    expect((await call()).status).toBe(503);
    process.env.PAGES_PUBLIC_ENABLED = 'true';
    resetEnvCacheForTests();
    const un = await db.admin`select id from landing_pages where slug = ${pageSlug}`;
    await unpublishLandingPage(ctx.ownerA(), { pageId: un[0]!.id }, { db: appDb });
    expect((await call()).status).toBe(404);
    expect(
      (
        await getPage(
          get('http://x.test/p'),
          params({ tenantSlug: 'tenant-a', pageSlug: 'no-such-page' })
        )
      ).status
    ).toBe(404);
  });

  it('SPEC-5-05-A7 archiving the form after publish keeps the page up with a fallback message', async () => {
    const made = await mkPage(blocksFor(formA, [proofReal]));
    await publish(made.pageId);
    await db.admin`update forms set status = 'archived', archived_at = now() where id = ${formA}`;
    const [pg] = await db.admin`select slug from landing_pages where id = ${made.pageId}`;
    const res = await getPage(
      get('http://x.test/p'),
      params({ tenantSlug: 'tenant-a', pageSlug: pg!.slug })
    );
    const html = await res.text();
    await db.admin`update forms set status = 'published', archived_at = null where id = ${formA}`;
    expect(res.status).toBe(200);
    expect(html).toContain('This form is not available right now.');
    expect(html).toContain('tel:+15550100199');
  });
});

describe('hosted form without JavaScript', () => {
  const body = (over: Record<string, string> = {}) => {
    const fd = new FormData();
    const t = issueRenderToken(formA, new Date(Date.now() - 60_000));
    const base: Record<string, string> = {
      _t: t,
      _hp: '',
      pageUrl: 'https://example-remodeler.test/p/tenant-a/roof?utm_source=google',
      name: 'Pat',
      phone: '(555) 010-0177',
      kind: 'roof',
      consent_sms_marketing: '1',
      ...over
    };
    for (const [k, v] of Object.entries(base)) fd.set(k, v);
    return fd;
  };
  const send = (fd: FormData, ip = '203.0.113.50') =>
    postForm(
      new Request('http://x.test/f/tenant-a/quote/submit', {
        method: 'POST',
        body: fd,
        headers: { 'x-forwarded-for': ip }
      }),
      params({ tenantSlug: 'tenant-a', formSlug: 'quote' })
    );

  it('SPEC-5-07-A4 a native post stores the submission and consent, and SPEC-5-05-A10 keeps the page URL', async () => {
    const res = await send(body());
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Thank you');
    const [s] =
      await db.admin`select attribution, consent_snapshot from form_submissions where tenant_id = ${IDS.tenantA} and "values"->>'name' = 'Pat' order by created_at desc limit 1`;
    expect(s!.attribution.landingUrl).toBe(
      'https://example-remodeler.test/p/tenant-a/roof?utm_source=google'
    );
    expect(s!.consent_snapshot[0].ticked).toBe(true);
  });

  it('shows errors next to the field with a summary, and keeps what was typed', async () => {
    const res = await send(body({ phone: 'abc', name: 'Sam' }), '203.0.113.51');
    const html = await res.text();
    expect(res.status).toBe(422);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Enter a valid phone number');
    expect(html).toContain('value="Sam"');
    expect(html).toMatch(/<a href="#f_phone">Phone<\/a>/);
  });

  it('drops values for fields the logic hides, since a no-script page shows every field', async () => {
    const res = await send(
      body({ other_text: 'ignored text', kind: 'roof', name: 'Lee' }),
      '203.0.113.52'
    );
    expect(res.status).toBe(200);
    const [s] =
      await db.admin`select "values" from form_submissions where "values"->>'name' = 'Lee'`;
    expect(s!.values.other_text).toBeUndefined();
  });

  it('serves the hosted form page with a render token, wording, and unticked consent', async () => {
    const res = await getForm(
      get('http://x.test/f/tenant-a/quote'),
      params({ tenantSlug: 'tenant-a', formSlug: 'quote' })
    );
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('name="_t"');
    expect(html).toContain('Reply STOP to cancel');
    expect(html).toMatch(/name="consent_sms_marketing" value="1">/);
    expect(html).not.toMatch(/checked/);
    expect(
      (
        await getForm(
          get('http://x.test/f/tenant-a/none'),
          params({ tenantSlug: 'tenant-a', formSlug: 'none' })
        )
      ).status
    ).toBe(404);
  });
});
