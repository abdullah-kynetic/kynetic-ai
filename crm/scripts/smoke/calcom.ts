// Cal.com smoke (P0-10). Read-only. It never books or cancels anything. Run only under a named yes.
//   SMOKE_YES="Abdullah 2026-12-20" CAL_API_KEY=... CAL_EVENT_TYPE_ID=... bun scripts/smoke/calcom.ts
import { finish, get, need, requireYes, skip, step, type StepResult } from './_common';

requireYes('calcom');
const headers = { Authorization: `Bearer ${need('CAL_API_KEY')}`, 'cal-api-version': '2024-08-13' };
const eventTypeId = need('CAL_EVENT_TYPE_ID');
const results: StepResult[] = [];

await step(results, 'account reachable', () =>
  get('https://api.cal.com/v2/me', { ...headers, 'cal-api-version': '2024-06-11' })
);
await step(results, 'bookings listable', () => get('https://api.cal.com/v2/bookings?take=1', headers));
await step(results, 'event type slots readable', () => {
  const start = new Date().toISOString().slice(0, 10);
  const end = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  return get(
    `https://api.cal.com/v2/slots?eventTypeId=${encodeURIComponent(eventTypeId)}&start=${start}&end=${end}`,
    { ...headers, 'cal-api-version': '2024-09-04' }
  );
});
skip(results, 'create and cancel a test booking', 'needs its own named yes; not automated here');
finish('calcom', results);
