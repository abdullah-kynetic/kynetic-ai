import { describe, expect, it, vi } from 'vitest';

vi.mock('@/server/db/client', async (o) =>
  (await import('../../helpers/view-as-fake')).dbClientMock(o)
);

describe('impersonation index barrel', () => {
  it('re-exports the public service and evaluate API and nothing writes at import time', async () => {
    const api = await import('@/server/impersonation');
    for (const name of [
      'startViewAs',
      'endViewAs',
      'resolveViewAs',
      'withViewAs',
      'listViewAsTenants',
      'evaluateSession',
      'formatCookie',
      'parseCookie',
      'reasonSchema',
      'VIEW_AS',
      'VIEW_AS_COOKIE',
      'VIEW_AS_RETURN_COOKIE'
    ])
      expect(api, name).toHaveProperty(name);
    expect(api.VIEW_AS).toEqual({ maxMs: 1_800_000, reasonMin: 10, reasonMax: 500 });
    expect(api.VIEW_AS_COOKIE).toBe('view_as');
    expect(api.VIEW_AS_RETURN_COOKIE).toBe('view_as_return');
  });
});
