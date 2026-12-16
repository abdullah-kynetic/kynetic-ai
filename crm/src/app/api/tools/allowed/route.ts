import { NextResponse } from 'next/server';
import { z } from 'zod';
import { stageScope } from '@/server/deals';
import { withApi } from '@/server/security/with-api';
import { listToolCatalog, setToolEnabled } from '@/server/tool-connections';
import { parseJsonBody } from '@/server/validation';

export const dynamic = 'force-dynamic';

const body = z.object({
  toolSlug: z.string().trim().min(1).max(120),
  enabled: z.boolean(),
  confirmWrite: z.boolean().optional()
});

export const PUT = withApi(async (request) => {
  const { ctx } = await stageScope(request.headers);
  await setToolEnabled(ctx, await parseJsonBody(request, body));
  return NextResponse.json({ ok: true, catalog: await listToolCatalog(ctx) });
});
