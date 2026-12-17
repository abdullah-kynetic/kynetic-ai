import { getEnv } from '@/server/env';
import { buildManifest } from '@/lib/pwa/manifest';

export const dynamic = 'force-dynamic';

// SPEC-6-07-A1, A6. 404 while PWA_ENABLED is false, so nothing offers an install.
export function GET() {
  if (!getEnv().PWA_ENABLED) return new Response('Not found', { status: 404 });
  return new Response(JSON.stringify(buildManifest()), {
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600'
    }
  });
}
