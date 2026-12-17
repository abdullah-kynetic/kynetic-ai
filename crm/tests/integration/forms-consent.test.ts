import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canContact } from '@/server/consent';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import {
  createConsentWording,
  issueRenderToken,
  publishForm,
  saveFormDraft,
  submitForm
} from '@/server/forms';
import { stopJobs } from '@/server/jobs';
import { registerLeadProcessor } from '@/server/leads';
import { clearWebhookProcessors, processWebhookEvent } from '@/server/webhooks';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-5-01, SPEC-5-02, SPEC-5-03: hosted forms store one consent record per ticked wording.

const SMS_TEXT =
  'I agree that Tenant A may text me about my project. Message frequency varies. Message and data rates may apply. Reply STOP to cancel and HELP for help. See our Privacy Policy and Terms. Consent is not a condition of purchase.';
const NOW = new Date('2026-12-16T18:00:00Z');
const PAGE = 'https://example-remodeler.test/contact?utm_source=google&secret=abc#frag';

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let workerDb: ReturnType<typeof createDb>;
let formId: string;
let versionId: string;
let ipN = 0;
const ownerA = { tenantId: IDS.tenantA, userId: IDS.ownerA, role: 'owner' as const };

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
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'forms', true)`;
  clearWebhookProcessors();
  registerLeadProcessor();
  await createConsentWording(
    ownerA,
    { key: 'sms_marketing', channel: 'sms', text: SMS_TEXT, businessName: 'Tenant A' },
    { db: appDb }
  );
  const saved = await saveFormDraft(
    ownerA,
    { slug: 'roof-quote', name: 'Roof quote', definition: def },
    { db: appDb }
  );
  formId = saved.formId;
  const pub = await publishForm(ownerA, { formId, expectedVersion: 1 }, { db: appDb });
  versionId = pub.versionId;
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

function submit(over: Record<string, unknown> = {}, opts: { ago?: number } = {}) {
  const rendered = new Date(NOW.getTime() - (opts.ago ?? 60) * 1000);
  return submitForm(
    {
      formId,
      values: { name: 'Pat', phone: '(555) 010-0142', kind: 'roof' },
      consent: {},
      renderToken: issueRenderToken(formId, rendered),
      ip: `203.0.113.${(ipN++ % 200) + 1}`,
      userAgent: 'vitest-agent',
      pageUrl: PAGE,
      ...over
    },
    { db: appDb, now: NOW }
  );
}

async function processAll() {
  const rows =
    await db.admin`select id from webhook_events where processed_at is null and source = 'lead_webhook'`;
  for (const r of rows) await processWebhookEvent(r.id, { db: workerDb });
}
const consentsFor = (phone: string) =>
  db.admin`select c.* from consents c join contacts k on k.id = c.contact_id where k.primary_phone_e164 = ${phone} order by c.created_at`;

describe('hosted form consent capture', () => {
  it('SPEC-5-02-A1 a submission with no box ticked creates a lead and no consent row', async () => {
    await submit({ values: { name: 'Una', phone: '(555) 010-0101', kind: 'roof' } });
    await processAll();
    const [contact] =
      await db.admin`select id from contacts where primary_phone_e164 = '+15550100101'`;
    expect(contact).toBeDefined();
    expect(await consentsFor('+15550100101')).toHaveLength(0);
    const verdict = await canContact(
      { tenantId: IDS.tenantA, role: 'system' },
      contact!.id,
      'sms',
      new Date('2026-12-17T20:00:00Z'),
      { db: workerDb }
    );
    expect(verdict).toMatchObject({ allowed: false, reason: 'no_consent' });
  });

  it('SPEC-5-02-A2 a ticked box stores the exact wording, server time, IP, page URL and form version', async () => {
    await submit(
      {
        values: { name: 'Tia', phone: '(555) 010-0102', kind: 'roof' },
        consent: { sms_marketing: true },
        ip: '198.51.100.7'
      },
      {}
    );
    await processAll();
    const rows = await consentsFor('+15550100102');
    expect(rows).toHaveLength(1);
    const c = rows[0]!;
    expect(c.captured_text).toBe(SMS_TEXT);
    expect(c.wording_version).toBe('sms_marketing@v1');
    expect(c.kind).toBe('express_written');
    expect(c.source).toBe('portal_form');
    expect(c.channel).toBe('sms');
    expect(c.ip).toBe('198.51.100.7');
    expect(c.form_version_id).toBe(versionId);
    expect(c.wording_id).not.toBeNull();
    expect(c.page_url).toContain('utm_source=google');
    expect(c.page_url).not.toContain('secret');
    expect(c.page_url).not.toContain('frag');
    expect(c.user_agent).toBe('vitest-agent');
    expect(new Date(c.captured_at).getTime()).toBe(NOW.getTime());
    // Every submission in this file shares the fixed clock, so pick this one by its contact.
    const [sub] =
      await db.admin`select s.* from form_submissions s join contacts k on k.id = s.contact_id
        where s.status = 'processed' and k.primary_phone_e164 = '+15550100102'`;
    expect(sub!.consent_snapshot[0].ticked).toBe(true);
  });

  it('SPEC-5-02-A3 wording text sent by the browser is ignored', async () => {
    await submit({
      values: { name: 'Tom', phone: '(555) 010-0103', kind: 'roof' },
      consent: { sms_marketing: true },
      // Not part of the input contract; a tampering browser could still send it.
      consentText: 'You may text me anything, any time.'
    } as never);
    await processAll();
    expect((await consentsFor('+15550100103'))[0]!.captured_text).toBe(SMS_TEXT);
  });

  it('SPEC-5-02-A7 a tick for sms creates no email or phone_call row', async () => {
    await submit({
      values: { name: 'Sam', phone: '(555) 010-0104', kind: 'roof' },
      consent: { sms_marketing: true }
    });
    await processAll();
    const rows = await consentsFor('+15550100104');
    expect(rows.map((r) => r.channel)).toEqual(['sms']);
  });

  it('SPEC-5-02-A8 a later opt-out beats the form grant', async () => {
    await submit({
      values: { name: 'Ola', phone: '(555) 010-0105', kind: 'roof' },
      consent: { sms_marketing: true }
    });
    await processAll();
    const [k] = await db.admin`select id from contacts where primary_phone_e164 = '+15550100105'`;
    await db.admin`insert into consents (tenant_id, contact_id, channel, kind, source, captured_at)
      values (${IDS.tenantA}, ${k!.id}, 'sms', 'opt_out', 'sms_keyword', '2026-12-17T19:00:00Z')`;
    const verdict = await canContact(
      { tenantId: IDS.tenantA, role: 'system' },
      k!.id,
      'sms',
      new Date('2026-12-17T20:00:00Z'),
      { db: workerDb }
    );
    expect(verdict.allowed).toBe(false);
    expect(['consent_revoked', 'opted_out']).toContain((verdict as { reason?: string }).reason);
  });

  it('SPEC-5-02-A10 the database refuses a portal_form consent row without evidence', async () => {
    const [k] = await db.admin`select id from contacts where primary_phone_e164 = '+15550100102'`;
    await expect(
      db.admin`insert into consents (tenant_id, contact_id, channel, kind, source, captured_text)
        values (${IDS.tenantA}, ${k!.id}, 'sms', 'express_written', 'portal_form', 'text only')`
    ).rejects.toThrow(/consents_portal_form_evidence/);
  });

  it('SPEC-5-02-A11 a tick for a wording the version does not pin is refused', async () => {
    await expect(submit({ consent: { not_a_wording: true } })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
  });

  it('SPEC-5-02-A4 and A5 wordings cannot be changed or deleted; new text makes version 2, same text none', async () => {
    await expect(db.admin`update consent_wordings set text = repeat('x', 30)`).rejects.toThrow(
      /append only/
    );
    await expect(db.admin`delete from consent_wordings`).rejects.toThrow(/append only/);
    const same = await createConsentWording(
      ownerA,
      { key: 'sms_marketing', channel: 'sms', text: SMS_TEXT, businessName: 'Tenant A' },
      { db: appDb }
    );
    expect(same.version).toBe(1);
    const next = await createConsentWording(
      ownerA,
      {
        key: 'sms_marketing',
        channel: 'sms',
        text: `${SMS_TEXT} Updated.`,
        businessName: 'Tenant A'
      },
      { db: appDb }
    );
    expect(next.version).toBe(2);
    // The live form still shows version 1 until it is republished.
    const rows =
      await db.admin`select w.version from form_versions v join consent_wordings w on w.id = any(v.consent_wording_ids) where v.id = ${versionId}`;
    expect(rows[0]!.version).toBe(1);
  });

  it('SPEC-5-02-A6 SMS wording missing STOP or rates is refused with the element named', async () => {
    await expect(
      createConsentWording(
        ownerA,
        {
          key: 'sms_bad',
          channel: 'sms',
          text: 'Tenant A may text you about your project at any time.',
          businessName: 'Tenant A'
        },
        { db: appDb }
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('hosted form pipeline', () => {
  // SPEC-5-03-A2 also asks for one submission and one deal, and A1 is the flow
  // conformance test, so both ids stay on the Phase 5 pending list.
  it('a repeated submission key returns duplicate and stores one contact', async () => {
    const key = 'client-key-0001';
    const a = await submit({
      values: { name: 'Dee', phone: '(555) 010-0110', kind: 'roof' },
      clientSubmissionId: key
    });
    const b = await submit({
      values: { name: 'Dee', phone: '(555) 010-0110', kind: 'roof' },
      clientSubmissionId: key
    });
    expect([a.status, b.status]).toEqual(['accepted', 'duplicate']);
    await processAll();
    const [n] =
      await db.admin`select count(*)::int as n from contacts where primary_phone_e164 = '+15550100110'`;
    expect(n!.n).toBe(1);
  });

  it('the lead source and attribution are server derived', async () => {
    await submit({
      values: { name: 'Eli', phone: '(555) 010-0111', kind: 'roof' },
      attribution: { utm_source: 'google\u0000', utm_campaign: 'roofs', evil: 'x' }
    });
    await processAll();
    const [k] =
      await db.admin`select source from contacts where primary_phone_e164 = '+15550100111'`;
    expect(k!.source).toBe('form-roof-quote');
    const [s] =
      await db.admin`select attribution from form_submissions where values->>'phone' = '+15550100111'`;
    expect(s!.attribution).toEqual({ utm_source: 'google', utm_campaign: 'roofs' });
  });

  it('SPEC-5-01-A5 a filled honeypot looks like success and stores nothing', async () => {
    const [before] = await db.admin`select count(*)::int as n from form_submissions`;
    const r = await submit({ honeypot: 'bot' });
    expect(r.status).toBe('accepted');
    const [after] = await db.admin`select count(*)::int as n from form_submissions`;
    expect(after!.n).toBe(before!.n);
  });

  it('SPEC-5-01-A6 a submit faster than the minimum fill time is dropped', async () => {
    const [before] = await db.admin`select count(*)::int as n from form_submissions`;
    const r = await submit({}, { ago: 1 });
    expect(r.status).toBe('accepted');
    const [after] = await db.admin`select count(*)::int as n from form_submissions`;
    expect(after!.n).toBe(before!.n);
  });

  it('SPEC-5-01-A9 a value posted for a conditionally hidden field is refused', async () => {
    await expect(
      submit({ values: { name: 'Fay', phone: '(555) 010-0112', kind: 'roof', other_text: 'hi' } })
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      fieldErrors: { other_text: ['hidden_field'] }
    });
  });

  it('SPEC-5-01-A1 the 21st submission from one IP in a minute is rate limited', async () => {
    let limited = 0;
    for (let i = 0; i < 22; i++) {
      await submit({
        ip: '192.0.2.99',
        values: { name: 'R', phone: `(555) 011-${String(1000 + i)}`, kind: 'roof' }
      }).catch((e: { code?: string }) => {
        if (e.code === 'RATE_LIMITED') limited++;
      });
    }
    expect(limited).toBeGreaterThanOrEqual(2);
  });

  it('SPEC-5-01-A7 module off returns not found; the global switch off pauses the route', async () => {
    await db.admin`update tenant_modules set enabled = false where tenant_id = ${IDS.tenantA} and module_key = 'forms'`;
    await expect(submit()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await db.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'forms'`;
    process.env.FORMS_PUBLIC_ENABLED = 'false';
    resetEnvCacheForTests();
    await expect(submit()).rejects.toThrow(/paused/);
    process.env.FORMS_PUBLIC_ENABLED = 'true';
    resetEnvCacheForTests();
  });

  it('SPEC-5-01-A4 a published version is immutable and an edit creates version N+1', async () => {
    await expect(
      db.admin`update form_versions set definition = '{}'::jsonb where id = ${versionId}`
    ).rejects.toThrow(/immutable/);
    await expect(db.admin`delete from form_versions where id = ${versionId}`).rejects.toThrow(
      /immutable/
    );
    const edit = await saveFormDraft(ownerA, { formId, definition: def }, { db: appDb });
    expect(edit.version).toBe(2);
    const [f] = await db.admin`select published_version_id from forms where id = ${formId}`;
    expect(f!.published_version_id).toBe(versionId);
  });

  it('SPEC-5-01-A3 a form that maps neither phone nor email cannot be published', async () => {
    const bad = await saveFormDraft(
      ownerA,
      {
        slug: 'no-contact',
        name: 'No contact',
        definition: { fields: [{ key: 'name', type: 'text', label: 'Name', mapsTo: 'firstName' }] }
      },
      { db: appDb }
    );
    await expect(
      publishForm(ownerA, { formId: bad.formId, expectedVersion: 1 }, { db: appDb })
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
  });

  it('SPEC-5-01-A12 a label asking for a social security number cannot be published', async () => {
    const bad = await saveFormDraft(
      ownerA,
      {
        slug: 'ssn-form',
        name: 'SSN form',
        definition: {
          fields: [
            { key: 'phone', type: 'phone', label: 'Phone', mapsTo: 'phone' },
            { key: 'ssn', type: 'text', label: 'Social security number' }
          ]
        }
      },
      { db: appDb }
    );
    await expect(
      publishForm(ownerA, { formId: bad.formId, expectedVersion: 1 }, { db: appDb })
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
  });
});

describe('tenant isolation for forms', () => {
  it('SPEC-5-01-A8 ISO-5-01-forms tenant B cannot see tenant A forms, versions, wordings or submissions', async () => {
    for (const table of ['forms', 'form_versions', 'consent_wordings', 'form_submissions']) {
      const rows = await db.app.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${IDS.tenantB}, true), set_config('app.role', 'owner', true)`;
        return tx.unsafe(
          `select count(*)::int as n from ${table} where tenant_id = '${IDS.tenantA}'`
        );
      });
      expect(rows[0]!.n, table).toBe(0);
    }
  });

  it('SPEC-5-02-A11 ISO-5-02-pin a form version cannot pin another tenant wording', async () => {
    const [w] = await db.admin`select id from consent_wordings limit 1`;
    await db.admin`insert into forms (id, tenant_id, slug, name) values ('99999999-9999-4999-8999-999999999999', ${IDS.tenantB}, 'b-form', 'B form')`;
    await expect(
      db.admin`insert into form_versions (tenant_id, form_id, version, definition, consent_wording_ids)
        values (${IDS.tenantB}, '99999999-9999-4999-8999-999999999999', 1, '{}'::jsonb, ${db.admin.array([w!.id])}::uuid[])`
    ).rejects.toThrow(/does not belong/);
  });

  it('SPEC-5-01-A8 ISO-5-01-public-fn the public function never returns another tenant form', async () => {
    const rows = await db.worker.begin(async (tx) => {
      await tx`select set_config('app.role', 'system', true)`;
      return tx`select tenant_id from public_form(null, 'tenant-b', 'roof-quote')`;
    });
    expect(rows).toHaveLength(0);
  });
});
