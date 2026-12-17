import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/client';
import { emailTemplates } from '../db/schema';
import { templateKindSchema, type TemplateKind } from './template-blocks';

// SPEC-6-05 section 5: read-only view of saved email templates for service tokens and the MCP tool
// `list_email_templates`. Names, subjects and sizes only; the blocks stay in the portal. Archived
// templates are left out because a new sequence step cannot use them.

export const templateListSchema = z
  .object({
    kind: templateKindSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25)
  })
  .strict();
export type TemplateListInput = z.input<typeof templateListSchema>;

export type TemplateSummary = {
  id: string;
  name: string;
  kind: TemplateKind;
  subject: string;
  preheader: string | null;
  version: number;
  blockCount: number;
  updatedAt: string;
};

/** Runs inside the caller's tenant transaction, so RLS limits it to that business. */
export async function listTemplatesIn(
  tx: Tx,
  input: TemplateListInput = {}
): Promise<TemplateSummary[]> {
  const f = templateListSchema.parse(input);
  const rows = await tx
    .select({
      id: emailTemplates.id,
      name: emailTemplates.name,
      kind: emailTemplates.kind,
      subject: emailTemplates.subject,
      preheader: emailTemplates.preheader,
      version: emailTemplates.version,
      blocks: emailTemplates.blocks,
      updatedAt: emailTemplates.updatedAt
    })
    .from(emailTemplates)
    .where(
      and(isNull(emailTemplates.archivedAt), f.kind ? eq(emailTemplates.kind, f.kind) : undefined)
    )
    .orderBy(asc(emailTemplates.name))
    .limit(f.limit);
  return rows.map(({ blocks, ...r }) => ({
    ...r,
    kind: r.kind as TemplateKind,
    preheader: r.preheader ?? null,
    blockCount: Array.isArray(blocks) ? blocks.length : 0
  }));
}
