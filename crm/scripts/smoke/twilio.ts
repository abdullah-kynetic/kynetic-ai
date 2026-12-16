// Twilio smoke (P0-10). Read-only by default. Run only under a named yes, with a TEST subaccount.
//   SMOKE_YES="Abdullah 2026-12-20" TWILIO_ACCOUNT_SID=... TWILIO_AUTH_TOKEN=... bun scripts/smoke/twilio.ts
// Sending a text additionally needs SMOKE_ALLOW_SEND=1, SMOKE_TWILIO_FROM and SMOKE_TWILIO_TO (your own phone).
import { finish, get, need, requireYes, sendAllowed, skip, step, type StepResult } from './_common';

requireYes('twilio');
const sid = need('TWILIO_ACCOUNT_SID');
const token = need('TWILIO_AUTH_TOKEN');
const auth = { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}` };
const base = `https://api.twilio.com/2010-04-01/Accounts/${sid}`;
const results: StepResult[] = [];

await step(results, 'account reachable', () => get(`${base}.json`, auth));
await step(results, 'numbers listable', () => get(`${base}/IncomingPhoneNumbers.json?PageSize=1`, auth));
await step(results, 'messages listable', () => get(`${base}/Messages.json?PageSize=1`, auth));

const from = process.env.SMOKE_TWILIO_FROM;
const to = process.env.SMOKE_TWILIO_TO;
if (sendAllowed() && from && to) {
  await step(results, 'send one test text', async () => {
    const res = await fetch(`${base}/Messages.json`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ From: from, To: to, Body: 'Kynetic smoke test' })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return `HTTP ${res.status}`;
  });
} else {
  skip(results, 'send one test text', 'needs SMOKE_ALLOW_SEND=1, SMOKE_TWILIO_FROM, SMOKE_TWILIO_TO');
}
finish('twilio', results);
