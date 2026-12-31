import { describe, expect, it } from 'vitest';
import {
  classifyClaudeOutput,
  parseLimitReset,
  subscriptionEnv
} from '@/server/demo-generator/claude-runner';
import { failureOutcome, isStaleRunning, limitOutcome } from '@/server/demo-generator/queue-policy';
import {
  defaultExpiry,
  deviceFromUserAgent,
  isBot,
  linkState,
  newShareToken,
  parseShareKey,
  shareKey
} from '@/server/demo-generator/share';

const now = new Date('2026-12-25T12:00:00Z');

describe('queue policy', () => {
  it('retries a failed build up to 3 attempts, then fails', () => {
    expect(failureOutcome(1, now).status).toBe('queued');
    expect(failureOutcome(2, now).status).toBe('queued');
    expect(failureOutcome(3, now)).toEqual({ status: 'failed', nextAttemptAt: null });
  });
  it('a usage limit waits for the reset time when known, otherwise 30 minutes', () => {
    expect(limitOutcome('2026-12-25T15:00:00Z', now).nextAttemptAt.toISOString()).toBe(
      '2026-12-25T15:01:00.000Z'
    );
    expect(limitOutcome(null, now).nextAttemptAt.toISOString()).toBe('2026-12-25T12:30:00.000Z');
    expect(limitOutcome('2026-12-25T11:00:00Z', now).nextAttemptAt.toISOString()).toBe(
      '2026-12-25T12:30:00.000Z'
    );
    expect(limitOutcome('garbage', now).status).toBe('waiting_for_reset');
  });
  it('detects a stalled worker', () => {
    expect(isStaleRunning('2026-12-25T11:50:00Z', null, now)).toBe(false);
    expect(isStaleRunning('2026-12-25T11:30:00Z', null, now)).toBe(true);
    expect(isStaleRunning(null, null, now)).toBe(true);
  });
});

describe('claude -p handling', () => {
  it('never passes an API key to claude', () => {
    const env = subscriptionEnv({
      ANTHROPIC_API_KEY: 'k',
      ANTHROPIC_AUTH_TOKEN: 't',
      CLAUDE_API_KEY: 'c',
      CLAUDE_CODE_OAUTH_TOKEN: 'keep',
      PATH: '/bin'
    });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(env.CLAUDE_API_KEY).toBeUndefined();
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('keep');
  });
  it('recognizes a usage limit and reads the reset time', () => {
    const r = classifyClaudeOutput('Claude usage limit reached|1798200000', 1, now);
    expect(r).toMatchObject({
      ok: false,
      kind: 'usage_limit',
      resetAt: new Date(1798200000 * 1000).toISOString()
    });
    expect(
      classifyClaudeOutput('You have hit your limit. Resets 2026-12-25T18:00:00Z', 0, now)
    ).toMatchObject({ kind: 'usage_limit', resetAt: '2026-12-25T18:00:00.000Z' });
    expect(parseLimitReset('limit reached, no time given', now)).toBeNull();
  });
  it('treats a clean exit as success and a bad exit as an error', () => {
    expect(classifyClaudeOutput('fine', 0)).toEqual({ ok: true, text: 'fine' });
    expect(classifyClaudeOutput('boom', 2)).toMatchObject({ ok: false, kind: 'error' });
  });
});

describe('share links', () => {
  it('builds and parses /demo/<slug>-<token>', () => {
    const t = newShareToken();
    expect(t).toMatch(/^[a-f0-9]{32}$/);
    expect(parseShareKey(shareKey('northstar-kb', t))).toEqual({ slug: 'northstar-kb', token: t });
    expect(parseShareKey('northstar-kb')).toBeNull();
    expect(parseShareKey(`UPPER-${t}`)).toBeNull();
  });
  it('is live for 30 days, then ended; revoked is ended at once', () => {
    const exp = defaultExpiry(now);
    expect((exp.getTime() - now.getTime()) / 86_400_000).toBe(30);
    expect(linkState({ expiresAt: exp, revokedAt: null }, new Date(exp.getTime() - 1))).toBe(
      'live'
    );
    expect(linkState({ expiresAt: exp, revokedAt: null }, exp)).toBe('expired');
    expect(linkState({ expiresAt: exp, revokedAt: now }, now)).toBe('revoked');
  });
  it('reads a rough device type and ignores bots', () => {
    expect(
      deviceFromUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148')
    ).toBe('mobile');
    expect(deviceFromUserAgent('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe('tablet');
    expect(deviceFromUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64) Chrome/120 Safari/537')).toBe(
      'desktop'
    );
    expect(deviceFromUserAgent(null)).toBe('unknown');
    expect(isBot('Googlebot/2.1')).toBe(true);
    expect(isBot('Mozilla/5.0 Chrome/120')).toBe(false);
  });
});

describe('worker endpoints are machine-only', () => {
  it('skips the browser Origin check for /api/demo-worker only', async () => {
    const { isOriginAllowed } = await import('@/server/security/origin');
    const base = { method: 'POST', origin: null, appOrigin: 'https://portal.example.test' };
    expect(isOriginAllowed({ ...base, pathname: '/api/demo-worker/claim' })).toBe(true);
    expect(isOriginAllowed({ ...base, pathname: '/api/admin/demo-generator' })).toBe(false);
    expect(isOriginAllowed({ ...base, pathname: '/demo/x' })).toBe(false);
  });
});
