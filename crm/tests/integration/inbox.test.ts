import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { recordConsent } from '@/server/consent';
import { stopJobs } from '@/server/jobs';
import {
  assignThread,
  getThread,
  linkThreadToContact,
  listThreads,
  listTemplates,
  markRead,
  saveTemplate,
  sendReply,
  setThreadStatus
} from '@/server/inbox';
import { createDb, type Db } from '@/server/db/client';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-1-07 two-way inbox: thread grouping, read state, assignment, idempotent reply, consent block.

const A_NUMBER = '+15555550100';
const NOON = new Date('2026-10-26T19:00:00Z');
const gate = { outboundEnabled: true };
let tdb: TestDatabase;
let appDb: Db;
const sms = new FakeSmsProvider();
const deps = { smsProvider: sms, now: NOON, gate };
let n = 0;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  appDb = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'https://portal.example.test',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32)
  });
  await tdb.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose, a2p_status)
    values (${IDS.tenantA}, ${A_NUMBER}, 'twilio', 'PNa', 'sms', 'approved')`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level) values (${IDS.tenantA}, 'crm', true, 'lite') on conflict do nothing`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level) values (${IDS.tenantB}, 'crm', true, 'lite') on conflict do nothing`;
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

async function contact(opts: { consent?: boolean; tenant?: string } = {}) {
  n += 1;
  const tenant = opts.tenant ?? IDS.tenantA;
  const phone = `+1555555${String(7000 + n)}`;
  const [c] =
    await tdb.admin`insert into contacts (tenant_id, first_name, primary_phone_e164, timezone)
    values (${tenant}, ${'Pat ' + n}, ${phone}, 'America/Los_Angeles') returning id`;
  if (opts.consent !== false && tenant === IDS.tenantA) {
    await recordConsent(
      ctx.ownerA(),
      {
        contactId: c!.id,
        channel: 'sms',
        source: 'form',
        capturedText: 'ok',
        capturedAt: new Date('2026-10-01')
      },
      { db: appDb }
    );
  }
  return { id: c!.id as string, phone };
}
async function inbound(
  tenant: string,
  from: string,
  body: string,
  contactId: string | null,
  at: string
) {
  await tdb.admin`insert into messages (tenant_id, contact_id, channel, direction, actor_type, from_address, to_address, body, status, created_at)
    values (${tenant}, ${contactId}, 'sms', 'inbound', 'system', ${from}, ${A_NUMBER}, ${body}, 'received', ${at})`;
}

describe('SPEC-1-07 inbox', () => {
  it('SPEC-1-07-A1 lists one row per contact with the unread count', async () => {
    const c = await contact();
    await inbound(IDS.tenantA, c.phone, 'Hi', c.id, '2026-10-26T10:00:00Z');
    await inbound(IDS.tenantA, c.phone, 'Are you there?', c.id, '2026-10-26T10:05:00Z');
    const page = await listThreads(ctx.ownerA(), { filter: 'all' });
    const rows = page.rows.filter((r) => r.contactId === c.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      unreadCount: 2,
      lastPreview: 'Are you there?',
      name: expect.stringContaining('Pat')
    });
    const unread = await listThreads(ctx.ownerA(), { filter: 'unread' });
    expect(unread.rows.some((r) => r.contactId === c.id)).toBe(true);
  });

  it('SPEC-1-07-A2 opening a thread marks inbound messages read, outbound untouched', async () => {
    const c = await contact();
    await inbound(IDS.tenantA, c.phone, 'Quote?', c.id, '2026-10-26T11:00:00Z');
    await getThread(ctx.ownerA(), { contactId: c.id }, { markRead: true });
    const [r] =
      await tdb.admin`select count(*)::int as n from messages where contact_id = ${c.id} and direction='inbound' and read_at is null`;
    expect(r!.n).toBe(0);
    await inbound(IDS.tenantA, c.phone, 'Again', c.id, '2026-10-26T11:30:00Z');
    await markRead(ctx.ownerA(), { contactId: c.id });
    const [r2] =
      await tdb.admin`select count(*)::int as n from messages where contact_id = ${c.id} and read_at is null`;
    expect(r2!.n).toBe(0);
  });

  it('SPEC-1-07-A3 tenant A never sees tenant B threads, templates or assignments', async () => {
    const b = await contact({ tenant: IDS.tenantB });
    await inbound(IDS.tenantB, b.phone, 'B secret', b.id, '2026-10-26T12:00:00Z');
    await saveTemplate(ctx.ownerB(), { name: 'B only', body: 'Hello from B' });
    await setThreadStatus(ctx.ownerB(), { contactId: b.id }, 'closed');
    const a = await listThreads(ctx.ownerA(), { filter: 'all' });
    expect(a.rows.some((r) => r.contactId === b.id || r.lastPreview.includes('B secret'))).toBe(
      false
    );
    expect((await listTemplates(ctx.ownerA())).some((t) => t.name === 'B only')).toBe(false);
    const seenByA = await getThread(ctx.ownerA(), { contactId: b.id });
    expect(seenByA.messages).toHaveLength(0);
    const rows =
      await tdb.admin`select 1 from thread_assignments where tenant_id = ${IDS.tenantB} and contact_id = ${b.id}`;
    expect(rows).toHaveLength(1);
  });

  it('SPEC-1-07-A4 sending twice with one client key produces one text', async () => {
    const c = await contact();
    sms.sent.length = 0;
    const key = crypto.randomUUID();
    const first = await sendReply(
      ctx.ownerA(),
      { contactId: c.id },
      { body: 'On our way', clientKey: key },
      deps
    );
    const second = await sendReply(
      ctx.ownerA(),
      { contactId: c.id },
      { body: 'On our way', clientKey: key },
      deps
    );
    expect(first.status).toBe('sent');
    expect(second).toEqual(first);
    expect(sms.sent).toHaveLength(1);
    const [r] = await tdb.admin`select count(*)::int as n from messages where contact_id = ${c.id}`;
    expect(r!.n).toBe(1);
  });

  it('SPEC-1-07-A5 a reply without consent is blocked with a reason and no provider call', async () => {
    const c = await contact({ consent: false });
    sms.sent.length = 0;
    const r = await sendReply(
      ctx.ownerA(),
      { contactId: c.id },
      { body: 'Hello', clientKey: crypto.randomUUID() },
      deps
    );
    expect(r.status).toBe('blocked');
    expect('message' in r && r.message.length).toBeGreaterThan(5);
    expect(sms.sent).toHaveLength(0);
  });

  it('SPEC-1-07-A7 assigning to a user of another tenant is refused', async () => {
    const c = await contact();
    await inbound(IDS.tenantA, c.phone, 'Assign me', c.id, '2026-10-26T14:00:00Z');
    await expect(assignThread(ctx.ownerA(), { contactId: c.id }, IDS.ownerB)).rejects.toThrow();
    await assignThread(ctx.ownerA(), { contactId: c.id }, IDS.staffA);
    const mine = await listThreads({ ...ctx.staffA() }, { filter: 'mine' });
    expect(mine.rows.some((r) => r.contactId === c.id)).toBe(true);
  });

  it('SPEC-1-07-A8 an unknown-number thread cannot be answered until linked', async () => {
    const number = '+15555559999';
    await inbound(IDS.tenantA, number, 'Who is this', null, '2026-10-26T13:00:00Z');
    const page = await listThreads(ctx.ownerA(), { filter: 'all' });
    const row = page.rows.find((r) => r.counterpart === number);
    expect(row).toBeTruthy();
    sms.sent.length = 0;
    const blocked = await sendReply(
      ctx.ownerA(),
      { e164: number },
      { body: 'Hi', clientKey: crypto.randomUUID() },
      deps
    );
    expect(blocked.status).toBe('blocked');
    expect(sms.sent).toHaveLength(0);
    const target = await contact();
    expect(await linkThreadToContact(ctx.ownerA(), number, target.id)).toBe(1);
    const t = await getThread(ctx.ownerA(), { contactId: target.id });
    expect(t.messages.some((m) => m.body === 'Who is this')).toBe(true);
  });

  it('SPEC-1-07-A8 view-as read only cannot send or change threads', async () => {
    const c = await contact();
    const ro = { ...ctx.ownerA(), readOnly: true };
    await expect(
      sendReply(ro, { contactId: c.id }, { body: 'x', clientKey: crypto.randomUUID() }, deps)
    ).rejects.toThrow();
    await expect(setThreadStatus(ro, { contactId: c.id }, 'closed')).rejects.toThrow();
  });
});

describe('SPEC-1-07 follow-up', () => {
  it('SPEC-1-07-A9 a snoozed thread leaves the open filter until it wakes', async () => {
    const c = await contact();
    await inbound(IDS.tenantA, c.phone, 'Later', c.id, '2026-10-26T15:00:00Z');
    await setThreadStatus(
      ctx.ownerA(),
      { contactId: c.id },
      'snoozed',
      new Date(Date.now() + 3_600_000).toISOString()
    );
    const open = await listThreads(ctx.ownerA(), { filter: 'open' });
    expect(open.rows.some((r) => r.contactId === c.id)).toBe(false);
    const all = await listThreads(ctx.ownerA(), { filter: 'all' });
    expect(all.rows.find((r) => r.contactId === c.id)?.status).toBe('snoozed');
    await tdb.admin`update thread_assignments set snoozed_until = now() - interval '1 minute' where contact_id = ${c.id}`;
    const woke = await listThreads(ctx.ownerA(), { filter: 'open' });
    expect(woke.rows.some((r) => r.contactId === c.id)).toBe(true);
  });

  it('SPEC-1-07-A10 the 31st reply in a minute is refused with no provider call', async () => {
    const c = await contact();
    await tdb.admin`insert into messages (tenant_id, contact_id, channel, direction, actor_type, actor_id, from_address, to_address, body, status)
      select ${IDS.tenantA}, ${c.id}, 'sms', 'outbound', 'user', ${IDS.ownerA}, ${A_NUMBER}, ${c.phone}, 'x', 'sent' from generate_series(1, 30)`;
    sms.sent.length = 0;
    const r = await sendReply(
      ctx.ownerA(),
      { contactId: c.id },
      { body: 'one more', clientKey: crypto.randomUUID() },
      deps
    );
    expect(r.status).toBe('failed');
    expect(sms.sent).toHaveLength(0);
  });
});
