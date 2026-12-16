import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { walk } from './lib';

// SPEC-1-AUTO-A9: a send started as the AI (actor type 'alex') must say so to the gate, with
// `initiator: 'ai'`, so the autonomy limits apply. A file that sends as 'alex' and never names an
// initiator is a path around those limits.
const SEND = /\b(?:sendSms|sendOrHoldSms|startOutboundCall)\s*\(/;
const AS_AI = /type:\s*'alex'/;
const TYPE_ONLY = new Set(['messaging/sms.ts', 'messaging/email.ts']);

export function aiSendWithoutInitiator(serverDir: string): string[] {
  const found: string[] = [];
  for (const f of walk(serverDir)) {
    const rel = relative(serverDir, f).replaceAll('\\', '/');
    if (TYPE_ONLY.has(rel) || rel.startsWith('outbound/')) continue;
    const text = readFileSync(f, 'utf8');
    if (SEND.test(text) && AS_AI.test(text) && !text.includes('initiator')) found.push(rel);
  }
  return found;
}

describe('SPEC-1-AUTO-A9 no AI send path avoids the autonomy gate', () => {
  it('SPEC-1-AUTO-A9: passes on main', () => {
    expect(aiSendWithoutInitiator(resolve(__dirname, '../../src/server'))).toEqual([]);
  });
  it('SPEC-1-AUTO-A9: fails on a planted AI send with no initiator', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-'));
    mkdirSync(join(dir, 'rogue'), { recursive: true });
    writeFileSync(
      join(dir, 'rogue/send.ts'),
      "await sendSms(ctx, { actor: { type: 'alex' } }, { provider });"
    );
    expect(aiSendWithoutInitiator(dir)).toEqual(['rogue/send.ts']);
  });
  it('SPEC-1-AUTO-A9: passes when the planted AI send names the initiator', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-'));
    writeFileSync(
      join(dir, 'ok.ts'),
      "await sendSms(ctx, { actor: { type: 'alex' } }, { provider, gate: { initiator: 'ai' } });"
    );
    expect(aiSendWithoutInitiator(dir)).toEqual([]);
  });
});
