import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { quoteCalculators } from '../db/schema';
import { AppError } from '../errors';
import { normalizeEmbedOrigin, MAX_EMBED_ORIGINS } from '../forms/builder';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';
import { calculatorConfigSchema, DEFAULT_DISCLAIMER, disclaimerSchema } from './config';

// SPEC-S4-A5 owner and admin writes. Nothing is public until status is `published` and the flag is on.

function requireWriter(ctx: TenantContextInput) {
  if (!['owner', 'admin'].includes(ctx.role)) throw new AppError('FORBIDDEN');
}

export type SaveCalculatorInput = {
  calculatorId?: string;
  slug?: string;
  name?: string;
  config: unknown;
  disclaimer?: string;
  successMessage?: string;
  allowedEmbedOrigins?: string[];
};

export async function saveCalculator(
  ctx: TenantContextInput,
  input: SaveCalculatorInput,
  opts: { db?: Db } = {}
) {
  requireWriter(ctx);
  await requireModule(ctx, 'quote_calculator', opts);
  const fieldErrors: Record<string, string[]> = {};
  const config = calculatorConfigSchema.safeParse(input.config);
  if (!config.success)
    for (const i of config.error.issues)
      (fieldErrors[`config.${i.path.join('.')}`.replace(/\.$/, '')] ??= []).push(i.message);
  const disclaimer = disclaimerSchema.safeParse(input.disclaimer ?? DEFAULT_DISCLAIMER);
  if (!disclaimer.success) fieldErrors.disclaimer = ['must_say_not_a_guarantee'];
  let origins: string[] | undefined;
  if (input.allowedEmbedOrigins !== undefined) {
    const bad = input.allowedEmbedOrigins.filter((o) => normalizeEmbedOrigin(o) === null);
    if (bad.length || input.allowedEmbedOrigins.length > MAX_EMBED_ORIGINS)
      fieldErrors.allowedEmbedOrigins = [bad.length ? 'invalid_origin' : 'too_many'];
    else origins = [...new Set(input.allowedEmbedOrigins.map((o) => normalizeEmbedOrigin(o)!))];
  }
  if (Object.keys(fieldErrors).length || !config.success || !disclaimer.success)
    throw new AppError('VALIDATION_FAILED', { fieldErrors });
  return withTenant(
    ctx,
    async (tx) => {
      if (!input.calculatorId) {
        if (!input.slug || !input.name)
          throw new AppError('VALIDATION_FAILED', {
            fieldErrors: { slug: ['required'] }
          });
        const [row] = await tx
          .insert(quoteCalculators)
          .values({
            tenantId: ctx.tenantId,
            slug: input.slug,
            name: input.name,
            config: config.data,
            disclaimer: disclaimer.data,
            successMessage: input.successMessage ?? 'Thanks. We will be in touch.',
            allowedEmbedOrigins: origins ?? [],
            createdBy: ctx.userId
          })
          .returning({ id: quoteCalculators.id });
        return { calculatorId: row!.id };
      }
      const updated = await tx
        .update(quoteCalculators)
        .set({
          config: config.data,
          disclaimer: disclaimer.data,
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.successMessage !== undefined ? { successMessage: input.successMessage } : {}),
          ...(origins !== undefined ? { allowedEmbedOrigins: origins } : {}),
          updatedAt: sql`now()`
        })
        .where(eq(quoteCalculators.id, input.calculatorId))
        .returning({ id: quoteCalculators.id });
      if (!updated[0]) throw new AppError('NOT_FOUND');
      return { calculatorId: updated[0].id };
    },
    opts
  );
}

export async function setCalculatorStatus(
  ctx: TenantContextInput,
  input: { calculatorId: string; status: 'published' | 'draft' | 'archived' },
  opts: { db?: Db } = {}
) {
  requireWriter(ctx);
  await requireModule(ctx, 'quote_calculator', opts);
  return withTenant(
    ctx,
    async (tx) => {
      const rows = await tx
        .update(quoteCalculators)
        .set({
          status: input.status,
          archivedAt: input.status === 'archived' ? sql`now()` : null,
          updatedAt: sql`now()`
        })
        .where(eq(quoteCalculators.id, input.calculatorId))
        .returning({ id: quoteCalculators.id });
      if (!rows[0]) throw new AppError('NOT_FOUND');
      return { calculatorId: rows[0].id, status: input.status };
    },
    opts
  );
}
