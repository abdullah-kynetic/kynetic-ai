import { describe, expect, it } from 'vitest';
import { parseEnv } from '@/server/env';
import { isOriginAllowed } from '@/server/security/origin';
import { connectCallbackUrl, verifyState } from '@/server/tool-connections';

// T4-B2: the connect callback is built only with its flag on and its secret set (SPEC-COMP-A12).
const SECRET = 'unit-callback-secret-0123456789abcdefghij';
const base = {
  NODE_ENV: 'test',
  APP_BASE_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  DATABASE_URL_AUTH: 'postgres://a:p@localhost:5432/db',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  APP_ENCRYPTION_KEY: 'y'.repeat(32)
};
const tenantId = '11111111-1111-4111-8111-111111111111';

describe('connect callback configuration', () => {
  it('SPEC-COMP-A12 the flag is off by default and cannot be turned on without a 32-character secret', () => {
    const env = parseEnv(base);
    expect(env.COMPOSIO_CALLBACK_ENABLED).toBe(false);
    expect(env.COMPOSIO_CALLBACK_SECRET).toBeUndefined();
    expect(() => parseEnv({ ...base, COMPOSIO_CALLBACK_ENABLED: 'true' })).toThrow(
      /COMPOSIO_CALLBACK_ENABLED/
    );
    expect(() => parseEnv({ ...base, COMPOSIO_CALLBACK_SECRET: 'short' })).toThrow(
      /COMPOSIO_CALLBACK_SECRET/
    );
    // The error names the setting, never its value.
    try {
      parseEnv({ ...base, COMPOSIO_CALLBACK_SECRET: 'short-value-to-hide' });
    } catch (e) {
      expect(String(e)).not.toContain('short-value-to-hide');
    }
    const on = parseEnv({
      ...base,
      COMPOSIO_CALLBACK_ENABLED: 'true',
      COMPOSIO_CALLBACK_SECRET: SECRET
    });
    expect(on.COMPOSIO_CALLBACK_ENABLED).toBe(true);
  });

  it('SPEC-COMP-A12 with the flag off the provider returns to the settings page and carries no state', () => {
    expect(
      connectCallbackUrl(
        'https://portal.example.test/api/tools/connections',
        tenantId,
        'calendar',
        {
          enabled: false,
          secret: SECRET
        }
      )
    ).toBe('https://portal.example.test/dashboard/settings/tools');
    expect(
      connectCallbackUrl('https://portal.example.test/x', tenantId, 'calendar', { enabled: true })
    ).toBe('https://portal.example.test/dashboard/settings/tools');
  });

  it('SPEC-COMP-A12 with the flag on the provider returns to the callback with a state signed for this tenant and toolkit', () => {
    const url = new URL(
      connectCallbackUrl(
        'https://portal.example.test/api/tools/connections',
        tenantId,
        'calendar',
        {
          enabled: true,
          secret: SECRET
        }
      )
    );
    expect(url.origin + url.pathname).toBe(
      'https://portal.example.test/api/tools/connections/callback'
    );
    expect(verifyState(url.searchParams.get('state')!, SECRET)).toEqual({
      tenantId,
      toolkit: 'calendar'
    });
    expect(url.toString()).not.toContain(SECRET);
  });

  it('SPEC-COMP-A12 the provider can post to the callback without a browser Origin; other tool routes still need it', () => {
    const appOrigin = 'http://localhost:3000';
    expect(
      isOriginAllowed({
        method: 'POST',
        pathname: '/api/tools/connections/callback',
        origin: null,
        appOrigin
      })
    ).toBe(true);
    for (const pathname of ['/api/tools/connections', '/api/tools/allowed']) {
      expect(isOriginAllowed({ method: 'POST', pathname, origin: null, appOrigin })).toBe(false);
    }
  });
});
