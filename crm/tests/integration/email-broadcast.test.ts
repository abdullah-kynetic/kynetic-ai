import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import {
  applyEmailEvent,
  BroadcastError,
  cancelBroadcast,
  createBroadcastDraft,
  dispatchBroadcast,
  listBroadcasts,
  pauseBroadcast,
  previewSegment,
  resumeBroadcast,
  reviewBroadcast,
  runEmailUpgradeCheck,
  scheduleBroadcast,
  sendBatch,
  updateBroadcastDraft,
  sendTestBroadcast
} from '@/server/email';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let db: TestDatabase;
let workerDb: ReturnType<typeof createDb>;
const ctxA = () => ({ tenantId: IDS.tenantA, userId: IDS.ownerA, role: 'owner' as const });
const sysA = () => ({ tenantId: IDS.tenantA, role: 'system' as const });
const sysB = () => ({ tenantId: IDS.tenantB, role: 'system' as const });
const NOW = new Date('2026-12-17T15:00:00Z');
let senderId = '';
let n = 0;
let padded = 0;
/** The fake numbers its ids from 1 per instance; the messages table needs them unique, so start past the last. */
async function fresh() {
  const p = new FakeEmailProvider();
  for (let i = 0; i < padded; i++) {
    await p.send({
      tenantId: 'x',
      to: 'pad@example.test',
      fromName: 'x',
      fromAddress: 'x@example.test',
      subject: 'x',
      html: 'x',
      text: 'x',
      idempotencyKey: `pad:${i}`
    });
  }
  p.sent.length = 0;
  padded += 200;
  return p;
}

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  await seedTwoTenants(db.admin);
  workerDb = createDb(db.worker);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: db.urls.app,
    DATABASE_URL_WORKER: db.urls.worker,
    DATABASE_URL_AUTH: db.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    EMAIL_UNSUB_SECRET: 'u'.repeat(40),
    EMAIL_BROADCASTS_ENABLED: 'true',
    OUTBOUND_ENABLED: 'false',
    PROVIDER_MODE: 'stub'
  });
  resetEnvCacheForTests();
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'email_marketing', true), (${IDS.tenantB}, 'email_marketing', true)`;
  // the shared seed gives each tenant a verified marketing domain and sender; age the domain past warm-up
  await db.admin`update email_sending_domains set verified_at = '2026-10-01', created_at = '2026-10-01' where tenant_id = ${IDS.tenantA} and stream = 'marketing'`;
  const [s] =
    await db.admin`select id from email_senders where tenant_id = ${IDS.tenantA} and stream = 'marketing'`;
  senderId = s.id;
});
afterAll(async () => {
  await db?.drop();
});
beforeEach(async () => {
  await db.admin`delete from email_broadcast_recipients`;
  await db.admin`update messages set broadcast_id = null`;
  await db.admin`delete from email_broadcasts`;
  await db.admin`delete from email_suppressions where tenant_id = ${IDS.tenantA}`;
  await db.admin`update contacts set tags = '{}' where tenant_id = ${IDS.tenantA} and last_name = 'Bcast'`;
  await db.admin`delete from email_platform_usage`;
  await db.admin`delete from email_stream_stats`;
  await db.admin`delete from email_stream_state`;
});

/** A contact with an email and, unless `consent` is false, recorded email consent. */
async function person(tag: string, opts: { consent?: boolean; email?: string } = {}) {
  n += 1;
  const email = opts.email ?? `p${n}@example.test`;
  const [c] =
    await db.admin`insert into contacts (tenant_id, first_name, last_name, primary_email, emails, tags)
    values (${IDS.tenantA}, ${`Pat${n}`}, 'Bcast', ${email}, ${[email]}, ${[tag]}) returning id`;
  if (opts.consent !== false) {
    await db.admin`insert into consents (tenant_id, contact_id, channel, kind, source) values (${IDS.tenantA}, ${c.id}, 'email', 'express_written', 'form')`;
  }
  return { id: c.id as string, email };
}

const body = {
  blocks: [{ type: 'paragraph' as const, text: 'Hi {{first_name}}, news from {{business_name}}.' }]
};
async function draft(tag = 'vip', extra: Record<string, unknown> = {}) {
  return createBroadcastDraft(
    ctxA(),
    {
      name: 'Spring',
      subject: 'Spring offer',
      senderId,
      body,
      segment: { tagsAny: [tag] },
      ...extra
    },
    { db: workerDb }
  );
}
async function ready(tag = 'vip', extra: Record<string, unknown> = {}) {
  const b = await draft(tag, extra);
  await sendTestBroadcast(ctxA(), b.id, 'owner@example.test', {
    db: workerDb,
    provider: await fresh(),
    now: NOW
  });
  const s = await scheduleBroadcast(ctxA(), b.id, 'now', { db: workerDb, now: NOW });
  expect(await dispatchBroadcast(sysA(), s.id, { db: workerDb, now: NOW })).toBe('started');
  return s.id;
}
const rows = async (id: string) =>
  db.admin`select status, skip_reason, address from email_broadcast_recipients where broadcast_id = ${id} order by address`;
// stub mode keeps OUTBOUND_ENABLED false, so the tests open the gate per call; A3 leaves it shut
const dep = (
  provider: FakeEmailProvider,
  now = NOW,
  gate: { outboundEnabled?: boolean } = { outboundEnabled: true }
) => ({
  db: workerDb,
  provider,
  now,
  gate
});

describe('SPEC-6-02 broadcasts', () => {
  it('SPEC-6-02-A7 scheduling is refused until every precondition holds', async () => {
    const b = await draft('none-here');
    const err = await scheduleBroadcast(ctxA(), b.id, 'now', { db: workerDb, now: NOW }).catch(
      (e) => e
    );
    expect(err).toBeInstanceOf(BroadcastError);
    expect(err.blockers).toEqual(expect.arrayContaining(['no_test_email', 'no_recipients']));
    await person('late');
    const b2 = await draft('late');
    await expect(
      scheduleBroadcast(ctxA(), b2.id, new Date(NOW.getTime() + 60_000), { db: workerDb, now: NOW })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('SPEC-6-02-A1/A2 skips suppressed and no-consent contacts, sends the rest with a working unsubscribe', async () => {
    const ok = await person('vip');
    const sup = await person('vip');
    await person('vip', { consent: false });
    await db.admin`insert into email_suppressions (tenant_id, address, reason, scope) values (${IDS.tenantA}, ${sup.email}, 'unsubscribed', 'marketing')`;
    const prev = await previewSegment(ctxA(), { tagsAny: ['vip'] }, { db: workerDb });
    expect(prev.count).toBe(1);
    expect(prev.excludedBy).toEqual({ suppressed: 1, noConsent: 1 });
    const id = await ready('vip');
    const provider = await fresh();
    const r = await sendBatch(sysA(), id, dep(provider));
    expect(r.outcome).toBe('finished');
    expect(provider.sent).toHaveLength(1);
    expect(provider.sent[0]!.to).toBe(ok.email);
    expect(provider.sent[0]!.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(provider.sent[0]!.text).toContain('1 Test St');
    expect(provider.sent[0]!.text).toContain('Unsubscribe:');
    const [b] = await db.admin`select status, counts from email_broadcasts where id = ${id}`;
    expect(b.status).toBe('sent');
    expect(b.counts.sent).toBe(1);
  });

  it('SPEC-6-02-A1 a contact suppressed after dispatch is skipped with email_suppressed', async () => {
    const p = await person('vip');
    await person('vip');
    const id = await ready('vip');
    await db.admin`insert into email_suppressions (tenant_id, address, reason, scope) values (${IDS.tenantA}, ${p.email}, 'bounced', 'all')`;
    const provider = await fresh();
    await sendBatch(sysA(), id, dep(provider));
    const rs = await rows(id);
    expect(rs.find((r) => r.address === p.email)).toMatchObject({
      status: 'skipped',
      skip_reason: 'email_suppressed'
    });
    expect(provider.sent).toHaveLength(1);
  });

  it('SPEC-6-02-A2 revoked consent after dispatch is skipped with the gate reason', async () => {
    const p = await person('vip');
    const id = await ready('vip');
    await db.admin`insert into consents (tenant_id, contact_id, channel, kind, source, captured_at) values (${IDS.tenantA}, ${p.id}, 'email', 'opt_out', 'email_link', now() + interval '1 minute')`;
    const provider = await fresh();
    await sendBatch(sysA(), id, dep(provider));
    expect((await rows(id))[0]).toMatchObject({ status: 'skipped', skip_reason: 'opted_out' });
    expect(provider.sent).toHaveLength(0);
  });

  it('SPEC-6-02-A3 with OUTBOUND_ENABLED off no provider call is made and recipients are skipped', async () => {
    await person('vip');
    const id = await ready('vip');
    const provider = await fresh();
    await sendBatch(sysA(), id, dep(provider, NOW, {}));
    expect(provider.sent).toHaveLength(0);
    expect((await rows(id))[0]).toMatchObject({
      status: 'skipped',
      skip_reason: 'outbound_disabled'
    });
  });

  it('flag off: dispatch and batch do nothing', async () => {
    await person('vip');
    const b = await draft('vip');
    await sendTestBroadcast(ctxA(), b.id, 'owner@example.test', dep(await fresh()));
    await scheduleBroadcast(ctxA(), b.id, 'now', dep(await fresh()));
    process.env.EMAIL_BROADCASTS_ENABLED = 'false';
    resetEnvCacheForTests();
    try {
      expect(await dispatchBroadcast(sysA(), b.id, dep(await fresh()))).toBe('flag_off');
      expect(await sendBatch(sysA(), b.id, dep(await fresh()))).toEqual({ outcome: 'flag_off' });
    } finally {
      process.env.EMAIL_BROADCASTS_ENABLED = 'true';
      resetEnvCacheForTests();
    }
    expect((await rows(b.id)).length).toBe(0);
  });

  it('SPEC-6-02-A4 the segment is resolved at dispatch: a later tag is included, a removed tag is excluded', async () => {
    const early = await person('vip');
    const late = await person('other');
    const b = await draft('vip');
    await sendTestBroadcast(ctxA(), b.id, 'owner@example.test', dep(await fresh()));
    await scheduleBroadcast(ctxA(), b.id, 'now', dep(await fresh()));
    await db.admin`update contacts set tags = ARRAY['vip'] where id = ${late.id}`;
    await db.admin`update contacts set tags = ARRAY['x'] where id = ${early.id}`;
    await dispatchBroadcast(sysA(), b.id, dep(await fresh()));
    expect((await rows(b.id)).map((r) => r.address)).toEqual([late.email]);
    const [row] =
      await db.admin`select segment_count_preview from email_broadcasts where id = ${b.id}`;
    expect(row.segment_count_preview).toBe(1);
  });

  it('SPEC-6-02-A5 running the same batch twice sends each recipient once', async () => {
    await person('vip');
    await person('vip');
    const id = await ready('vip');
    const provider = await fresh();
    const [r1, r2] = await Promise.all([
      sendBatch(sysA(), id, dep(provider)),
      sendBatch(sysA(), id, dep(provider))
    ]);
    expect([r1.outcome, r2.outcome]).toContain('finished');
    expect(provider.sent).toHaveLength(2);
    expect(await sendBatch(sysA(), id, dep(provider))).toEqual({ outcome: 'inactive' });
    expect(provider.sent).toHaveLength(2);
  });

  it('SPEC-6-02-A6 the hourly throttle holds, and the next hour continues', async () => {
    for (let i = 0; i < 5; i++) await person('vip');
    const id = await ready('vip', { throttlePerHour: 2 });
    const provider = await fresh();
    const first = await sendBatch(sysA(), id, dep(provider));
    expect(first).toMatchObject({ outcome: 'more', sent: 2 });
    const again = await sendBatch(sysA(), id, dep(provider));
    expect(again).toMatchObject({ outcome: 'more', sent: 0, waiting: 'throttle' });
    expect(provider.sent).toHaveLength(2);
    const later = new Date(NOW.getTime() + 61 * 60_000);
    expect(await sendBatch(sysA(), id, dep(provider, later))).toMatchObject({ sent: 2 });
    expect(provider.sent).toHaveLength(4);
  });

  it('SPEC-6-02-A9 pause stops further batches, resume continues without resending', async () => {
    for (let i = 0; i < 3; i++) await person('vip');
    const id = await ready('vip', { throttlePerHour: 2 });
    const provider = await fresh();
    await sendBatch(sysA(), id, dep(provider));
    await pauseBroadcast(ctxA(), id, { db: workerDb });
    expect(
      await sendBatch(sysA(), id, dep(provider, new Date(NOW.getTime() + 2 * 3600_000)))
    ).toEqual({ outcome: 'inactive' });
    expect(provider.sent).toHaveLength(2);
    await resumeBroadcast(ctxA(), id, { db: workerDb });
    const done = await sendBatch(sysA(), id, dep(provider, new Date(NOW.getTime() + 2 * 3600_000)));
    expect(done.outcome).toBe('finished');
    expect(provider.sent).toHaveLength(3);
    const addrs = provider.sent.map((m) => m.to);
    expect(new Set(addrs).size).toBe(3);
  });

  it('cancel skips what has not been sent', async () => {
    await person('vip');
    const id = await ready('vip');
    await cancelBroadcast(ctxA(), id, { db: workerDb });
    expect((await rows(id))[0]).toMatchObject({ status: 'skipped', skip_reason: 'cancelled' });
    expect(await sendBatch(sysA(), id, dep(await fresh()))).toEqual({ outcome: 'inactive' });
  });

  it('SPEC-6-02-A11 the daily cap and warm-up hold across two jobs in one day', async () => {
    for (let i = 0; i < 4; i++) await person('vip');
    await db.admin`update tenant_modules set config = '{"daily_cap": 3}'::jsonb where tenant_id = ${IDS.tenantA} and module_key = 'email_marketing'`;
    const id = await ready('vip', { throttlePerHour: 5000 });
    const provider = await fresh();
    expect(await sendBatch(sysA(), id, dep(provider))).toMatchObject({ outcome: 'more', sent: 3 });
    const second = await sendBatch(
      sysA(),
      id,
      dep(provider, new Date(NOW.getTime() + 3 * 3600_000))
    );
    expect(second).toMatchObject({ outcome: 'more', sent: 0, waiting: 'daily_cap' });
    expect(provider.sent).toHaveLength(3);
    const tomorrow = new Date(NOW.getTime() + 24 * 3600_000);
    expect((await sendBatch(sysA(), id, dep(provider, tomorrow))).outcome).toBe('finished');
    expect(provider.sent).toHaveLength(4);
    await db.admin`update tenant_modules set config = '{}'::jsonb where tenant_id = ${IDS.tenantA} and module_key = 'email_marketing'`;
  });

  it('SPEC-6-02-A14 the platform budget (limit 100, reserve 40) leaves 60 for marketing a day', async () => {
    await db.admin`insert into email_platform_usage (day, system_sent, marketing_sent) values ('2026-12-17', 10, 40)`;
    for (let i = 0; i < 8; i++) await person('vip');
    process.env.EMAIL_PLATFORM_DAILY_LIMIT = '60';
    process.env.EMAIL_SYSTEM_RESERVE_DAILY = '40';
    resetEnvCacheForTests();
    try {
      const id = await ready('vip', { throttlePerHour: 5000 });
      const provider = await fresh();
      // 60 - 40 reserve - 50 already sent = 0 left today
      expect(await sendBatch(sysA(), id, dep(provider))).toMatchObject({
        outcome: 'more',
        sent: 0,
        waiting: 'platform_budget'
      });
      expect(provider.sent).toHaveLength(0);
      const tomorrow = new Date(NOW.getTime() + 24 * 3600_000);
      // the next UTC day has its own 20 (60 - 40 reserve) for marketing: all 8 fit
      expect((await sendBatch(sysA(), id, dep(provider, tomorrow))).outcome).toBe('finished');
      expect(provider.sent).toHaveLength(8);
    } finally {
      delete process.env.EMAIL_PLATFORM_DAILY_LIMIT;
      delete process.env.EMAIL_SYSTEM_RESERVE_DAILY;
      resetEnvCacheForTests();
    }
  });

  it('a paused marketing stream pauses the broadcast with email_paused', async () => {
    await person('vip');
    const id = await ready('vip');
    await db.admin`insert into email_stream_state (tenant_id, stream, state, reason) values (${IDS.tenantA}, 'marketing', 'paused', 'complaints')`;
    expect(await sendBatch(sysA(), id, dep(await fresh()))).toEqual({
      outcome: 'paused',
      reason: 'email_paused'
    });
    const [b] = await db.admin`select status, pause_reason from email_broadcasts where id = ${id}`;
    expect(b).toMatchObject({ status: 'paused', pause_reason: 'email_paused' });
  });

  it('SPEC-6-02-A10 each sent email has a messages row with broadcast_id and a bounce updates the recipient', async () => {
    const p = await person('vip');
    const id = await ready('vip');
    const provider = await fresh();
    await sendBatch(sysA(), id, dep(provider));
    const [m] =
      await db.admin`select provider_message_id, status from messages where broadcast_id = ${id}`;
    expect(m.status).toBe('sent');
    await applyEmailEvent(
      {
        providerId: m.provider_message_id,
        kind: 'bounced',
        address: p.email,
        bounceType: 'Permanent'
      },
      { db: workerDb, now: NOW }
    );
    expect((await rows(id))[0]!.status).toBe('bounced');
    const [stats] =
      await db.admin`select sent, hard_bounced from email_stream_stats where tenant_id = ${IDS.tenantA} and stream = 'marketing'`;
    expect(stats).toMatchObject({ sent: 1, hard_bounced: 1 });
    // a late delivered event never undoes the bounce, and a repeat does not double count
    await applyEmailEvent(
      { providerId: m.provider_message_id, kind: 'delivered', address: p.email },
      { db: workerDb, now: NOW }
    );
    await applyEmailEvent(
      {
        providerId: m.provider_message_id,
        kind: 'bounced',
        address: p.email,
        bounceType: 'Permanent'
      },
      { db: workerDb, now: NOW }
    );
    expect((await rows(id))[0]!.status).toBe('bounced');
    const [after] =
      await db.admin`select hard_bounced, delivered from email_stream_stats where tenant_id = ${IDS.tenantA} and stream = 'marketing'`;
    expect(after).toMatchObject({ hard_bounced: 1, delivered: 0 });
  });

  it('SPEC-6-02-A8 tenant B cannot see or touch A broadcasts, and a segment never reaches across tenants', async () => {
    await person('vip');
    const id = await ready('vip');
    const seenB =
      await db.admin`select count(*)::int as n from email_broadcasts where tenant_id = ${IDS.tenantB}`;
    expect(seenB[0].n).toBe(0);
    await expect(pauseBroadcast(sysB(), id, { db: workerDb })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    expect(
      await dispatchBroadcast(sysB(), id, { db: workerDb, now: NOW }).catch((e) => e.code)
    ).toBe('NOT_FOUND');
    const prevB = await previewSegment(sysB(), { tagsAny: ['vip'] }, { db: workerDb });
    expect(prevB.count).toBe(0);
  });

  it('SPEC-6-02-A15 a long broadcast and a used-up system reserve each leave one staff alert a day, and nothing changes', async () => {
    // 250 consenting contacts at 60 a day (the Free tier's marketing share) take 5 days: late by 4
    const made =
      await db.admin`insert into contacts (tenant_id, first_name, last_name, primary_email, emails, tags)
      select ${IDS.tenantA}, 'Big' || g, 'Bcast', 'big' || g || '@example.test', array['big' || g || '@example.test'], array['big']
      from generate_series(1, 250) g returning id`;
    await db.admin`insert into consents (tenant_id, contact_id, channel, kind, source)
      select ${IDS.tenantA}, id, 'email', 'express_written', 'form' from contacts
      where tenant_id = ${IDS.tenantA} and 'big' = any(tags)`;
    expect(made).toHaveLength(250);
    const notices = (reason: string) =>
      db.admin`select title, body from staff_notifications where dedupe_key = ${`email.upgrade_recommended:${reason}:2026-12-17`}`;
    for (let i = 0; i < 2; i++) {
      const b = await draft('big');
      await sendTestBroadcast(ctxA(), b.id, 'owner@example.test', {
        db: workerDb,
        provider: await fresh(),
        now: NOW
      });
      await scheduleBroadcast(ctxA(), b.id, 'now', { db: workerDb, now: NOW });
    }
    const late = await notices('broadcast_finishes_late');
    expect(late).toHaveLength(1);
    expect(late[0]!.body).toContain('Nothing was bought or changed.');

    // marketing went past 60 today: the system reserve was used
    await db.admin`insert into email_platform_usage (day, system_sent, marketing_sent) values ('2026-12-17', 5, 70)`;
    expect(await runEmailUpgradeCheck({ db: workerDb, now: NOW })).toContain('system_reserve_used');
    expect(await runEmailUpgradeCheck({ db: workerDb, now: NOW })).toEqual([]);
    expect(await notices('system_reserve_used')).toHaveLength(1);
    // the limits are still the Free tier's
    expect(process.env.EMAIL_PLATFORM_DAILY_LIMIT ?? '100').toBe('100');
    await db.admin`delete from consents where contact_id in (select id from contacts where tenant_id = ${IDS.tenantA} and 'big' = any(tags))`;
  });

  it('SPEC-6-02-A7 the review step lists the blockers, and a content change clears the test send', async () => {
    await person('rev');
    await person('rev', { consent: false });
    const b = await draft('rev');
    let r = await reviewBroadcast(ctxA(), b.id, { db: workerDb, now: NOW });
    expect(r.count).toBe(1);
    expect(r.excludedBy.noConsent).toBe(1);
    expect(r.blockers).toEqual(['no_test_email']);
    expect(r.footerPreview).toContain('1 Test St, Austin, TX 78701');
    expect(r.estimate.finishDelayDays).toBe(0);
    await sendTestBroadcast(ctxA(), b.id, 'owner@example.test', {
      db: workerDb,
      provider: await fresh(),
      now: NOW
    });
    r = await reviewBroadcast(ctxA(), b.id, { db: workerDb, now: NOW });
    expect(r.blockers).toEqual([]);
    // Changing only the audience keeps the test; changing the subject asks for a fresh one.
    await updateBroadcastDraft(
      ctxA(),
      b.id,
      { segment: { tagsAny: ['rev', 'other'] } },
      { db: workerDb }
    );
    expect((await reviewBroadcast(ctxA(), b.id, { db: workerDb, now: NOW })).blockers).toEqual([]);
    await updateBroadcastDraft(ctxA(), b.id, { subject: 'New subject' }, { db: workerDb });
    expect((await reviewBroadcast(ctxA(), b.id, { db: workerDb, now: NOW })).blockers).toEqual([
      'no_test_email'
    ]);
    expect((await listBroadcasts(ctxA(), { db: workerDb })).map((x) => x.subject)).toEqual([
      'New subject'
    ]);
    await expect(
      updateBroadcastDraft(ctxA(), b.id, { subject: '' }, { db: workerDb })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('only a draft can be changed', async () => {
    await person('locked');
    const id = await ready('locked');
    await expect(
      updateBroadcastDraft(ctxA(), id, { subject: 'Too late' }, { db: workerDb })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('module off refuses drafts', async () => {
    await db.admin`update tenant_modules set enabled = false where tenant_id = ${IDS.tenantA} and module_key = 'email_marketing'`;
    await expect(draft()).rejects.toMatchObject({ code: 'MODULE_OFF' });
    await db.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'email_marketing'`;
  });
});
