import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeStorage } from '@/server/adapters/storage/fake';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { AppError } from '@/server/errors';
import { saveFormDraft } from '@/server/forms';
import { stopJobs } from '@/server/jobs';
import { createLandingPage, uploadPageAsset } from '@/server/pages';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-5-05 step 2: landing page image upload. Only re-encoded JPEG, PNG or WebP derivatives are
// stored, under the tenant's page prefix, at most 1600 px wide.

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let pageA: string;
let pageB: string;

const blocks = (formId: string) => [
  { type: 'hero', headline: 'Roofs done right', ctaLabel: 'Get a quote', ctaTarget: 'form' },
  { type: 'proof', items: [{ kind: 'stat', text: 'Serving the valley since 2009' }] },
  { type: 'form', formId },
  {
    type: 'footer',
    businessName: 'Tenant',
    phone: '+1 555 010 0199',
    privacyUrl: '/privacy',
    termsUrl: '/terms'
  }
];

const png = (width: number, height = 40, seed = 10) =>
  sharp({ create: { width, height, channels: 3, background: { r: seed, g: 80, b: 120 } } })
    .png()
    .toBuffer()
    .then((b) => new Uint8Array(b));

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError)
      return e.fieldErrors ? `${e.code}:${JSON.stringify(e.fieldErrors)}` : e.code;
    throw e;
  }
  return 'ok';
}

const countRows = async () =>
  Number((await db.admin`select count(*)::int as n from page_assets`)[0]!.n);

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
    APP_ENCRYPTION_KEY: 'y'.repeat(32)
  });
  resetEnvCacheForTests();
  await db.admin`insert into module_catalog (module_key, label, always_on) values ('forms','Forms',false), ('sites','Landing pages',false) on conflict do nothing`;
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantA}, 'forms', true), (${IDS.tenantA}, 'sites', true),
    (${IDS.tenantB}, 'forms', true), (${IDS.tenantB}, 'sites', true)`;
  const def = {
    fields: [
      { key: 'name', type: 'text', label: 'Your name', required: true, mapsTo: 'firstName' }
    ],
    consent: { blocks: [] },
    antispam: { minFillSeconds: 3, challenge: 'off' }
  };
  const formFor = async (c: { tenantId: string; userId: string; role: 'owner' }) =>
    (await saveFormDraft(c, { slug: 'quote', name: 'Quote', definition: def }, { db: appDb }))
      .formId;
  pageA = (
    await createLandingPage(
      ctx.ownerA(),
      {
        slug: 'assets-a',
        name: 'A',
        template: 'remodeler-lead',
        blocks: blocks(await formFor(ctx.ownerA()))
      },
      { db: appDb }
    )
  ).pageId;
  pageB = (
    await createLandingPage(
      ctx.ownerB(),
      {
        slug: 'assets-b',
        name: 'B',
        template: 'remodeler-lead',
        blocks: blocks(await formFor(ctx.ownerB()))
      },
      { db: appDb }
    )
  ).pageId;
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

describe('SPEC-5-05-A5 landing page image upload', () => {
  it('SPEC-5-05-A5 SVG, oversize and mislabelled files are refused and nothing is stored', async () => {
    const storage = new FakeStorage();
    const before = await countRows();
    const up = (file: { name: string; type: string; bytes: Uint8Array }) =>
      uploadPageAsset(
        ctx.ownerA(),
        { pageId: pageA, altText: 'Roof', file },
        { db: appDb, storage }
      );
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(await code(up({ name: 'a.svg', type: 'image/svg+xml', bytes: svg }))).toContain(
      'svg_not_allowed'
    );
    const img = await png(50);
    expect(await code(up({ name: 'a.jpg', type: 'image/jpeg', bytes: img }))).toContain(
      'mime_mismatch'
    );
    expect(await code(up({ name: 'a.jpg', type: 'image/png', bytes: img }))).toContain(
      'extension_mismatch'
    );
    const big = new Uint8Array(3 * 1024 * 1024 + 1);
    big.set(img);
    expect(await code(up({ name: 'big.png', type: 'image/png', bytes: big }))).toMatch(
      /^PAYLOAD_TOO_LARGE/
    );
    expect(
      await code(up({ name: 'junk.png', type: 'image/png', bytes: new Uint8Array([1, 2, 3, 4]) }))
    ).toContain('unsupported_type');
    expect(await storage.list('')).toEqual([]);
    expect(await countRows()).toBe(before);
  });

  it('SPEC-5-05-A5 a stored image is a re-encoded derivative under the tenant page prefix, at most 1600 px wide', async () => {
    const storage = new FakeStorage();
    const bytes = await png(2400, 600);
    const r = await uploadPageAsset(
      ctx.ownerA(),
      {
        pageId: pageA,
        altText: 'Finished roof',
        file: { name: 'roof.png', type: 'image/png', bytes }
      },
      { db: appDb, storage }
    );
    expect(r.created).toBe(true);
    expect(r.asset.storageKey).toMatch(
      new RegExp(`^${IDS.tenantA}/pages/${pageA}/[0-9a-f-]{36}\\.png$`)
    );
    expect(r.asset.width).toBe(1600);
    expect(r.asset.height).toBe(400);
    const stored = await storage.get(r.asset.storageKey);
    expect(stored?.contentType).toBe('image/png');
    expect((await sharp(Buffer.from(stored!.body)).metadata()).width).toBe(1600);
    const [row] =
      await db.admin`select tenant_id, page_id, detected_type, width, alt_text, storage_key
      from page_assets where id = ${r.asset.id}`;
    expect(row).toMatchObject({
      tenant_id: IDS.tenantA,
      page_id: pageA,
      detected_type: 'png',
      width: 1600,
      alt_text: 'Finished roof',
      storage_key: r.asset.storageKey
    });

    // The same image again is the same asset: one row, one stored object.
    const again = await uploadPageAsset(
      ctx.ownerA(),
      {
        pageId: pageA,
        altText: 'Finished roof',
        file: { name: 'roof.png', type: 'image/png', bytes }
      },
      { db: appDb, storage }
    );
    expect(again.created).toBe(false);
    expect(again.asset.id).toBe(r.asset.id);
    expect((await storage.list(`${IDS.tenantA}/pages/`)).length).toBe(1);
    expect(
      Number(
        (await db.admin`select count(*)::int as n from page_assets where page_id = ${pageA}`)[0]!.n
      )
    ).toBe(1);
  });

  it('SPEC-5-05-A5 alt text is required, staff and other businesses are refused, a failed store keeps no row', async () => {
    const storage = new FakeStorage();
    const file = { name: 'x.png', type: 'image/png', bytes: await png(60, 30, 200) };
    expect(
      await code(
        uploadPageAsset(ctx.ownerA(), { pageId: pageA, altText: ' ', file }, { db: appDb, storage })
      )
    ).toContain('altText');
    expect(
      await code(
        uploadPageAsset(ctx.staffA(), { pageId: pageA, altText: 'x', file }, { db: appDb, storage })
      )
    ).toBe('FORBIDDEN');
    expect(
      await code(
        uploadPageAsset(ctx.ownerA(), { pageId: pageB, altText: 'x', file }, { db: appDb, storage })
      )
    ).toBe('NOT_FOUND');
    const before = await countRows();
    const broken = new FakeStorage();
    broken.put = async () => {
      throw new Error('bucket down');
    };
    expect(
      await code(
        uploadPageAsset(
          ctx.ownerA(),
          { pageId: pageA, altText: 'x', file },
          { db: appDb, storage: broken }
        )
      )
    ).toBe('PROVIDER_ERROR');
    expect(await countRows()).toBe(before);
  });
});
