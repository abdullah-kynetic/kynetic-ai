import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { envSchema } from '@/server/env';
import { MODULE_KEYS } from '@/server/modules/keys';
import { SYSTEM_CATALOG } from '@/server/modules/catalog';

const dir = join(__dirname, '../../src/server/referral-requests');
const source = (f: string) => readFileSync(join(dir, f), 'utf8');
/** Code without comments, so prose that names a forbidden idea does not trip the scan. */
const code = (f: string) =>
  source(f)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));

describe('referral requests source guards', () => {
  it('SPEC-RR-01-A15 the only way out is the shared gated senders, and no code reads a rating or sentiment', () => {
    const send = source('send.ts');
    expect(send).toContain("from '../messaging'");
    expect(send).toMatch(/sendSms\(/);
    expect(send).toMatch(/sendEmailToContact\(/);
    expect(send).toContain("module: 'referral_requests'");
    expect(send).toContain("purpose: 'referral_request'");
    // No provider is called directly, and no network call or outbound-gate bypass exists.
    for (const f of files) {
      const text = code(f);
      expect(text, f).not.toMatch(/\.send\(|fetch\(|skipConsent|bypass/);
      expect(text, f).not.toMatch(/\b(rating|stars?|sentiment|nps|score)\b/i);
    }
  });

  it('SPEC-RR-01-A16 the send flag is off by default and registered, and the module is a default-off catalog entry', () => {
    expect(envSchema.shape.REFERRAL_REQUESTS_ENABLED.parse(undefined)).toBe(false);
    const registry = readFileSync(join(__dirname, '../../../docs/saas/FLAG-REGISTRY.md'), 'utf8');
    expect(registry).toMatch(/\| `REFERRAL_REQUESTS_ENABLED` \| `false` \|/);
    expect(MODULE_KEYS).toContain('referral_requests');
    expect(SYSTEM_CATALOG.referral_requests.label).toBe('Referral requests');
    const migration = readFileSync(
      join(__dirname, '../../drizzle/1590_referral_requests.sql'),
      'utf8'
    );
    expect(migration).toContain("('referral_requests', 'Referral requests', false)");
  });
});
