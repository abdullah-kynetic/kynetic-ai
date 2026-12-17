import { createHash } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { formVersions, forms } from '../db/schema';
import { AppError } from '../errors';
import { emitEvent } from '../events';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';
import { formDefinitionSchema, publishProblems, type FormDefinition } from './definition';
import { latestWordingsByKey } from './wording';

// SPEC-5-01 server actions: draft and publish. Only owner and admin write; staff `va` is read only.

export const MAX_EMBED_ORIGINS = 10;

/**
 * An embed origin is `https://host[:port]` and nothing more: no path, query, wildcard or quote. It goes
 * into a response header, so anything else is refused rather than cleaned.
 */
export function normalizeEmbedOrigin(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length > 200 || /[\s'";,*]/.test(raw)) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (u.origin !== raw.replace(/\/$/, '').toLowerCase()) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** The `frame-ancestors` value for a hosted form: its declared origins, or 'none' when there are none. */
export function frameAncestorsFor(origins: readonly string[]): string {
  const ok = origins.map((o) => normalizeEmbedOrigin(o)).filter((o): o is string => o !== null);
  return ok.length ? ok.join(' ') : "'none'";
}

function requireWriter(ctx: TenantContextInput) {
  if (!['owner', 'admin'].includes(ctx.role)) throw new AppError('FORBIDDEN');
}

export type SaveDraftInput = {
  formId?: string;
  slug?: string;
  name?: string;
  definition: unknown;
  successMessage?: string;
  /** SPEC-5-01-A10: sites allowed to embed the hosted form. Empty means none. */
  allowedEmbedOrigins?: string[];
};

export async function saveFormDraft(
  ctx: TenantContextInput,
  input: SaveDraftInput,
  opts: { db?: Db } = {}
) {
  requireWriter(ctx);
  await requireModule(ctx, 'forms', opts);
  const parsed = formDefinitionSchema.safeParse(input.definition);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const i of parsed.error.issues)
      (fieldErrors[i.path.join('.') || 'definition'] ??= []).push(i.message);
    throw new AppError('VALIDATION_FAILED', { fieldErrors });
  }
  const def = parsed.data;
  let origins: string[] | undefined;
  if (input.allowedEmbedOrigins !== undefined) {
    const bad = input.allowedEmbedOrigins.filter((o) => normalizeEmbedOrigin(o) === null);
    if (bad.length || input.allowedEmbedOrigins.length > MAX_EMBED_ORIGINS)
      throw new AppError('VALIDATION_FAILED', {
        fieldErrors: {
          allowedEmbedOrigins: [bad.length ? 'invalid_origin' : 'too_many']
        }
      });
    origins = [...new Set(input.allowedEmbedOrigins.map((o) => normalizeEmbedOrigin(o)!))];
  }
  return withTenant(
    ctx,
    async (tx) => {
      let formId = input.formId;
      if (!formId) {
        if (!input.slug || !input.name)
          throw new AppError('VALIDATION_FAILED', {
            fieldErrors: { slug: ['required'] }
          });
        const [f] = await tx
          .insert(forms)
          .values({
            tenantId: ctx.tenantId,
            slug: input.slug,
            name: input.name,
            successMessage: input.successMessage ?? 'Thanks. We will be in touch.',
            allowedEmbedOrigins: origins ?? [],
            createdBy: ctx.userId
          })
          .returning({ id: forms.id });
        formId = f!.id;
      } else if (
        input.successMessage !== undefined ||
        input.name !== undefined ||
        origins !== undefined
      ) {
        await tx
          .update(forms)
          .set({
            ...(input.successMessage !== undefined ? { successMessage: input.successMessage } : {}),
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(origins !== undefined ? { allowedEmbedOrigins: origins } : {}),
            updatedAt: sql`now()`
          })
          .where(eq(forms.id, formId));
      }
      const [latest] = await tx
        .select()
        .from(formVersions)
        .where(eq(formVersions.formId, formId))
        .orderBy(desc(formVersions.version))
        .limit(1);
      if (latest && !latest.publishedAt) {
        await tx
          .update(formVersions)
          .set({ definition: def })
          .where(eq(formVersions.id, latest.id));
        return { formId, versionId: latest.id, version: latest.version };
      }
      const [v] = await tx
        .insert(formVersions)
        .values({
          tenantId: ctx.tenantId,
          formId,
          version: (latest?.version ?? 0) + 1,
          definition: def
        })
        .returning();
      await emitEvent(tx, {
        name: 'form.drafted',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { formId, versionId: v!.id, version: v!.version }
      });
      return { formId, versionId: v!.id, version: v!.version };
    },
    opts
  );
}

/**
 * Freezes the draft as the live version and pins the latest wording of every consent block.
 * Idempotent by (form, expectedVersion): publishing the version that is already live is a no-op.
 */
export async function publishForm(
  ctx: TenantContextInput,
  input: { formId: string; expectedVersion: number },
  opts: { db?: Db } = {}
) {
  requireWriter(ctx);
  await requireModule(ctx, 'forms', opts);
  return withTenant(
    ctx,
    async (tx) => {
      const [form] = await tx.select().from(forms).where(eq(forms.id, input.formId)).limit(1);
      if (!form) throw new AppError('NOT_FOUND');
      const [v] = await tx
        .select()
        .from(formVersions)
        .where(
          and(eq(formVersions.formId, form.id), eq(formVersions.version, input.expectedVersion))
        )
        .limit(1);
      if (!v) throw new AppError('CONFLICT');
      if (v.publishedAt) {
        if (form.publishedVersionId === v.id)
          return { formId: form.id, versionId: v.id, version: v.version };
        throw new AppError('CONFLICT');
      }
      const def = formDefinitionSchema.parse(v.definition) as FormDefinition;
      const problems = publishProblems(def);
      const keys = def.consent.blocks.map((b) => b.wordingKey);
      const wordings = await latestWordingsByKey(ctx, keys, opts);
      for (const b of def.consent.blocks) {
        const w = wordings.get(b.wordingKey);
        if (!w) problems.push(`missing_wording:${b.wordingKey}`);
        else if (w.channel !== b.channel) problems.push(`wording_channel:${b.wordingKey}`);
      }
      if (problems.length)
        throw new AppError('VALIDATION_FAILED', {
          fieldErrors: { definition: problems }
        });
      const sha = createHash('sha256').update(JSON.stringify(def)).digest('hex');
      await tx
        .update(formVersions)
        .set({
          consentWordingIds: keys.map((k) => wordings.get(k)!.id),
          definitionSha256: sha,
          publishedAt: sql`now()`
        })
        .where(eq(formVersions.id, v.id));
      await tx
        .update(forms)
        .set({
          publishedVersionId: v.id,
          status: 'published',
          updatedAt: sql`now()`
        })
        .where(eq(forms.id, form.id));
      await emitEvent(tx, {
        name: 'form.published',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { formId: form.id, versionId: v.id, version: v.version }
      });
      return { formId: form.id, versionId: v.id, version: v.version };
    },
    opts
  );
}
