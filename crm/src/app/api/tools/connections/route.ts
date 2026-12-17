import { NextResponse } from 'next/server';
import { z } from 'zod';
import { stageScope } from '@/server/deals';
import { getEnv } from '@/server/env';
import { withApi } from '@/server/security/with-api';
import {
  connectCallbackUrl,
  getToolProvider,
  listConnections,
  listToolCatalog,
  revokeConnection,
  startConnection
} from '@/server/tool-connections';
import { parseJsonBody } from '@/server/validation';

export const dynamic = 'force-dynamic';

const body = z.object({ toolkit: z.string().trim().min(1).max(60) });

export const GET = withApi(async (request) => {
  const { ctx } = await stageScope(request.headers);
  return NextResponse.json({
    ok: true,
    connections: await listConnections(ctx),
    catalog: await listToolCatalog(ctx)
  });
});

export const POST = withApi(async (request) => {
  const { ctx } = await stageScope(request.headers);
  const { toolkit } = await parseJsonBody(request, body);
  const env = getEnv();
  const callbackUrl = connectCallbackUrl(request.url, ctx.tenantId, toolkit, {
    enabled: env.COMPOSIO_CALLBACK_ENABLED,
    secret: env.COMPOSIO_CALLBACK_SECRET
  });
  const out = await startConnection(ctx, toolkit, { provider: getToolProvider(), callbackUrl });
  return NextResponse.json({ ok: true, ...out });
});

export const DELETE = withApi(async (request) => {
  const { ctx } = await stageScope(request.headers);
  const { toolkit } = await parseJsonBody(request, body);
  await revokeConnection(ctx, toolkit, { provider: getToolProvider() });
  return NextResponse.json({ ok: true });
});
