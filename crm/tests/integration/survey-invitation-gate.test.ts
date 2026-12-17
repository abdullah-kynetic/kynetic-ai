import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { POST as postSend } from '@/app/api/service/messages/send/route';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { getSmsProvider } from '@/server/messaging';
import { issueServiceToken } from '@/server/service-auth';
import { AFTER_JOB_SURVEY, issueSurveyInvitation, saveSurveyTemplate } from '@/server/surveys';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-5-04 section 7: the survey module sends nothing. The text that carries the link is a Phase 4
// send, so it goes through the gated send endpoint and the outbound gate like every other automated
// message. A contact with no SMS consent gets no text, and the invitation stays unused.

let tdb: TestDatabase;
let db: Db;
let templateId: string;
const MIDDAY = new Date('2026-10-26T18:00:00Z'); // 11:00 PDT, tenant A

const post = (body: unknown, token: string) =>
  postSend(
    new Request('http://localhost/api/service/messages/send', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        'idempotency-key': `survey-${Date.now()}`
      },
      body: JSON.stringify(body)
    })
  );

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    PROVIDER_MODE: 'live',
    OUTBOUND_ENABLED: 'false'
  });
  resetEnvCacheForTests();
  await tdb.admin`insert into module_catalog (module_key, label, always_on) values ('surveys','Surveys',false) on conflict do nothing`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled)
    values (${IDS.tenantA}, 'surveys', true), (${IDS.tenantA}, 'quote_followup', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  // An approved sending number and automated texting switched on, so the only thing that can stop
  // the text is the contact's missing consent.
  await tdb.admin`update phone_numbers set a2p_status = 'approved' where tenant_id = ${IDS.tenantA}`;
  await tdb.admin`insert into tenant_autonomy_settings (tenant_id, ai_text_enabled) values (${IDS.tenantA}, true)
    on conflict (tenant_id) do update set ai_text_enabled = true`;
  db = createDb(tdb.app);
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  templateId = (
    await saveSurveyTemplate(
      ctx.ownerA(),
      { name: 'After job', questions: AFTER_JOB_SURVEY, reviewUrl: 'https://g.page/r/a/review' },
      { db }
    )
  ).templateId;
});
afterEach(() => {
  vi.useRealTimers();
  process.env.OUTBOUND_ENABLED = 'false';
  resetEnvCacheForTests();
});
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  delete process.env.OUTBOUND_ENABLED;
  await tdb?.drop();
});

describe('survey invitation delivery', () => {
  it('SPEC-5-04-A11 the text carrying the link to a contact without SMS consent is refused no_consent; the invitation exists and is not delivered', async () => {
    const [c] =
      await tdb.admin`insert into contacts (tenant_id, first_name, primary_phone_e164, timezone, lead_origin)
      values (${IDS.tenantA}, 'No consent', '+15555557001', 'America/Los_Angeles', 'inbound_inquiry') returning id`;
    const inv = await issueSurveyInvitation(ctx.ownerA(), { templateId, contactId: c.id }, { db });
    expect(inv.url).toContain('/s/');

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(MIDDAY);
    process.env.OUTBOUND_ENABLED = 'true';
    resetEnvCacheForTests();
    const { token } = await issueServiceToken(
      ctx.ownerA(),
      { label: 'n8n', scopes: ['messages:send'] },
      { db }
    );
    const spy = vi.spyOn(getSmsProvider(), 'send');
    const res = await post(
      {
        contactId: c.id,
        channel: 'sms',
        body: `Thanks for choosing us. How did we do? ${inv.url}`,
        module: 'quote_followup',
        purpose: 'survey_invitation',
        recipe: 'job_done'
      },
      token
    );
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({ decision: 'denied', reason: 'no_consent', status: 'blocked' });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();

    const [sent] = await tdb.admin`select count(*)::int as n from messages
      where contact_id = ${c.id} and direction = 'outbound' and status = 'sent'`;
    expect(sent.n).toBe(0);
    const [row] =
      await tdb.admin`select used_at, expires_at > now() as open from survey_invitations where id = ${inv.invitationId}`;
    expect(row).toMatchObject({ used_at: null, open: true });
  });
});
