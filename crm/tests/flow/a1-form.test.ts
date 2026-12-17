import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import {
  handleLeadIntake,
  issueLeadWebhookSecret,
  registerLeadProcessor,
  signLeadBody
} from '@/server/leads';
import { clearWebhookProcessors, processWebhookEvent } from '@/server/webhooks';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-5-03-A1 (flow A1, form front door): a hosted form submission and a signed intake webhook with
// the same answers produce the same rows and the same lead.created event. Only form-only columns differ.

const NOW = new Date('2026-12-16T18:00:00Z');
const SMS_TEXT =
  'I agree that Tenant A may text me about my project. Message frequency varies. Message and data rates may apply. Reply STOP to cancel and HELP for help. See our Privacy Policy and Terms. Consent is not a condition of purchase.';

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let workerDb: ReturnType<typeof createDb>;
let secret: string;
let formId: string;
const ownerA = {
  tenantId: IDS.tenantA,
  userId: IDS.ownerA,
  role: 'owner' as const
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
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'forms', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  secret = await issueLeadWebhookSecret(IDS.tenantA, { db: workerDb });
  clearWebhookProcessors();
  registerLeadProcessor();
  await createConsentWording(
    ownerA,
    {
      key: 'sms_marketing',
      channel: 'sms',
      text: SMS_TEXT,
      businessName: 'Tenant A'
    },
    { db: appDb }
  );
  const saved = await saveFormDraft(
    ownerA,
    {
      slug: 'roof-quote',
      name: 'Roof quote',
      definition: {
        fields: [
          {
            key: 'first',
            type: 'text',
            label: 'First name',
            required: true,
            mapsTo: 'firstName'
          },
          { key: 'last', type: 'text', label: 'Last name', mapsTo: 'lastName' },
          {
            key: 'phone',
            type: 'phone',
            label: 'Phone',
            required: true,
            mapsTo: 'phone'
          },
          {
            key: 'service',
            type: 'text',
            label: 'Service',
            mapsTo: 'serviceType'
          }
        ],
        logic: [],
        consent: { blocks: [{ wordingKey: 'sms_marketing', channel: 'sms' }] },
        antispam: { minFillSeconds: 3, challenge: 'off' }
      }
    },
    { db: appDb }
  );
  formId = saved.formId;
  await publishForm(ownerA, { formId, expectedVersion: 1 }, { db: appDb });
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

async function processPending() {
  const rows =
    await db.admin`select id from webhook_events where processed_at is null and source = 'lead_webhook'`;
  for (const r of rows) await processWebhookEvent(r.id, { db: workerDb });
}

/** The rows one lead made, with ids, times, phone and the source label taken out. */
async function snapshot(phoneE164: string) {
  const [contact] = await db.admin`select * from contacts where primary_phone_e164 = ${phoneE164}`;
  const deals = await db.admin`select d.* from deals d join deal_contacts dc on dc.deal_id = d.id
    where dc.contact_id = ${contact!.id}`;
  const activities =
    await db.admin`select type, summary, meta from activities where contact_id = ${contact!.id}`;
  const events = await db.admin`select data from pgboss.job where name = 'event.dispatch'
    and data->>'name' = 'lead.created' and data->'payload'->>'contactId' = ${contact!.id}`;
  const [hook] = await db.admin`select source, tenant_id, processed_at, attempts, last_error
    from webhook_events where id = ${events[0]?.data.payload.webhookEventId ?? null}`;
  return {
    contact: {
      tenant_id: contact!.tenant_id,
      first_name: contact!.first_name,
      last_name: contact!.last_name,
      status: contact!.status,
      timezone: contact!.timezone,
      phones: contact!.phones.length,
      emails: contact!.emails.length
    },
    deals: deals.map((d) => ({
      tenant_id: d.tenant_id,
      pipeline_id: d.pipeline_id,
      stage_id: d.stage_id,
      title: d.title
    })),
    activities: activities.map((a) => ({
      type: a.type,
      keys: Object.keys(a.meta).sort()
    })),
    events: events.map((e) => ({
      name: e.data.name,
      tenantId: e.data.tenantId,
      payloadKeys: Object.keys(e.data.payload).sort()
    })),
    webhook: {
      source: hook!.source,
      tenant_id: hook!.tenant_id,
      processed: !!hook!.processed_at,
      attempts: hook!.attempts,
      last_error: hook!.last_error
    }
  };
}

describe('SPEC-5-03-A1 flow A1 form front door', () => {
  it('SPEC-5-03-A1 a form submission yields the same rows and lead.created as a signed intake webhook', async () => {
    const answers = {
      firstName: 'Rae',
      lastName: 'Ortiz',
      serviceType: 'Roof repair'
    };

    // Signed webhook path.
    const body = JSON.stringify({
      externalId: 'flow-a1-signed',
      source: 'website_form',
      ...answers,
      phone: '(555) 030-0001'
    });
    const ts = Math.floor(Date.now() / 1000);
    const res = await handleLeadIntake(
      new Request('http://localhost:3000/api/hooks/leads/x', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.9',
          'x-kynetic-timestamp': String(ts),
          'x-kynetic-signature': signLeadBody(secret, ts, body)
        },
        body
      }),
      IDS.tenantA,
      { db: appDb, workerDb }
    );
    expect(res.status).toBe(200);

    // Hosted form path, same answers.
    const r = await submitForm(
      {
        formId,
        values: {
          first: answers.firstName,
          last: answers.lastName,
          service: answers.serviceType,
          phone: '(555) 030-0002'
        },
        renderToken: issueRenderToken(formId, new Date(NOW.getTime() - 60_000)),
        ip: '203.0.113.10',
        pageUrl: 'https://example-remodeler.test/roof'
      },
      { db: appDb, now: NOW }
    );
    expect(r.status).toBe('accepted');
    await processPending();

    const signed = await snapshot('+15550300001');
    const form = await snapshot('+15550300002');
    expect(form.contact).toEqual(signed.contact);
    expect(form.deals).toEqual(signed.deals);
    expect(form.events).toEqual(signed.events);
    expect(form.webhook).toEqual(signed.webhook);
    // The form activity carries the same keys plus the form-only submission id.
    expect(form.activities.map((a) => a.type)).toEqual(signed.activities.map((a) => a.type));
    expect(form.activities[0]!.keys.filter((k) => k !== 'submissionId')).toEqual(
      signed.activities[0]!.keys
    );
    // Form-only columns: the submission row links what was made.
    const [sub] =
      await db.admin`select status, contact_id, deal_id, webhook_event_id from form_submissions where form_id = ${formId}`;
    expect(sub!.status).toBe('processed');
    expect(sub!.contact_id).not.toBeNull();
    expect(sub!.deal_id).not.toBeNull();
    expect(sub!.webhook_event_id).not.toBeNull();
  }, 30_000);
});
