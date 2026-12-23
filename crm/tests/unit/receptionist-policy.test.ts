import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '@/server/env';
import { MODULE_KEYS } from '@/server/modules/keys';
import {
  DEFAULT_ESCALATION_KEYWORDS,
  NO_PRICE_LINE,
  replyTo,
  shouldAnswer,
  validateSettings,
  type ValidSettings
} from '@/server/receptionist/policy';
import { StubReceptionistProvider } from '@/server/receptionist/provider';
import { DEFAULT_SETTINGS } from '@/server/receptionist/service';

const base: ValidSettings = {
  ...DEFAULT_SETTINGS,
  escalationKeywords: [...DEFAULT_ESCALATION_KEYWORDS]
};
const withNumber = { ...base, handoffNumberE164: '+15555550123' };

describe('SPEC-S4-A2 AI receptionist rules', () => {
  it('SPEC-S4-A2-A1 the env flag defaults to off and the module key exists', () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      APP_BASE_URL: 'http://localhost:3000',
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      DATABASE_URL_AUTH: 'postgres://a:p@localhost:5432/db',
      BETTER_AUTH_SECRET: 'x'.repeat(32),
      APP_ENCRYPTION_KEY: 'y'.repeat(32)
    });
    expect(env.AI_RECEPTIONIST_ENABLED).toBe(false);
    expect(MODULE_KEYS).toContain('ai_receptionist');
    expect(DEFAULT_SETTINGS.enabled).toBe(false);
  });

  it('SPEC-S4-A2-A2 answer mode decides when the receptionist picks up', () => {
    const closed = { isOpenNow: false, unanswered: false };
    const openRang = { isOpenNow: true, unanswered: true };
    const openAnswered = { isOpenNow: true, unanswered: false };
    expect(shouldAnswer('after_hours_only', closed)).toBe(true);
    expect(shouldAnswer('after_hours_only', openRang)).toBe(false);
    expect(shouldAnswer('overflow', closed)).toBe(true);
    expect(shouldAnswer('overflow', openRang)).toBe(true);
    expect(shouldAnswer('overflow', openAnswered)).toBe(false);
    expect(shouldAnswer('always', openAnswered)).toBe(true);
  });

  it('SPEC-S4-A2-A3 settings are validated and cleaned', () => {
    const bad = validateSettings(
      {
        answerMode: 'whenever',
        greeting: 'hi',
        handoffNumberE164: '555-0123',
        maySay: 'x'.repeat(1001),
        escalationKeywords: []
      },
      base
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok)
      expect(Object.keys(bad.errors).sort()).toEqual([
        'answerMode',
        'escalationKeywords',
        'greeting',
        'handoffNumberE164',
        'maySay'
      ]);
    const good = validateSettings(
      {
        answerMode: 'always',
        handoffNumberE164: '+15555550123',
        escalationKeywords: ['Flooding', ' flooding ', 'GAS']
      },
      base
    );
    expect(good.ok && good.value.escalationKeywords).toEqual(['flooding', 'gas']);
    expect(good.ok && good.value.answerMode).toBe('always');
    const cleared = validateSettings({ handoffNumberE164: '' }, withNumber);
    expect(cleared.ok && cleared.value.handoffNumberE164).toBeNull();
  });

  it('SPEC-S4-A2-A5 an escalation word hands off with a number and asks for a callback without one', () => {
    const a = replyTo('Water is flooding my basement', withNumber);
    expect(a.end).toMatchObject({ outcome: 'handed_off', reason: 'escalation: flooding' });
    const b = replyTo('There is a gas smell', base);
    expect(b.end).toMatchObject({ outcome: 'needs_callback', reason: 'escalation: gas' });
    expect(b.text).toMatch(/911/);
    expect(replyTo('can I talk to a person', withNumber).end?.outcome).toBe('handed_off');
    expect(replyTo('can I talk to a person', base).end?.outcome).toBe('needs_callback');
    // a keyword inside another word does not trigger
    expect(replyTo('the fireplace mantel', base).end).toBeUndefined();
  });

  it('SPEC-S4-A2-A6 it never quotes a price or invents facts', () => {
    for (const q of ['How much for a new roof?', 'can I get a quote', 'what does it cost']) {
      const r = replyTo(q, { ...withNumber, maySay: 'We are open 8 to 5.' });
      expect(r.text).toBe(NO_PRICE_LINE);
      expect(r.text).not.toMatch(/\$|\d/);
      expect(r.end?.outcome).toBe('needs_callback');
    }
    expect(replyTo('what are your hours', { ...base, maySay: 'We are open 8 to 5.' }).text).toBe(
      'We are open 8 to 5.'
    );
    const none = replyTo('what are your hours', base);
    expect(none.text).toMatch(/Someone will confirm/);
    expect(none.text).not.toMatch(/\d/);
  });

  it('SPEC-S4-A2-A7 the module cannot place an outbound call', () => {
    const provider = new StubReceptionistProvider();
    expect(Object.keys(Object.getPrototypeOf(provider)).concat(Object.keys(provider))).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/outbound|placeTestCall|startCall|dial|send/i)])
    );
    expect(typeof (provider as unknown as Record<string, unknown>).startOutboundCall).toBe(
      'undefined'
    );
    expect(typeof (provider as unknown as Record<string, unknown>).placeTestCall).toBe('undefined');
    const dir = fileURLToPath(new URL('../../src/server/receptionist', import.meta.url));
    const forbidden =
      /from\s+['"][^'"]*(?:calls\/outbound|\/outbound|\/messaging|adapters\/(?:voice|sms|email)|retell|elevenlabs)[^'"]*['"]|startOutboundCall|placeTestCall|sendSms|sendEmail/i;
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
      const text = readFileSync(join(dir, f), 'utf8');
      expect(forbidden.test(text), `${f} must not reach an outbound path`).toBe(false);
    }
  });

  it('SPEC-S4-A2-A7 the stub provider rejects a bad signature and a malformed body', () => {
    const p = new StubReceptionistProvider();
    const body = JSON.stringify({
      providerCallId: 'c1',
      callerE164: '+15555550100',
      startedAt: '2026-12-23T10:00:00Z',
      callerTurns: ['hello']
    });
    expect(() => p.parseInboundCall({}, body)).toThrow();
    expect(() => p.parseInboundCall({ 'x-fake-signature': 'valid' }, '{"x":1}')).toThrow();
    expect(p.parseInboundCall({ 'x-fake-signature': 'valid' }, body).callerTurns).toEqual([
      'hello'
    ]);
  });
});
