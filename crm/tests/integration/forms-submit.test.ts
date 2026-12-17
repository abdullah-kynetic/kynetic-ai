import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { POST as publicSubmit } from '@/app/api/public/forms/[formId]/submit/route';
import { GET as hostedForm } from '@/app/(public)/f/[tenantSlug]/[formSlug]/route';
import { exportConsentEvidence, loadConsentEvidence } from '@/server/consent';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import {
  createConsentWording,
  issueRenderToken,
  listFormSubmissions,
  parseSubmitBody,
  publishForm,
  replayFormSubmission,
  saveFormDraft,
  submitForm
} from '@/server/forms';
import { stopJobs } from '@/server/jobs';
import { registerLeadProcessor } from '@/server/leads';
import { purgeSubmissionIps } from '@/server/retention/purge';
import { withTenant } from '@/server/tenancy';
import { clearWebhookProcessors, processWebhookEvent } from '@/server/webhooks';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-5-03 submission pipeline, SPEC-5-02 A12 evidence export, SPEC-5-01 A10 embed origins.

const SMS_TEXT =
  'I agree that Tenant A may text me about my project. Message frequency varies. Message and data rates may apply. Reply STOP to cancel and HELP for help. See our Privacy Policy and Terms. Consent is not a condition of purchase.';
const NOW = new Date('2026-12-16T18:00:00Z');
const PAGE = 'https://example-remodeler.test/contact?utm_source=google';
const DAY = 86_400_000;

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let workerDb: ReturnType<typeof createDb>;
let formId: string;
let formBId: string;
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

const fields = [
  {
    key: 'name',
    type: 'text',
    label: 'Your name',
    required: true,
    mapsTo: 'firstName'
  },
  {
    key: 'phone',
    type: 'phone',
    label: 'Phone',
    required: true,
    mapsTo: 'phone'
  },
  { key: 'email', type: 'email', label: 'Email', mapsTo: 'email' },
  {
    key: 'state',
    type: 'text',
    label: 'Business state',
    mapsTo: 'businessState'
  },
  { key: 'notes', type: 'textarea', label: 'Anything else', mapsTo: 'message' }
];
const def = (wordingKey: string) => ({
  fields,
  logic: [],
  consent: { blocks: [{ wordingKey, channel: 'sms' }] },
  antispam: { minFillSeconds: 3, challenge: 'off' }
});

const nextPhone = () => `(555) 020-${String(1000 + phoneN++).slice(-4)}`;
const e164 = (p: string) => `+1${p.replace(/\D/g, '')}`;
const nextIp = () => `203.0.113.${(ipN++ % 200) + 1}`;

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
    FORMS_PUBLIC_ENABLED: 'true'
  });
  resetEnvCacheForTests();
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantA}, 'forms', true), (${IDS.tenantB}, 'forms', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  clearWebhookProcessors();
  registerLeadProcessor();
  for (const [ctx, key] of [
    [ownerA, 'sms_a'],
    [ownerB, 'sms_b']
  ] as const)
    await createConsentWording(
      ctx,
      { key, channel: 'sms', text: SMS_TEXT, businessName: 'Tenant A' },
      { db: appDb }
    );
  const a = await saveFormDraft(
    ownerA,
    {
      slug: 'kitchen-quote',
      name: 'Kitchen quote',
      definition: def('sms_a'),
      allowedEmbedOrigins: ['https://acme-remodel.test', 'https://www.acme-remodel.test']
    },
    { db: appDb }
  );
  formId = a.formId;
  await publishForm(ownerA, { formId, expectedVersion: 1 }, { db: appDb });
  const b = await saveFormDraft(
    ownerB,
    { slug: 'bath-quote', name: 'Bath quote', definition: def('sms_b') },
    { db: appDb }
  );
  formBId = b.formId;
  await publishForm(ownerB, { formId: formBId, expectedVersion: 1 }, { db: appDb });
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});
afterEach(() => {
  vi.restoreAllMocks();
});

type Over = Partial<Parameters<typeof submitForm>[0]>;
function submit(over: Over = {}, opts: { now?: Date; form?: string } = {}) {
  const now = opts.now ?? NOW;
  const id = opts.form ?? formId;
  return submitForm(
    {
      formId: id,
      values: { name: 'Pat', phone: nextPhone() },
      consent: {},
      renderToken: issueRenderToken(id, new Date(now.getTime() - 60_000)),
      ip: nextIp(),
      userAgent: 'vitest-agent',
      pageUrl: PAGE,
      ...over
    },
    { db: appDb, now }
  );
}

/** Runs every stored lead event once, the way the worker would. Failures are left for the test. */
async function processAll() {
  const rows =
    await db.admin`select id from webhook_events where processed_at is null and source = 'lead_webhook' order by received_at`;
  for (const r of rows) await processWebhookEvent(r.id, { db: workerDb }).catch(() => undefined);
}
const submissionByPhone = async (phone: string) =>
  (
    await db.admin`select * from form_submissions where values->>'phone' = ${e164(phone)} order by created_at`
  )[0];
const contactsFor = (phone: string) =>
  db.admin`select id from contacts where primary_phone_e164 = ${e164(phone)}`;

describe('SPEC-5-03 submission pipeline', () => {
  it('SPEC-5-03-A2 the same client submission id twice makes one submission, one contact and one deal', async () => {
    const phone = nextPhone();
    const values = { name: 'Dee', phone };
    const first = await submit({ values, clientSubmissionId: 'click-000001' });
    const second = await submit({ values, clientSubmissionId: 'click-000001' });
    expect(first.status).toBe('accepted');
    expect(second.status).toBe('duplicate');
    await processAll();
    const subs =
      await db.admin`select id from form_submissions where values->>'phone' = ${e164(phone)}`;
    expect(subs).toHaveLength(1);
    const contacts = await contactsFor(phone);
    expect(contacts).toHaveLength(1);
    const deals =
      await db.admin`select deal_id from deal_contacts where contact_id = ${contacts[0]!.id}`;
    expect(deals).toHaveLength(1);
  });

  it('SPEC-5-03-A4 UTM, referrer and page URL are stored on the submission and shown on the activity', async () => {
    const phone = nextPhone();
    await submit({
      values: { name: 'Ula', phone },
      attribution: {
        utm_source: 'google',
        utm_campaign: 'spring-kitchens',
        referrer: 'https://www.google.com/',
        landingUrl: 'https://example-remodeler.test/kitchens'
      }
    });
    await processAll();
    const sub = await submissionByPhone(phone);
    expect(sub!.status).toBe('processed');
    expect(sub!.attribution).toMatchObject({
      utm_source: 'google',
      utm_campaign: 'spring-kitchens',
      referrer: 'https://www.google.com/',
      landingUrl: 'https://example-remodeler.test/kitchens'
    });
    const [activity] =
      await db.admin`select meta from activities where contact_id = ${sub!.contact_id} order by created_at limit 1`;
    expect(activity!.meta.attribution).toMatchObject({
      utm_source: 'google',
      utm_campaign: 'spring-kitchens',
      referrer: 'https://www.google.com/'
    });
    expect(activity!.meta.submissionId).toBe(sub!.id);
  });

  it('SPEC-5-03-A5 the server decides tenant, source, external id and consent text', async () => {
    // The public body is strict: a browser cannot even name a tenant, source or wording text.
    for (const extra of [
      { tenantId: IDS.tenantB },
      { source: 'admin' },
      { externalId: 'mine' },
      { consentText: 'I agree to nothing' }
    ])
      expect(() => parseSubmitBody(JSON.stringify({ values: {}, ...extra }))).toThrow(
        expect.objectContaining({ code: 'VALIDATION_FAILED' })
      );
    expect(() =>
      parseSubmitBody(JSON.stringify({ values: {}, consent: { sms_a: 'other text' } }))
    ).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED' }));

    // Keys that slip into attribution are dropped; the lead carries the server's values.
    const phone = nextPhone();
    await submit({
      values: { name: 'Sam', phone },
      consent: { sms_a: true },
      attribution: {
        tenantId: IDS.tenantB,
        source: 'admin',
        externalId: 'mine',
        utm_source: 'fb'
      }
    });
    const sub = await submissionByPhone(phone);
    expect(sub!.tenant_id).toBe(IDS.tenantA);
    expect(sub!.attribution).toEqual({ utm_source: 'fb' });
    const [event] =
      await db.admin`select tenant_id, payload from webhook_events where payload->>'submissionId' = ${sub!.id}`;
    expect(event!.tenant_id).toBe(IDS.tenantA);
    expect(event!.payload.source).toBe('form-kitchen-quote');
    expect(event!.payload.externalId).toBe(sub!.id);
    expect(event!.payload.formConsent.grants[0].capturedText).toBe(SMS_TEXT);
    await processAll();
  });

  it('SPEC-5-03-A6 oversize bodies are 413, unknown keys 400, control characters are stripped', async () => {
    const url = `http://localhost:3000/api/public/forms/${formId}/submit`;
    const req = (body: string, headers: Record<string, string> = {}) =>
      publicSubmit(
        new Request(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': nextIp(),
            ...headers
          },
          body
        }),
        { params: Promise.resolve({ formId }) }
      );
    const big = JSON.stringify({ values: { notes: 'x'.repeat(17_000) } });
    expect((await req(big)).status).toBe(413);
    const unknown = await req(JSON.stringify({ values: {}, admin: true }));
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error.fieldErrors).toEqual({
      admin: ['unknown_key']
    });
    expect(
      (
        await req('a=1', {
          'content-type': 'application/x-www-form-urlencoded'
        })
      ).status
    ).toBe(415);

    const phone = nextPhone();
    const ok = await req(
      JSON.stringify({
        values: { name: 'Cy', phone },
        attribution: {
          utm_source: 'goo\u0000gle\n',
          utm_medium: '\u0007cpc\u007f'
        },
        _t: issueRenderToken(formId, new Date(Date.now() - 60_000)),
        clientSubmissionId: 'route-test-0001'
      })
    );
    expect(ok.status).toBe(200);
    const sub = await submissionByPhone(phone);
    expect(sub!.attribution).toEqual({
      utm_source: 'google',
      utm_medium: 'cpc'
    });
    await processAll();
  });

  it('SPEC-5-03-A7 a disabled lead module keeps the submission; replay after enabling makes one lead', async () => {
    await db.admin`update tenant_modules set enabled = false where tenant_id = ${IDS.tenantA} and module_key = 'alex_core'`;
    try {
      const phone = nextPhone();
      await submit({ values: { name: 'Mo', phone } });
      await processAll();
      await processAll(); // a queue retry changes nothing
      const sub = await submissionByPhone(phone);
      expect(sub).toMatchObject({
        status: 'failed',
        error_code: 'MODULE_DISABLED'
      });
      expect(await contactsFor(phone)).toHaveLength(0);

      await db.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'alex_core'`;
      await withTenant(ownerA, (tx) => replayFormSubmission(tx, sub!.id), {
        db: appDb
      });
      await processAll();
      await processAll();
      expect(await submissionByPhone(phone)).toMatchObject({
        status: 'processed'
      });
      expect(await contactsFor(phone)).toHaveLength(1);
    } finally {
      await db.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'alex_core'`;
    }
  });

  it('SPEC-5-03-A8 failed processing is listed, the owner is told once, and replay works once then is CONFLICT', async () => {
    const title = 'A form lead needs attention';
    const notesBefore = Number(
      (
        await db.admin`select count(*)::int as n from notifications where tenant_id = ${IDS.tenantA} and title = ${title}`
      )[0]!.n
    );
    await db.admin`update pipelines set is_default = false where tenant_id = ${IDS.tenantA}`;
    let subId = '';
    try {
      const phone = nextPhone();
      await submit({ values: { name: 'Fen', phone } });
      await processAll();
      await processAll();
      const sub = await submissionByPhone(phone);
      subId = sub!.id;
      expect(sub).toMatchObject({
        status: 'failed',
        error_code: 'PROCESSING_FAILED'
      });
      const failed = await withTenant(
        ownerA,
        (tx) => listFormSubmissions(tx, { status: 'failed' }),
        { db: appDb }
      );
      expect(failed.map((r) => r.id)).toContain(subId);
      const notesAfter = Number(
        (
          await db.admin`select count(*)::int as n from notifications where tenant_id = ${IDS.tenantA} and title = ${title}`
        )[0]!.n
      );
      expect(notesAfter - notesBefore).toBeGreaterThanOrEqual(1);
      expect(notesAfter - notesBefore).toBe(
        Number(
          (
            await db.admin`select count(distinct user_id)::int as n from notifications where tenant_id = ${IDS.tenantA} and title = ${title}`
          )[0]!.n
        ) || 1
      );
    } finally {
      await db.admin`update pipelines set is_default = true where tenant_id = ${IDS.tenantA}`;
    }
    await withTenant(ownerA, (tx) => replayFormSubmission(tx, subId), {
      db: appDb
    });
    await expect(
      withTenant(ownerA, (tx) => replayFormSubmission(tx, subId), {
        db: appDb
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await processAll();
    const [row] =
      await db.admin`select status, contact_id from form_submissions where id = ${subId}`;
    expect(row!.status).toBe('processed');
    await expect(
      withTenant(ownerA, (tx) => replayFormSubmission(tx, subId), {
        db: appDb
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('SPEC-5-03-A10 the daily cap keeps the overflow as spam_dropped and tells the owner once', async () => {
    process.env.FORM_TENANT_DAILY_CAP = '2';
    resetEnvCacheForTests();
    try {
      const day = new Date('2026-12-20T15:00:00Z');
      const phones = [nextPhone(), nextPhone(), nextPhone(), nextPhone()];
      const results = [];
      for (const phone of phones)
        results.push(await submit({ values: { name: 'Cap', phone } }, { now: day, form: formBId }));
      expect(results.every((r) => r.status === 'accepted')).toBe(true);
      const rows = await db.admin`select status, error_code from form_submissions
        where tenant_id = ${IDS.tenantB} and created_at >= '2026-12-20' and created_at < '2026-12-21'
        order by created_at`;
      expect(rows.map((r) => r.status)).toEqual([
        'received',
        'received',
        'spam_dropped',
        'spam_dropped'
      ]);
      expect(rows[2]!.error_code).toBe('tenant_cap');
      const [n] =
        await db.admin`select count(*)::int as n from notifications where tenant_id = ${IDS.tenantB} and link = '/forms/submissions?status=spam_dropped'`;
      expect(n!.n).toBeGreaterThanOrEqual(1);
      const [users] =
        await db.admin`select count(distinct coalesce(user_id::text, '')) ::int as n from notifications where tenant_id = ${IDS.tenantB} and link = '/forms/submissions?status=spam_dropped'`;
      expect(n!.n).toBe(users!.n); // one notice per recipient, not one per dropped submission
      expect(await contactsFor(phones[3]!)).toHaveLength(0);
      const queued =
        await db.admin`select count(*)::int as n from webhook_events where tenant_id = ${IDS.tenantB} and payload->>'phone' in (${e164(phones[2]!)}, ${e164(phones[3]!)})`;
      expect(queued[0]!.n).toBe(0);
    } finally {
      delete process.env.FORM_TENANT_DAILY_CAP;
      resetEnvCacheForTests();
      await processAll();
    }
  });

  it('SPEC-5-03-A11 a stale render token is refused with a reload message; a fresh one is accepted', async () => {
    const stale = issueRenderToken(formId, new Date(NOW.getTime() - 3 * 60 * 60 * 1000));
    await expect(submit({ renderToken: stale })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'Please reload the page and submit again.',
      fieldErrors: { _t: ['stale_token'] }
    });
    expect((await submit()).status).toBe('accepted');
    await processAll();
  });

  it('SPEC-5-03-A13 no name, phone or email reaches event payloads or logs', async () => {
    const lines: string[] = [];
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const)
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
      });
    const phone = nextPhone();
    const email = 'private.person@example.test';
    await submit({
      values: {
        name: 'Zelda Quill',
        phone,
        email,
        notes: 'Side door code 4411'
      }
    });
    await processAll();
    const sub = await submissionByPhone(phone);
    expect(sub!.status).toBe('processed');
    const events = await db.admin`select data from pgboss.job where name = 'event.dispatch'
      and (data->'payload'->>'submissionId' = ${sub!.id} or data->'payload'->>'contactId' = ${sub!.contact_id})`;
    expect(events.length).toBeGreaterThanOrEqual(2);
    // Ids are random, so one can hold "4411" by chance; swap them out before looking.
    const haystack = (JSON.stringify(events) + '\n' + lines.join('\n')).replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      '<id>'
    );
    for (const secret of [phone, e164(phone), email, 'Zelda', 'Quill', '4411'])
      expect(haystack).not.toContain(secret);
  });

  it('SPEC-5-03-A14 a Florida or Oklahoma business state is refused as on the signed webhook', async () => {
    for (const state of ['FL', 'Oklahoma']) {
      const phone = nextPhone();
      await expect(submit({ values: { name: 'Al', phone, state } })).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
        fieldErrors: { state: ['unsupported_business_state'] }
      });
      expect(await submissionByPhone(phone)).toBeUndefined();
    }
    const phone = nextPhone();
    expect((await submit({ values: { name: 'Al', phone, state: 'TX' } })).status).toBe('accepted');
    await processAll();
  });

  it('SPEC-5-03-A12 the IP is cleared after the retention window unless a consent row uses it', async () => {
    const plain = nextPhone();
    const consented = nextPhone();
    await submit({ values: { name: 'Ip', phone: plain }, ip: '198.51.100.21' });
    await submit({
      values: { name: 'Ip', phone: consented },
      consent: { sms_a: true },
      ip: '198.51.100.22'
    });
    await processAll();
    const purge = (now: Date) =>
      withTenant({ tenantId: IDS.tenantA, role: 'system' }, (tx) => purgeSubmissionIps(tx, now), {
        db: workerDb
      });
    expect(await purge(new Date(NOW.getTime() + 30 * DAY))).toBe(0);
    expect((await submissionByPhone(plain))!.ip).toBe('198.51.100.21');
    expect(await purge(new Date(NOW.getTime() + 400 * DAY))).toBeGreaterThanOrEqual(1);
    expect((await submissionByPhone(plain))!.ip).toBeNull();
    expect((await submissionByPhone(consented))!.ip).toBe('198.51.100.22');
  });
});

describe('SPEC-5-03-A9 tenant isolation for submissions', () => {
  it('SPEC-5-03-A9 ISO-5-03-submissions tenant B cannot list or replay tenant A submissions', async () => {
    const phone = nextPhone();
    await submit({ values: { name: 'Iso', phone } });
    const sub = await submissionByPhone(phone);
    const seen = await withTenant(ownerB, (tx) => listFormSubmissions(tx, { limit: 100 }), {
      db: appDb
    });
    expect(seen.map((r) => r.id)).not.toContain(sub!.id);
    const bForms = (await db.admin`select id from forms where tenant_id = ${IDS.tenantB}`).map(
      (r) => r.id
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((r) => bForms.includes(r.formId))).toBe(true);
    await expect(
      withTenant(ownerB, (tx) => replayFormSubmission(tx, sub!.id), {
        db: appDb
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await processAll();
  });

  it('SPEC-5-03-A9 ISO-5-03-public-role the app role cannot store a submission under another tenant form', async () => {
    const [v] = await db.admin`select id from form_versions where form_id = ${formId} limit 1`;
    const insert = (tenantId: string) =>
      withTenant(
        ownerB,
        (tx) =>
          tx.execute(
            `insert into form_submissions (tenant_id, form_id, form_version_id, idempotency_key, values)
             values ('${tenantId}', '${formId}', '${v!.id}', 'iso-${tenantId.slice(0, 4)}-key', '{}'::jsonb)` as never
          ),
        { db: appDb }
      );
    await expect(insert(IDS.tenantB)).rejects.toThrow();
    await expect(insert(IDS.tenantA)).rejects.toThrow();
  });

  it('SPEC-5-03-A9 ISO-5-03-public-role-read with no tenant set the app role reads no contacts, consents or submissions', async () => {
    for (const table of ['contacts', 'consents', 'form_submissions']) {
      const rows = await db.app.unsafe(`select id from ${table}`).catch(() => []);
      expect(rows, table).toHaveLength(0);
    }
  });
});

describe('SPEC-5-02-A12 consent evidence export', () => {
  /** pdfkit writes standard-font text as hex runs; joined and spaces removed they read in order. */
  function pdfText(bytes: Uint8Array): string {
    const raw = Buffer.from(bytes).toString('latin1');
    let out = '';
    for (const m of raw.matchAll(/<([0-9a-fA-F]+)>/g))
      out += Buffer.from(m[1]!, 'hex').toString('latin1');
    return out.replace(/\s+/g, '');
  }

  it('SPEC-5-02-A12 the evidence PDF shows the exact text, time, IP, page URL and form version, and is audited', async () => {
    const phone = nextPhone();
    await submit({
      values: { name: 'Eve', phone },
      consent: { sms_a: true },
      ip: '2001:db8::42'
    });
    await processAll();
    const [consent] =
      await db.admin`select c.id from consents c join contacts k on k.id = c.contact_id
      where k.primary_phone_e164 = ${e164(phone)}`;
    expect(consent).toBeDefined();

    const evidence = await withTenant(ownerA, (tx) => loadConsentEvidence(tx, consent!.id), {
      db: appDb
    });
    expect(evidence).toMatchObject({
      capturedText: SMS_TEXT,
      ip: '2001:db8::42',
      pageUrl: PAGE,
      formId,
      formVersion: 1,
      capturedAtUtc: NOW.toISOString(),
      timezone: 'America/Los_Angeles'
    });
    expect(evidence.wordingSha256).toMatch(/^[0-9a-f]{64}$/);

    const pdf = await exportConsentEvidence(ownerA, consent!.id, { db: appDb });
    const raw = Buffer.from(pdf).toString('latin1');
    expect(raw.startsWith('%PDF')).toBe(true);
    expect(raw.match(/\/Type \/Page\b/g)).toHaveLength(1);
    const text = pdfText(pdf);
    for (const want of [SMS_TEXT, NOW.toISOString(), '2001:db8::42', PAGE, evidence.wordingSha256])
      expect(text).toContain(want.replace(/\s+/g, ''));

    const audits =
      await db.admin`select actor_user_id from audit_log where action = 'consent.evidence_export' and entity_id = ${consent!.id}`;
    expect(audits).toHaveLength(2);
    expect(audits[0]!.actor_user_id).toBe(IDS.ownerA);

    await expect(exportConsentEvidence(ownerB, consent!.id, { db: appDb })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
  });
});

describe('SPEC-5-01-A10 embed origins', () => {
  const csp = (res: Response) => res.headers.get('content-security-policy') ?? '';

  it('SPEC-5-01-A10 the form page frame-ancestors equals the declared origins, and an empty list is none', async () => {
    const page = (tenantSlug: string, formSlug: string) =>
      hostedForm(new Request(`http://localhost:3000/f/${tenantSlug}/${formSlug}`), {
        params: Promise.resolve({ tenantSlug, formSlug })
      });
    const a = await page('tenant-a', 'kitchen-quote');
    expect(a.status).toBe(200);
    expect(csp(a)).toContain(
      'frame-ancestors https://acme-remodel.test https://www.acme-remodel.test'
    );
    const b = await page('tenant-b', 'bath-quote');
    expect(b.status).toBe(200);
    expect(csp(b)).toContain("frame-ancestors 'none'");

    for (const bad of [
      'http://acme-remodel.test',
      'https://acme-remodel.test/path',
      'https://*.acme-remodel.test',
      "https://acme.test 'unsafe-inline'"
    ])
      await expect(
        saveFormDraft(
          ownerA,
          {
            formId,
            name: 'Kitchen quote',
            definition: def('sms_a'),
            allowedEmbedOrigins: [bad]
          },
          { db: appDb }
        )
      ).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
        fieldErrors: { allowedEmbedOrigins: ['invalid_origin'] }
      });
  });
});
