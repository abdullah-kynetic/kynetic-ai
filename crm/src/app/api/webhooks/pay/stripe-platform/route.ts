import { NextResponse } from 'next/server';
import { getDb } from '@/server/db/client';
import { getEnv } from '@/server/env';
import { clientIp } from '@/server/security/with-api';
import { enforceRateLimit, RATE_LIMITS } from '@/server/security/rate-limit';
import { ingestMoneyWebhook } from '@/server/billing/money-webhooks';

export const dynamic = 'force-dynamic';

const MAX_BYTES = 1_000_000;

// SPEC-3-01. Verify the raw body, store once, queue, answer 200. Off (404) until PAYMENTS_WEBHOOKS_ENABLED.
export async function POST(request: Request) {
  const env = getEnv();
  if (!env.PAYMENTS_WEBHOOKS_ENABLED) return new NextResponse(null, { status: 404 });
  if (!env.STRIPE_WEBHOOK_SECRET) {
    return NextResponse.json({ received: false }, { status: 503 });
  }
  await enforceRateLimit(getDb(), RATE_LIMITS.providerWebhookSource, `stripe:${clientIp(request)}`);
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BYTES) return NextResponse.json({ received: false }, { status: 413 });
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return NextResponse.json({ received: false }, { status: 413 });
  const result = await ingestMoneyWebhook({
    rawBody: raw,
    signatureHeader: request.headers.get('stripe-signature'),
    secrets: [env.STRIPE_WEBHOOK_SECRET],
    livePermitted: env.PAYMENTS_LIVE_ALLOWED
  });
  if (result.status === 'rejected') return NextResponse.json({ received: false }, { status: 400 });
  return NextResponse.json({ received: true });
}
