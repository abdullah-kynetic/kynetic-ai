import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('booking module never sends outside the gate (SPEC-2-03-A11, SPEC-2-06)', () => {
  it('no provider is called directly from src/server/appointments', () => {
    const dir = 'src/server/appointments';
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
      const src = readFileSync(`${dir}/${f}`, 'utf8');
      expect(src, f).not.toMatch(
        /\bProvider\.send\(|provider\.send\(|getEmailProvider\(|new Twilio|fetch\(['"`]https:\/\/api\.(twilio|resend)/
      );
    }
    const reminders = readFileSync(`${dir}/reminders.ts`, 'utf8');
    expect(reminders).toMatch(/sendSms\(/);
    expect(reminders).toMatch(/sendEmailToContact\(/);
  });
});
