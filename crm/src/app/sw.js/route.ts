import { getEnv } from '@/server/env';
import { buildServiceWorkerSource, killSwitchWorkerSource } from '@/lib/pwa/sw-source';

export const dynamic = 'force-dynamic';

// SPEC-6-07-A6, A7. Always no-cache with the root scope. With the flag off it serves the kill switch
// worker, which clears every cache and unregisters itself on each phone that still has the old one.
export function GET() {
  const env = getEnv();
  const body = env.PWA_ENABLED
    ? buildServiceWorkerSource(env.BUILD_COMMIT_SHA ?? 'dev')
    : killSwitchWorkerSource();
  return new Response(body, {
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Service-Worker-Allowed': '/'
    }
  });
}
