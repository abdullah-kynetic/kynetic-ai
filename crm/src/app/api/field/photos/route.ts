import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withApi } from '@/server/security/with-api';
import { fieldScope, readBytes } from '@/server/field/route-helpers';
import { addPhoto, MAX_PHOTO_BYTES } from '@/server/field';
import { parseSearchParams } from '@/server/validation';

export const dynamic = 'force-dynamic';

const query = z.strictObject({
  appointmentId: z.uuid(),
  clientUuid: z.uuid(),
  caption: z.string().max(500).optional(),
  takenAt: z.iso.datetime().optional()
});

// The photo is the request body (already resized on the phone), so a flaky connection retries one request
// and the clientUuid makes the retry safe. Content-Type must match the file's real type.
export const POST = withApi(async (request) => {
  const ctx = await fieldScope(request.headers, { write: true });
  const q = parseSearchParams(new URL(request.url), query);
  const bytes = await readBytes(request, MAX_PHOTO_BYTES);
  const contentType = (request.headers.get('content-type') ?? '').split(';')[0]!.trim();
  const { photo, created } = await addPhoto(ctx, { ...q, bytes, contentType });
  return NextResponse.json(
    { ok: true, photo: { id: photo.id, createdAt: photo.createdAt }, duplicate: !created },
    { status: created ? 201 : 200 }
  );
});
