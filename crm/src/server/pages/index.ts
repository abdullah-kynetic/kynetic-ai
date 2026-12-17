import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { runPublishChecks, type CheckResult } from '@/lib/public-surface/checks';
import type { Db } from '../db/client';
import { AppError } from '../errors';
import { emitEvent } from '../events';
import { getEnv } from '../env';
import { issueRenderToken, loadPublicForm, type PublicForm } from '../forms/public';
import { requireModule } from '../modules';
import { brandFor, renderLandingPage, type PageAsset } from '../public-render/page';
import { activeWaivers } from './waivers';
import { withSystem, withTenant, type TenantContextInput } from '../tenancy';
import {
  blocksSchema,
  contentProblems,
  slugSchema,
  TEMPLATE_BLOCKS,
  TEMPLATE_KEYS,
  type Block,
  type TemplateKey
} from './blocks';

export * from './blocks';
export {
  processPageImage,
  uploadPageAsset,
  PAGE_ASSET_MAX_BYTES,
  PAGE_ASSET_MAX_WIDTH
} from './assets';
export { addCheckWaiver, activeWaivers, WAIVER_MAX_DAYS } from './waivers';

// SPEC-5-05 server actions and public lookup. Publishing runs the SPEC-5-07 checks on the rendered page.

export function pagesPublicEnabled(): boolean {
  return getEnv().PAGES_PUBLIC_ENABLED === true;
}

function requireWriter(ctx: TenantContextInput) {
  if (!['owner', 'admin'].includes(ctx.role)) throw new AppError('FORBIDDEN');
}
const rowsOf = <T>(r: unknown) => r as unknown as T[];
const isPg = (e: unknown, code: string) => {
  const c = e as { code?: string; cause?: { code?: string } } | null;
  return c?.code === code || c?.cause?.code === code;
};

export async function createLandingPage(
  ctx: TenantContextInput,
  input: { slug: string; name: string; template: TemplateKey; blocks: unknown },
  opts: { db?: Db } = {}
): Promise<{ pageId: string; versionId: string }> {
  requireWriter(ctx);
  await requireModule(ctx, 'sites', opts);
  if (!slugSchema.safeParse(input.slug).success)
    throw new AppError('VALIDATION_FAILED', { fieldErrors: { slug: ['invalid_or_reserved'] } });
  if (!TEMPLATE_KEYS.includes(input.template))
    throw new AppError('VALIDATION_FAILED', { fieldErrors: { template: ['unknown'] } });
  const blocks = parseBlocks(input.blocks, input.template);
  try {
    return await withTenant(
      ctx,
      async (tx) => {
        const p = rowsOf<{ id: string }>(
          await tx.execute(
            sql`insert into landing_pages (tenant_id, slug, name, template_key) values (${ctx.tenantId}, ${input.slug}, ${input.name}, ${input.template}) returning id`
          )
        )[0]!;
        const v = rowsOf<{ id: string }>(
          await tx.execute(
            sql`insert into landing_page_versions (tenant_id, page_id, version, blocks, created_by)
                values (${ctx.tenantId}, ${p.id}, 1, ${JSON.stringify(blocks)}::jsonb, ${ctx.userId}) returning id`
          )
        )[0]!;
        await emitEvent(tx, {
          name: 'page.drafted',
          tenantId: ctx.tenantId,
          actor: { type: 'user', id: ctx.userId },
          payload: { pageId: p.id, versionId: v.id }
        });
        return { pageId: p.id, versionId: v.id };
      },
      opts
    );
  } catch (e) {
    if (isPg(e, '23505'))
      throw new AppError('VALIDATION_FAILED', { fieldErrors: { slug: ['taken'] } });
    if (isPg(e, '23503'))
      throw new AppError('VALIDATION_FAILED', {
        fieldErrors: { blocks: ['reference_not_in_this_business'] }
      });
    throw e;
  }
}

function parseBlocks(raw: unknown, template: TemplateKey): Block[] {
  const parsed = blocksSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const i of parsed.error.issues)
      (fieldErrors[i.path.join('.') || 'blocks'] ??= []).push(i.message);
    throw new AppError('VALIDATION_FAILED', { fieldErrors });
  }
  const order = parsed.data.map((b) => b.type).join(',');
  if (order !== TEMPLATE_BLOCKS[template].join(','))
    throw new AppError('VALIDATION_FAILED', { fieldErrors: { blocks: ['template_order'] } });
  return parsed.data;
}

/** Saves the next draft version. The live page keeps serving the published one until publish. */
export async function saveLandingDraft(
  ctx: TenantContextInput,
  input: { pageId: string; blocks: unknown },
  opts: { db?: Db } = {}
): Promise<{ versionId: string; version: number }> {
  requireWriter(ctx);
  await requireModule(ctx, 'sites', opts);
  return withTenant(
    ctx,
    async (tx) => {
      const p = rowsOf<{ template_key: TemplateKey }>(
        await tx.execute(
          sql`select template_key from landing_pages where id = ${input.pageId} and archived_at is null`
        )
      )[0];
      if (!p) throw new AppError('NOT_FOUND');
      const blocks = parseBlocks(input.blocks, p.template_key);
      const latest = rowsOf<{ id: string; version: number; published_at: string | null }>(
        await tx.execute(
          sql`select id, version, published_at from landing_page_versions where page_id = ${input.pageId} order by version desc limit 1`
        )
      )[0]!;
      try {
        if (!latest.published_at) {
          await tx.execute(
            sql`update landing_page_versions set blocks = ${JSON.stringify(blocks)}::jsonb where id = ${latest.id}`
          );
          return { versionId: latest.id, version: latest.version };
        }
        const v = rowsOf<{ id: string }>(
          await tx.execute(
            sql`insert into landing_page_versions (tenant_id, page_id, version, blocks, created_by)
                values (${ctx.tenantId}, ${input.pageId}, ${latest.version + 1}, ${JSON.stringify(blocks)}::jsonb, ${ctx.userId}) returning id`
          )
        )[0]!;
        return { versionId: v.id, version: latest.version + 1 };
      } catch (e) {
        if (isPg(e, '23503'))
          throw new AppError('VALIDATION_FAILED', {
            fieldErrors: { blocks: ['reference_not_in_this_business'] }
          });
        throw e;
      }
    },
    opts
  );
}

export type PublishProblem = { block?: string; check?: string; problem: string };

export class PublishRefusedError extends AppError {
  constructor(public problems: PublishProblem[]) {
    super('VALIDATION_FAILED', {
      fieldErrors: { publish: problems.map((p) => `${p.block ?? p.check}:${p.problem}`) }
    });
  }
}

type PageRow = {
  tenantSlug: string;
  pageSlug: string;
  seoTitle: string | null;
  seoDescription: string | null;
  noindex: boolean;
  brandColor: string | null;
  blocks: Block[];
  assets: PageAsset[];
};

async function resolveForms(
  blocks: Block[],
  opts: { db?: Db }
): Promise<Map<string, PublicForm | null>> {
  const out = new Map<string, PublicForm | null>();
  for (const b of blocks)
    if (b.type === 'form') out.set(b.formId, await loadPublicForm({ formId: b.formId }, opts));
  return out;
}

function render(row: PageRow, forms: Map<string, PublicForm | null>, bookingAvailable: boolean) {
  return renderLandingPage({
    tenantSlug: row.tenantSlug,
    pageSlug: row.pageSlug,
    baseUrl: getEnv().APP_BASE_URL,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    noindex: row.noindex,
    brandColor: row.brandColor,
    blocks: row.blocks,
    assets: row.assets,
    forms,
    renderToken: issueRenderToken,
    bookingAvailable,
    uploads: getEnv().FORM_UPLOADS_ENABLED
  });
}

/** Publishes a version only if every check passes. Refusals name the block or check that failed. */
export async function publishLandingPage(
  ctx: TenantContextInput,
  input: {
    pageId: string;
    expectedVersion: number;
    seoTitle?: string;
    seoDescription?: string;
    noindex?: boolean;
  },
  opts: { db?: Db } = {}
): Promise<{ versionId: string; version: number; checks: CheckResult[]; url: string }> {
  requireWriter(ctx);
  await requireModule(ctx, 'sites', opts);
  const loaded = await withTenant(
    ctx,
    async (tx) => {
      const r = rowsOf<{
        slug: string;
        tenant_slug: string;
        color: string | null;
        seo_title: string | null;
        seo_description: string | null;
        noindex: boolean;
        vid: string;
        version: number;
        published_at: string | null;
        blocks: unknown;
        booking: boolean;
      }>(
        await tx.execute(
          sql`select p.slug, t.slug as tenant_slug, t.primary_color as color, p.seo_title, p.seo_description, p.noindex,
                     v.id as vid, v.version, v.published_at, v.blocks,
                     exists (select 1 from booking_page_settings b where b.tenant_id = p.tenant_id) as booking
                from landing_pages p join tenants t on t.id = p.tenant_id
                join landing_page_versions v on v.page_id = p.id and v.version = ${input.expectedVersion}
               where p.id = ${input.pageId} and p.archived_at is null`
        )
      )[0];
      if (!r) throw new AppError('NOT_FOUND');
      const assets = rowsOf<{
        id: string;
        width: number;
        height: number;
        alt_text: string;
        size_bytes: number;
      }>(
        await tx.execute(
          sql`select id, width, height, alt_text, size_bytes from page_assets where page_id = ${input.pageId}`
        )
      );
      const waived = await activeWaivers(tx, { kind: 'page', id: input.pageId }, new Date());
      return { r, assets, waived };
    },
    opts
  );
  const { r, assets, waived } = loaded;
  const blocks = blocksSchema.parse(r.blocks);
  const seoTitle = input.seoTitle ?? r.seo_title;
  const problems: PublishProblem[] = contentProblems(blocks).map((p) => ({
    block: p.block,
    problem: p.problem
  }));
  if (!seoTitle) problems.push({ check: 'seo_title', problem: 'required' });
  if (blocks.some((b) => b.type === 'booking') && !r.booking)
    problems.push({ block: 'booking', problem: 'booking_page_not_set_up' });
  const forms = await resolveForms(blocks, opts);
  blocks.forEach((b, i) => {
    if (b.type === 'form' && !forms.get(b.formId))
      problems.push({ block: `${i}:form`, problem: 'form_not_published' });
  });
  const used = blocks.flatMap((b) => (b.type === 'hero' && b.imageAssetId ? [b.imageAssetId] : []));
  const usedAssets = assets.filter((a) => used.includes(a.id));
  const html = render(
    {
      tenantSlug: r.tenant_slug,
      pageSlug: r.slug,
      seoTitle,
      seoDescription: input.seoDescription ?? r.seo_description,
      noindex: input.noindex ?? r.noindex,
      brandColor: r.color,
      blocks,
      assets: usedAssets.map((a) => ({
        id: a.id,
        width: a.width,
        height: a.height,
        alt: a.alt_text
      }))
    } as PageRow,
    forms,
    r.booking
  ).html;
  const report = runPublishChecks({
    html,
    kind: 'page',
    brand: brandFor(r.color),
    imageBytes: usedAssets.reduce((n, a) => n + a.size_bytes, 0),
    heroBytes: Math.max(0, ...usedAssets.map((a) => a.size_bytes))
  });
  for (const c of report.results)
    if (c.status === 'fail' && !waived.has(c.check))
      problems.push({ check: c.check, problem: JSON.stringify(c.detail).slice(0, 200) });
  // No switch turns the checks off: a failing check is fixed in the page, never loosened (SPEC-5-07).
  // The one exception is a Kynetic admin's waiver for this check on this page, until it expires; the
  // result is still stored as a fail, with the waiver named.
  if (problems.length) throw new PublishRefusedError(problems);
  return withTenant(
    ctx,
    async (tx) => {
      const sha = createHash('sha256').update(JSON.stringify(blocks)).digest('hex');
      const done = rowsOf<{ id: string }>(
        await tx.execute(
          sql`update landing_page_versions set published_at = coalesce(published_at, now()), blocks_sha256 = ${sha} where id = ${r.vid} returning id`
        )
      );
      if (!done.length) throw new AppError('CONFLICT');
      await tx.execute(
        sql`update landing_pages set status = 'published', published_version_id = ${r.vid}, seo_title = ${seoTitle},
                   seo_description = ${input.seoDescription ?? r.seo_description}, noindex = ${input.noindex ?? r.noindex}, updated_at = now()
             where id = ${input.pageId}`
      );
      for (const c of report.results)
        await tx.execute(
          sql`insert into page_check_results (tenant_id, surface_kind, surface_id, version_id, "check", status, detail)
              values (${ctx.tenantId}, 'page', ${input.pageId}, ${r.vid}, ${c.check}, ${c.status},
                      ${JSON.stringify(c.status === 'fail' && waived.has(c.check) ? { ...c.detail, waiverId: waived.get(c.check) } : c.detail)}::jsonb)`
        );
      await emitEvent(tx, {
        name: 'page.published',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { pageId: input.pageId, versionId: r.vid }
      });
      const base = getEnv().APP_BASE_URL.replace(/\/$/, '');
      return {
        versionId: r.vid,
        version: r.version,
        checks: report.results,
        url: `${base}/p/${r.tenant_slug}/${r.slug}`
      };
    },
    opts
  );
}

export async function unpublishLandingPage(
  ctx: TenantContextInput,
  input: { pageId: string },
  opts: { db?: Db } = {}
): Promise<void> {
  requireWriter(ctx);
  await requireModule(ctx, 'sites', opts);
  await withTenant(
    ctx,
    async (tx) => {
      const r = rowsOf<{ published_version_id: string | null }>(
        await tx.execute(
          sql`update landing_pages set status = 'unpublished', updated_at = now() where id = ${input.pageId} returning published_version_id`
        )
      )[0];
      if (!r) throw new AppError('NOT_FOUND');
      await emitEvent(tx, {
        name: 'page.unpublished',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { pageId: input.pageId, versionId: r.published_version_id }
      });
    },
    opts
  );
}

export type PublicPage = PageRow & {
  tenantId: string;
  pageId: string;
  versionId: string;
  forms: Map<string, PublicForm | null>;
  bookingAvailable: boolean;
};

/** Null for unknown, unpublished, suspended, module-off pages, so none can be told apart. */
export async function loadPublicPage(
  tenantSlug: string,
  pageSlug: string,
  opts: { db?: Db } = {}
): Promise<PublicPage | null> {
  const r = rowsOf<{
    tenant_id: string;
    tenant_slug: string;
    brand_color: string | null;
    page_id: string;
    version_id: string;
    seo_title: string | null;
    seo_description: string | null;
    noindex: boolean;
    blocks: unknown;
    assets: { id: string; width: number; height: number; alt: string }[];
  }>(
    await withSystem(
      (tx) => tx.execute(sql`select * from public_page_by_slug(${tenantSlug}, ${pageSlug})`),
      opts
    )
  )[0];
  if (!r) return null;
  const blocks = blocksSchema.safeParse(r.blocks);
  if (!blocks.success) return null;
  const forms = await resolveForms(blocks.data, opts);
  const booking =
    rowsOf<{ ok: boolean }>(
      await withSystem(
        (tx) =>
          tx.execute(
            sql`select exists (select 1 from booking_page_settings where tenant_id = ${r.tenant_id}) as ok`
          ),
        opts
      ).catch(() => [{ ok: false }])
    )[0]?.ok ?? false;
  return {
    tenantId: r.tenant_id,
    pageId: r.page_id,
    versionId: r.version_id,
    tenantSlug: r.tenant_slug,
    pageSlug,
    seoTitle: r.seo_title,
    seoDescription: r.seo_description,
    noindex: r.noindex,
    brandColor: r.brand_color,
    blocks: blocks.data,
    assets: r.assets,
    forms,
    bookingAvailable: booking
  };
}
export { render as renderPublicPage };
