import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// SPEC-2-07-A11: nothing in the review module sends a message around the outbound gate. Every text
// or email it sends goes through `sendSms` or `sendEmailToContact`, which run the gate (consent, DNC,
// quiet hours, kill switches). Provider modules may be imported for their types only, and no file
// calls a provider's own send method. The behaviour side (gate off sends nothing) is tested in
// p3-review-requests.test.ts under the same id.

const DIR = 'src/server/reviews';
const code = (file: string) =>
  readFileSync(join(DIR, file), 'utf8')
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');
const files = readdirSync(DIR).filter((f) => f.endsWith('.ts'));

describe('SPEC-2-07 review sends never bypass the outbound gate', () => {
  it('SPEC-2-07-A11 review code imports providers for types only and calls no provider send', () => {
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const src = code(f);
      // Value imports of an adapter, an SDK or a provider client are not allowed.
      for (const m of src.matchAll(/^import\s+(type\s+)?[^;]*?from\s+'([^']+)'/gm)) {
        const typeOnly = Boolean(m[1]);
        const from = m[2]!;
        if (/adapters\/(sms|email|voice)|twilio|resend|postmark|sendgrid/i.test(from))
          expect({ file: f, from, typeOnly }).toMatchObject({ typeOnly: true });
      }
      // No direct provider calls such as provider.send(...) or smsProvider.sendSms(...).
      expect(src, f).not.toMatch(/[Pp]rovider\??\.(send|sendSms|sendEmail|createMessage)\s*\(/);
      expect(src, f).not.toMatch(/\bfetch\s*\(/);
    }
  });

  it('SPEC-2-07-A11 the only message sends in review code are the gated helpers', () => {
    const sends = files.flatMap((f) =>
      [...code(f).matchAll(/\b(send[A-Z]\w*)\s*\(/g)]
        .map((m) => m[1]!)
        .filter((name) => !/^send(Review|ReviewRequest)\b/.test(name))
        .map((name) => `${f}:${name}`)
    );
    const allowed = new Set(['sendSms', 'sendEmailToContact']);
    for (const s of sends) expect(allowed.has(s.split(':')[1]!), s).toBe(true);
    expect(sends.some((s) => s.endsWith(':sendSms'))).toBe(true);
    expect(sends.some((s) => s.endsWith(':sendEmailToContact'))).toBe(true);
  });
});
