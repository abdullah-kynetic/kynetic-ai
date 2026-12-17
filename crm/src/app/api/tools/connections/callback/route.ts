import { NextResponse } from 'next/server';
import { getDb } from '@/server/db/client';
import { getEnv } from '@/server/env';
import { RateLimitedError } from '@/server/errors';
import { enforceRateLimit, RATE_LIMITS } from '@/server/security/rate-limit';
import { clientIp } from '@/server/security/with-api';
import { completeConnection, TOOLS_SETTINGS_PATH } from '@/server/tool-connections';

export const dynamic = 'force-dynamic';

// SPEC-COMP section 5 (T4-B2). Public: the provider sends the client's browser here (GET) after sign-in,
// or posts here (POST). The signed state is the only input that matters; the connection turns active only
// when the provider confirms it. Off (COMPOSIO_CALLBACK_ENABLED) answers 404. Nothing from the request is echoed.
const noStore = { 'Cache-Control': 'no-store' };

async function handle(request: Request, state: string) {
  const env = getEnv();
  if (!env.COMPOSIO_CALLBACK_ENABLED) return null;
  const db = getDb();
  await enforceRateLimit(db, RATE_LIMITS.publicToken, clientIp(request));
  return completeConnection(state, { secret: env.COMPOSIO_CALLBACK_SECRET, db });
}

function limited(e: unknown) {
  if (!(e instanceof RateLimitedError)) throw e;
  return new Response(null, {
    status: 429,
    headers: { ...noStore, 'Retry-After': String(e.retryAfterSeconds) }
  });
}

export async function GET(request: Request) {
  try {
    const result = await handle(request, new URL(request.url).searchParams.get('state') ?? '');
    if (!result) return new Response(null, { status: 404, headers: noStore });
    const outcome = !result.ok ? 'failed' : result.status === 'active' ? 'done' : 'pending';
    const dest = new URL(TOOLS_SETTINGS_PATH, getEnv().APP_BASE_URL);
    dest.searchParams.set('connect', outcome);
    return new Response(null, { status: 303, headers: { ...noStore, Location: dest.toString() } });
  } catch (e) {
    return limited(e);
  }
}

export async function POST(request: Request) {
  try {
    const fromQuery = new URL(request.url).searchParams.get('state');
    const body = fromQuery
      ? null
      : ((await request.json().catch(() => null)) as { state?: unknown } | null);
    const state = fromQuery ?? (typeof body?.state === 'string' ? body.state : '');
    const result = await handle(request, state);
    if (!result) return new Response(null, { status: 404, headers: noStore });
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, reason: result.reason },
        { status: result.reason === 'bad_state' ? 400 : 503, headers: noStore }
      );
    }
    return NextResponse.json({ ok: true, status: result.status }, { headers: noStore });
  } catch (e) {
    return limited(e);
  }
}
