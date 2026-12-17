import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { getEnv } from '@/server/env';
import { AppError } from '@/server/errors';
import { clientUserScope } from '@/server/pwa/scope';
import { getRecentConversations } from '@/server/pwa/read-models';

export const dynamic = 'force-dynamic';

export const GET = withApi(async (request) => {
  if (!getEnv().PWA_ENABLED) throw new AppError('NOT_FOUND');
  const ctx = await clientUserScope(request.headers);
  return NextResponse.json(await getRecentConversations(ctx), {
    headers: { 'Cache-Control': 'private, no-store' }
  });
});
