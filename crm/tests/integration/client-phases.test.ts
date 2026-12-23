import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  getClientPhase,
  listSystemPhases,
  setClientPhase,
  setSystemPaused,
  setSystemPhase
} from '@/server/admin';
import { createDb, type Db } from '@/server/db/client';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

let t: TestDatabase;
let db: Db;
const admin = { userId: IDS.admin, role: 'admin' as const };
const va = { userId: IDS.va, role: 'va' as const };
const K = 'fixture_system';

beforeAll(async () => {
  t = await createTestDatabase({ jobs: false });
  await seedTwoTenants(t.admin);
  db = createDb(t.app);
  await t.admin`delete from client_phase_map`;
  await t.admin`insert into client_build_systems (tenant_id, system_key, name, stage, phase)
    values (${IDS.tenantA}, 'p2', 'P2', 'planned', 2), (${IDS.tenantA}, 'p3', 'P3', 'planned', 3)
    on conflict do nothing`;
});
afterAll(async () => {
  await t?.drop();
});

describe('S1-18 phase mapping', () => {
  it('SPEC-PH-01-A1 a client defaults to Phase 1, an admin sets 2 and 3, bad values are refused', async () => {
    expect(await getClientPhase(admin, IDS.tenantA, { db })).toBe(1);
    await setClientPhase(admin, IDS.tenantA, 2, { db });
    expect(await getClientPhase(va, IDS.tenantA, { db })).toBe(2);
    await setClientPhase(admin, IDS.tenantA, 3, { db });
    expect(await getClientPhase(admin, IDS.tenantA, { db })).toBe(3);
    for (const bad of [0, 4, 1.5, '2'])
      await expect(setClientPhase(admin, IDS.tenantA, bad, { db })).rejects.toMatchObject({
        code: 'VALIDATION_FAILED'
      });
    expect(await getClientPhase(admin, IDS.tenantA, { db })).toBe(3);
  });

  it('SPEC-PH-01-A2 a system defaults to Phase 1, an admin changes it, an unknown system is NOT_FOUND', async () => {
    const find = async (k: string) =>
      (await listSystemPhases(admin, IDS.tenantA, { db })).find((s) => s.key === k);
    expect(await find(K)).toMatchObject({ phase: 1, paused: false });
    await setSystemPhase(admin, IDS.tenantA, K, 2, { db });
    expect((await find(K))!.phase).toBe(2);
    await setSystemPhase(admin, IDS.tenantA, K, 1, { db });
    await expect(setSystemPhase(admin, IDS.tenantA, 'nope', 2, { db })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    await expect(setSystemPhase(admin, IDS.tenantA, K, 9, { db })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
  });

  it('SPEC-PH-01-A3 an admin can pause and resume a Phase 1 system', async () => {
    await setSystemPaused(admin, IDS.tenantA, K, true, { db });
    expect(
      (await listSystemPhases(admin, IDS.tenantA, { db })).find((s) => s.key === K)!.paused
    ).toBe(true);
    await setSystemPaused(admin, IDS.tenantA, K, false, { db });
    expect(
      (await listSystemPhases(admin, IDS.tenantA, { db })).find((s) => s.key === K)!.paused
    ).toBe(false);
  });

  it('SPEC-PH-01-A4 a VA is refused pausing or resuming a Phase 1 system', async () => {
    await expect(setSystemPaused(va, IDS.tenantA, K, true, { db })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await setSystemPaused(admin, IDS.tenantA, K, true, { db });
    await expect(setSystemPaused(va, IDS.tenantA, K, false, { db })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    expect(
      (await listSystemPhases(admin, IDS.tenantA, { db })).find((s) => s.key === K)!.paused
    ).toBe(true);
    await setSystemPaused(admin, IDS.tenantA, K, false, { db });
  });

  it('SPEC-PH-01-A5 a VA can pause and resume Phase 2 and Phase 3 systems', async () => {
    for (const k of ['p2', 'p3']) {
      await setSystemPaused(va, IDS.tenantA, k, true, { db });
      expect(
        (await listSystemPhases(va, IDS.tenantA, { db })).find((s) => s.key === k)!.paused
      ).toBe(true);
      await setSystemPaused(va, IDS.tenantA, k, false, { db });
      expect(
        (await listSystemPhases(va, IDS.tenantA, { db })).find((s) => s.key === k)!.paused
      ).toBe(false);
    }
  });

  it('SPEC-PH-01-A6 phase changes are admin only and the app role cannot write the tables', async () => {
    await expect(setClientPhase(va, IDS.tenantA, 2, { db })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(setSystemPhase(va, IDS.tenantA, 'p2', 1, { db })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      t.app`insert into client_phase_map (tenant_id, phase) values (${IDS.tenantB}, 2)`
    ).rejects.toThrow();
    await expect(t.app`update client_build_systems set phase = 3`).rejects.toThrow();
    await expect(t.app`select admin_client_phase_set(${IDS.tenantA}, 2)`).rejects.toThrow();
  });

  it('SPEC-PH-01-A7 one client never sees another client rows', async () => {
    await setClientPhase(admin, IDS.tenantA, 2, { db });
    const seen = await t.app.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${IDS.tenantB}, true), set_config('app.role', 'owner', true)`;
      return tx`select tenant_id from client_phase_map`;
    });
    expect(seen.every((r) => r.tenant_id === IDS.tenantB)).toBe(true);
    const own = await t.app.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${IDS.tenantA}, true), set_config('app.role', 'owner', true)`;
      return tx`select phase from client_build_systems where system_key = 'p2'`;
    });
    expect(own).toHaveLength(1);
  });

  it('SPEC-PH-01-A8 phase and pause changes are audited with before and after', async () => {
    const rows = await t.admin`select action, before, after from audit_log
      where tenant_id = ${IDS.tenantA} and action in ('client_phase.set','system_phase.set','system.pause','system.resume')`;
    const actions = new Set(rows.map((r) => r.action));
    for (const a of ['client_phase.set', 'system_phase.set', 'system.pause', 'system.resume'])
      expect(actions.has(a), a).toBe(true);
    const cp = rows.find((r) => r.action === 'client_phase.set' && r.before.phase === 1);
    expect(cp!.after.phase).toBe(2);
  });
});
