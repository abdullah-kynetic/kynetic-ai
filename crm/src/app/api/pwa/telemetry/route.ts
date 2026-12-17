import { z } from 'zod';
import { withApi } from '@/server/security/with-api';
import { getEnv } from '@/server/env';
import { AppError } from '@/server/errors';
import { parseJsonBody } from '@/server/validation';

export const dynamic = 'force-dynamic';

const body = z.strictObject({ event: z.enum(['install', 'offline_load', 'sw_update']) });

// Privacy safe counters: an event name only. No user, tenant, address or payload is read or stored.
// Counted as one log line per event (`pwa.<event>`); the admin client page reads these later.
export const POST = withApi(async (request) => {
  if (!getEnv().PWA_ENABLED) throw new AppError('NOT_FOUND');
  const { event } = await parseJsonBody(request, body);
  process.stdout.write(`${JSON.stringify({ level: 'info', msg: `pwa.${event}` })}\n`);
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
});
