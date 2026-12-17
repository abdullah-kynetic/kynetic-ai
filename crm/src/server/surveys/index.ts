import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { AppError } from '../errors';
import { emitEvent } from '../events';
import { getEnv } from '../env';
import { requireModule } from '../modules';
import { withSystem, withTenant, type TenantContextInput } from '../tenancy';
import { parseAnswers, surveyQuestionsSchema, type SurveyQuestion } from './definition';

export { AFTER_JOB_SURVEY, parseAnswers, surveyQuestionsSchema } from './definition';
export type { SurveyQuestion } from './definition';

// SPEC-5-04. Survey answers belong to the invited contact and job, never to ids the browser sends.
// The module sends nothing: a Phase 4 action puts the link in a message that passes the outbound gate.
// Review requests are never filtered by score; the thank-you page shows the review link to everyone.

export function surveysPublicEnabled(): boolean {
  return getEnv().SURVEYS_PUBLIC_ENABLED === true;
}

const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function requireWriter(ctx: TenantContextInput) {
  if (!['owner', 'admin'].includes(ctx.role)) throw new AppError('FORBIDDEN');
}

function validationError(e: { issues: { path: PropertyKey[]; message: string }[] }): never {
  const fieldErrors: Record<string, string[]> = {};
  for (const i of e.issues) (fieldErrors[i.path.join('.') || 'questions'] ??= []).push(i.message);
  throw new AppError('VALIDATION_FAILED', { fieldErrors });
}

type Rows<T> = T[];
const rowsOf = <T>(r: unknown) => r as unknown as Rows<T>;

/** Creates a template with its first published version. Editing later means publishing version N+1. */
export async function saveSurveyTemplate(
  ctx: TenantContextInput,
  input: {
    templateId?: string;
    name?: string;
    questions: unknown;
    thankYouText?: string;
    reviewUrl?: string | null;
  },
  opts: { db?: Db } = {}
): Promise<{ templateId: string; versionId: string; version: number }> {
  requireWriter(ctx);
  await requireModule(ctx, 'surveys', opts);
  const parsed = surveyQuestionsSchema.safeParse(input.questions);
  if (!parsed.success) validationError(parsed.error);
  if (input.reviewUrl && !input.reviewUrl.startsWith('https://'))
    throw new AppError('VALIDATION_FAILED', { fieldErrors: { reviewUrl: ['https_required'] } });
  return withTenant(
    ctx,
    async (tx) => {
      let templateId = input.templateId;
      if (!templateId) {
        if (!input.name)
          throw new AppError('VALIDATION_FAILED', { fieldErrors: { name: ['required'] } });
        const r = rowsOf<{ id: string }>(
          await tx.execute(
            sql`insert into survey_templates (tenant_id, name) values (${ctx.tenantId}, ${input.name}) returning id`
          )
        );
        templateId = r[0]!.id;
      }
      const next = rowsOf<{ v: number }>(
        await tx.execute(
          sql`select coalesce(max(version), 0) + 1 as v from survey_template_versions where template_id = ${templateId}`
        )
      )[0]!.v;
      const v = rowsOf<{ id: string }>(
        await tx.execute(
          sql`insert into survey_template_versions (tenant_id, template_id, version, questions, thank_you_text, review_url, published_at)
              values (${ctx.tenantId}, ${templateId}, ${next}, ${JSON.stringify(parsed.data)}::jsonb,
                      ${input.thankYouText ?? 'Thank you. We read every answer.'}, ${input.reviewUrl ?? null}, now()) returning id`
        )
      )[0]!;
      await tx.execute(
        sql`update survey_templates set status = 'published', published_version_id = ${v.id} where id = ${templateId}`
      );
      await emitEvent(tx, {
        name: 'survey.template_published',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { templateId, versionId: v.id }
      });
      return { templateId: templateId!, versionId: v.id, version: Number(next) };
    },
    opts
  );
}

/** Issues a single-use link for one contact. The raw token is returned once and never stored. */
export async function issueSurveyInvitation(
  ctx: TenantContextInput,
  input: { templateId: string; contactId: string; dealId?: string | null; jobRef?: string | null },
  opts: { db?: Db; baseUrl?: string } = {}
): Promise<{ invitationId: string; url: string | null; existing: boolean }> {
  await requireModule(ctx, 'surveys', opts);
  const jobRef = input.jobRef?.slice(0, 120) || null;
  return withTenant(
    ctx,
    async (tx) => {
      const t = rowsOf<{ published_version_id: string | null }>(
        await tx.execute(
          sql`select published_version_id from survey_templates where id = ${input.templateId} and archived_at is null`
        )
      )[0];
      if (!t?.published_version_id) throw new AppError('NOT_FOUND');
      const open = rowsOf<{ id: string }>(
        await tx.execute(
          sql`select id from survey_invitations where contact_id = ${input.contactId}
                and template_version_id = ${t.published_version_id} and coalesce(job_ref, '') = ${jobRef ?? ''}
                and used_at is null and expires_at > now()`
        )
      )[0];
      if (open) return { invitationId: open.id, url: null, existing: true };
      const token = randomBytes(32).toString('base64url');
      const row = rowsOf<{ id: string }>(
        await tx.execute(
          sql`insert into survey_invitations (tenant_id, template_version_id, contact_id, deal_id, job_ref, token_hash)
              values (${ctx.tenantId}, ${t.published_version_id}, ${input.contactId}, ${input.dealId ?? null}, ${jobRef}, ${hashToken(token)})
              returning id`
        )
      ).at(0)!;
      await emitEvent(tx, {
        name: 'survey.invited',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: {
          invitationId: row.id,
          contactId: input.contactId,
          templateVersionId: t.published_version_id
        }
      });
      const base = (opts.baseUrl ?? getEnv().APP_BASE_URL).replace(/\/$/, '');
      return { invitationId: row.id, url: `${base}/s/${token}`, existing: false };
    },
    opts
  );
}

export type PublicSurvey = {
  invitationId: string;
  tenantId: string;
  businessName: string;
  questions: SurveyQuestion[];
  thankYouText: string;
  reviewUrl: string | null;
};

/** Null for unknown, used, expired, suspended or module-off links: the page cannot tell them apart. */
export async function loadPublicSurvey(
  token: string,
  opts: { db?: Db } = {}
): Promise<PublicSurvey | null> {
  if (!TOKEN_RE.test(token)) return null;
  const r = rowsOf<{
    invitation_id: string;
    tenant_id: string;
    questions: unknown;
    thank_you_text: string;
    review_url: string | null;
    business_name: string;
  }>(
    await withSystem(
      (tx) => tx.execute(sql`select * from public_survey(${hashToken(token)})`),
      opts
    )
  )[0];
  if (!r) return null;
  const qs = surveyQuestionsSchema.safeParse(r.questions);
  if (!qs.success) return null;
  return {
    invitationId: r.invitation_id,
    tenantId: r.tenant_id,
    businessName: r.business_name,
    questions: qs.data,
    thankYouText: r.thank_you_text,
    reviewUrl: r.review_url
  };
}

export type RespondResult =
  | { status: 'recorded' | 'duplicate'; thankYouText: string; reviewUrl: string | null }
  | { status: 'invalid'; message: string }
  | { status: 'gone' };

/**
 * Stores one response for the invitation. The tenant, contact, deal and template version come from
 * the invitation row (inside record_survey_response), so ids in the body are never read.
 */
export async function respondToSurvey(
  token: string,
  body: unknown,
  ip: string | undefined,
  opts: { db?: Db } = {}
): Promise<RespondResult> {
  if (!TOKEN_RE.test(token)) return { status: 'gone' };
  const answers = parseAnswers(body);
  if (!answers) return { status: 'invalid', message: 'Please check your answers and try again.' };
  const hash = hashToken(token);
  const validIp = ip && /^[0-9a-f:.]+$/i.test(ip) ? ip : null;
  try {
    return await withSystem(async (tx) => {
      const r = rowsOf<{
        outcome: string;
        response_id: string | null;
        tenant_id: string | null;
        contact_id: string | null;
        deal_id: string | null;
        score_summary: number | null;
        thank_you_text: string | null;
        review_url: string | null;
      }>(
        await tx.execute(
          sql`select * from record_survey_response(${hash}, ${JSON.stringify(answers)}::jsonb, ${validIp}::inet)`
        )
      )[0]!;
      if (r.outcome === 'not_found' || r.outcome === 'expired') return { status: 'gone' as const };
      if (r.outcome === 'recorded') {
        await emitEvent(tx, {
          name: 'survey.completed',
          tenantId: r.tenant_id!,
          actor: { type: 'system' },
          payload: {
            responseId: r.response_id,
            contactId: r.contact_id,
            dealId: r.deal_id,
            scoreSummary: r.score_summary
          }
        });
      }
      return {
        status: r.outcome as 'recorded' | 'duplicate',
        thankYouText: r.thank_you_text ?? '',
        reviewUrl: r.review_url
      };
    }, opts);
  } catch (e) {
    const code =
      (e as { code?: string; cause?: { code?: string } })?.code ??
      (e as { cause?: { code?: string } })?.cause?.code;
    if (code === '22023')
      return { status: 'invalid', message: 'Please check your answers and try again.' };
    throw e;
  }
}

/** Monthly average and distribution of the first rating question, tenant scoped (SPEC-5-04-A9). */
export async function getSurveyResults(
  ctx: TenantContextInput,
  opts: { db?: Db } = {}
): Promise<{
  count: number;
  months: { month: string; average: number; count: number }[];
  distribution: Record<string, number>;
}> {
  await requireModule(ctx, 'surveys', opts);
  return withTenant(
    ctx,
    async (tx) => {
      const months = rowsOf<{ month: string; average: string; count: string }>(
        await tx.execute(
          sql`select to_char(date_trunc('month', completed_at), 'YYYY-MM') as month,
                     round(avg(score_summary)::numeric, 2) as average, count(*) as count
                from survey_responses where score_summary is not null group by 1 order by 1`
        )
      );
      const dist = rowsOf<{ score: number; n: string }>(
        await tx.execute(
          sql`select score_summary as score, count(*) as n from survey_responses where score_summary is not null group by 1`
        )
      );
      const total = rowsOf<{ n: string }>(
        await tx.execute(sql`select count(*) as n from survey_responses`)
      )[0]!;
      return {
        count: Number(total.n),
        months: months.map((m) => ({
          month: m.month,
          average: Number(m.average),
          count: Number(m.count)
        })),
        distribution: Object.fromEntries(dist.map((d) => [String(d.score), Number(d.n)]))
      };
    },
    opts
  );
}
