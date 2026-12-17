import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setStorage } from '@/server/adapters/storage';
import { FakeStorage } from '@/server/adapters/storage/fake';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import {
  createFormFromTemplate,
  getFormEditor,
  issueRenderToken,
  listForms,
  listSubmissionsForForm,
  publishForm,
  replaySubmission,
  saveFormDraft,
  submitForm
} from '@/server/forms';
import { publishProblemText } from '@/lib/forms/messages';
import { ModuleDisabledError } from '@/server/modules';
import { stopJobs } from '@/server/jobs';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-5-01 section 10 and SPEC-5-03 section 10: what the portal's Forms and Submissions screens read
// and write, as the signed-in member.

const NOW = new Date('2026-12-16T18:00:00Z');
let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
const ownerA = { tenantId: IDS.tenantA, userId: IDS.ownerA, role: 'owner' as const };
const staffA = { tenantId: IDS.tenantA, userId: IDS.staffA, role: 'staff' as const };
const ownerB = { tenantId: IDS.tenantB, userId: IDS.ownerB, role: 'owner' as const };
let formId: string;

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  await seedTwoTenants(db.admin);
  appDb = createDb(db.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: db.urls.app,
    DATABASE_URL_WORKER: db.urls.worker,
    DATABASE_URL_AUTH: db.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    FORMS_PUBLIC_ENABLED: 'true',
    FORM_UPLOADS_ENABLED: 'true',
    FORM_SCANNER: 'off'
  });
  resetEnvCacheForTests();
  setStorage(new FakeStorage(() => NOW));
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantA}, 'forms', true) on conflict (tenant_id, module_key) do update set enabled = true`;
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantB}, 'forms', false) on conflict (tenant_id, module_key) do update set enabled = false`;
});
afterAll(async () => {
  setStorage(undefined);
  await stopJobs();
  await db?.drop();
});

describe('Forms screens (SPEC-5-01 section 10)', () => {
  it('a new form starts from the remodeler lead template with a free slug, owner or admin only', async () => {
    const a = await createFormFromTemplate(ownerA, { name: 'Kitchen quote' }, { db: appDb });
    const b = await createFormFromTemplate(ownerA, { name: 'Kitchen quote' }, { db: appDb });
    const slugs =
      await db.admin`select slug from forms where id in (${a.formId}, ${b.formId}) order by created_at`;
    expect(slugs.map((r) => r.slug)).toEqual(['kitchen-quote', 'kitchen-quote-2']);
    formId = a.formId;
    const ed = await getFormEditor(ownerA, formId, { db: appDb });
    expect(ed.definition.fields.map((f) => f.mapsTo)).toContain('phone');
    expect(ed.isDraft).toBe(true);
    expect(ed.publishedVersion).toBeNull();
    expect(ed.problems).toEqual([]);
    await expect(
      createFormFromTemplate(staffA, { name: 'Nope' }, { db: appDb })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('the list shows status, live version and unpublished changes; another business sees none of it', async () => {
    await publishForm(ownerA, { formId, expectedVersion: 1 }, { db: appDb });
    const ed = await getFormEditor(ownerA, formId, { db: appDb });
    await saveFormDraft(
      ownerA,
      { formId, definition: { ...ed.definition, fields: ed.definition.fields.slice(0, 3) } },
      { db: appDb }
    );
    const list = await listForms(ownerA, { db: appDb, now: NOW });
    expect(list.tenantSlug).toBeTruthy();
    const row = list.rows.find((r) => r.id === formId)!;
    expect(row).toMatchObject({ status: 'published', publishedVersion: 1, draftVersion: 2 });
    // Staff can read the list; the module being off for B reads as module off.
    expect((await listForms(staffA, { db: appDb })).rows.length).toBeGreaterThan(0);
    await expect(listForms(ownerB, { db: appDb })).rejects.toBeInstanceOf(ModuleDisabledError);
    // B cannot open A's form even with the module on.
    await db.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantB} and module_key = 'forms'`;
    await expect(getFormEditor(ownerB, formId, { db: appDb })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    expect((await listForms(ownerB, { db: appDb })).rows.find((r) => r.id === formId)).toBe(
      undefined
    );
  });

  it('publish problems read as plain words', () => {
    expect(publishProblemText('map_phone_or_email')).toMatch(/Phone or Email/);
    expect(publishProblemText('missing_wording:sms_marketing')).toBe(
      'The consent wording "sms_marketing" does not exist yet.'
    );
    expect(publishProblemText('forbidden_label:card')).toMatch(/"card"/);
  });
});

describe('Submissions screen (SPEC-5-03 section 10)', () => {
  it('lists submissions newest first with their files, and only owner or admin replay', async () => {
    const ed = await getFormEditor(ownerA, formId, { db: appDb });
    await saveFormDraft(
      ownerA,
      {
        formId,
        definition: {
          ...ed.definition,
          fields: [...ed.definition.fields, { key: 'photos', type: 'file', label: 'Photos' }]
        }
      },
      { db: appDb }
    );
    const v = (await getFormEditor(ownerA, formId, { db: appDb })).version;
    await publishForm(ownerA, { formId, expectedVersion: v }, { db: appDb });
    const png = new Uint8Array(64);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const [i, name] of ['Ana', 'Ben'].entries()) {
      await submitForm(
        {
          formId,
          values: { name, phone: `(555) 040-100${i}` },
          consent: {},
          renderToken: issueRenderToken(formId, new Date(NOW.getTime() - 60_000)),
          ip: `198.51.100.${200 + i}`,
          userAgent: 'vitest',
          files: i === 1 ? [{ fieldKey: 'photos', name: 'room.png', bytes: png }] : []
        },
        { db: appDb, now: new Date(NOW.getTime() + i * 1000) }
      );
    }
    const page = await listSubmissionsForForm(staffA, formId, {}, { db: appDb });
    expect(page.rows.map((r) => r.name)).toEqual(['Ben', 'Ana']);
    expect(page.rows[0]!.files).toEqual([
      expect.objectContaining({ name: 'room.png', scanStatus: 'skipped', purged: false })
    ]);
    expect(page.rows[1]!.files).toEqual([]);
    expect(page.hasMore).toBe(false);
    expect(
      (await listSubmissionsForForm(staffA, formId, { status: 'failed' }, { db: appDb })).rows
    ).toEqual([]);

    const id = page.rows[0]!.id;
    await db.admin`update form_submissions set status = 'failed', error_code = 'PROCESSING_FAILED' where id = ${id}`;
    await expect(replaySubmission(staffA, id, { db: appDb })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    // The lead event was never stored in this test, so the owner's replay finds nothing to queue.
    await db.admin`update form_submissions set webhook_event_id = null where id = ${id}`;
    await expect(replaySubmission(ownerA, id, { db: appDb })).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    await expect(listSubmissionsForForm(ownerB, formId, {}, { db: appDb })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
  });
});
