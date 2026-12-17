import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { FakeStorage } from '@/server/adapters/storage/fake';
import { setStorage } from '@/server/adapters/storage';
import { FakeVoiceProvider } from '@/server/adapters/voice/fake';
import { ForbiddenError } from '@/server/auth';
import {
  createVoiceProcessor,
  deleteCallRecording,
  handleVoiceWebhook,
  recordingKey,
  recordingStatusOf
} from '@/server/calls';
import { saveRecordingPolicy } from '@/server/calls/recording-policy';
import { disclosureVersion } from '@/server/compliance';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { createTwilioProcessor } from '@/server/messaging';
import { runRetentionPurge } from '@/server/retention/purge';
import { withRun } from '@/server/runs';
import { withTenant } from '@/server/tenancy';
import {
  clearWebhookProcessors,
  ingestWebhook,
  processWebhookEvent,
  registerWebhookProcessor
} from '@/server/webhooks';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// Thread T1-G: Phase 1 leftovers for recording, run ids and run visibility. Synthetic data only.
let tdb: TestDatabase;
let appDb: Db;
let workerDb: Db;
const storage = new FakeStorage();
const AGENT_A = 'agent_t1g_a';
const DISCLOSURE = 'This call may be recorded for quality and training.';

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  appDb = createDb(tdb.app);
  workerDb = createDb(tdb.worker);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32)
  });
  setStorage(storage);
  await tdb.admin`update alex_configs set provider = 'elevenlabs', agent_ref = ${AGENT_A} where tenant_id = ${IDS.tenantA}`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'alex_core', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  clearWebhookProcessors();
  registerWebhookProcessor(
    'elevenlabs',
    createVoiceProcessor({ provider: new FakeVoiceProvider(), storage })
  );
  registerWebhookProcessor(
    'twilio',
    createTwilioProcessor({ provider: new FakeSmsProvider(), db: workerDb })
  );
});
afterAll(async () => {
  setStorage(undefined);
  await stopJobs();
  await tdb?.drop();
});

let seq = 0;
async function endCall(transcript: string) {
  seq += 1;
  const id = `t1g_conv_${seq}`;
  const res = await handleVoiceWebhook(
    new Request('http://localhost:3000/api/hooks/voice/elevenlabs', {
      method: 'POST',
      headers: { 'x-fake-signature': 'valid' },
      body: JSON.stringify({
        externalId: id,
        providerCallId: id,
        agentId: AGENT_A,
        counterpartE164: '+15555550101',
        kind: 'call.ended',
        direction: 'outbound',
        startedAt: '2026-10-26T10:00:00.000Z',
        durationS: 84,
        outcome: 'booked',
        transcript
      })
    }),
    { provider: new FakeVoiceProvider() }
  );
  expect(res.status).toBe(200);
  const [ev] =
    await tdb.admin`select id from webhook_events where source = 'elevenlabs' and external_id = ${id}`;
  await processWebhookEvent(ev.id, { db: workerDb });
  const [call] =
    await tdb.admin`select * from calls where provider = 'elevenlabs' and provider_call_id = ${id}`;
  return { call, webhookId: ev.id as string };
}

describe('SPEC-1-10 recording disclosure at call end', () => {
  beforeAll(async () => {
    const saved = await saveRecordingPolicy(
      ctx.ownerA(),
      { recordingEnabled: false, disclosureText: DISCLOSURE, twoPartyMode: 'disclose_all' },
      appDb
    );
    expect(saved).toMatchObject({ ok: true });
  });

  it('SPEC-1-10-A2 a transcript with the exact policy words sets disclosure_given and the policy version', async () => {
    const { call } = await endCall(`Alex: Hi. ${DISCLOSURE}\nLead: Sure.`);
    expect(call).toMatchObject({
      disclosure_given: true,
      disclosure_version: disclosureVersion(DISCLOSURE),
      flagged: false
    });
  });

  it('SPEC-1-10-A3 a transcript without the policy words flags the call', async () => {
    const { call } = await endCall('Alex: Hi, thanks for calling.\nLead: Hello.');
    expect(call).toMatchObject({ disclosure_given: false, flagged: true });
    expect(call.flag_note).toBe('Recording disclosure not found in the transcript');
  });

  it('SPEC-O1 a call row records the run that wrote it', async () => {
    const { call, webhookId } = await endCall(`Alex: ${DISCLOSURE}`);
    const [run] =
      await tdb.admin`select id from runs where kind = 'webhook.process' and external_ref = ${webhookId}`;
    expect(call.run_id).toBe(run.id);
  });
});

describe('SPEC-O1 message rows record their run', () => {
  it('SPEC-O1 an inbound text stored by the worker carries the run id, and a row written outside a run has none', async () => {
    await tdb.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose)
      values (${IDS.tenantA}, '+15555550177', 'twilio', 'PN-t1g', 'sms')`;
    await ingestWebhook(
      {
        source: 'twilio',
        externalId: 'SM-T1G-RUN',
        payload: {
          kind: 'inbound',
          event: {
            providerId: 'SM-T1G-RUN',
            fromE164: '+15555558181',
            toE164: '+15555550177',
            body: 'hello',
            isStop: false,
            isHelp: false
          }
        },
        verify: () => true
      },
      { db: workerDb }
    );
    const [ev] =
      await tdb.admin`select id from webhook_events where source = 'twilio' and external_id = 'SM-T1G-RUN'`;
    await processWebhookEvent(ev.id, { db: workerDb });
    const [m] =
      await tdb.admin`select run_id from messages where provider_message_id = 'SM-T1G-RUN'`;
    const [run] =
      await tdb.admin`select id from runs where kind = 'webhook.process' and external_ref = ${ev.id}`;
    expect(m.run_id).toBe(run.id);
    const [seeded] =
      await tdb.admin`select run_id from messages where provider_message_id is null limit 1`;
    if (seeded) expect(seeded.run_id).toBeNull();
  });
});

describe('SPEC-1-10 recording retention and delete on request', () => {
  const NOW = new Date('2026-12-10T12:00:00Z');
  const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
  async function callWithRecording(tenantId: string, endedDaysAgo: number) {
    seq += 1;
    const [c] = await tdb.admin`insert into calls (tenant_id, provider, provider_call_id, direction,
        started_at, ended_at, transcript, recording_provider_url)
      values (${tenantId}, 'fake', ${`t1g-rec-${seq}`}, 'outbound', ${daysAgo(endedDaysAgo)},
        ${daysAgo(endedDaysAgo)}, 'Alex: hello', 'https://fake.invalid/rec.mp3') returning id`;
    const key = recordingKey(tenantId, c.id);
    await storage.put(key, new Uint8Array([1, 2, 3]));
    await tdb.admin`update calls set recording_key = ${key} where id = ${c.id}`;
    return { id: c.id as string, key };
  }

  it('SPEC-1-10-A6 retention clears recordings by each tenant’s own days and keeps the transcript', async () => {
    await saveRecordingPolicy(
      ctx.ownerA(),
      {
        recordingEnabled: false,
        disclosureText: DISCLOSURE,
        twoPartyMode: 'disclose_all',
        recordingRetentionDays: 7
      },
      appDb
    );
    await saveRecordingPolicy(
      ctx.ownerB(),
      {
        recordingEnabled: false,
        disclosureText: DISCLOSURE,
        twoPartyMode: 'disclose_all',
        recordingRetentionDays: 30
      },
      appDb
    );
    const oldA = await callWithRecording(IDS.tenantA, 10);
    const newA = await callWithRecording(IDS.tenantA, 3);
    const oldB = await callWithRecording(IDS.tenantB, 10);

    const first = await runRetentionPurge({ db: workerDb, now: NOW });
    expect(first.recordingsCleared).toBeGreaterThanOrEqual(1);

    const [a] =
      await tdb.admin`select recording_key, recording_provider_url, recording_deleted_at, transcript from calls where id = ${oldA.id}`;
    expect(a).toMatchObject({
      recording_key: null,
      recording_provider_url: null,
      transcript: 'Alex: hello'
    });
    expect(a.recording_deleted_at).not.toBeNull();
    expect(await storage.get(oldA.key)).toBeNull();
    // Inside A's 7 days, and B's 10-day-old call inside B's 30 days, both keep their recordings.
    for (const kept of [newA, oldB]) {
      const [row] =
        await tdb.admin`select recording_key, recording_deleted_at from calls where id = ${kept.id}`;
      expect(row).toMatchObject({ recording_key: kept.key, recording_deleted_at: null });
      expect(await storage.get(kept.key)).not.toBeNull();
    }
    const second = await runRetentionPurge({ db: workerDb, now: NOW });
    expect(second.recordingsCleared).toBe(0);
  });

  it('SPEC-1-10-A7 delete on request removes the object and the key and writes an audit row', async () => {
    const call = await callWithRecording(IDS.tenantA, 1);
    await expect(
      deleteCallRecording(ctx.staffA(), call.id, storage, { db: appDb })
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      deleteCallRecording(ctx.ownerB(), call.id, storage, { db: appDb })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await storage.get(call.key)).not.toBeNull();

    expect(await deleteCallRecording(ctx.ownerA(), call.id, storage, { db: appDb })).toEqual({
      deleted: true
    });
    const [row] =
      await tdb.admin`select recording_key, recording_provider_url, recording_deleted_at, transcript from calls where id = ${call.id}`;
    expect(row).toMatchObject({
      recording_key: null,
      recording_provider_url: null,
      transcript: 'Alex: hello'
    });
    expect(row.recording_deleted_at).not.toBeNull();
    expect(await storage.get(call.key)).toBeNull();
    expect(
      recordingStatusOf({ recordingKey: null, recordingDeletedAt: row.recording_deleted_at })
    ).toBe('deleted');
    const audits =
      await tdb.admin`select action from audit_log where action = 'calls.recording_deleted' and entity_id = ${call.id}`;
    expect(audits).toHaveLength(1);
    // A second request finds nothing left and writes no second audit row.
    expect(await deleteCallRecording(ctx.ownerA(), call.id, storage, { db: appDb })).toEqual({
      deleted: false
    });
    expect(
      await tdb.admin`select 1 from audit_log where action = 'calls.recording_deleted' and entity_id = ${call.id}`
    ).toHaveLength(1);
  });
});

describe('SPEC-O1-A12 run visibility by role', () => {
  it('SPEC-O1-A12 a client role cannot read a non-client-safe run, its steps or its links; a Kynetic admin can', async () => {
    let platformRun = '';
    await withRun(
      {
        kind: 'runs.test.platform',
        source: 'user',
        tenantId: IDS.tenantA,
        db: workerDb,
        entity: { type: 'contact', id: IDS.tenantA }
      },
      async (run) => {
        platformRun = run.id;
        await run.step('platform.step', async () => ({ ok: true }));
        run.link('contact', IDS.tenantA, 'read');
      }
    );
    expect(platformRun).not.toBe('');
    const read = (role: 'owner' | 'staff' | 'admin') =>
      withTenant(
        { tenantId: IDS.tenantA, userId: IDS.ownerA, role },
        async (tx) => ({
          runs: Array.from(await tx.execute(sql`select id from runs where id = ${platformRun}`)),
          steps: Array.from(
            await tx.execute(sql`select id from run_steps where run_id = ${platformRun}`)
          ),
          links: Array.from(
            await tx.execute(sql`select run_id from run_links where run_id = ${platformRun}`)
          )
        }),
        { db: appDb }
      );
    for (const role of ['owner', 'staff'] as const) {
      expect(await read(role)).toEqual({ runs: [], steps: [], links: [] });
    }
    const admin = await read('admin');
    expect(admin.runs).toHaveLength(1);
    expect(admin.steps).toHaveLength(1);
    expect(admin.links).toHaveLength(1);
  });
});
