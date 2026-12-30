import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// KOS-200: offline tests for the notification gates that need no database. Everything is synthetic.
// Any real network call fails the test (fetch is replaced), and the job queue is a spy.

const enqueueSpy = vi.fn();
const envState = { SUPPORT_ALERT_EMAIL_ENABLED: false };
const loadShellContext = vi.fn();

vi.mock('@/server/jobs', () => ({
  enqueue: (...a: unknown[]) => enqueueSpy(...a)
}));
vi.mock('@/server/env', () => ({ getEnv: () => ({ ...envState }) }));
vi.mock('@/server/shell', () => ({
  loadShellContext: (...a: unknown[]) => loadShellContext(...a)
}));

import {
  absoluteLink,
  renderNotificationEmail,
  supportAlertEmailAllowed
} from '@/server/notifications/email';
import { enqueueSupportReplyEmail, notify } from '@/server/notifications';
import { notificationContext } from '@/server/notifications/request';
import { EMAIL_OFF_BY_DEFAULT, NOTIFICATION_TYPES } from '@/server/notifications/types';
import type { Tx } from '@/server/db/client';

const TENANT = '11111111-1111-4111-8111-111111111111';
const NOTIF = '33333333-3333-4333-8333-333333333333';
const USER = 'aaaaaaa1-0000-4000-8000-000000000001';
const realFetch = globalThis.fetch;

beforeEach(() => {
  enqueueSpy.mockReset();
  loadShellContext.mockReset();
  envState.SUPPORT_ALERT_EMAIL_ENABLED = false;
  globalThis.fetch = (() => {
    throw new Error('unmocked network call');
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

// A transaction that fails the test if anything touches it.
const untouchedTx = new Proxy(
  {},
  {
    get() {
      throw new Error('the transaction was used');
    }
  }
) as unknown as Tx;

describe('supportAlertEmailAllowed (flag AND person setting)', () => {
  it.each([
    [false, false, false],
    [true, false, false],
    [false, true, false],
    [true, true, true]
  ])('env=%s person=%s -> %s', (env, person, want) => {
    expect(supportAlertEmailAllowed(env, person)).toBe(want);
  });

  it('does not treat truthy non-booleans as on', () => {
    expect(supportAlertEmailAllowed('true' as unknown as boolean, true)).toBe(false);
    expect(supportAlertEmailAllowed(true, 1 as unknown as boolean)).toBe(false);
  });
});

describe('enqueueSupportReplyEmail (disabled sending flag)', () => {
  it('queues nothing while SUPPORT_ALERT_EMAIL_ENABLED is off', async () => {
    await enqueueSupportReplyEmail(untouchedTx, {
      tenantId: TENANT,
      notificationId: NOTIF
    });
    expect(enqueueSpy).not.toHaveBeenCalled();
  });

  it('queues exactly one job, keyed by notification id, while it is on', async () => {
    envState.SUPPORT_ALERT_EMAIL_ENABLED = true;
    const payload = { tenantId: TENANT, notificationId: NOTIF };
    const tx = { marker: 'tx' } as unknown as Tx;
    await enqueueSupportReplyEmail(tx, payload);
    expect(enqueueSpy).toHaveBeenCalledTimes(1);
    expect(enqueueSpy).toHaveBeenCalledWith('notification.email', payload, {
      tx,
      singletonKey: NOTIF
    });
  });
});

describe('notify input validation runs before any database or queue work', () => {
  const bad: [string, unknown][] = [
    ['unknown type', { type: 'marketing_blast', title: 'x' }],
    ['empty title', { type: 'booked', title: '   ' }],
    ['empty body', { type: 'booked', title: 'x', body: '  ' }],
    ['empty link', { type: 'booked', title: 'x', link: '' }],
    ['non-uuid user', { type: 'booked', title: 'x', userId: 'not-a-uuid' }],
    ['missing type', { title: 'x' }]
  ];
  it.each(bad)('rejects %s', async (_name, input) => {
    await expect(
      notify(untouchedTx, input as never, {
        enqueueEmail: enqueueSpy as never
      })
    ).rejects.toThrow();
    expect(enqueueSpy).not.toHaveBeenCalled();
  });
});

describe('notification types and defaults', () => {
  it('only the two support types are email-off by default', () => {
    expect([...EMAIL_OFF_BY_DEFAULT].sort()).toEqual(['support_reply', 'support_request']);
    for (const k of EMAIL_OFF_BY_DEFAULT) expect(NOTIFICATION_TYPES).toContain(k);
  });
});

describe('absoluteLink and renderNotificationEmail edge cases', () => {
  const base = 'https://portal.example.test';
  it.each([
    'javascript:alert(1)',
    '//evil.example.test',
    'https://evil.example.test/x',
    'leads/1',
    '',
    null
  ])('drops %j', (link) => {
    expect(absoluteLink(link, base)).toBeNull();
  });

  it('keeps in-app paths with a query string', () => {
    expect(absoluteLink('/leads?id=1', base)).toBe(`${base}/leads?id=1`);
  });

  it('escapes quotes and angle brackets in the html body and link', () => {
    const m = renderNotificationEmail(
      { title: 'A "q" <b>', body: 'x & <script>y</script>' },
      `${base}/a?x="1"`
    );
    expect(m.html).not.toContain('<script>');
    expect(m.html).not.toContain('<b>');
    expect(m.html).toContain('&quot;q&quot;');
    expect(m.html).toContain('x &amp; &lt;script&gt;');
    expect(m.subject).toBe('A "q" <b>');
  });
});

describe('notificationContext (request.ts)', () => {
  const headers = new Headers({ 'x-user-id': 'attacker-supplied' });

  it('reports signed out when there is no session', async () => {
    loadShellContext.mockResolvedValue(null);
    expect(await notificationContext(headers)).toEqual({
      signedIn: false,
      ctx: null
    });
  });

  it('reports signed in without a tenant for staff outside a tenant', async () => {
    loadShellContext.mockResolvedValue({
      user: { id: USER },
      tenant: null,
      role: 'admin'
    });
    expect(await notificationContext(headers)).toEqual({
      signedIn: true,
      ctx: null
    });
  });

  it('takes the user id and role from the session, never from the request', async () => {
    loadShellContext.mockResolvedValue({
      user: { id: USER },
      tenant: { id: TENANT },
      role: 'staff'
    });
    const r = await notificationContext(headers, 'claimed-tenant');
    expect(r).toEqual({
      signedIn: true,
      ctx: { tenantId: TENANT, userId: USER, role: 'staff' }
    });
    expect(loadShellContext).toHaveBeenCalledWith(headers, 'claimed-tenant');
  });

  it('uses the tenant the shell resolved, not the claimed one', async () => {
    loadShellContext.mockResolvedValue({
      user: { id: USER },
      tenant: { id: TENANT },
      role: 'owner'
    });
    const r = await notificationContext(headers, '99999999-9999-4999-8999-999999999999');
    expect(r.ctx?.tenantId).toBe(TENANT);
  });
});
