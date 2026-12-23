import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POST as apiEstimate } from '@/app/api/public/quote-calculator/[tenantSlug]/[slug]/estimate/route';
import { POST as apiLead } from '@/app/api/public/quote-calculator/[tenantSlug]/[slug]/lead/route';
import { GET as getPage } from '@/app/(public)/calc/[tenantSlug]/[slug]/route';
import { POST as postEstimate } from '@/app/(public)/calc/[tenantSlug]/[slug]/estimate/route';
import { POST as postLead } from '@/app/(public)/calc/[tenantSlug]/[slug]/lead/route';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { registerLeadProcessor } from '@/server/leads';
import {
  DEFAULT_DISCLAIMER,
  issueCalcToken,
  saveCalculator,
  setCalculatorStatus
} from '@/server/quote-calculator';
import { clearWebhookProcessors, processWebhookEvent } from '@/server/webhooks';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-S4-A5. Sample prices below are test-only.

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let workerDb: ReturnType<typeof createDb>;
let calcA: string;
let ipN = 0;
let phoneN = 0;
const ownerA = {
  tenantId: IDS.tenantA,
  userId: IDS.ownerA,
  role: 'owner' as const
};
const ownerB = {
  tenantId: IDS.tenantB,
  userId: IDS.ownerB,
  role: 'owner' as const
};
const config = {
  projectTypes: [
    {
      key: 'kitchen',
      label: 'Kitchen remodel',
      unit: 'sqft',
      unitLabel: 'sq ft',
      lowPerUnit: 100,
      highPerUnit: 200,
      minSize: 50,
      maxSize: 1000
    },
    {
      key: 'roof',
      label: 'Roof repair',
      unit: 'flat',
      lowPerUnit: 1500,
      highPerUnit: 4000
    }
  ],
  finishLevels: [
    { key: 'standard', label: 'Standard', multiplier: 1 },
    { key: 'premium', label: 'Premium', multiplier: 1.5 }
  ]
};
const SLUG = 'instant-quote';
const params = (tenantSlug = 'tenant-a', slug = SLUG) => ({
  params: Promise.resolve({ tenantSlug, slug })
});
const ip = () => `198.51.100.${(ipN++ % 200) + 1}`;
const phone = () => `(555) 030-${String(1000 + phoneN++).slice(-4)}`;
const e164 = (p: string) => `+1${p.replace(/\D/g, '')}`;
const form = (body: Record<string, string>, extra: Record<string, string> = {}) =>
  new Request('http://localhost/q', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-forwarded-for': ip(),
      ...extra
    },
    body: new URLSearchParams(body).toString()
  });
const json = (body: unknown, extra: Record<string, string> = {}) =>
  new Request('http://localhost/api', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': ip(),
      ...extra
    },
    body: JSON.stringify(body)
  });
const oldToken = () => issueCalcToken(calcA, new Date(Date.now() - 60_000));

function setFlag(on: boolean) {
  process.env.QUOTE_CALCULATOR_PUBLIC_ENABLED = on ? 'true' : 'false';
  resetEnvCacheForTests();
}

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
    APP_ENCRYPTION_KEY: 'y'.repeat(32)
  });
  setFlag(true);
  clearWebhookProcessors();
  registerLeadProcessor();
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantA}, 'quote_calculator', true), (${IDS.tenantB}, 'quote_calculator', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  const a = await saveCalculator(
    ownerA,
    {
      slug: SLUG,
      name: 'Instant quote',
      config,
      allowedEmbedOrigins: ['https://acme-remodel.test']
    },
    { db: appDb }
  );
  calcA = a.calculatorId;
  await setCalculatorStatus(ownerA, { calculatorId: calcA, status: 'published' }, { db: appDb });
  const b = await saveCalculator(
    ownerB,
    { slug: 'tenant-b-calc', name: 'B calc', config },
    { db: appDb }
  );
  await setCalculatorStatus(
    ownerB,
    { calculatorId: b.calculatorId, status: 'published' },
    { db: appDb }
  );
});
afterAll(async () => {
  await stopJobs();
  await db.drop();
});

describe('SPEC-S4-A5 public calculator', () => {
  it('SPEC-S4-A5-A4 flag off answers 503 on page and API and stores nothing', async () => {
    setFlag(false);
    try {
      expect((await getPage(new Request('http://localhost/q'), params())).status).toBe(503);
      expect(
        (await postEstimate(form({ projectType: 'roof', finish: 'standard' }), params())).status
      ).toBe(503);
      const r = await apiLead(
        json({
          projectType: 'roof',
          finish: 'standard',
          phone: phone(),
          _t: oldToken()
        }),
        params()
      );
      expect(r.status).toBe(503);
      const [n] =
        await db.admin`select count(*)::int as n from quote_calculator_leads where idempotency_key not like 'seed-calc-%'`;
      expect(n!.n).toBe(0);
    } finally {
      setFlag(true);
    }
  });

  it('SPEC-S4-A5-A5 unknown, draft, archived and module-off calculators answer the same 404', async () => {
    const draft = await saveCalculator(
      ownerA,
      { slug: 'draft-one', name: 'Draft', config },
      { db: appDb }
    );
    const arch = await saveCalculator(
      ownerA,
      { slug: 'archived-one', name: 'Archived', config },
      { db: appDb }
    );
    await setCalculatorStatus(
      ownerA,
      { calculatorId: arch.calculatorId, status: 'published' },
      { db: appDb }
    );
    await setCalculatorStatus(
      ownerA,
      { calculatorId: arch.calculatorId, status: 'archived' },
      { db: appDb }
    );
    expect(draft.calculatorId).toBeTruthy();
    const bodies = new Set<string>();
    for (const [t, s] of [
      ['tenant-a', 'nope-nope'],
      ['tenant-a', 'draft-one'],
      ['tenant-a', 'archived-one'],
      ['nobody', SLUG]
    ]) {
      const res = await getPage(
        new Request('http://localhost/q', {
          headers: { 'x-forwarded-for': ip() }
        }),
        params(t, s)
      );
      expect(res.status).toBe(404);
      bodies.add(await res.text());
    }
    expect(bodies.size).toBe(1);
    await db.admin`update tenant_modules set enabled = false where tenant_id = ${IDS.tenantA} and module_key = 'quote_calculator'`;
    expect(
      (
        await getPage(
          new Request('http://localhost/q', {
            headers: { 'x-forwarded-for': ip() }
          }),
          params()
        )
      ).status
    ).toBe(404);
    await db.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'quote_calculator'`;
  });

  it('SPEC-S4-A5-A6 the page and the estimate show the disclaimer and the range', async () => {
    const page = await getPage(
      new Request('http://localhost/q', {
        headers: { 'x-forwarded-for': ip() }
      }),
      params()
    );
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Not a guarantee');
    const res = await postEstimate(
      form({ projectType: 'kitchen', size: '200', finish: 'standard' }),
      params()
    );
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('$20,000 to $40,000');
    expect(html).toContain('Not a guarantee');
    const api = await (
      await apiEstimate(json({ projectType: 'kitchen', size: 200, finish: 'premium' }), params())
    ).json();
    expect(api.data).toMatchObject({
      low: 30000,
      high: 60000,
      disclaimer: DEFAULT_DISCLAIMER
    });
    expect(api.data.token).toBeTruthy();
  });

  it('SPEC-S4-A5-A2 bad input returns the page again with field errors and a 400', async () => {
    const res = await postEstimate(
      form({ projectType: 'kitchen', size: '5', finish: 'standard' }),
      params()
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('Enter a size inside the range shown.');
    const api = await apiEstimate(json({ projectType: 'ghost', finish: 'standard' }), params());
    expect(api.status).toBe(400);
  });

  it('SPEC-S4-A5-A7 frame-ancestors lists only the owner origins; none gives none; bad origins are refused', async () => {
    const res = await getPage(
      new Request('http://localhost/q', {
        headers: { 'x-forwarded-for': ip() }
      }),
      params()
    );
    expect(res.headers.get('content-security-policy')).toContain(
      'frame-ancestors https://acme-remodel.test'
    );
    const b = await getPage(
      new Request('http://localhost/q', {
        headers: { 'x-forwarded-for': ip() }
      }),
      params('tenant-b', 'tenant-b-calc')
    );
    expect(b.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    for (const bad of [
      'http://x.test',
      'https://*.x.test',
      'https://x.test/path',
      "https://x.test';"
    ])
      await expect(
        saveCalculator(
          ownerA,
          { calculatorId: calcA, config, allowedEmbedOrigins: [bad] },
          { db: appDb }
        )
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('SPEC-S4-A5-A8 a lead is stored once, reaches the intake path as calc-<slug>, and needs a phone or email', async () => {
    const p = phone();
    const key = 'lead-key-0001';
    const body = {
      projectType: 'kitchen',
      size: 200,
      finish: 'standard',
      firstName: 'Pat',
      phone: p,
      _t: oldToken()
    };
    const first = await apiLead(json(body, { 'idempotency-key': key }), params());
    const second = await apiLead(json(body, { 'idempotency-key': key }), params());
    expect((await first.json()).data.status).toBe('accepted');
    expect((await second.json()).data.status).toBe('duplicate');
    const rows =
      await db.admin`select * from quote_calculator_leads where inputs->>'projectType' = 'kitchen' and idempotency_key = ${key}`;
    expect(rows).toHaveLength(1);
    expect([rows[0]!.estimate_low, rows[0]!.estimate_high]).toEqual([20000, 40000]);
    const events =
      await db.admin`select id, payload from webhook_events where payload->>'source' = 'calc-instant-quote'`;
    expect(events).toHaveLength(1);
    expect(events[0]!.payload.budget).toContain('$20,000 to $40,000');
    for (const r of events) await processWebhookEvent(r.id, { db: workerDb });
    const contacts = await db.admin`select id from contacts where primary_phone_e164 = ${e164(p)}`;
    expect(contacts).toHaveLength(1);
    // No consent grant is recorded by the calculator.
    const consents = await db.admin`select id from consents where contact_id = ${contacts[0]!.id}`;
    expect(consents).toHaveLength(0);
    const none = await apiLead(
      json({
        projectType: 'roof',
        finish: 'standard',
        firstName: 'No',
        _t: oldToken()
      }),
      params()
    );
    expect(none.status).toBe(400);
  });

  it('SPEC-S4-A5-A9 a honeypot, a forged token or a stale token stores nothing', async () => {
    const before = (
      await db.admin`select count(*)::int as n from quote_calculator_leads where idempotency_key not like 'seed-calc-%'`
    )[0]!.n;
    const base = { projectType: 'roof', finish: 'standard', phone: phone() };
    const hp = await apiLead(json({ ...base, _hp: 'bot', _t: oldToken() }), params());
    expect(hp.status).toBe(200);
    const forged = await apiLead(json({ ...base, _t: '1700000000000.AAAA' }), params());
    expect(forged.status).toBe(400);
    const stale = await apiLead(
      json({
        ...base,
        _t: issueCalcToken(calcA, new Date(Date.now() - 3 * 3600_000))
      }),
      params()
    );
    expect(stale.status).toBe(400);
    const fast = await apiLead(json({ ...base, _t: issueCalcToken(calcA, new Date()) }), params());
    expect(fast.status).toBe(200);
    expect(
      (
        await db.admin`select count(*)::int as n from quote_calculator_leads where idempotency_key not like 'seed-calc-%'`
      )[0]!.n
    ).toBe(before);
  });

  it('SPEC-S4-A5-A11 the server ignores a client-sent estimate', async () => {
    const r = await apiLead(
      json({
        projectType: 'roof',
        finish: 'standard',
        phone: phone(),
        _t: oldToken(),
        estimate: 1
      }),
      params()
    );
    expect(r.status).toBe(400);
    const p = phone();
    const ok = await postLead(
      form({
        projectType: 'roof',
        finish: 'premium',
        phone: p,
        _t: oldToken(),
        low: '1',
        high: '2'
      }),
      params()
    );
    expect(ok.status).toBe(200);
    const [row] =
      await db.admin`select estimate_low, estimate_high from quote_calculator_leads order by created_at desc limit 1`;
    expect([row!.estimate_low, row!.estimate_high]).toEqual([2300, 6000]);
  });

  it('SPEC-S4-A5-A10 tenant isolation: the other business cannot read calculators or leads', async () => {
    const own = await db.app.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${IDS.tenantB}, true)`;
      await tx`select set_config('app.role', 'owner', true)`;
      return {
        calcs: await tx`select slug from quote_calculators where slug <> 'fixture-calc'`,
        leads:
          await tx`select id from quote_calculator_leads where idempotency_key not like 'seed-calc-%'`
      };
    });
    expect(own.calcs.map((r) => r.slug)).toEqual(['tenant-b-calc']);
    expect(own.leads).toHaveLength(0);
    await expect(db.app`delete from quote_calculator_leads`).rejects.toThrow();
  });

  it('SPEC-S4-A5-guard only an owner or admin can save', async () => {
    await expect(
      saveCalculator(
        { ...ownerA, role: 'staff' } as never,
        { slug: 'x-staff', name: 'X', config },
        { db: appDb }
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      saveCalculator(
        ownerA,
        {
          slug: 'bad-words',
          name: 'X',
          config,
          disclaimer: 'A rough number for planning only.'
        },
        { db: appDb }
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
