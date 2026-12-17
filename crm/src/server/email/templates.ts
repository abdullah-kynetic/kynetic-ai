import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { EmailProvider } from '../adapters/email';
import type { Db, Tx } from '../db/client';
import { emailSenders, emailTemplates, tenantModules, tenants, users } from '../db/schema';
import { getEnv } from '../env';
import { emitEvent } from '../events';
import { resolveEmailProvider } from '../messaging/email';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';
import {
  contrastWarnings,
  parseTemplateBlocks,
  templateKindSchema,
  type TemplateBlock,
  type TemplateKind,
  type TemplateProblem
} from './template-blocks';
import { renderTemplate, TemplateRenderError, type RenderOutput } from './template-render';

// SPEC-6-05: reusable email templates. Saving is optimistic on `version`, so two people editing the same
// template cannot overwrite each other silently. The editor sends nothing except `sendTestEmail`, which
// goes only to the signed-in person's own address on the system stream.

export type EmailTemplate = typeof emailTemplates.$inferSelect;
type Ctx = TenantContextInput & { userId?: string };
export type TemplateDeps = {
  db?: Db;
  now?: Date;
  provider?: EmailProvider | null;
};

export type TemplateErrorCode =
  | 'VALIDATION_FAILED'
  | 'CONFLICT'
  | 'NOT_FOUND'
  | 'MODULE_OFF'
  | 'OUTBOUND_DISABLED'
  | 'PRECONDITION';

export class TemplateError extends Error {
  constructor(
    readonly code: TemplateErrorCode,
    message: string,
    readonly problems: TemplateProblem[] = []
  ) {
    super(message);
    this.name = 'TemplateError';
  }
}

export const CONFLICT_MESSAGE = 'Someone else changed this. Review their changes';

export const saveTemplateSchema = z.object({
  id: z.uuid().optional(),
  /** The version the editor loaded; required when `id` is set. */
  version: z.number().int().min(1).optional(),
  name: z.string().trim().min(1).max(120),
  kind: templateKindSchema.default('marketing'),
  subject: z.string().trim().min(1).max(200),
  preheader: z.string().max(200).nullish(),
  blocks: z.unknown()
});
export type SaveTemplateInput = z.input<typeof saveTemplateSchema>;

export type TrackingSettings = { trackClicks: boolean; trackOpens: boolean };

async function moduleOn(ctx: TenantContextInput, deps: TemplateDeps): Promise<void> {
  try {
    await requireModule(ctx, 'email_marketing', { db: deps.db });
  } catch {
    throw new TemplateError('MODULE_OFF', 'Email marketing is not on for your account.');
  }
}

/** Tenant setting in `tenant_modules.config` for `email_marketing`: clicks tracked by default, opens off. */
export async function trackingSettings(tx: Tx): Promise<TrackingSettings> {
  const [row] = await tx
    .select({ config: tenantModules.config })
    .from(tenantModules)
    .where(eq(tenantModules.moduleKey, 'email_marketing'))
    .limit(1);
  const c = (row?.config ?? {}) as {
    track_clicks?: unknown;
    track_opens?: unknown;
  };
  return {
    trackClicks: c.track_clicks !== false,
    trackOpens: c.track_opens === true
  };
}

export async function listTemplates(
  ctx: Ctx,
  opts: { includeArchived?: boolean } = {},
  deps: TemplateDeps = {}
): Promise<EmailTemplate[]> {
  return withTenant(
    ctx,
    (tx) =>
      tx
        .select()
        .from(emailTemplates)
        .where(opts.includeArchived ? undefined : isNull(emailTemplates.archivedAt))
        .orderBy(asc(emailTemplates.name)),
    { db: deps.db }
  );
}

export async function getTemplate(
  ctx: Ctx,
  id: string,
  deps: TemplateDeps = {}
): Promise<EmailTemplate | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const [row] = await withTenant(
    ctx,
    (tx) => tx.select().from(emailTemplates).where(eq(emailTemplates.id, id)).limit(1),
    { db: deps.db }
  );
  return row ?? null;
}

function parseOrThrow(kind: TemplateKind, raw: unknown): TemplateBlock[] {
  const parsed = parseTemplateBlocks(kind, raw);
  if (!parsed.ok) {
    throw new TemplateError('VALIDATION_FAILED', parsed.problems[0]!.message, parsed.problems);
  }
  return parsed.blocks;
}

/**
 * Creates a template, or updates one when `id` and the loaded `version` match. A stale version is a
 * CONFLICT, never a silent overwrite. Idempotent: saving the same content at the same version twice
 * moves the version once.
 */
export async function saveTemplate(
  ctx: Ctx,
  input: SaveTemplateInput,
  deps: TemplateDeps = {}
): Promise<EmailTemplate> {
  const parsed = saveTemplateSchema.safeParse(input);
  if (!parsed.success) {
    throw new TemplateError('VALIDATION_FAILED', 'Add a name and a subject.');
  }
  const d = parsed.data;
  const blocks = parseOrThrow(d.kind, d.blocks);
  // the render must succeed with sample values, so size problems show at save time
  try {
    renderTemplate({
      kind: d.kind,
      subject: d.subject,
      preheader: d.preheader,
      blocks,
      merge: { first_name: 'there', business_name: 'Business' },
      footer: {
        businessName: 'Business',
        businessAddress: 'Address',
        unsubscribeUrl: '#'
      }
    });
  } catch (e) {
    if (e instanceof TemplateRenderError) throw new TemplateError('VALIDATION_FAILED', e.message);
    throw e;
  }
  await moduleOn(ctx, deps);
  const now = (deps.now ?? new Date()).toISOString();
  return withTenant(
    ctx,
    async (tx) => {
      let row: EmailTemplate | undefined;
      if (d.id) {
        const [current] = await tx
          .select()
          .from(emailTemplates)
          .where(eq(emailTemplates.id, d.id))
          .limit(1);
        if (!current) throw new TemplateError('NOT_FOUND', 'This template no longer exists.');
        if (current.archivedAt) throw new TemplateError('CONFLICT', 'This template was archived.');
        const same =
          current.name === d.name &&
          current.subject === d.subject &&
          (current.preheader ?? null) === (d.preheader ?? null) &&
          current.kind === d.kind &&
          JSON.stringify(current.blocks) === JSON.stringify(blocks);
        // a repeat of the save that produced `current` (same content, version one ahead) is a no-op
        if (same && d.version !== undefined && current.version === d.version + 1) return current;
        if (d.version === undefined || current.version !== d.version) {
          throw new TemplateError('CONFLICT', CONFLICT_MESSAGE);
        }
        [row] = await tx
          .update(emailTemplates)
          .set({
            name: d.name,
            kind: d.kind,
            subject: d.subject,
            preheader: d.preheader ?? null,
            blocks,
            version: current.version + 1,
            updatedAt: now
          })
          .where(and(eq(emailTemplates.id, d.id), eq(emailTemplates.version, current.version)))
          .returning();
        if (!row) throw new TemplateError('CONFLICT', CONFLICT_MESSAGE);
      } else {
        const [dupe] = await tx
          .select({ id: emailTemplates.id })
          .from(emailTemplates)
          .where(and(eq(emailTemplates.name, d.name), isNull(emailTemplates.archivedAt)))
          .limit(1);
        if (dupe) throw new TemplateError('VALIDATION_FAILED', 'A template with this name exists.');
        [row] = await tx
          .insert(emailTemplates)
          .values({
            tenantId: ctx.tenantId,
            name: d.name,
            kind: d.kind,
            subject: d.subject,
            preheader: d.preheader ?? null,
            blocks,
            createdBy: ctx.userId ?? null
          })
          .returning();
      }
      await emitEvent(tx, {
        name: 'email.template_saved',
        tenantId: ctx.tenantId,
        actor: { type: ctx.userId ? 'user' : 'system', id: ctx.userId },
        payload: { templateId: row!.id, version: row!.version }
      });
      return row!;
    },
    { db: deps.db }
  );
}

export async function archiveTemplate(
  ctx: Ctx,
  id: string,
  deps: TemplateDeps = {}
): Promise<void> {
  await moduleOn(ctx, deps);
  const now = (deps.now ?? new Date()).toISOString();
  await withTenant(
    ctx,
    async (tx) => {
      const [row] = await tx
        .update(emailTemplates)
        .set({ archivedAt: now, updatedAt: now })
        .where(and(eq(emailTemplates.id, id), isNull(emailTemplates.archivedAt)))
        .returning({ id: emailTemplates.id });
      if (!row) {
        const [exists] = await tx
          .select({ id: emailTemplates.id })
          .from(emailTemplates)
          .where(eq(emailTemplates.id, id))
          .limit(1);
        if (!exists) throw new TemplateError('NOT_FOUND', 'This template no longer exists.');
      }
    },
    { db: deps.db }
  );
}

/** Tenant name and the marketing sender's business address, for footers. */
export async function footerInfo(
  tx: Tx,
  stream: 'marketing' | 'system' = 'marketing'
): Promise<{ businessName: string; businessAddress: string | null }> {
  const [t] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
  const [s] = await tx
    .select({ address: emailSenders.businessAddress })
    .from(emailSenders)
    .where(eq(emailSenders.stream, stream))
    .orderBy(asc(emailSenders.localPart))
    .limit(1);
  return {
    businessName: t?.name ?? 'Your business',
    businessAddress: s?.address ?? null
  };
}

export type PreviewInput = {
  kind: TemplateKind;
  subject: string;
  preheader?: string | null;
  blocks: unknown;
  width?: 'desktop' | 'phone';
  mode?: 'light' | 'dark';
};

export type PreviewResult =
  | {
      ok: true;
      html: string;
      text: string;
      subject: string;
      width: number;
      mode: 'light' | 'dark';
      contrastWarnings: number[];
    }
  | { ok: false; problems: TemplateProblem[] };

/**
 * HTML and text for the in-app preview, with sample merge values. The preview is shown in a sandboxed
 * iframe with no scripts; dark mode wraps the page in the colour inversion most clients apply.
 */
export async function renderPreview(
  ctx: Ctx,
  input: PreviewInput,
  deps: TemplateDeps = {}
): Promise<PreviewResult> {
  const kind = templateKindSchema.catch('marketing').parse(input.kind);
  const parsed = parseTemplateBlocks(kind, input.blocks);
  if (!parsed.ok) return { ok: false, problems: parsed.problems };
  const info = await withTenant(ctx, (tx) => footerInfo(tx), { db: deps.db });
  let r: RenderOutput;
  try {
    r = renderTemplate({
      kind,
      subject: input.subject || '(no subject)',
      preheader: input.preheader,
      blocks: parsed.blocks,
      merge: { first_name: 'Sam', business_name: info.businessName },
      footer: {
        businessName: info.businessName,
        businessAddress: info.businessAddress ?? 'Your business address (set it on your sender)',
        unsubscribeUrl: '#unsubscribe'
      }
    });
  } catch (e) {
    if (e instanceof TemplateRenderError) {
      return { ok: false, problems: [{ code: 'invalid', message: e.message }] };
    }
    throw e;
  }
  const mode = input.mode === 'dark' ? 'dark' : 'light';
  const html =
    mode === 'dark'
      ? r.html.replace(
          '</head>',
          '<style>html{filter:invert(1) hue-rotate(180deg);background:#fff}img{filter:invert(1) hue-rotate(180deg)}</style></head>'
        )
      : r.html;
  return {
    ok: true,
    html,
    text: r.text,
    subject: r.subject,
    width: input.width === 'phone' ? 390 : 640,
    mode,
    contrastWarnings: contrastWarnings(parsed.blocks)
  };
}

/** The signed-in person's own address. Never taken from input (SPEC-6-05-A8). */
async function signedInAddress(ctx: Ctx, db?: Db): Promise<string | null> {
  if (!ctx.userId) return null;
  const [u] = await withTenant(
    ctx,
    (tx) => tx.select({ email: users.email }).from(users).where(eq(users.id, ctx.userId!)).limit(1),
    { db }
  );
  return u?.email ?? null;
}

/**
 * SPEC-6-05 section 7 and A8: a test of a saved template, sent only to the signed-in person on the
 * system stream. It does not count toward marketing caps. With PROVIDER_MODE=stub it lands in the fake
 * provider; otherwise it still needs OUTBOUND_ENABLED.
 */
export async function sendTestEmail(
  ctx: Ctx,
  templateId: string,
  deps: TemplateDeps = {}
): Promise<{ to: string }> {
  const env = getEnv();
  const now = deps.now ?? new Date();
  if (env.PROVIDER_MODE !== 'stub' && !env.OUTBOUND_ENABLED) {
    throw new TemplateError('OUTBOUND_DISABLED', 'Sending is off in this environment.');
  }
  const to = await signedInAddress(ctx, deps.db);
  if (!to) throw new TemplateError('PRECONDITION', 'Sign in again to send a test.');
  const template = await getTemplate(ctx, templateId, deps);
  if (!template || template.archivedAt) {
    throw new TemplateError('NOT_FOUND', 'This template no longer exists.');
  }
  const provider = deps.provider ?? resolveEmailProvider();
  if (!provider) throw new TemplateError('PRECONDITION', 'Email is not set up.');
  const info = await withTenant(ctx, (tx) => footerInfo(tx), { db: deps.db });
  const blocks = parseOrThrow(template.kind as TemplateKind, template.blocks);
  const r = renderTemplate({
    kind: template.kind as TemplateKind,
    subject: template.subject,
    preheader: template.preheader,
    blocks,
    merge: { first_name: 'there', business_name: info.businessName },
    footer: {
      businessName: info.businessName,
      businessAddress: info.businessAddress ?? 'Your business address',
      unsubscribeUrl: `${env.APP_BASE_URL.replace(/\/+$/, '')}/u/test`
    }
  });
  await provider.send({
    tenantId: ctx.tenantId,
    to,
    fromName: info.businessName,
    fromAddress: env.EMAIL_FROM_ADDRESS,
    subject: `[Test] ${r.subject}`,
    html: r.html,
    text: r.text,
    idempotencyKey: `template-test:${template.id}:${template.version}:${now.getTime()}`,
    tags: [
      { name: 'stream', value: 'system' },
      { name: 'purpose', value: 'test' }
    ]
  });
  return { to };
}
