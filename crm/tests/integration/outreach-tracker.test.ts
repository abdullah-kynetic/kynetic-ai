import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
const count = async (table: string) =>
  Number((await agency.test.admin.unsafe(`select count(*)::int as n from ${table}`))[0]!.n);

const header =
  'business_name,owner_name,owner_phone,phone,linkedin,instagram,city,state,metro,rank,main_problem,custom_project_url,loom_url';
const rows = Array.from({ length: 7 }, (_, i) =>
  [
    `Sample Remodel ${i + 1}`,
    `Owner${i + 1} Test`,
    `(214) 555-01${String(i).padStart(2, '0')}`,
    '',
    `https://linkedin.example.com/in/o${i + 1}`,
    `https://instagram.example.com/o${i + 1}`,
    'Sample City',
    'TX',
    'Dallas-Fort Worth',
    String(i + 1),
    'slow replies to web leads',
    `https://example.com/p${i + 1}`,
    `https://example.com/l${i + 1}`
  ].join(',')
);
const csv = [
  header,
  ...rows,
  'FL Shop,,(305) 555-0100,,,,Miami,FL,Miami,1,x,,',
  'Toll Free Shop,,(800) 555-0100,,,,Dallas,TX,Dallas-Fort Worth,8,x,,',
  ',,,,,,Nowhere,TX,,,,,'
].join('\n');

beforeAll(async () => {
  agency = await setupAgency();
  db = agency.db;
  process.env.OUTREACH_TRACKER_ENABLED = 'true';
  const { resetEnvCacheForTests } = await import('@/server/env');
  resetEnvCacheForTests();
});
afterAll(async () => {
  await agency?.close();
});

describe('outreach tracker', () => {
  it('previews without writing', async () => {
    const r = await importOutreachCsv(agencyAdmin, { csv, startDate: '2026-12-28' }, { db });
    expect(r.dryRun).toBe(true);
    expect(r.added).toBe(8);
    expect(r.rows.filter((x) => x.outcome === 'skipped').map((x) => x.reason)).toEqual([
      'Florida and Oklahoma owners are not contacted',
      'no business name'
    ]);
    expect(await count('outreach_owners')).toBe(0);
  });

  it('imports, schedules four touches per owner and skips repeats', async () => {
    const r = await importOutreachCsv(
      agencyAdmin,
      { csv, startDate: '2026-12-28', dryRun: false },
      { db }
    );
    expect(r.added).toBe(8);
    expect(await count('outreach_owners')).toBe(8);
    // Seven full owners get 4 touches; the toll free shop has no usable contact so gets none.
    expect(await count('outreach_touches')).toBe(28);
    const again = await importOutreachCsv(
      agencyAdmin,
      { csv, startDate: '2026-12-28', dryRun: false },
      { db }
    );
    expect(again.added).toBe(0);
    expect(again.rows.some((x) => x.reason === 'already tracked')).toBe(true);
  });

  it("shows only batch 1 (ranks 1 to 5) in today's touches, with the message ready", async () => {
    const today = await listTodaysTouches(agencyAdmin, '2026-12-28', { db });
    expect(today).toHaveLength(5);
    expect(today.every((t) => t.seq === 1 && t.channel === 'call')).toBe(true);
    expect(today[0]!.businessName).toBe('Sample Remodel 1');
    expect(today[0]!.message).toContain('Hi Owner1,');
    expect(today[0]!.contactKind).toBe('owner_cell');
    expect(today[0]!.missing).toEqual([]);
    expect(await listTodaysTouches(agencyAdmin, '2026-12-27', { db })).toHaveLength(0);
  });

  it('opens the next batch', async () => {
    const [metro] = await listMetros(agencyAdmin, { db });
    expect(metro!.name).toBe('Dallas-Fort Worth');
    await setMetroActiveBatches(agencyAdmin, { metroId: metro!.id, activeBatches: 2 }, { db });
    expect(await listTodaysTouches(agencyAdmin, '2026-12-28', { db })).toHaveLength(7);
  });

  it('marks a touch done by hand and moves the next one into view later', async () => {
    const [first] = await listTodaysTouches(agencyAdmin, '2026-12-28', { db });
    await markTouch(
      agencyAdmin,
      { touchId: first!.id, action: 'done', outcome: 'left voicemail' },
      { db }
    );
    const day1 = await listTodaysTouches(agencyAdmin, '2026-12-29', { db });
    expect(day1.find((t) => t.businessName === first!.businessName)?.seq).toBe(2);
    await expect(
      markTouch(agencyAdmin, { touchId: first!.id, action: 'done' }, { db })
    ).rejects.toThrow();
  });

  it('stops an owner who declined and cancels their pending touches', async () => {
    const day = await listTodaysTouches(agencyAdmin, '2026-12-28', { db });
    const target = day[0]!;
    const res = await setOwnerStatus(
      agencyAdmin,
      { ownerId: target.ownerId, status: 'do_not_contact' },
      { db }
    );
    expect(res.cancelled).toBeGreaterThan(0);
    const after = await listTodaysTouches(agencyAdmin, '2027-01-30', { db });
    expect(after.some((t) => t.ownerId === target.ownerId)).toBe(false);
  });
});
