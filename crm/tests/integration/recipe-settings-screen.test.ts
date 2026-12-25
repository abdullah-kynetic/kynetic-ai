import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '@/server/auth/permissions';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import {
  getRecipeSettingsScreen,
  readRecipeForm,
  saveRecipeSettingsFromPortal
} from '@/server/automations/recipe-settings-screen';
import type { TenantContextInput } from '@/server/tenancy';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// T4-A2: SPEC-4-S1-03 section 10, the owner's recipe settings screen.
let tdb: TestDatabase;
let db: Db;
const member = (userId: string, tenantId: string, role: 'owner' | 'staff'): Actor => ({
  userId,
  kyneticRole: null,
  membership: { tenantId, role, canExport: false, canBulkDelete: false },
  viewAs: null
});
const ownerA = member(IDS.ownerA, IDS.tenantA, 'owner');
const staffA = member(IDS.staffA, IDS.tenantA, 'staff');
const ownerB = member(IDS.ownerB, IDS.tenantB, 'owner');
const screen = (c: TenantContextInput = ctx.ownerA(), a: Actor = ownerA) =>
  getRecipeSettingsScreen(c, a, { db, providerMode: 'stub' });
const recipe = async (key: string, c: TenantContextInput = ctx.ownerA(), a: Actor = ownerA) =>
  (await screen(c, a)).recipes.find((r) => r.key === key)!;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    PROVIDER_MODE: 'stub',
    OUTBOUND_ENABLED: 'false'
  });
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled)
    values (${IDS.tenantA}, 'quote_followup', true) on conflict (tenant_id, module_key) do update set enabled = true`;
  db = createDb(tdb.app);
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

describe('SPEC-4-S1-03 section 10 recipe settings screen (T4-A2)', () => {
  it('SPEC-4-S1-03-A2 screen: a never-saved recipe shows its defaults and a form for every field; test sends stay off in stub mode', async () => {
    const s = await screen();
    expect(s.canEdit).toBe(true);
    expect(s.testSendBlockedReason).toMatch(/test mode/);
    const q = s.recipes.find((r) => r.key === 'quote_followup')!;
    expect(q).toMatchObject({
      configured: false,
      settingsVersion: 1,
      invalidConfig: false,
      moduleOff: false,
      lastChange: null,
      settings: { followUpDays: 2, delayMinutes: 5, maxAttempts: 4 }
    });
    expect(q.fields.map((f) => f.name)).toEqual(expect.arrayContaining(['followUpDays']));
  });

  it('SPEC-4-S1-03-A4 screen: an owner save bumps the version, records who changed it, audits and emits once', async () => {
    const form = new FormData();
    form.set('followUpDays', '4');
    form.set('delayMinutes', '');
    form.set('messageTemplate', 'Hi {{firstName}}, any questions on the quote?');
    const settings = readRecipeForm('quote_followup', form);
    expect(settings).toEqual({
      followUpDays: 4,
      messageTemplate: 'Hi {{firstName}}, any questions on the quote?'
    });
    await saveRecipeSettingsFromPortal(
      ctx.ownerA(),
      ownerA,
      'quote_followup',
      {
        settings,
        ifMatchVersion: 1
      },
      { db }
    );
    const q = await recipe('quote_followup');
    expect(q).toMatchObject({ configured: true, settingsVersion: 2 });
    expect(q.settings.followUpDays).toBe(4);
    expect(q.lastChange?.by).toBeTruthy();
    expect(q.lastChange?.by).not.toMatch(/Kynetic/);
    const [row] = await tdb.admin`select config_changed_by, config_changed_via from automations
      where tenant_id = ${IDS.tenantA} and template_key = 'quote_followup'`;
    expect(row).toMatchObject({ config_changed_by: IDS.ownerA, config_changed_via: 'portal' });
    const [a] = await tdb.admin`select count(*)::int as n from audit_log
      where tenant_id = ${IDS.tenantA} and action = 'automation.settings_change'`;
    expect(a.n).toBe(1);
    const ev = await tdb.admin`select data from pgboss.job where name = 'event.dispatch'
      and data->>'name' = 'recipe.settings_changed' and data->>'tenantId' = ${IDS.tenantA}`;
    expect(ev).toHaveLength(1);
    expect(ev[0]!.data.payload.origin).toBe('portal');
  });

  it('SPEC-4-S1-03-A4 screen: a stale version is a conflict and a bad value is refused; nothing changes', async () => {
    await expect(
      saveRecipeSettingsFromPortal(
        ctx.ownerA(),
        ownerA,
        'quote_followup',
        {
          settings: { followUpDays: 5 },
          ifMatchVersion: 1
        },
        { db }
      )
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      saveRecipeSettingsFromPortal(
        ctx.ownerA(),
        ownerA,
        'quote_followup',
        {
          settings: { messageTemplate: 'See https://x.test' },
          ifMatchVersion: 2
        },
        { db }
      )
    ).rejects.toBeTruthy();
    expect((await recipe('quote_followup')).settingsVersion).toBe(2);
  });

  it('SPEC-4-S1-03 section 10: staff see the screen read-only and cannot save; an unknown recipe is not found', async () => {
    const s = await screen(ctx.staffA(), staffA);
    expect(s.canEdit).toBe(false);
    await expect(
      saveRecipeSettingsFromPortal(
        ctx.staffA(),
        staffA,
        'quote_followup',
        {
          settings: { followUpDays: 6 },
          ifMatchVersion: 2
        },
        { db }
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      saveRecipeSettingsFromPortal(
        ctx.ownerA(),
        ownerA,
        'nope',
        {
          settings: {},
          ifMatchVersion: 1
        },
        { db }
      )
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('SPEC-4-S1-03-A3 screen: invalid stored settings show the banner state and the module-off state', async () => {
    await tdb.admin`update automations set config = '{"followUpDays": 999}'::jsonb
      where tenant_id = ${IDS.tenantA} and template_key = 'quote_followup'`;
    expect((await recipe('quote_followup')).invalidConfig).toBe(true);
    await tdb.admin`update tenant_modules set enabled = false
      where tenant_id = ${IDS.tenantA} and module_key = 'quote_followup'`;
    expect((await recipe('quote_followup')).moduleOff).toBe(true);
  });

  it('SPEC-4-S1-03-A5 screen: tenant B sees only its own settings', async () => {
    const q = await recipe('quote_followup', ctx.ownerB(), ownerB);
    expect(q).toMatchObject({ settingsVersion: 1, configured: false, lastChange: null });
    expect(q.settings.followUpDays).toBe(2);
  });
});
