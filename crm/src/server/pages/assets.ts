import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import { getStorage, tenantKey, type StorageAdapter } from '../adapters/storage';
import { getDb, type Db } from '../db/client';
import { AppError, ValidationError } from '../errors';
import { requireModule } from '../modules';
import { enforceRateLimit, RATE_LIMITS } from '../security/rate-limit';
import { withTenant, type TenantContextInput } from '../tenancy';

// SPEC-5-05 step 2: landing page images. JPEG, PNG or WebP only, at most 3 MB, the real type must
// match the claimed type and the file name, SVG is refused. The image is decoded and re-encoded at no
// more than 1600 px wide (metadata stripped); only that derivative is stored, under
// `<tenant>/pages/<page>/<asset>.<ext>`. A failed decode or a failed upload stores nothing.

export const PAGE_ASSET_MAX_BYTES = 3 * 1024 * 1024;
export const PAGE_ASSET_MAX_WIDTH = 1600;
/** Decoder guard: a tiny file that claims a huge canvas is refused before it is expanded. */
const MAX_INPUT_PIXELS = 8000 * 8000;

const TYPES = {
  png: { mime: 'image/png', exts: ['png'] },
  jpeg: { mime: 'image/jpeg', exts: ['jpg', 'jpeg'] },
  webp: { mime: 'image/webp', exts: ['webp'] }
} as const;
export type PageImageType = keyof typeof TYPES;

function sniff(b: Uint8Array): PageImageType | 'svg' | null {
  const hex = (from: number, n: number) => Buffer.from(b.subarray(from, from + n)).toString('hex');
  if (hex(0, 8) === '89504e470d0a1a0a') return 'png';
  if (hex(0, 3) === 'ffd8ff') return 'jpeg';
  if (
    Buffer.from(b.subarray(0, 4)).toString() === 'RIFF' &&
    Buffer.from(b.subarray(8, 12)).toString() === 'WEBP'
  )
    return 'webp';
  const head = Buffer.from(b.subarray(0, 512)).toString('utf8').trimStart().toLowerCase();
  if (head.startsWith('<svg') || head.startsWith('<?xml') || head.includes('<svg')) return 'svg';
  return null;
}

const refuse = (reason: string): never => {
  throw new ValidationError({ file: [reason] });
};

export type ProcessedPageImage = {
  type: PageImageType;
  body: Uint8Array;
  width: number;
  height: number;
  sha256: string;
};

/** Checks and re-encodes one image. Throws ValidationError on `file` or PAYLOAD_TOO_LARGE. */
export async function processPageImage(file: {
  name: string;
  type: string;
  bytes: Uint8Array;
}): Promise<ProcessedPageImage> {
  if (file.bytes.byteLength === 0) refuse('empty');
  if (file.bytes.byteLength > PAGE_ASSET_MAX_BYTES)
    throw new AppError('PAYLOAD_TOO_LARGE', { fieldErrors: { file: ['too_big'] } });
  const kind = sniff(file.bytes);
  if (kind === 'svg') refuse('svg_not_allowed');
  if (!kind) refuse('unsupported_type');
  const real = TYPES[kind as PageImageType];
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (file.type !== real.mime) refuse('mime_mismatch');
  if (!(real.exts as readonly string[]).includes(ext)) refuse('extension_mismatch');

  try {
    const img = sharp(file.bytes, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: PAGE_ASSET_MAX_WIDTH, withoutEnlargement: true });
    const encoded =
      kind === 'png'
        ? img.png()
        : kind === 'webp'
          ? img.webp({ quality: 82 })
          : img.jpeg({ quality: 82, mozjpeg: true });
    const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
    if (!info.width || !info.height) return refuse('unreadable');
    if (data.byteLength > PAGE_ASSET_MAX_BYTES)
      throw new AppError('PAYLOAD_TOO_LARGE', { fieldErrors: { file: ['too_big'] } });
    return {
      type: kind as PageImageType,
      body: new Uint8Array(data),
      width: info.width,
      height: info.height,
      sha256: createHash('sha256').update(data).digest('hex')
    };
  } catch (e) {
    if (e instanceof AppError) throw e;
    return refuse('unreadable');
  }
}

const EXT: Record<PageImageType, string> = { png: 'png', jpeg: 'jpg', webp: 'webp' };

/**
 * The asset id comes from the page and the stored bytes, so uploading the same image to the same
 * page twice gives the same row and key (the spec's "idempotent by sha256 per page").
 */
export function pageAssetId(pageId: string, sha256: string): string {
  const h = createHash('sha256').update(`${pageId}:${sha256}`).digest('hex');
  const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export type PageAssetRow = {
  id: string;
  storageKey: string;
  detectedType: PageImageType;
  width: number;
  height: number;
  sizeBytes: number;
  altText: string;
};

const altSchema = (alt: string) => {
  const a = alt.replace(/\p{Cc}/gu, ' ').trim();
  if (!a) refuse('alt_required');
  if (a.length > 200) throw new ValidationError({ altText: ['too_long'] });
  return a;
};

/** Owner or Kynetic admin. Stores the derivative, then the row; a storage failure leaves no row. */
export async function uploadPageAsset(
  ctx: TenantContextInput,
  input: {
    pageId: string;
    altText: string;
    file: { name: string; type: string; bytes: Uint8Array };
  },
  opts: { db?: Db; storage?: StorageAdapter; now?: Date } = {}
): Promise<{ asset: PageAssetRow; created: boolean }> {
  if (!['owner', 'admin'].includes(ctx.role)) throw new AppError('FORBIDDEN');
  await requireModule(ctx, 'sites', opts);
  let altText: string;
  try {
    altText = altSchema(input.altText ?? '');
  } catch (e) {
    if (e instanceof ValidationError && e.fieldErrors?.file)
      throw new ValidationError({ altText: ['required'] });
    throw e;
  }
  // The page must be this business's own page; RLS hides any other, so a stranger's id is a 404.
  const page = await withTenant(
    ctx,
    async (tx) =>
      (
        (await tx.execute(
          sql`select id from landing_pages where id = ${input.pageId}`
        )) as unknown as { id: string }[]
      )[0],
    opts
  );
  if (!page) throw new AppError('NOT_FOUND');
  await enforceRateLimit(opts.db ?? getDb(), RATE_LIMITS.pageAssetTenant, ctx.tenantId, opts.now);

  const img = await processPageImage(input.file);
  const id = pageAssetId(input.pageId, img.sha256);
  const storageKey = tenantKey(ctx.tenantId, 'pages', input.pageId, `${id}.${EXT[img.type]}`);

  const existing = await withTenant(
    ctx,
    async (tx) =>
      (
        (await tx.execute(sql`select id from page_assets where id = ${id}`)) as unknown as {
          id: string;
        }[]
      )[0],
    opts
  );
  if (!existing) {
    try {
      await (opts.storage ?? getStorage()).put(storageKey, img.body, {
        contentType: TYPES[img.type].mime
      });
    } catch (e) {
      throw new AppError('PROVIDER_ERROR', {
        message: 'The image could not be stored. Try again shortly.',
        cause: e
      });
    }
  }
  const created = await withTenant(
    ctx,
    async (tx) => {
      const rows = (await tx.execute(
        sql`insert into page_assets (id, tenant_id, page_id, storage_key, detected_type, width, height, size_bytes, alt_text)
            values (${id}, ${ctx.tenantId}, ${input.pageId}, ${storageKey}, ${img.type}, ${img.width}, ${img.height}, ${img.body.byteLength}, ${altText})
            on conflict (id) do nothing returning id`
      )) as unknown as { id: string }[];
      return rows.length > 0;
    },
    opts
  );
  return {
    asset: {
      id,
      storageKey,
      detectedType: img.type,
      width: img.width,
      height: img.height,
      sizeBytes: img.body.byteLength,
      altText
    },
    created
  };
}
