import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { walk, type Finding } from './lib';

// SPEC-3-04-A10 and SPEC-3-05-A11. Every customer-facing message from quotes and invoices (the link,
// the receipt, the reminder) goes through `sendSms` or `sendEmailToContact`, which call the outbound gate
// first. The only files allowed to do that are the two send.ts files, and nothing in these folders may
// call a provider directly.
const server = fileURLToPath(new URL('../../src/server', import.meta.url));
const SENDERS = ['quotes/send.ts', 'invoices/send.ts', 'collections/send.ts'];
const DISPATCH = /\b(?:sendSms|sendEmailToContact)\s*\(/;
const PROVIDER_SEND =
  /\b(?:provider|sms|email|voice|resend|twilio)\w*\.(?:send|startOutboundCall)\s*\(/i;
const MESSAGING_IMPORT = /from\s+['"]\.\.\/(?:messaging|adapters)/;

export function moneySendFindings(root: string): Finding[] {
  const out: Finding[] = [];
  for (const dir of ['quotes', 'invoices', 'collections']) {
    let files: string[] = [];
    try {
      files = walk(join(root, dir));
    } catch {
      continue;
    }
    for (const f of files) {
      const rel = relative(root, f).replaceAll('\\', '/');
      const text = readFileSync(f, 'utf8');
      if (PROVIDER_SEND.test(text)) out.push({ file: rel, detail: 'direct provider send' });
      if (!SENDERS.includes(rel) && (DISPATCH.test(text) || MESSAGING_IMPORT.test(text))) {
        out.push({ file: rel, detail: 'sends or imports a sender outside send.ts' });
      }
    }
  }
  return out;
}

/** Names of exported async functions in a file whose body never reaches `dispatch(` or a gate send. */
export function sendersWithoutGate(file: string, names: string[]): string[] {
  const text = readFileSync(file, 'utf8');
  return names.filter((n) => {
    const start = text.indexOf(`export async function ${n}(`);
    if (start < 0) return true;
    const next = text.indexOf('\nexport ', start + 10);
    const body = text.slice(start, next < 0 ? undefined : next);
    return !/\bdispatch\(|\bsendSms\(|\bsendEmailToContact\(/.test(body);
  });
}

describe('money send paths stay inside the gate', () => {
  it('SPEC-3-04-A10: the real tree has no direct provider send and no sender outside send.ts', () => {
    expect(moneySendFindings(server)).toEqual([]);
  });

  it('SPEC-3-04-A10: the quote send path calls the gate-checked sender', () => {
    expect(sendersWithoutGate(join(server, 'quotes/send.ts'), ['sendQuote'])).toEqual([]);
  });

  it('SPEC-3-05-A11: invoice link, receipt and reminder paths all call the gate-checked sender', () => {
    expect(
      sendersWithoutGate(join(server, 'invoices/send.ts'), [
        'sendInvoice',
        'sendReceipt',
        'sendFirstReminder'
      ])
    ).toEqual([]);
  });

  it('SPEC-3-09-A10: the collections reminder path calls the gate-checked sender and nothing else sends', () => {
    expect(
      sendersWithoutGate(join(server, 'collections/send.ts'), ['sendCollectionAction'])
    ).toEqual([]);
    // Drafting, approving and case moves never send: only send.ts may import a sender.
    for (const f of ['collections/service.ts', 'collections/jobs.ts', 'collections/templates.ts'])
      expect(MESSAGING_IMPORT.test(readFileSync(join(server, f), 'utf8'))).toBe(false);
  });

  it('fails on a planted direct provider send in invoices', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate-only-'));
    mkdirSync(join(dir, 'invoices'));
    writeFileSync(join(dir, 'invoices/rogue.ts'), 'await smsProvider.send({ to, body });');
    expect(moneySendFindings(dir)).toEqual([
      { file: 'invoices/rogue.ts', detail: 'direct provider send' }
    ]);
  });

  it('fails on a planted sender outside send.ts, such as a schedule subscriber', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate-only-'));
    mkdirSync(join(dir, 'invoices'));
    writeFileSync(
      join(dir, 'invoices/schedules.ts'),
      "import { sendEmailToContact } from '../messaging';\nawait sendEmailToContact(a, b, c);"
    );
    expect(moneySendFindings(dir)).toEqual([
      { file: 'invoices/schedules.ts', detail: 'sends or imports a sender outside send.ts' }
    ]);
  });
});
