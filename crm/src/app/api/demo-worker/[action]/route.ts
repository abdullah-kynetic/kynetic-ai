import { NextResponse } from 'next/server';
import { handleWorker } from '@/server/demo-generator/worker-api';

export const dynamic = 'force-dynamic';

// Build worker endpoints (bearer token from the environment). See src/server/demo-generator/worker-api.ts.
export async function POST(request: Request, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  const body = await request.json().catch(() => ({}));
  const res = await handleWorker(action, body, request.headers.get('authorization'));
  return NextResponse.json(res.body, {
    status: res.status,
    headers: { 'Cache-Control': 'no-store' }
  });
}
