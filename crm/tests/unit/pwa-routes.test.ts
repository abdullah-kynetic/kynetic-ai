import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { resetEnvCacheForTests } from '@/server/env';
import { GET as manifestGet } from '@/app/manifest.webmanifest/route';
import { GET as swGet } from '@/app/sw.js/route';

beforeAll(() => {
  Object.assign(process.env, {
    DATABASE_URL: 'postgres://u:p@localhost:5432/x',
    DATABASE_URL_AUTH: 'postgres://u:p@localhost:5432/x',
    APP_BASE_URL: 'http://localhost:3000',
    BETTER_AUTH_SECRET: 'unit-only-secret-not-real-0000000000000000',
    APP_ENCRYPTION_KEY: 'unit-only-encryption-key-not-real-000'
  });
});
afterEach(() => {
  delete process.env.PWA_ENABLED;
  resetEnvCacheForTests();
});

describe('SPEC-6-07 routes', () => {
  it('SPEC-6-07-A6: with PWA_ENABLED=false there is no manifest and /sw.js is the self-unregistering worker', async () => {
    process.env.PWA_ENABLED = 'false';
    resetEnvCacheForTests();
    expect(manifestGet().status).toBe(404);
    const sw = swGet();
    expect(sw.headers.get('Cache-Control')).toContain('no-cache');
    const text = await sw.text();
    expect(text).toContain('registration.unregister()');
    expect(text).not.toContain("addEventListener('fetch'");
  });

  it('SPEC-6-07-A7: with the flag on /sw.js is no-cache with root scope and the manifest is served', async () => {
    process.env.PWA_ENABLED = 'true';
    resetEnvCacheForTests();
    const sw = swGet();
    expect(sw.headers.get('Cache-Control')).toMatch(/no-cache/);
    expect(sw.headers.get('Service-Worker-Allowed')).toBe('/');
    expect(sw.headers.get('Content-Type')).toContain('javascript');
    expect(await sw.text()).toContain("addEventListener('fetch'");
    const manifest = manifestGet();
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get('Content-Type')).toContain('manifest+json');
    expect((await manifest.json()).display).toBe('standalone');
  });
});
