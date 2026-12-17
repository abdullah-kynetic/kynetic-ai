import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { walk } from './lib';

// SPEC-6-03-A4 (static half; the HTTP half is in tests/integration/email-sequence.test.ts). An email
// sequence step has one implementation, `runEmailStep`, which sends only through `sendEmailToContact`
// (outbound gate, then suppression, then provider). Only the portal's automation worker and the gated
// HTTP send endpoint may run it, and neither may reach a provider directly.
const server = fileURLToPath(new URL('../../src/server', import.meta.url));
const read = (rel: string) => readFileSync(join(server, rel), 'utf8');
const PROVIDER_SEND = /\b\w*(?:provider|Provider|email|Email)\w*\.send\s*\(/;
// a value import of an email adapter (a type-only import of the provider interface is fine)
const ADAPTER_IMPORT = /^import\s+(?!type\b)[^;]*from\s+['"][./]*adapters\/email[^'"]*['"]/m;

describe('email sequence steps send only through the gate', () => {
  it('SPEC-6-03-A4: the step runner sends through sendEmailToContact and never calls a provider', () => {
    const step = read('email/sequence-step.ts');
    expect(step).toMatch(/\bsendEmailToContact\s*\(/);
    expect(step).not.toMatch(PROVIDER_SEND);
    expect(step).not.toMatch(ADAPTER_IMPORT);
    // and sendEmailToContact still checks the gate before its provider call
    const email = read('messaging/email.ts');
    expect(email.indexOf('checkOutbound(')).toBeGreaterThan(-1);
    expect(email.indexOf('checkOutbound(')).toBeLessThan(email.indexOf('provider.send('));
  });

  it('SPEC-6-03-A4: only the automation worker and the HTTP send endpoint run an email step', () => {
    const callers = walk(server)
      .filter((f) => /\brunEmailStep\s*\(/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(server, f).replaceAll('\\', '/'))
      .sort();
    expect(callers).toEqual([
      'automations/worker.ts',
      'email/sequence-step.ts',
      'service-api/messages-send.ts'
    ]);
    for (const rel of ['automations/worker.ts', 'service-api/messages-send.ts']) {
      expect(read(rel), rel).not.toMatch(PROVIDER_SEND);
    }
  });
});
