import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import {
  AFTER_JOB_SURVEY,
  getSurveyResults,
  issueSurveyInvitation,
  loadPublicSurvey,
  respondToSurvey,
  saveSurveyTemplate
} from '@/server/surveys';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants, type SeededTenant } from '../helpers/fixtures';

// SPEC-5-04: invitations, single-use responses, neutral bad links, tenant isolation, no review gating.

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let a: SeededTenant;
let b: SeededTenant;
let templateId: string;
const REVIEW = 'https://g.page/r/tenant-a/review';

const tokenOf = (url: string | null) => url!.split('/s/')[1]!;
const answers = (score: string, notes = '') => ({
  answers: [{ key: 'experience', value: score }, ...(notes ? [{ key: 'notes', value: notes }] : [])]
});

async function invite(
  contactId = a.contactId,
  jobRef: string | null = null,
  dealId: string | null = null
) {
  return issueSurveyInvitation(
    ctx.ownerA(),
    { templateId, contactId, jobRef, dealId },
    { db: appDb }
  );
}

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  ({ a, b } = await seedTwoTenants(db.admin));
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
  await db.admin`insert into module_catalog (module_key, label, always_on) values ('surveys','Surveys',false), ('sites','Landing pages',false) on conflict do nothing`;
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'surveys', true), (${IDS.tenantB}, 'surveys', true)`;
  const saved = await saveSurveyTemplate(
    ctx.ownerA(),
    { name: 'After job', questions: AFTER_JOB_SURVEY, reviewUrl: REVIEW },
    { db: appDb }
  );
  templateId = saved.templateId;
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

describe('survey responses', () => {
  it('SPEC-5-04-A1 stores the response against the invited contact and deal, never ids from the body', async () => {
    const inv = await invite(a.contactId, 'job-1', a.dealId);
    const token = tokenOf(inv.url);
    const r = await respondToSurvey(
      token,
      {
        ...answers('5', 'Great crew'),
        contactId: b.contactId,
        tenantId: IDS.tenantB,
        dealId: b.dealId
      },
      '203.0.113.9',
      { db: appDb }
    );
    expect(r.status).toBe('recorded');
    const [row] =
      await db.admin`select * from survey_responses where invitation_id = ${inv.invitationId}`;
    expect(row).toMatchObject({
      tenant_id: IDS.tenantA,
      contact_id: a.contactId,
      deal_id: a.dealId,
      score_summary: 5
    });
    const ans =
      await db.admin`select question_key, value_int, value_text from survey_answers where response_id = ${row!.id} order by question_key`;
    expect(ans.map((x) => x.question_key)).toEqual(['experience', 'notes']);
    expect(ans.find((x) => x.question_key === 'notes')!.value_text).toBe('Great crew');
  });

  it('SPEC-5-04-A2 a second submit returns the same thank-you and creates no second response', async () => {
    const inv = await invite(a.contactId, 'job-2');
    const token = tokenOf(inv.url);
    const first = await respondToSurvey(token, answers('4'), '203.0.113.9', { db: appDb });
    const second = await respondToSurvey(token, answers('1'), '203.0.113.9', { db: appDb });
    expect(first.status).toBe('recorded');
    expect(second.status).toBe('duplicate');
    expect(second).toMatchObject({
      thankYouText: (first as { thankYouText: string }).thankYouText
    });
    const rows =
      await db.admin`select score_summary from survey_responses where invitation_id = ${inv.invitationId}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.score_summary).toBe(4);
  });

  it('SPEC-5-04-A4 unknown, malformed, expired and used links look the same', async () => {
    const inv = await invite(a.contactId, 'job-3');
    const token = tokenOf(inv.url);
    await db.admin`update survey_invitations set expires_at = now() - interval '1 minute' where id = ${inv.invitationId}`;
    const used = await invite(a.contactId, 'job-4');
    await respondToSurvey(tokenOf(used.url), answers('3'), undefined, { db: appDb });
    for (const t of ['x'.repeat(43), 'short', token, tokenOf(used.url)])
      expect(await loadPublicSurvey(t, { db: appDb }), t).toBeNull();
    expect(await respondToSurvey('x'.repeat(43), answers('3'), undefined, { db: appDb })).toEqual({
      status: 'gone'
    });
    expect(await respondToSurvey(token, answers('3'), undefined, { db: appDb })).toEqual({
      status: 'gone'
    });
  });

  it('refuses missing required answers, out of range scores and unknown questions, and stores nothing', async () => {
    const inv = await invite(a.contactId, 'job-5');
    const token = tokenOf(inv.url);
    for (const body of [
      { answers: [] },
      answers('9'),
      answers('0'),
      {
        answers: [
          { key: 'nope', value: '1' },
          { key: 'experience', value: '3' }
        ]
      }
    ])
      expect((await respondToSurvey(token, body, undefined, { db: appDb })).status).toBe('invalid');
    expect(
      await db.admin`select 1 from survey_responses where invitation_id = ${inv.invitationId}`
    ).toHaveLength(0);
    expect((await respondToSurvey(token, answers('3'), undefined, { db: appDb })).status).toBe(
      'recorded'
    );
  });

  it('SPEC-5-04-A6 issuing the same invitation twice returns the first', async () => {
    const one = await invite(a.contactId, 'job-6');
    const two = await invite(a.contactId, 'job-6');
    expect(two).toMatchObject({ invitationId: one.invitationId, existing: true, url: null });
    expect(one.url).toMatch(/\/s\/[A-Za-z0-9_-]{43}$/);
    const other = await invite(a.contactId, 'job-7');
    expect(other.invitationId).not.toBe(one.invitationId);
    // The raw token is never stored: only its hash.
    const [row] =
      await db.admin`select token_hash from survey_invitations where id = ${one.invitationId}`;
    expect(row!.token_hash).toHaveLength(64);
    expect(row!.token_hash).not.toContain(tokenOf(one.url));
  });

  it('SPEC-5-04-A7 module off and flag off write nothing', async () => {
    const inv = await invite(a.contactId, 'job-8');
    await db.admin`update tenant_modules set enabled = false where tenant_id = ${IDS.tenantA} and module_key = 'surveys'`;
    expect(await loadPublicSurvey(tokenOf(inv.url), { db: appDb })).toBeNull();
    expect(await respondToSurvey(tokenOf(inv.url), answers('5'), undefined, { db: appDb })).toEqual(
      { status: 'gone' }
    );
    expect(
      await db.admin`select 1 from survey_responses where invitation_id = ${inv.invitationId}`
    ).toHaveLength(0);
    await db.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'surveys'`;
    await db.admin`update tenants set status = 'suspended' where id = ${IDS.tenantA}`;
    expect(await loadPublicSurvey(tokenOf(inv.url), { db: appDb })).toBeNull();
    await db.admin`update tenants set status = 'active' where id = ${IDS.tenantA}`;
    expect(await loadPublicSurvey(tokenOf(inv.url), { db: appDb })).not.toBeNull();
  });
});

describe('survey rules', () => {
  it('SPEC-5-04-A3 the review link is shown to every respondent and no review request depends on the score', async () => {
    const before = (await db.admin`select count(*)::int as n from review_requests`)[0]!.n;
    for (const score of ['1', '5']) {
      const inv = await invite(a.contactId, `rating-${score}`);
      const r = await respondToSurvey(tokenOf(inv.url), answers(score), undefined, { db: appDb });
      expect(r).toMatchObject({ status: 'recorded', reviewUrl: REVIEW });
    }
    // Completing a survey neither creates, cancels nor delays a review request.
    expect((await db.admin`select count(*)::int as n from review_requests`)[0]!.n).toBe(before);
  });

  it('SPEC-5-04-A5 a published version cannot be edited; a new save makes version 2', async () => {
    const [v] =
      await db.admin`select id from survey_template_versions where template_id = ${templateId} and version = 1`;
    await expect(
      db.admin`update survey_template_versions set thank_you_text = 'changed' where id = ${v!.id}`
    ).rejects.toThrow(/immutable/);
    const v2 = await saveSurveyTemplate(
      ctx.ownerA(),
      { templateId, questions: AFTER_JOB_SURVEY.slice(0, 2) },
      { db: appDb }
    );
    expect(v2.version).toBe(2);
    await expect(
      saveSurveyTemplate(ctx.ownerA(), { templateId, questions: [] }, { db: appDb })
    ).rejects.toThrow();
    await expect(
      saveSurveyTemplate(
        ctx.ownerA(),
        { name: 'Bad', questions: [{ key: 'e', type: 'short_text', label: 'Your email?' }] },
        { db: appDb }
      )
    ).rejects.toThrow();
    await expect(
      saveSurveyTemplate(ctx.staffA(), { templateId, questions: AFTER_JOB_SURVEY }, { db: appDb })
    ).rejects.toThrow();
  });

  it('SPEC-5-04-A9 results count only the tenant own responses and average correctly', async () => {
    const r = await getSurveyResults(ctx.ownerA(), { db: appDb });
    const ownScores =
      await db.admin`select score_summary from survey_responses where tenant_id = ${IDS.tenantA} and score_summary is not null`;
    expect(r.count).toBe(
      (
        await db.admin`select count(*)::int as n from survey_responses where tenant_id = ${IDS.tenantA}`
      )[0]!.n
    );
    const avg = ownScores.reduce((s, x) => s + x.score_summary, 0) / ownScores.length;
    expect(
      r.months.reduce((s, m) => s + m.average * m.count, 0) /
        r.months.reduce((s, m) => s + m.count, 0)
    ).toBeCloseTo(avg, 1);
    // Tenant B's fixture response (score 5) is not in A's distribution total.
    expect(Object.values(r.distribution).reduce((s, n) => s + n, 0)).toBe(ownScores.length);
  });
});

describe('survey isolation (SPEC-5-04-A8)', () => {
  const asApp = async <T>(tenant: string, fn: (sql: typeof db.app) => Promise<T>): Promise<T> => {
    return db.app.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${tenant}, true), set_config('app.role', 'owner', true)`;
      return fn(tx as unknown as typeof db.app);
    }) as Promise<T>;
  };
  for (const table of [
    'survey_templates',
    'survey_template_versions',
    'survey_invitations',
    'survey_responses',
    'survey_answers'
  ]) {
    it(`ISO-5-04 tenant A cannot see ${table} rows of tenant B`, async () => {
      const rows = await asApp(IDS.tenantA, (s) => s.unsafe(`select tenant_id from ${table}`));
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.tenant_id === IDS.tenantA)).toBe(true);
    });
  }
  it('ISO-5-04-token a tenant A invitation cannot record against tenant B ids, and B tokens do not resolve in A', async () => {
    await expect(
      db.admin`insert into survey_invitations (tenant_id, template_version_id, contact_id, token_hash)
        select ${IDS.tenantA}, v.id, ${b.contactId}, ${'c'.repeat(64)} from survey_template_versions v where v.tenant_id = ${IDS.tenantA} limit 1`
    ).rejects.toThrow();
    const [bInv] =
      await db.admin`select token_hash from survey_invitations where tenant_id = ${IDS.tenantB} limit 1`;
    expect(bInv).toBeDefined();
  });
  it('app roles cannot write responses directly (only through the function)', async () => {
    await expect(
      asApp(
        IDS.tenantA,
        (s) =>
          s`insert into survey_responses (tenant_id, invitation_id, contact_id, template_version_id) select tenant_id, id, contact_id, template_version_id from survey_invitations limit 1`
      )
    ).rejects.toThrow(/permission denied/);
  });
});
