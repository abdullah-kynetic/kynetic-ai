import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { isOriginAllowed } from '@/server/security/origin';
import { AFTER_JOB_SURVEY, issueSurveyInvitation, saveSurveyTemplate } from '@/server/surveys';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants, type SeededTenant } from '../helpers/fixtures';
import { GET as getSurvey, POST as postSurvey } from '../../src/app/(public)/s/[token]/route';
import { POST as postRespond } from '../../src/app/api/public/surveys/[token]/respond/route';

// SPEC-5-04-A4/A10 and SPEC-5-07-A7 at the route level: neutral pages, headers, native and JSON posts.

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let a: SeededTenant;
let templateId: string;
const params = (token: string) => ({ params: Promise.resolve({ token }) });
const page = (token: string) => getSurvey(new Request(`http://x.test/s/${token}`), params(token));
const url = async (jobRef: string) =>
  (
    await issueSurveyInvitation(
      ctx.ownerA(),
      { templateId, contactId: a.contactId, jobRef },
      { db: appDb }
    )
  ).url!.split('/s/')[1]!;

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  ({ a } = await seedTwoTenants(db.admin));
  appDb = createDb(db.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: db.urls.app,
    DATABASE_URL_WORKER: db.urls.worker,
    DATABASE_URL_AUTH: db.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    SURVEYS_PUBLIC_ENABLED: 'true'
  });
  resetEnvCacheForTests();
  await db.admin`insert into module_catalog (module_key, label, always_on) values ('surveys','Surveys',false) on conflict do nothing`;
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'surveys', true)`;
  templateId = (
    await saveSurveyTemplate(
      ctx.ownerA(),
      { name: 'After job', questions: AFTER_JOB_SURVEY, reviewUrl: 'https://g.page/r/x/review' },
      { db: appDb }
    )
  ).templateId;
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

describe('survey routes', () => {
  it('SPEC-5-04-A10 the page sends no-referrer and loads nothing from another origin', async () => {
    const token = await url('h1');
    const res = await page(token);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('content-security-policy')).not.toMatch(/https?:\/\//);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(html).not.toMatch(/(src|href)="https?:\/\//);
    // The token appears once, in the same-origin form action, and nowhere else.
    expect(html.split(token)).toHaveLength(2);
    expect(html).toContain(`action="/s/${token}"`);
  });

  it('SPEC-5-04-A4 unknown, used and expired links return the same neutral page', async () => {
    const used = await url('h2');
    await postSurvey(
      new Request(`http://x.test/s/${used}`, {
        method: 'POST',
        body: new URLSearchParams({ experience: '4' })
      }),
      params(used)
    );
    const expired = await url('h3');
    await db.admin`update survey_invitations set expires_at = now() - interval '1 day'`;
    const bodies = [];
    for (const t of ['z'.repeat(43), used, expired, 'bad']) {
      const res = await page(t);
      expect(res.status).toBe(404);
      bodies.push(await res.text());
    }
    expect(new Set(bodies).size).toBe(1);
  });

  it('a native post records the answers, shows the review link to a 1-star respondent, and a repeat is the same page', async () => {
    const token = await url('h4');
    const post = () =>
      postSurvey(
        new Request(`http://x.test/s/${token}`, {
          method: 'POST',
          body: new URLSearchParams({ experience: '1', notes: 'Late' }),
          headers: { 'x-forwarded-for': '203.0.113.7' }
        }),
        params(token)
      );
    const one = await post();
    const html = await one.text();
    expect(one.status).toBe(200);
    expect(html).toContain('Leave a Google review');
    expect(html).toContain('https://g.page/r/x/review');
    const two = await post();
    expect(await two.text()).toBe(html);
    expect(
      await db.admin`select 1 from survey_responses sr join survey_invitations i on i.id = sr.invitation_id where i.job_ref = 'h4'`
    ).toHaveLength(1);
  });

  it('asks for required answers again without storing anything', async () => {
    const token = await url('h5');
    const res = await postSurvey(
      new Request(`http://x.test/s/${token}`, {
        method: 'POST',
        body: new URLSearchParams({ notes: 'only notes' })
      }),
      params(token)
    );
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('Please answer this question.');
    expect(
      await db.admin`select 1 from survey_responses sr join survey_invitations i on i.id = sr.invitation_id where i.job_ref = 'h5'`
    ).toHaveLength(0);
  });

  it('the JSON route returns the thank-you, the same one again, and 404 for a bad link', async () => {
    const token = await url('h6');
    const call = (t: string, body: unknown) =>
      postRespond(
        new Request(`http://x.test/api/public/surveys/${t}/respond`, {
          method: 'POST',
          body: JSON.stringify(body)
        }),
        params(t)
      );
    const first = await call(token, { answers: [{ key: 'experience', value: '5' }] });
    expect(first.status).toBe(200);
    expect((await first.json()).data.thankYou).toBeTruthy();
    expect((await call(token, { answers: [{ key: 'experience', value: '2' }] })).status).toBe(200);
    expect((await call('q'.repeat(43), { answers: [] })).status).toBe(404);
    expect((await call(await url('h7'), { answers: [] })).status).toBe(400);
  });

  it('SPEC-5-04-A7 the flag off gives 503 and writes nothing', async () => {
    const token = await url('h8');
    process.env.SURVEYS_PUBLIC_ENABLED = 'false';
    resetEnvCacheForTests();
    expect((await page(token)).status).toBe(503);
    expect(
      (
        await postSurvey(
          new Request(`http://x.test/s/${token}`, {
            method: 'POST',
            body: new URLSearchParams({ experience: '5' })
          }),
          params(token)
        )
      ).status
    ).toBe(503);
    process.env.SURVEYS_PUBLIC_ENABLED = 'true';
    resetEnvCacheForTests();
    expect(
      await db.admin`select 1 from survey_responses sr join survey_invitations i on i.id = sr.invitation_id where i.job_ref = 'h8'`
    ).toHaveLength(0);
  });
});

describe('origin rule for token links', () => {
  const base = { method: 'POST', appOrigin: 'https://portal.example.test' };
  it('accepts the opaque origin a no-referrer page posts from, only on token-link paths', () => {
    expect(isOriginAllowed({ ...base, pathname: '/s/abc', origin: 'null' })).toBe(true);
    expect(
      isOriginAllowed({ ...base, pathname: '/api/public/surveys/abc/respond', origin: 'null' })
    ).toBe(true);
    expect(
      isOriginAllowed({ ...base, pathname: '/api/public/forms/x/submit', origin: 'null' })
    ).toBe(false);
    expect(isOriginAllowed({ ...base, pathname: '/dashboard', origin: 'null' })).toBe(false);
    expect(isOriginAllowed({ ...base, pathname: '/s/abc', origin: 'https://evil.test' })).toBe(
      false
    );
    expect(isOriginAllowed({ ...base, pathname: '/s/abc', origin: null })).toBe(false);
  });
});
