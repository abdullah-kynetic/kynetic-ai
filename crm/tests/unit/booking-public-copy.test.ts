import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// SPEC-2-11-A7 and A6: the public booking code shows no price or result claim and never sends a message.
const files = [
  'src/components/booking/booking-flow.tsx',
  'src/app/book/[tenantSlug]/page-view.tsx',
  ...readdirSync('src/server/booking-public').map((f) => `src/server/booking-public/${f}`)
];
describe('public booking copy and sends', () => {
  it('SPEC-2-11-A7 no price, guarantee or result claim in the page copy', () => {
    const copy = readFileSync(files[0]!, 'utf8') + readFileSync(files[1]!, 'utf8');
    const strings = [...copy.matchAll(/(?:>|['"`])([^<>'"`{}\n]{12,})(?:<|['"`])/g)].map(
      (m) => m[1]!
    );
    const banned =
      /\$\d|\bprice\b|\bpricing\b|\bcost\b|\bguarantee|\bsave you\b|\bROI\b|\bresults?\b|\b\d+% /i;
    expect(strings.filter((s) => banned.test(s))).toEqual([]);
  });
  it('SPEC-2-11-A6 the booking page code calls no send function or provider', () => {
    for (const f of files.filter((x) => x.includes('booking-public/'))) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(
        /sendSms\(|sendEmail|getSmsProvider|getEmailProvider|new Twilio|api\.twilio|api\.resend/
      );
    }
  });
});
