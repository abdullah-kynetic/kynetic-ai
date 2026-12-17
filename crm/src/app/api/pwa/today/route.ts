import { NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { withApi } from '@/server/security/with-api';
import { getEnv } from '@/server/env';
import { AppError } from '@/server/errors';
import { clientUserScope } from '@/server/pwa/scope';
import { getVisitsForDay } from '@/server/pwa/read-models';

export const dynamic = 'force-dynamic';

export const GET = withApi(async (request) => {
  if (!getEnv().PWA_ENABLED) throw new AppError('NOT_FOUND');
  const ctx = await clientUserScope(request.headers);
  const date = new URL(request.url).searchParams.get('date') ?? undefined;
  const payload = await getVisitsForDay(ctx, date);
  const etag = `"${createHash('sha1').update(JSON.stringify(payload)).digest('hex').slice(0, 20)}"`;
  const headers = { 'Cache-Control': 'private, no-store', ETag: etag };
  if (request.headers.get('if-none-match') === etag)
    return new Response(null, { status: 304, headers });
  return NextResponse.json(payload, { headers });
});
