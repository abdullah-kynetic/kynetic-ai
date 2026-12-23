import { getOptionalStorage } from '@/server/adapters/storage';
import { readEmailImage } from '@/server/email/template-images';

export const dynamic = 'force-dynamic';

// SPEC-6-05-A12: public image for an email block. Mail clients fetch it without a session, so the file
// name is an unguessable uuid and only files under that tenant's email-images prefix resolve.
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ tenantId: string; file: string }> }
) {
  const { tenantId, file } = await ctx.params;
  const storage = getOptionalStorage();
  const img = storage ? await readEmailImage(storage, tenantId, file).catch(() => null) : null;
  if (!img)
    return new Response('Not found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' }
    });
  return new Response(Buffer.from(img.body), {
    headers: {
      'Content-Type': img.contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=31536000, immutable'
    }
  });
}
