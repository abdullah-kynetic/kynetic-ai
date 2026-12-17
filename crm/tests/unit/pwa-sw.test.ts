import { describe, expect, it } from 'vitest';
import { buildServiceWorkerSource, killSwitchWorkerSource } from '../../src/lib/pwa/sw-source';

describe('SPEC-6-07 service worker source', () => {
  const sw = buildServiceWorkerSource('abc123');
  it('SPEC-6-07-A7: never intercepts non-GET requests or API calls', () => {
    expect(sw).toContain("if (request.method !== 'GET') return;");
    expect(sw).toContain("url.pathname.startsWith('/api/')) return;");
    expect(sw).not.toMatch(/cache\.put\(request.*\/api/);
  });
  it('is versioned by build and purges on request', () => {
    expect(sw).toContain('"abc123"');
    expect(sw).toContain("type === 'purge'");
  });
  it('sanitises the version string', () => {
    expect(buildServiceWorkerSource('x";alert(1);//')).not.toContain('alert(1);//"');
  });
  it('SPEC-6-07-A6: the kill switch deletes caches and unregisters itself', () => {
    const kill = killSwitchWorkerSource();
    expect(kill).toContain('caches.delete');
    expect(kill).toContain('registration.unregister()');
    expect(kill).not.toContain("addEventListener('fetch'");
  });
});
