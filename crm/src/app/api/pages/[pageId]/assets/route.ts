import { NextResponse } from 'next/server';
import { AppError } from '@/server/errors';
import { idParam } from '@/server/money/api';
import { PAGE_ASSET_MAX_BYTES, uploadPageAsset } from '@/server/pages';
import { clientUserScope } from '@/server/pwa/scope';
import { withApi } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

// SPEC-5-05: a landing page image, sent as multipart with `file` and `altText`. The business comes
// from the session, never from the request. Owner only here; Kynetic admins upload from the admin side.
export const POST = withApi(
  async (request, { params: p }: { params: Promise<{ pageId: string }> }) => {
    const pageId = idParam((await p).pageId);
    const ctx = await clientUserScope(request.headers, 'tenant_data.write');
    const declared = Number(request.headers.get('content-length') ?? 0);
    // Multipart adds a little framing around the file, so allow a small margin before reading.
    if (declared > PAGE_ASSET_MAX_BYTES + 64 * 1024) throw new AppError('PAYLOAD_TOO_LARGE');
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File))
      throw new AppError('VALIDATION_FAILED', { fieldErrors: { file: ['required'] } });
    const { asset, created } = await uploadPageAsset(ctx, {
      pageId,
      altText: String(form.get('altText') ?? ''),
      file: { name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) }
    });
    return NextResponse.json(
      {
        ok: true,
        asset: { id: asset.id, width: asset.width, height: asset.height, altText: asset.altText }
      },
      { status: created ? 201 : 200 }
    );
  }
);
