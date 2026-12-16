// Resend smoke (P0-10). Read-only by default. Run only under a named yes.
//   SMOKE_YES="Abdullah 2026-12-20" RESEND_API_KEY=... bun scripts/smoke/resend.ts
// Sending one email needs SMOKE_ALLOW_SEND=1, EMAIL_FROM_ADDRESS and SMOKE_EMAIL_TO (your own address).
import { finish, get, need, requireYes, sendAllowed, skip, step, type StepResult } from './_common';

requireYes('resend');
const key = need('RESEND_API_KEY');
const headers = { Authorization: `Bearer ${key}` };
const results: StepResult[] = [];

await step(results, 'domains listable', () => get('https://api.resend.com/domains', headers));

const from = process.env.EMAIL_FROM_ADDRESS;
const to = process.env.SMOKE_EMAIL_TO;
if (sendAllowed() && from && to) {
  await step(results, 'send one test email', async () => {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to, subject: 'Kynetic smoke test', text: 'Smoke test.' })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return `HTTP ${res.status}`;
  });
} else {
  skip(results, 'send one test email', 'needs SMOKE_ALLOW_SEND=1, EMAIL_FROM_ADDRESS, SMOKE_EMAIL_TO');
}
finish('resend', results);
