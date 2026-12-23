import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  getAgencyOnboardingSpeed,
  getClientOnboardingSpeed,
  saveBuildSystem,
  setClientSignedOn
} from '@/server/admin';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createDb } from '@/server/db/client';
import type { Db } from '@/server/db/client';

let t: TestDatabase;
let db: Db;
const admin = { userId: IDS.admin, role: 'admin' as const };
const sys = (key: string, stage: 'planned' | 'building' | 'testing' | 'live') => ({
  key,
  name: key,
  stage
});

beforeAll(async () => {
  t = await createTestDatabase({ jobs: false });
  await seedTwoTenants(t.admin);
  db = createDb(t.app);
  await t.admin`delete from client_build_systems`;
  await t.admin`update tenants set go_live_at = null`;
});
afterAll(async () => {
  await t?.drop();
});

describe('S1-19 onboarding speed (database)', () => {
  it('S1-19-A10 a system gets live_on when it reaches live and loses it when it leaves live', async () => {
    await saveBuildSystem(admin, IDS.tenantA, sys('speed', 'building'), { db });
    let [r] = await t.admin`select live_on from client_build_systems where system_key = 'speed'`;
    expect(r.live_on).toBeNull();
    await saveBuildSystem(admin, IDS.tenantA, sys('speed', 'live'), { db });
    [r] = await t.admin`select live_on from client_build_systems where system_key = 'speed'`;
    expect(r.live_on).not.toBeNull();
    await saveBuildSystem(admin, IDS.tenantA, sys('speed', 'testing'), { db });
    [r] = await t.admin`select live_on from client_build_systems where system_key = 'speed'`;
    expect(r.live_on).toBeNull();
  });

  it('S1-19-A11 null go-live and null signing date give null days, per client and per system', async () => {
    const { clients, averageDays } = await getAgencyOnboardingSpeed(admin, {
      db
    });
    expect(clients.find((c) => c.tenantId === IDS.tenantA)?.days).toBeNull();
    expect(averageDays).toBeNull();
    const one = await getClientOnboardingSpeed(admin, IDS.tenantA, { db });
    expect(one.systems.every((s) => s.days === null)).toBe(true);
  });

  it('S1-19-A12 admin sets the signing date; days and the agency average follow go-live', async () => {
    await setClientSignedOn(admin, IDS.tenantA, { signedOn: '2027-01-01' }, { db });
    await t.admin`update tenants set go_live_at = '2027-01-15T20:00:00Z' where id = ${IDS.tenantA}`;
    await saveBuildSystem(admin, IDS.tenantA, sys('speed', 'live'), { db });
    await t.admin`update client_build_systems set live_on = '2027-01-08' where system_key = 'speed'`;
    const one = await getClientOnboardingSpeed(admin, IDS.tenantA, { db });
    expect(one.client?.days).toBe(14);
    expect(one.systems.find((s) => s.key === 'speed')?.days).toBe(7);
    const all = await getAgencyOnboardingSpeed(admin, { db });
    expect(all.averageDays).toBe(14);
    expect(all.measured).toBe(1);
  });

  it('S1-19-A13 the signing date is admin only and is audited', async () => {
    await expect(
      setClientSignedOn(
        { userId: IDS.admin, role: 'va' },
        IDS.tenantA,
        { signedOn: '2027-01-02' },
        { db }
      )
    ).rejects.toThrow();
    await expect(
      setClientSignedOn(admin, IDS.tenantA, { signedOn: 'not-a-date' }, { db })
    ).rejects.toThrow();
    const rows =
      await t.admin`select 1 from audit_log where action = 'onboarding_speed.signed_on' and tenant_id = ${IDS.tenantA}`;
    expect(rows.length).toBeGreaterThan(0);
  });

  it('S1-19-A14 the app role cannot call the functions without a staff session', async () => {
    await expect(t.app`select * from admin_onboarding_speed_clients()`).rejects.toThrow();
  });
});
