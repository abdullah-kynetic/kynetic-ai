import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// SPEC-3-06-A8. The schedule code (subscribers, the date job, the milestone drafts) only creates draft
// invoices and internal notices. It must not import a sender, call the send functions, or reach the
// messaging layer. A person's click on send (invoices/send.ts) is the only way a payment request goes out.
const file = fileURLToPath(new URL('../../src/server/invoices/schedules.ts', import.meta.url));

const FORBIDDEN =
  /from\s+['"](?:\.\/send|\.\.\/messaging|\.\.\/outbound|\.\.\/adapters)[^'"]*['"]|\b(?:sendInvoice|sendReceipt|sendFirstReminder|sendQuote|sendSms|sendEmailToContact|checkOutbound)\s*\(/;

export function autoSendFindings(path: string): string[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => !line.trim().startsWith('//') && FORBIDDEN.test(line))
    .map(({ n, line }) => `${n}: ${line.trim()}`);
}

describe('no code path from the schedule subscribers sends', () => {
  it('SPEC-3-06-A8: schedules.ts reaches no send function', () => {
    expect(autoSendFindings(file)).toEqual([]);
  });

  it('SPEC-3-06-A8: schedules.ts is the only place a milestone becomes due, and it only drafts', () => {
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('createInvoiceDraftTx');
    expect(text).not.toMatch(/status:\s*'sent'/);
    expect(text).not.toMatch(/issueInvoice\(/);
  });

  it('fails on a planted subscriber that sends', () => {
    const dir = mkdtempSync(join(tmpdir(), 'no-auto-send-'));
    mkdirSync(dir, { recursive: true });
    const planted = join(dir, 'schedules.ts');
    writeFileSync(
      planted,
      "import { sendInvoice } from './send';\nawait sendInvoice(ctx, id, { channel: 'sms' });\n"
    );
    expect(autoSendFindings(planted)).toHaveLength(2);
  });
});
