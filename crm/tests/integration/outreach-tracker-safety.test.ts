import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * KOS-83. Service-level safety proof for the outreach tracker against a disposable local
 * test database. Synthetic data only. Every send path is replaced by a fake sender whose call
 * count must stay at zero, and global fetch is a trap that fails on any network attempt.
 */
const sender = vi.hoisted(() => ({ calls: 0 }));
const fakeSend = vi.hoisted(() => async () => {
  sender.calls++;
  throw new Error('fake sender must never be called by the outreach tracker');
});
vi.mock('@/server/messaging', () => ({
  sendSms: fakeSend,
  sendEmailToContact: fakeSend,
  getSmsProvider: () => ({ send: fakeSend }),
  resolveEmailProvider: () => ({ send: fakeSend })
}));
vi.mock('@/server/messaging/sms', () => ({ sendSms: fakeSend }));
vi.mock('@/server/messaging/email', () => ({ sendEmailToContact: fakeSend }));

import {
  importOutreachCsv,
  listMetros,
  listTodaysTouches,
  markTouch,
  setMetroActiveBatches,
  setOwnerStatus
} from '@/server/outreach';
import { agencyAdmin, setupAgency } from '../helpers/agency';
import type { Db } from '@/server/db/client';

let agency: Awaited<ReturnType<typeof setupAgency>>;
let db: Db;
let realFetch: typeof fetch;
let fetchCalls = 0;
const SEND_TABLES = ['messages', 'held_sends'];
const baseline: Record<string, number> = {};
const count = async (table: string) =>
  Number((await agency.test.admin.unsafe(`select count(*)::int as n from ${table}`))[0]!.n);

beforeAll(async () => {
  agency = await setupAgency();
  db = agency.db;
  process.env.OUTREACH_TRACKER_ENABLED = 'true';
  const { resetEnvCacheForTests } = await import('@/server/env');
  resetEnvCacheForTests();
  for (const t of SEND_TABLES) baseline[t] = await count(t);
  realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error('network call attempted');
  }) as unknown as typeof fetch;
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  await agency?.close();
});
beforeEach(() => {
  sender.calls = 0;
  fetchCalls = 0;
});

const H = 'business_name,owner_name,email,state,city';
const importCsv = (csv: string, dryRun = false) =>
  importOutreachCsv(agencyAdmin, { csv, startDate: '2027-01-04', dryRun }, { db });

describe('outreach tracker safety', () => {
  it('imports exactly one valid synthetic prospect and rejects a malformed row', async () => {
    const csv = [
      H,
      'Test Co,Test Owner,test@example.com,TX,Sample City',
      ',No Name,nobody@example.com,TX,Sample City'
    ].join('\n');
    const r = await importCsv(csv);
    expect(r.added).toBe(1);
    expect(r.skipped).toBe(1);
    expect(r.rows.find((x) => x.outcome === 'skipped')?.reason).toBe('no business name');
    expect(await count('outreach_owners')).toBe(1);
    const [o] = await agency.test.admin.unsafe(
      'select business_name, owner_name from outreach_owners'
    );
    expect(o).toMatchObject({ business_name: 'Test Co', owner_name: 'Test Owner' });
    const [c] = await agency.test.admin.unsafe(
      "select value from outreach_contacts where kind='email'"
    );
    expect(c!.value).toBe('test@example.com');
    expect(sender.calls).toBe(0);
  });

  it('rejects bad state, FL/OK, bad rank and in-file duplicates; re-import adds nothing', async () => {
    const csv = [
      'business_name,state,city,rank,email',
      'Bad State Co,ZZ,Sample City,1,a@example.com',
      'Florida Co,FL,Sample City,1,b@example.com',
      'Oklahoma Co,OK,Sample City,1,c@example.com',
      'Bad Rank Co,TX,Sample City,zero,d@example.com',
      'Dup Co,TX,Sample City,1,e@example.com',
      'dup co,tx,sample city,2,f@example.com'
    ].join('\n');
    const r = await importCsv(csv);
    expect(r.added).toBe(1);
    expect(r.rows.filter((x) => x.outcome === 'skipped').map((x) => x.reason)).toEqual([
      'unknown state ZZ',
      'Florida and Oklahoma owners are not contacted',
      'Florida and Oklahoma owners are not contacted',
      'rank "zero" is not a positive whole number',
      'duplicate row in this file'
    ]);
    const again = await importCsv(csv);
    expect(again.added).toBe(0);
    expect(await count('outreach_owners')).toBe(2);
  });

  it('rejects files with no header, no business_name column or empty body', async () => {
    await expect(importCsv('business_name')).rejects.toThrow();
    await expect(importCsv('owner_name,email\nA,a@example.com')).rejects.toThrow();
    await expect(
      importOutreachCsv(agencyAdmin, { csv: '', startDate: '2027-01-04' }, { db })
    ).rejects.toThrow();
    await expect(
      importOutreachCsv(agencyAdmin, { csv: H, startDate: 'tomorrow' }, { db })
    ).rejects.toThrow();
    await expect(
      importOutreachCsv(agencyAdmin, { csv: H + '\nX', startDate: '2027-01-04', send: true }, { db })
    ).rejects.toThrow();
  });

  it('dry run writes nothing', async () => {
    const before = await count('outreach_owners');
    const r = await importCsv(`${H}\nDry Run Co,Dry Owner,dry@example.com,TX,Sample City`, true);
    expect(r.dryRun).toBe(true);
    expect(r.added).toBe(1);
    expect(await count('outreach_owners')).toBe(before);
  });

  it('every tracker action leaves the fake sender at zero and makes no network call', async () => {
    const [metro] = await listMetros(agencyAdmin, { db });
    await importCsv(
      [
        'business_name,owner_name,owner_phone,linkedin,state,city,metro,rank',
        'Action Co,Test Owner,(214) 555-0142,https://linkedin.example.com/in/a,TX,Sample City,Test Metro,1'
      ].join('\n')
    );
    const [m] = await listMetros(agencyAdmin, { db });
    expect(metro ?? m).toBeDefined();
    await setMetroActiveBatches(agencyAdmin, { metroId: m!.id, activeBatches: 2 }, { db });
    const today = await listTodaysTouches(agencyAdmin, '2027-01-04', { db });
    expect(today.length).toBeGreaterThan(0);
    // Rendered message is text only. It is never handed to a sender.
    expect(today[0]!.message).toContain('Hi Test,');
    await markTouch(agencyAdmin, { touchId: today[0]!.id, action: 'done', outcome: 'x' }, { db });
    const next = await listTodaysTouches(agencyAdmin, '2027-01-12', { db });
    await markTouch(agencyAdmin, { touchId: next[0]!.id, action: 'skipped' }, { db });
    await setOwnerStatus(agencyAdmin, { ownerId: today[0]!.ownerId, status: 'do_not_contact' }, { db });
    expect(sender.calls).toBe(0);
    expect(fetchCalls).toBe(0);
  });

  it('adds no rows to messaging tables (fixture rows are the baseline)', async () => {
    for (const t of SEND_TABLES) expect(await count(t), t).toBe(baseline[t]);
  });

  it('a runtime send attempt would be visible: the trap itself works', async () => {
    const { sendSms } = await import('@/server/messaging');
    await expect((sendSms as unknown as () => Promise<void>)()).rejects.toThrow();
    expect(sender.calls).toBe(1);
  });
});
