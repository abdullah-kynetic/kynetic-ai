import { describe, expect, it } from 'vitest';
import { classifyTwilioError, KNOWN_TWILIO_ERROR_CODES } from '@/server/adapters/sms/twilio-errors';
import { isHelpKeyword, isStartKeyword, isStopKeyword } from '@/server/adapters/sms/keywords';
import { countSegments } from '@/server/messaging/segments';
import {
  KNOWN_REJECTION_CODES,
  rejectionReason,
  clientFacingA2pText
} from '@/server/messaging/a2p';
import { validateReplyTemplate } from '@/server/messaging/templates';

describe('SPEC-1-11-A4 segment counts at the boundaries', () => {
  it('160 and 161 GSM characters, 70 and 71 unicode characters', () => {
    expect(countSegments('a'.repeat(160))).toBe(1);
    expect(countSegments('a'.repeat(161))).toBe(2);
    expect(countSegments('é'.repeat(160))).toBe(1);
    expect(countSegments('€'.repeat(70))).toBe(1); // 2 septets each
    expect(countSegments('😀'.repeat(35))).toBe(1); // 70 units
    expect(countSegments('😀'.repeat(36))).toBe(2); // 72 units
    expect(countSegments('ж'.repeat(70))).toBe(1);
    expect(countSegments('ж'.repeat(71))).toBe(2);
  });
});

describe('SPEC-1-06-A4 only exact keywords', () => {
  it('matches the carrier words and nothing inside a sentence', () => {
    expect(isStopKeyword(' STOP ')).toBe(true);
    expect(isStopKeyword('please stop')).toBe(false);
    expect(isStartKeyword('Start')).toBe(true);
    expect(isStartKeyword('unstop')).toBe(true);
    expect(isStartKeyword('I want to start')).toBe(false);
    expect(isHelpKeyword('help me')).toBe(false);
  });
});

describe('SPEC-1-05-A3 every mapped carrier code has a class and a plain reason', () => {
  it('maps all known codes, and keeps unknown ones as unknown', () => {
    for (const code of KNOWN_TWILIO_ERROR_CODES) {
      const r = classifyTwilioError(code);
      expect(r.reason.length).toBeGreaterThan(10);
    }
    expect(classifyTwilioError('21610').cls).toBe('opted_out');
    expect(classifyTwilioError('30007').cls).toBe('carrier_filtered');
    expect(classifyTwilioError('99999')).toMatchObject({ cls: 'unknown' });
  });
});

describe('SPEC-1-03-A5 and A6 rejection reasons and client wording', () => {
  it('every known rejection code has its own plain reason', () => {
    for (const code of KNOWN_REJECTION_CODES) {
      expect(rejectionReason(code)).not.toContain('code ');
    }
  });
  it('never claims texting is live before approval', () => {
    for (const s of ['not_started', 'submitted', 'pending', 'rejected', 'suspended'] as const) {
      expect(clientFacingA2pText(s)).not.toMatch(/approved|ready/i);
    }
    expect(clientFacingA2pText('approved')).toMatch(/approved/i);
  });
});

describe('SPEC-1-06 reply template validation', () => {
  it('needs the business name, STOP in help, and no links', () => {
    expect(validateReplyTemplate('stop', 'Bye', 'Acme')).toMatch(/business name/);
    expect(validateReplyTemplate('help', 'Acme help line', 'Acme')).toMatch(/STOP/);
    expect(validateReplyTemplate('help', 'Acme: https://x.test reply STOP', 'Acme')).toMatch(
      /Links/
    );
    expect(
      validateReplyTemplate('help', 'Acme: call us. Reply STOP to opt out', 'Acme')
    ).toBeNull();
  });
});

describe('SPEC-1-01-A6 account administration stays inside adapters/sms and messaging', () => {
  it('no other file calls the subaccount or number-purchase client', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const root = join(__dirname, '../../src');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (
          /\.tsx?$/.test(f) &&
          /\.(createSubaccount|buyNumber|releaseNumber|submitA2p)\(/.test(readFileSync(p, 'utf8'))
        ) {
          hits.push(p.slice(root.length + 1));
        }
      }
    };
    walk(root);
    expect(hits.filter((h) => !h.startsWith('server/messaging/'))).toEqual([]);
  });
});
