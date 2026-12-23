import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import {
  getCallTranscript,
  getReceptionistSettings,
  handleInboundCall,
  listCallsNeedingPerson,
  markCallReviewed,
  saveReceptionistSettings
} from '@/server/receptionist';
import type { InboundCall } from '@/server/receptionist/provider';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-S4-A2. Inbound AI receptionist over a stub provider: settings, transcript log, handoff list.

let tdb: TestDatabase;
let db: Db;
const system = (tenantId: string) => ({ tenantId, role: 'system' as const });
const T = new Date('2026-12-23T20:00:00Z');
const call = (id: string, turns: string[], from = '+15555550111'): InboundCall => ({
  providerCallId: id,
  callerE164: from,
  startedAt: T,
  callerTurns: turns
});
const closed = { isOpenNow: false };

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    PROVIDER_MODE: 'stub',
    OUTBOUND_ENABLED: 'false'
  });
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

// The shared fixture seeds one fixture call and line per tenant; these counts leave them out.
const count = async (table: string, tenant: string) =>
  Number(
    (
      await tdb.admin.unsafe(
        table === 'receptionist_calls'
          ? `select count(*)::int as n from receptionist_calls where tenant_id = '${tenant}' and provider_call_id not like 'fixture-%'`
          : `select count(*)::int as n from receptionist_transcript_lines l join receptionist_calls c on c.id = l.call_id
             where l.tenant_id = '${tenant}' and c.provider_call_id not like 'fixture-%'`
      )
    )[0]!.n
  );

describe('SPEC-S4-A2 AI receptionist service', () => {
  it('SPEC-S4-A2-A1 with the flag, the module or the setting off, a call is not handled and nothing is written', async () => {
    const c = call('off-1', ['hello']);
    expect(
      await handleInboundCall(system(IDS.tenantA), c, closed, { db, envEnabled: false })
    ).toEqual({
      handled: false,
      reason: 'flag_off'
    });
    expect(
      await handleInboundCall(system(IDS.tenantA), c, closed, { db, envEnabled: true })
    ).toEqual({
      handled: false,
      reason: 'module_off'
    });
    await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'ai_receptionist', true)`;
    expect(
      await handleInboundCall(system(IDS.tenantA), c, closed, { db, envEnabled: true })
    ).toEqual({
      handled: false,
      reason: 'settings_off'
    });
    expect(await count('receptionist_calls', IDS.tenantA)).toBe(0);
  });

  it('SPEC-S4-A2-A10 settings are saved by the owner, read back, and audited', async () => {
    expect((await getReceptionistSettings(ctx.ownerA(), db)).enabled).toBe(false);
    const saved = await saveReceptionistSettings(
      ctx.ownerA(),
      {
        enabled: true,
        answerMode: 'after_hours_only',
        maySay: 'We are open 8 to 5, Monday to Friday.',
        escalationKeywords: ['flooding', 'gas']
      },
      { db }
    );
    expect(saved).toMatchObject({ enabled: true, handoffNumberE164: null });
    expect(await getReceptionistSettings(ctx.ownerA(), db)).toEqual(saved);
    await expect(
      saveReceptionistSettings(ctx.ownerA(), { handoffNumberE164: 'nope' }, { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const a = await tdb.admin`select count(*)::int as n from audit_log
      where tenant_id = ${IDS.tenantA} and action = 'receptionist.settings_changed'`;
    expect(a[0]!.n).toBe(1);
  });

  it('SPEC-S4-A2-A9 a staff user cannot change settings, and the database refuses it too', async () => {
    await expect(
      saveReceptionistSettings(ctx.staffA(), { enabled: false }, { db })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const { withTenant } = await import('@/server/tenancy');
    const { sql } = await import('drizzle-orm');
    // the restrictive policy hides the row from a staff update, so nothing changes
    const changed = await withTenant(
      ctx.staffA(),
      (tx) =>
        tx.execute<{ tenant_id: string }>(
          sql`update receptionist_settings set enabled = false where tenant_id = ${IDS.tenantA} returning tenant_id`
        ),
      { db }
    );
    expect(Array.from(changed)).toHaveLength(0);
    expect((await getReceptionistSettings(ctx.ownerA(), db)).enabled).toBe(true);
  });

  it('SPEC-S4-A2-A4 an answered call writes ordered transcript lines and a duplicate writes nothing new', async () => {
    const c = call('ok-1', ['Hi, I need help with a gutter', 'What are your hours?']);
    const r = await handleInboundCall(system(IDS.tenantA), c, closed, { db, envEnabled: true });
    expect(r).toMatchObject({ handled: true, duplicate: false, outcome: 'answered' });
    if (!r.handled) throw new Error('unreachable');
    expect(r.lines.map((l) => l.seq)).toEqual(r.lines.map((_, i) => i));
    expect(r.lines.map((l) => l.speaker).slice(0, 3)).toEqual(['assistant', 'caller', 'assistant']);
    expect(r.lines.some((l) => l.body === 'We are open 8 to 5, Monday to Friday.')).toBe(true);
    const again = await handleInboundCall(system(IDS.tenantA), c, closed, { db, envEnabled: true });
    expect(again).toMatchObject({ handled: true, duplicate: true, callId: r.callId });
    expect(await count('receptionist_calls', IDS.tenantA)).toBe(1);
    expect(await count('receptionist_transcript_lines', IDS.tenantA)).toBe(r.lines.length);
    expect(await getCallTranscript(ctx.ownerA(), r.callId, db)).toHaveLength(r.lines.length);
    // an open-hours call in after_hours_only mode is not taken
    expect(
      await handleInboundCall(
        system(IDS.tenantA),
        call('ok-2', ['hi']),
        { isOpenNow: true },
        { db, envEnabled: true }
      )
    ).toEqual({ handled: false, reason: 'not_now' });
  });

  it('SPEC-S4-A2-A5 an escalation ends the flow, records the reason, and ignores later turns', async () => {
    const r = await handleInboundCall(
      system(IDS.tenantA),
      call('esc-1', ['There is flooding in my basement', 'also my gutter leaks']),
      closed,
      { db, envEnabled: true }
    );
    expect(r).toMatchObject({ handled: true, outcome: 'needs_callback' });
    if (!r.handled) throw new Error('unreachable');
    expect(r.lines.some((l) => l.body.includes('gutter'))).toBe(false);
    await saveReceptionistSettings(ctx.ownerA(), { handoffNumberE164: '+15555550123' }, { db });
    const h = await handleInboundCall(system(IDS.tenantA), call('esc-2', ['gas leak']), closed, {
      db,
      envEnabled: true
    });
    expect(h).toMatchObject({ handled: true, outcome: 'handed_off' });
    const rows =
      await tdb.admin`select handoff_reason from receptionist_calls where provider_call_id = 'esc-2'`;
    expect(rows[0]!.handoff_reason).toBe('escalation: gas');
  });

  it('SPEC-S4-A2-A9 the needs-a-person list is oldest first and review removes a call but keeps the transcript', async () => {
    await handleInboundCall(system(IDS.tenantA), call('price-1', ['how much for a roof']), closed, {
      db,
      envEnabled: true
    });
    const list = await listCallsNeedingPerson(ctx.staffA(), db);
    expect(list.map((c) => c.outcome).sort()).toEqual([
      'handed_off',
      'needs_callback',
      'needs_callback'
    ]);
    expect([...list].map((c) => c.startedAt)).toEqual([...list].map((c) => c.startedAt).sort());
    const first = list[0]!;
    await markCallReviewed(ctx.staffA(), first.id, { db });
    expect((await listCallsNeedingPerson(ctx.staffA(), db)).map((c) => c.id)).not.toContain(
      first.id
    );
    expect((await getCallTranscript(ctx.staffA(), first.id, db)).length).toBeGreaterThan(0);
    await expect(markCallReviewed(ctx.staffA(), first.id, { db })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    const row = await tdb.admin`select reviewed_by from receptionist_calls where id = ${first.id}`;
    expect(row[0]!.reviewed_by).toBe(IDS.staffA);
  });

  it('SPEC-S4-A2-A8 client B sees none of client A, and the app role cannot delete calls or lines', async () => {
    await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantB}, 'ai_receptionist', true)`;
    expect(await listCallsNeedingPerson(ctx.ownerB(), db)).toEqual([]);
    expect((await getReceptionistSettings(ctx.ownerB(), db)).enabled).toBe(false);
    const callId = (
      await tdb.admin`select id from receptionist_calls where tenant_id = ${IDS.tenantA} limit 1`
    )[0]!.id as string;
    expect(await getCallTranscript(ctx.ownerB(), callId, db)).toEqual([]);
    await expect(
      tdb.app`delete from receptionist_calls where tenant_id = ${IDS.tenantA}`
    ).rejects.toBeTruthy();
    await expect(
      tdb.app`delete from receptionist_transcript_lines where tenant_id = ${IDS.tenantA}`
    ).rejects.toBeTruthy();
    expect(await count('receptionist_transcript_lines', IDS.tenantA)).toBeGreaterThan(0);
  });
});
