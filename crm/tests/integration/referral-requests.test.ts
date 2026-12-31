import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { recordConsent, revokeConsent } from '@/server/consent';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { createReferral } from '@/server/referrals';
import {
  linkReferralToRequest,
  listAudience,
  listReferralRequests,
  markHappyClient,
  queueReferralRequests,
  readReferralSettings,
  REFERRAL_BATCH_MAX,
  REFERRAL_SETTING_DEFAULTS,
  saveReferralSettings,
  sendReferralRequest,
  unmarkHappyClient
} from '@/server/referral-requests';
import { ModuleDisabledError } from '@/server/modules';
import { ctx, IDS, seedTwoTenants, type SeededTenant } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-RR-01. Referral requests: chosen audience, documented consent, one ask per window, gated send.

const A_NUMBER = '+15555550100';
const NOON = new Date('2026-12-16T19:00:00Z'); // noon in Los Angeles
const NIGHT = new Date('2026-12-17T08:00:00Z'); // midnight in Los Angeles
const DAYS = (n: number) => new Date(NOON.getTime() - n * 86_400_000).toISOString();
const gate = { outboundEnabled: true };

let tdb: TestDatabase;
let db: Db;
let a: SeededTenant;
let b: SeededTenant;
let n = 0;
const sms = new FakeSmsProvider();
const email = new FakeEmailProvider();
const deps = (over: object = {}) => ({
  envEnabled: true,
  now: NOON,
  gate,
  smsProvider: sms,
  emailProvider: email,
  ...over
});
let opts: { db: Db; now: Date };

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  ({ a, b } = await seedTwoTenants(tdb.admin));
  db = createDb(tdb.app);
  opts = { db, now: NOON };
  Object.assign(process.env, {
    APP_BASE_URL: 'https://portal.example.test',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32)
  });
  await tdb.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose, a2p_status)
    values (${IDS.tenantA}, ${A_NUMBER}, 'twilio', 'PNrr', 'sms', 'approved')`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantA}, 'referral_requests', true), (${IDS.tenantB}, 'referral_requests', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  // The referrals module (used by the tracking test) needs crm at full.
  await tdb.admin`delete from tenant_modules where module_key = 'crm' and tenant_id in (${IDS.tenantA}, ${IDS.tenantB})`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level) values
    (${IDS.tenantA}, 'crm', true, 'full'), (${IDS.tenantB}, 'crm', true, 'full')`;
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

type Made = { id: string };
/** A contact in tenant A. `won` days old makes a past client; `consent` records the grant for a channel. */
async function contact(
  o: {
    won?: number | null;
    marked?: boolean;
    consent?: ('sms' | 'email')[];
    wording?: string;
  } = {}
): Promise<Made> {
  n += 1;
  const [c] =
    await tdb.admin`insert into contacts (tenant_id, first_name, primary_phone_e164, primary_email, timezone)
    values (${IDS.tenantA}, ${'Pat' + n}, ${'+1555555' + String(8000 + n)}, ${`pat${n}@example.test`}, 'America/Los_Angeles') returning id`;
  const won = o.won === undefined ? 40 : o.won;
  if (won !== null) {
    const [d] =
      await tdb.admin`insert into deals (tenant_id, pipeline_id, stage_id, title, won_at, position)
      values (${IDS.tenantA}, ${a.pipelineId}, ${a.stageId}, 'Kitchen', ${DAYS(won)}, ${'p' + n}) returning id`;
    await tdb.admin`insert into deal_contacts (tenant_id, deal_id, contact_id, role) values (${IDS.tenantA}, ${d.id}, ${c.id}, 'homeowner')`;
  }
  if (o.marked !== false) await markHappyClient(ctx.ownerA(), { contactId: c.id }, opts);
  for (const channel of o.consent ?? ['sms', 'email']) {
    await recordConsent(
      ctx.ownerA(),
      {
        contactId: c.id,
        channel,
        source: 'form',
        capturedText: o.wording ?? 'I agree to be contacted.',
        capturedAt: new Date('2026-10-01')
      },
      { db }
    );
  }
  return c as Made;
}
const ask = (ids: string[], over: object = {}) =>
  queueReferralRequests(ctx.ownerA(), { contactIds: ids }, { ...opts, ...over });
const reasonOf = async (id: string) => {
  const [r] = await ask([id]);
  return r!.status === 'refused' ? r!.reason : 'queued';
};
const rowOf = async (id: string) =>
  (
    await tdb.admin`select status, cancel_reason, channel from referral_requests where id = ${id}`
  )[0]!;
const reset = async () => {
  await tdb.admin`update client_referrals set request_id = null`;
  await tdb.admin`delete from referral_requests`;
  await tdb.admin`delete from referral_request_settings`;
};

describe('audience', () => {
  it('SPEC-RR-01-A1 only a contact marked happy can be queued; removing the mark cancels the queued request', async () => {
    const unmarked = await contact({ marked: false });
    expect(await reasonOf(unmarked.id)).toBe('not_in_audience');
    const happy = await contact();
    const [r] = await ask([happy.id]);
    expect(r!.status).toBe('queued');
    const out = await unmarkHappyClient(ctx.ownerA(), { contactId: happy.id }, opts);
    expect(out.cancelled).toBe(1);
    expect((await listAudience(ctx.ownerA(), { db })).some((x) => x.contactId === happy.id)).toBe(
      false
    );
    if (r!.status === 'queued')
      expect((await rowOf(r!.id)).cancel_reason).toBe('removed_from_audience');
  });
});

describe('who counts as a past client', () => {
  it('SPEC-RR-01-A2 a won deal or completed appointment older than the minimum qualifies; recent, open or none do not', async () => {
    // The default wait after a job is now 0 days (ask at completion); this case checks a 14 day minimum.
    await saveReferralSettings(
      ctx.ownerA(),
      { ...REFERRAL_SETTING_DEFAULTS, minDaysSinceJob: 14 },
      opts
    );
    expect(await reasonOf((await contact({ won: 30 })).id)).toBe('queued');
    expect(await reasonOf((await contact({ won: 3 })).id)).toBe('not_past_client');
    expect(await reasonOf((await contact({ won: null })).id)).toBe('not_past_client');
    // an open deal (no won_at)
    const open = await contact({ won: null });
    const [d] =
      await tdb.admin`insert into deals (tenant_id, pipeline_id, stage_id, title, position)
      values (${IDS.tenantA}, ${a.pipelineId}, ${a.stageId}, 'Open', 'zz') returning id`;
    await tdb.admin`insert into deal_contacts (tenant_id, deal_id, contact_id, role) values (${IDS.tenantA}, ${d.id}, ${open.id}, 'homeowner')`;
    expect(await reasonOf(open.id)).toBe('not_past_client');
    // a completed appointment, 20 days old
    const appt = await contact({ won: null });
    const [res] =
      await tdb.admin`insert into resources (tenant_id, name) values (${IDS.tenantA}, 'Crew') returning id`;
    await tdb.admin`insert into appointments (tenant_id, contact_id, starts_at, ends_at, booked_by, status, resource_id, blocks_from, blocks_until)
      values (${IDS.tenantA}, ${appt.id}, ${DAYS(20)}::timestamptz, ${DAYS(20)}::timestamptz + interval '1 hour', 'user', 'completed', ${res!.id}, ${DAYS(20)}::timestamptz, ${DAYS(20)}::timestamptz + interval '1 hour')`;
    expect(await reasonOf(appt.id)).toBe('queued');
  });
});

describe('documented consent', () => {
  it('SPEC-RR-01-A3 no consent, no wording, revoked, opt-out and DNC are refused; a grant with wording queues', async () => {
    expect(await reasonOf((await contact({ consent: [] })).id)).toBe('no_documented_consent');
    expect(await reasonOf((await contact({ wording: '   ' })).id)).toBe('no_documented_consent');
    const revoked = await contact();
    await revokeConsent(
      ctx.ownerA(),
      { contactId: revoked.id, channel: 'sms', source: 'staff' },
      { db }
    );
    await revokeConsent(
      ctx.ownerA(),
      { contactId: revoked.id, channel: 'email', source: 'staff' },
      { db }
    );
    expect(await reasonOf(revoked.id)).toBe('consent_revoked');
    const optedOut = await contact();
    await tdb.admin`insert into consents (tenant_id, contact_id, channel, kind, source, captured_at)
      values (${IDS.tenantA}, ${optedOut.id}, 'sms', 'opt_out', 'sms_keyword', now()),
             (${IDS.tenantA}, ${optedOut.id}, 'email', 'opt_out', 'email_link', now())`;
    expect(await reasonOf(optedOut.id)).toBe('opted_out');
    const dnc = await contact();
    await tdb.admin`update contacts set do_not_call_at = now() where id = ${dnc.id}`;
    await tdb.admin`insert into consents (tenant_id, contact_id, channel, kind, source, captured_at)
      values (${IDS.tenantA}, ${dnc.id}, 'email', 'dnc', 'staff', now())`;
    expect(await reasonOf(dnc.id)).toBe('internal_dnc');
    expect(await reasonOf((await contact()).id)).toBe('queued');
  });
});

describe('one ask per window', () => {
  it('SPEC-RR-01-A4 a second ask inside the window is refused, one after it queues, cancelled asks do not count', async () => {
    await reset();
    const c = await contact();
    const [first] = await ask([c.id]);
    expect(first!.status).toBe('queued');
    expect(await reasonOf(c.id)).toBe('window');
    // cancelled requests do not count
    await tdb.admin`update referral_requests set status = 'cancelled' where id = ${first!.status === 'queued' ? first!.id : ''}`;
    expect(await reasonOf(c.id)).toBe('queued');
    // after the window (default 180 days) it queues again
    await tdb.admin`update referral_requests set requested_at = ${DAYS(181)}`;
    expect(await reasonOf(c.id)).toBe('queued');
  });
});

describe('channel order', () => {
  it('SPEC-RR-01-A5 the preference picks the first channel with documented consent and falls back', async () => {
    await reset();
    const both = await contact();
    const [r1] = await ask([both.id]);
    expect(r1!.status === 'queued' && r1!.channel).toBe('sms');
    await reset();
    await saveReferralSettings(
      ctx.ownerA(),
      { ...REFERRAL_SETTING_DEFAULTS, channelPreference: 'email_then_sms' },
      opts
    );
    const [r2] = await ask([both.id]);
    expect(r2!.status === 'queued' && r2!.channel).toBe('email');
    await reset();
    const emailOnly = await contact({ consent: ['email'] });
    const [r3] = await ask([emailOnly.id]);
    expect(r3!.status === 'queued' && r3!.channel).toBe('email');
  });
});

describe('batch', () => {
  it('SPEC-RR-01-A6 over 25 is refused, duplicates queue once, and one refusal does not stop the others', async () => {
    await reset();
    const ids = Array.from({ length: REFERRAL_BATCH_MAX + 1 }, () => crypto.randomUUID());
    await expect(ask(ids)).rejects.toThrow();
    const good = await contact();
    const bad = await contact({ consent: [] });
    const out = await ask([good.id, good.id, bad.id]);
    expect(out).toHaveLength(2);
    expect(out.find((o) => o.contactId === good.id)!.status).toBe('queued');
    expect(out.find((o) => o.contactId === bad.id)).toMatchObject({
      status: 'refused',
      reason: 'no_documented_consent'
    });
  });
});

describe('flag off', () => {
  it('SPEC-RR-01-A7 with the flag off nothing is enqueued, the worker returns flag_off and no message exists', async () => {
    await reset();
    const before =
      await tdb.admin`select count(*)::int as n from pgboss.job where name = 'referral.send'`;
    const c = await contact();
    const [r] = await ask([c.id]);
    const id = r!.status === 'queued' ? r!.id : '';
    const after =
      await tdb.admin`select count(*)::int as n from pgboss.job where name = 'referral.send'`;
    expect(after[0]!.n).toBe(before[0]!.n);
    expect(
      await sendReferralRequest(
        { tenantId: IDS.tenantA, requestId: id },
        deps({ envEnabled: false })
      )
    ).toBe('flag_off');
    expect((await rowOf(id)).status).toBe('queued');
    const msgs =
      await tdb.admin`select count(*)::int as n from messages where contact_id = ${c.id}`;
    expect(msgs[0]!.n).toBe(0);
  });
});

describe('gated send in stub mode', () => {
  it('SPEC-RR-01-A8 sends once through the stub provider with module and purpose recorded; a replay sends nothing more', async () => {
    await reset();
    const c = await contact();
    const [r] = await ask([c.id]);
    const id = r!.status === 'queued' ? r!.id : '';
    const job = { tenantId: IDS.tenantA, requestId: id };
    const sentBefore = sms.sent.length;
    expect(await sendReferralRequest(job, deps())).toBe('sent');
    expect(sms.sent.length).toBe(sentBefore + 1);
    expect((await rowOf(id)).status).toBe('sent');
    const [m] =
      await tdb.admin`select channel, direction, status, body from messages where contact_id = ${c.id} order by created_at desc limit 1`;
    expect(m).toMatchObject({ channel: 'sms', direction: 'outbound' });
    expect(m!.body).toContain(`Pat`);
    expect(m!.body).toContain('Is there someone I can reach out to');
    expect(m!.body).toMatch(/KR-[0-9A-F]{8}/);
    expect(await sendReferralRequest(job, deps())).toBe('not_queued');
    expect(sms.sent.length).toBe(sentBefore + 1);
  });

  it('SPEC-RR-01-A9 an opt-out cancels, quiet hours hold and reschedule, and a switch that is off keeps it queued', async () => {
    await reset();
    const optOut = await contact();
    const [r1] = await ask([optOut.id]);
    const id1 = r1!.status === 'queued' ? r1!.id : '';
    await tdb.admin`insert into consents (tenant_id, contact_id, channel, kind, source, captured_at)
      values (${IDS.tenantA}, ${optOut.id}, 'sms', 'opt_out', 'sms_keyword', now())`;
    expect(await sendReferralRequest({ tenantId: IDS.tenantA, requestId: id1 }, deps())).toBe(
      'cancelled'
    );
    expect((await rowOf(id1)).cancel_reason).toBe('opted_out');

    const quiet = await contact();
    const [r2] = await ask([quiet.id]);
    const id2 = r2!.status === 'queued' ? r2!.id : '';
    const requeued: Date[] = [];
    expect(
      await sendReferralRequest(
        { tenantId: IDS.tenantA, requestId: id2 },
        deps({ now: NIGHT, requeue: async (_j: unknown, at: Date) => void requeued.push(at) })
      )
    ).toBe('held');
    expect(requeued).toHaveLength(1);
    expect(requeued[0]!.getTime()).toBeGreaterThan(NIGHT.getTime());
    expect((await rowOf(id2)).status).toBe('queued');

    expect(
      await sendReferralRequest(
        { tenantId: IDS.tenantA, requestId: id2 },
        deps({ gate: { outboundEnabled: false } })
      )
    ).toBe('held');
    expect((await rowOf(id2)).status).toBe('queued');
  });
});

describe('message', () => {
  it('SPEC-RR-01-A10 the default and a custom template fill their variables and promise nothing in return', async () => {
    const { referralMessage, DEFAULT_TEMPLATE, TEMPLATE_MAX } =
      await import('@/server/referral-requests');
    const text = referralMessage('Pat', 'Acme Remodeling', null);
    expect(text).toContain('Pat');
    expect(text).toContain('Acme Remodeling');
    expect(text).not.toMatch(/\{|\}/);
    expect(DEFAULT_TEMPLATE).not.toMatch(/reward|discount|\$|free|gift|credit|cash|pay/i);
    expect(referralMessage('Pat', 'Acme', 'Hey {first_name}, from {business}.')).toBe(
      'Hey Pat, from Acme.'
    );
    expect(
      referralMessage('Pat', 'Acme', 'x'.repeat(TEMPLATE_MAX + 50)).length
    ).toBeLessThanOrEqual(TEMPLATE_MAX);
    await expect(
      saveReferralSettings(
        ctx.ownerA(),
        { ...REFERRAL_SETTING_DEFAULTS, messageTemplate: 'x'.repeat(TEMPLATE_MAX + 1) },
        opts
      )
    ).rejects.toThrow();
  });
});

describe('tracking', () => {
  it('SPEC-RR-01-A11 linking a referral completes a sent request once and refuses another tenant', async () => {
    await reset();
    const c = await contact();
    const [r] = await ask([c.id]);
    const id = r!.status === 'queued' ? r!.id : '';
    await sendReferralRequest({ tenantId: IDS.tenantA, requestId: id }, deps());
    const ref = await createReferral(
      ctx.ownerA(),
      { referrerContactId: c.id, refereeName: 'A Neighbor', refereePhone: '+15555550303' },
      { db }
    );
    await linkReferralToRequest(ctx.ownerA(), { referralId: ref.id, requestId: id }, opts);
    expect((await rowOf(id)).status).toBe('completed');
    const [linked] = await tdb.admin`select request_id from client_referrals where id = ${ref.id}`;
    expect(linked!.request_id).toBe(id);
    await expect(
      linkReferralToRequest(ctx.ownerB(), { referralId: ref.id, requestId: id }, { db, now: NOON })
    ).rejects.toThrow();
  });
});

describe('module and roles', () => {
  it('SPEC-RR-01-A12 module off refuses every function; a read-only context cannot write', async () => {
    const c = await contact();
    await tdb.admin`update tenant_modules set enabled = false where tenant_id = ${IDS.tenantA} and module_key = 'referral_requests'`;
    await expect(ask([c.id])).rejects.toBeInstanceOf(ModuleDisabledError);
    await expect(listReferralRequests(ctx.ownerA(), {}, { db })).rejects.toBeInstanceOf(
      ModuleDisabledError
    );
    await expect(readReferralSettings(ctx.ownerA(), { db })).rejects.toBeInstanceOf(
      ModuleDisabledError
    );
    await tdb.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'referral_requests'`;
    const ro = { ...ctx.ownerA(), readOnly: true };
    await expect(queueReferralRequests(ro, { contactIds: [c.id] }, opts)).rejects.toThrow();
    await expect(markHappyClient(ro, { contactId: c.id }, opts)).rejects.toThrow();
    await expect(saveReferralSettings(ro, REFERRAL_SETTING_DEFAULTS, opts)).rejects.toThrow();
  });
});

describe('isolation', () => {
  it('SPEC-RR-01-A13 tenant B sees none of tenant A, and the three tables are hidden in the data viewer', async () => {
    await reset();
    await tdb.admin`delete from referral_audience`;
    const c = await contact();
    await ask([c.id]);
    await saveReferralSettings(
      ctx.ownerA(),
      { ...REFERRAL_SETTING_DEFAULTS, windowDays: 60 },
      opts
    );
    expect((await listReferralRequests(ctx.ownerB(), {}, { db })).rows).toHaveLength(0);
    expect(await listAudience(ctx.ownerB(), { db })).toHaveLength(0);
    expect((await readReferralSettings(ctx.ownerB(), { db })).windowDays).toBe(180);
    await expect(
      markHappyClient(ctx.ownerB(), { contactId: c.id }, { db, now: NOON })
    ).rejects.toThrow();
    const { VIEWER_REGISTRY } = await import('@/server/data-viewer/registry');
    for (const t of ['referral_request_settings', 'referral_audience', 'referral_requests'])
      expect(JSON.stringify((VIEWER_REGISTRY as Record<string, unknown>)[t])).toContain('hidden');
    void b;
  });
});
