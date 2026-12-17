import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as publicSubmit } from '@/app/api/public/forms/[formId]/submit/route';
import { GET as hostedForm } from '@/app/(public)/f/[tenantSlug]/[formSlug]/route';
import type { Actor } from '@/server/auth/permissions';
import { EICAR_TEST, type ScanAdapter } from '@/server/adapters/scanner';
import {
  mintSignedUrl,
  setStorage,
  SIGNED_URL_TTL_S,
  tenantKey,
  type StorageAdapter
} from '@/server/adapters/storage';
import { FakeStorage } from '@/server/adapters/storage/fake';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { AppError } from '@/server/errors';
import {
  formFileKey,
  formFileUrlIn,
  getFormFileUrl,
  issueRenderToken,
  publishForm,
  purgeFormFiles,
  saveFormDraft,
  scanFormFile,
  submitForm,
  UploadsPausedError,
  type UploadedFile
} from '@/server/forms';
import { stopJobs } from '@/server/jobs';
import { registerLeadProcessor } from '@/server/leads';
import { withTenant } from '@/server/tenancy';
import { clearWebhookProcessors, processWebhookEvent } from '@/server/webhooks';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-5-06 file uploads: limits, type by content, keys, retries, scan, links, purge, kill switch, cap.

const NOW = new Date('2026-12-16T18:00:00Z');
const MB = 1024 * 1024;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let workerDb: ReturnType<typeof createDb>;
let storage: FakeStorage;
let clock = NOW;
let formId: string;
let formBId: string;
let ipN = 0;
let phoneN = 0;
const ownerA = { tenantId: IDS.tenantA, userId: IDS.ownerA, role: 'owner' as const };
const ownerB = { tenantId: IDS.tenantB, userId: IDS.ownerB, role: 'owner' as const };
const actorA: Actor = {
  userId: IDS.ownerA,
  kyneticRole: null,
  membership: { tenantId: IDS.tenantA, role: 'owner', canExport: true, canBulkDelete: true },
  viewAs: null
};

const definition = {
  fields: [
    { key: 'name', type: 'text', label: 'Your name', required: true, mapsTo: 'firstName' },
    { key: 'phone', type: 'phone', label: 'Phone', required: true, mapsTo: 'phone' },
    { key: 'photos', type: 'file', label: 'Photos of the room' },
    { key: 'plan', type: 'file', label: 'Your plan', allowPdf: true, maxFiles: 1 }
  ],
  logic: [],
  consent: { blocks: [] },
  antispam: { minFillSeconds: 3, challenge: 'off' }
};

const png = (size = 2048, tail = '') => {
  const b = new Uint8Array(size);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  b.set(randomBytes(Math.max(0, size - 8 - tail.length)), 8);
  if (tail) b.set(Buffer.from(tail, 'latin1'), size - tail.length);
  return b;
};
const jpeg = (size = 2048) => {
  const b = new Uint8Array(size);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};
const pdf = () => new Uint8Array(Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n'));
const html = () => new Uint8Array(Buffer.from('<html><script>alert(1)</script></html>'));

const nextPhone = () => `(555) 030-${String(1000 + phoneN++).slice(-4)}`;
const nextIp = () => `198.51.100.${(ipN++ % 200) + 1}`;

function setEnv(values: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCacheForTests();
}

function submit(
  files: UploadedFile[],
  over: Partial<Parameters<typeof submitForm>[0]> = {},
  form = formId
) {
  return submitForm(
    {
      formId: form,
      values: { name: 'Pat', phone: nextPhone() },
      consent: {},
      renderToken: issueRenderToken(form, new Date(NOW.getTime() - 60_000)),
      ip: nextIp(),
      userAgent: 'vitest-agent',
      files,
      ...over
    },
    { db: appDb, now: NOW }
  );
}

async function refused(p: Promise<unknown>): Promise<Record<string, string[]>> {
  const e = await p.then(
    () => null,
    (err: unknown) => err
  );
  expect(e).toBeInstanceOf(AppError);
  expect((e as AppError).code).toBe('VALIDATION_FAILED');
  return ((e as AppError).fieldErrors ?? {}) as Record<string, string[]>;
}

const fileRows = () =>
  db.admin`select * from form_files where tenant_id = ${IDS.tenantA} order by created_at, id`;
const objectsA = async () => (await storage.list(`${IDS.tenantA}/forms/`)).map((o) => o.key);

async function processAll() {
  const rows =
    await db.admin`select id from webhook_events where processed_at is null and source = 'lead_webhook' order by received_at`;
  for (const r of rows) await processWebhookEvent(r.id, { db: workerDb }).catch(() => undefined);
}

/** Every file stored so far for the submission with this phone. */
async function filesForPhone(phone: string) {
  return db.admin`select f.* from form_files f join form_submissions s on s.id = f.submission_id
    where s.values->>'phone' = ${`+1${phone.replace(/\D/g, '')}`} order by f.created_at, f.id`;
}

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  await seedTwoTenants(db.admin);
  appDb = createDb(db.app);
  workerDb = createDb(db.worker);
  setEnv({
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
  await db.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantA}, 'forms', true), (${IDS.tenantB}, 'forms', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  clearWebhookProcessors();
  registerLeadProcessor();
  const a = await saveFormDraft(
    ownerA,
    { slug: 'room-photos', name: 'Room photos', definition },
    { db: appDb }
  );
  formId = a.formId;
  await publishForm(ownerA, { formId, expectedVersion: 1 }, { db: appDb });
  const b = await saveFormDraft(
    ownerB,
    { slug: 'room-photos-b', name: 'Room photos B', definition },
    { db: appDb }
  );
  formBId = b.formId;
  await publishForm(ownerB, { formId: formBId, expectedVersion: 1 }, { db: appDb });
});
beforeEach(() => {
  clock = NOW;
  storage = new FakeStorage(() => clock);
  setStorage(storage);
});
afterEach(() => {
  setEnv({
    FORM_UPLOADS_ENABLED: 'true',
    FORM_SCANNER: 'off',
    FORM_TENANT_STORAGE_CAP_BYTES: undefined
  });
});
afterAll(async () => {
  setStorage(undefined);
  await stopJobs();
  await db?.drop();
});

describe('SPEC-5-06 form file uploads', () => {
  it('SPEC-5-06-A1 a file over 10 MB or of a blocked type is refused and nothing is stored', async () => {
    const before = (await fileRows()).length;
    expect(
      await refused(submit([{ fieldKey: 'photos', name: 'big.png', bytes: png(10 * MB + 1) }]))
    ).toEqual({ photos: ['file_too_large'] });
    expect(
      await refused(submit([{ fieldKey: 'photos', name: 'page.html', bytes: html() }]))
    ).toEqual({ photos: ['file_type_blocked'] });
    // PDFs stay off on a field that does not allow them (OQ-5-11).
    expect(await refused(submit([{ fieldKey: 'photos', name: 'scan.pdf', bytes: pdf() }]))).toEqual(
      { photos: ['file_type_blocked'] }
    );
    expect((await fileRows()).length).toBe(before);
    expect(await objectsA()).toEqual([]);
  });

  it('SPEC-5-06-A2 the type comes from the bytes: a PNG named .pdf and HTML named .jpg are refused', async () => {
    expect(await refused(submit([{ fieldKey: 'plan', name: 'plan.pdf', bytes: png() }]))).toEqual({
      plan: ['file_type_blocked']
    });
    expect(
      await refused(submit([{ fieldKey: 'photos', name: 'kitchen.jpg', bytes: html() }]))
    ).toEqual({ photos: ['file_type_blocked'] });
    expect(await objectsA()).toEqual([]);
    // The same PDF bytes are accepted on the field that allows PDFs.
    const phone = nextPhone();
    await submit([{ fieldKey: 'plan', name: 'plan.pdf', bytes: pdf() }], {
      values: { name: 'Pia', phone }
    });
    const [row] = await filesForPhone(phone);
    expect(row!.detected_type).toBe('application/pdf');
  });

  it('SPEC-5-06-A3 the key is <tenant>/forms/<form>/<uuid>.<ext> and never holds the visitor name', async () => {
    const phone = nextPhone();
    await submit([{ fieldKey: 'photos', name: '../../x.png', bytes: png() }], {
      values: { name: 'Kai', phone }
    });
    const [row] = await filesForPhone(phone);
    expect(row!.storage_key).toMatch(new RegExp(`^${IDS.tenantA}/forms/${formId}/${UUID}\\.png$`));
    expect(row!.storage_key).toBe(`${IDS.tenantA}/forms/${formId}/${row!.id}.png`);
    expect(row!.storage_key).not.toContain('x.png');
    expect(row!.storage_key).not.toContain('..');
    expect(row!.original_name).toBe('x.png');
    expect(row!.scan_status).toBe('skipped');
    expect(await objectsA()).toEqual([row!.storage_key]);
    // The submission lists its files, and processing links them to the contact (section 2 step 3).
    const [sub] = await db.admin`select * from form_submissions where id = ${row!.submission_id}`;
    expect(sub!.file_ids).toEqual([row!.id]);
    await processAll();
    const [linked] = await db.admin`select contact_id from form_files where id = ${row!.id}`;
    const [processed] =
      await db.admin`select contact_id from form_submissions where id = ${row!.submission_id}`;
    expect(linked!.contact_id).toBe(processed!.contact_id);
    expect(linked!.contact_id).not.toBeNull();
  });

  it('SPEC-5-06-A4 the sixth file, or more than 25 MB in one submission, refuses the whole submission', async () => {
    const before = (await fileRows()).length;
    const six = Array.from({ length: 6 }, (_, i) => ({
      fieldKey: 'photos',
      name: `p${i}.png`,
      bytes: png()
    }));
    expect((await refused(submit(six)))._files).toEqual(['too_many_files']);
    const heavy = Array.from({ length: 3 }, (_, i) => ({
      fieldKey: 'photos',
      name: `h${i}.jpg`,
      bytes: jpeg(9 * MB)
    }));
    expect((await refused(submit(heavy)))._files).toEqual(['files_too_large']);
    // A field may lower the limit: the plan field takes one file.
    expect(
      await refused(
        submit([
          { fieldKey: 'plan', name: 'a.pdf', bytes: pdf() },
          { fieldKey: 'plan', name: 'b.pdf', bytes: pdf() }
        ])
      )
    ).toEqual({ plan: ['too_many_files'] });
    expect((await fileRows()).length).toBe(before);
    expect(await objectsA()).toEqual([]);
    expect(
      (
        await db.admin`select count(*)::int as n from form_submissions where cardinality(file_ids) > 1`
      )[0]!.n
    ).toBe(0);
  });

  it('SPEC-5-06-A5 an interrupted upload or a failed save leaves no row and no object', async () => {
    const before = (await fileRows()).length;
    const form = new FormData();
    form.set(
      'payload',
      JSON.stringify({
        values: { name: 'Ivy', phone: nextPhone() },
        _t: issueRenderToken(formId, new Date(Date.now() - 60_000))
      })
    );
    form.set('photos', new File([png(64 * 1024)], 'room.png', { type: 'image/png' }));
    const whole = new Response(form);
    const type = whole.headers.get('content-type')!;
    const bytes = new Uint8Array(await whole.arrayBuffer());
    const cut = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(0, bytes.length / 2));
        controller.error(new Error('connection reset'));
      }
    });
    const res = await publicSubmit(
      new Request(`http://localhost:3000/api/public/forms/${formId}/submit`, {
        method: 'POST',
        headers: { 'content-type': type, 'x-forwarded-for': nextIp() },
        body: cut,
        duplex: 'half'
      } as RequestInit),
      { params: Promise.resolve({ formId }) }
    );
    expect(res.status).toBe(400);
    expect((await fileRows()).length).toBe(before);
    expect(await objectsA()).toEqual([]);

    // Storage fails on the second file: the first object is removed and the submission rolls back.
    let puts = 0;
    const flaky: StorageAdapter = {
      put: async (key, body, opts) => {
        if (++puts === 2) throw new Error('storage unavailable');
        await storage.put(key, body, opts);
      },
      get: (key) => storage.get(key),
      remove: (key) => storage.remove(key),
      signedGetUrl: (key) => storage.signedGetUrl(key)
    };
    setStorage(flaky);
    const phone = nextPhone();
    await expect(
      submit(
        [
          { fieldKey: 'photos', name: 'a.png', bytes: png() },
          { fieldKey: 'photos', name: 'b.png', bytes: png() }
        ],
        { values: { name: 'Ola', phone } }
      )
    ).rejects.toThrow();
    setStorage(storage);
    expect((await fileRows()).length).toBe(before);
    expect(await objectsA()).toEqual([]);
    expect(
      await db.admin`select id from form_submissions where values->>'phone' = ${`+1${phone.replace(/\D/g, '')}`}`
    ).toHaveLength(0);
  });

  it('SPEC-5-06-A6 a retried submission with the same idempotency key stores each file once', async () => {
    const phone = nextPhone();
    const files = [
      { fieldKey: 'photos', name: 'a.png', bytes: png() },
      { fieldKey: 'photos', name: 'b.jpg', bytes: jpeg() }
    ];
    const first = await submit(files, {
      values: { name: 'Rae', phone },
      idempotencyKey: 'upload-retry-0001'
    });
    const second = await submit(files, {
      values: { name: 'Rae', phone },
      idempotencyKey: 'upload-retry-0001'
    });
    expect(first.status).toBe('accepted');
    expect(second.status).toBe('duplicate');
    expect(await filesForPhone(phone)).toHaveLength(2);
    expect(await objectsA()).toHaveLength(2);
  });

  it('SPEC-5-06-A7 an infected or unchecked file cannot be opened', async () => {
    setEnv({ FORM_SCANNER: 'clamav' });
    const phone = nextPhone();
    await submit(
      [
        { fieldKey: 'photos', name: 'bad.png', bytes: png(4096, EICAR_TEST) },
        { fieldKey: 'photos', name: 'good.png', bytes: png() }
      ],
      { values: { name: 'Eli', phone } }
    );
    // Both rows share one transaction time, so pick each by name rather than by row order.
    const rows = await filesForPhone(phone);
    const bad = rows.find((r) => r.original_name === 'bad.png');
    const good = rows.find((r) => r.original_name === 'good.png');
    expect(bad!.scan_status).toBe('pending');
    const jobs =
      await db.admin`select data->>'fileId' as id from pgboss.job where name = 'formfile.scan' and data->>'tenantId' = ${IDS.tenantA}`;
    expect(jobs.map((j) => j.id).sort()).toEqual([bad!.id, good!.id].sort());

    const open = (id: string) => getFormFileUrl(ownerA, actorA, id, { db: appDb });
    // Pending is refused too.
    await expect(open(bad!.id)).rejects.toMatchObject({ code: 'CONFLICT' });

    for (const f of [bad!, good!])
      await scanFormFile(
        { tenantId: IDS.tenantA, fileId: f.id },
        { retryCount: 0, retryLimit: 3 },
        { db: workerDb, storage }
      );
    const [b2] =
      await db.admin`select scan_status, scanned_at from form_files where id = ${bad!.id}`;
    expect(b2!.scan_status).toBe('infected');
    expect(b2!.scanned_at).not.toBeNull();
    const err = await open(bad!.id).catch((e: AppError) => e);
    expect(err).toMatchObject({ code: 'CONFLICT' });
    expect((err as AppError).fieldErrors).toEqual({ file: ['FILE_NOT_CLEAN'] });
    expect((await open(good!.id)).url).toContain(good!.storage_key);
    const [note] =
      await db.admin`select count(*)::int as n from notifications where tenant_id = ${IDS.tenantA} and title = 'A file sent through your form was blocked'`;
    expect(note!.n).toBe(1);
  });

  it('SPEC-5-06-A8 a scan that keeps failing is retried, then marked scan_failed with a notification', async () => {
    setEnv({ FORM_SCANNER: 'clamav' });
    const phone = nextPhone();
    await submit([{ fieldKey: 'photos', name: 'a.png', bytes: png() }], {
      values: { name: 'Fay', phone }
    });
    const [file] = await filesForPhone(phone);
    const down: ScanAdapter = {
      scan: async () => {
        throw new Error('scanner unavailable');
      }
    };
    const run = (retryCount: number) =>
      scanFormFile(
        { tenantId: IDS.tenantA, fileId: file!.id },
        { retryCount, retryLimit: 3 },
        { db: workerDb, storage, scanner: down }
      );
    for (const retryCount of [0, 1]) {
      await expect(run(retryCount)).rejects.toThrow('scanner unavailable');
      const [row] = await db.admin`select scan_status from form_files where id = ${file!.id}`;
      expect(row!.scan_status).toBe('pending');
    }
    await expect(run(2)).rejects.toThrow('scanner unavailable');
    const [row] = await db.admin`select scan_status from form_files where id = ${file!.id}`;
    expect(row!.scan_status).toBe('scan_failed');
    const [note] =
      await db.admin`select count(*)::int as n from notifications where tenant_id = ${IDS.tenantA} and title = 'A file could not be checked'`;
    expect(note!.n).toBe(1);
    await expect(getFormFileUrl(ownerA, actorA, file!.id, { db: appDb })).rejects.toMatchObject({
      code: 'CONFLICT'
    });
  });

  it('SPEC-5-06-A9 ISO-5-06-rows ISO-5-06-objects ISO-5-06-key-build tenants cannot read, link or build keys for each other', async () => {
    const phone = nextPhone();
    await submit([{ fieldKey: 'photos', name: 'a.png', bytes: png() }], {
      values: { name: 'Isa', phone }
    });
    const [file] = await filesForPhone(phone);
    // ISO-5-06-rows
    const seenByB = await withTenant(
      ownerB,
      (tx) => tx.execute(`select id from form_files where tenant_id = '${IDS.tenantA}'`),
      { db: appDb }
    );
    expect(Array.from(seenByB)).toHaveLength(0);
    // ISO-5-06-objects: B's link action for A's file mints nothing.
    let minted = 0;
    const counting: StorageAdapter = {
      ...storage,
      put: storage.put.bind(storage),
      get: storage.get.bind(storage),
      remove: storage.remove.bind(storage),
      signedGetUrl: async (key) => {
        minted++;
        return storage.signedGetUrl(key);
      }
    };
    await expect(
      withTenant(ownerB, (tx) => formFileUrlIn(tx, IDS.tenantB, file!.id, counting), {
        db: appDb
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(mintSignedUrl(counting, IDS.tenantB, file!.storage_key)).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    expect(minted).toBe(0);
    // ISO-5-06-key-build
    expect(() => tenantKey(IDS.tenantA, 'forms', '..', 'x.png')).toThrow();
    expect(() => formFileKey(IDS.tenantA, 'a/b', file!.id, 'image/png')).toThrow();
    expect(() => formFileKey(IDS.tenantA, '..', file!.id, 'image/png')).toThrow();
  });

  it('SPEC-5-06-A10 a download link lasts SIGNED_URL_TTL_S and each one is audited', async () => {
    const phone = nextPhone();
    await submit([{ fieldKey: 'photos', name: 'a.png', bytes: png() }], {
      values: { name: 'Lou', phone }
    });
    const [file] = await filesForPhone(phone);
    const link = await getFormFileUrl(ownerA, actorA, file!.id, { db: appDb });
    expect(link.expiresInSeconds).toBe(SIGNED_URL_TTL_S);
    expect(storage.fetchSigned(link.url)).not.toBeNull();
    clock = new Date(NOW.getTime() + (SIGNED_URL_TTL_S - 1) * 1000);
    expect(storage.fetchSigned(link.url)).not.toBeNull();
    clock = new Date(NOW.getTime() + SIGNED_URL_TTL_S * 1000);
    expect(storage.fetchSigned(link.url)).toBeNull();
    const audits =
      await db.admin`select actor_user_id, entity_id from audit_log where action = 'form_file.url' and entity_id = ${file!.id}`;
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actor_user_id).toBe(IDS.ownerA);
  });

  it('SPEC-5-06-A11 the purge removes old files and orphans, keeps tombstones, and is safe to run twice', async () => {
    const phone = nextPhone();
    await submit([{ fieldKey: 'photos', name: 'old.png', bytes: png() }], {
      values: { name: 'Bea', phone }
    });
    const [old] = await filesForPhone(phone);
    // An orphan: a stored object whose row never got a submission (a crash between the two).
    const orphanId = crypto.randomUUID();
    const orphanKey = formFileKey(IDS.tenantA, formId, orphanId, 'image/png');
    await storage.put(orphanKey, png());
    await db.admin`insert into form_files (id, tenant_id, form_id, field_key, storage_key, original_name,
        detected_type, size_bytes, sha256, scan_status, created_at, purge_after)
      values (${orphanId}, ${IDS.tenantA}, ${formId}, 'photos', ${orphanKey}, 'lost.png', 'image/png', 2048,
        ${'0'.repeat(64)}, 'skipped', ${new Date(NOW.getTime() - 2 * 3600_000).toISOString()},
        ${new Date(NOW.getTime() + 90 * 86_400_000).toISOString()})`;
    // A fresh orphan (under an hour) and a fresh file stay.
    const fresh = await submit([{ fieldKey: 'photos', name: 'new.png', bytes: png() }]);
    expect(fresh.status).toBe('accepted');

    const later = new Date(new Date(old!.purge_after).getTime() + 1000);
    await db.admin`update form_files set purge_after = ${new Date(NOW.getTime() + 200 * 86_400_000).toISOString()}
      where tenant_id = ${IDS.tenantA} and id <> ${old!.id} and id <> ${orphanId} and purged_at is null`;
    const run = () =>
      withTenant(
        { tenantId: IDS.tenantA, role: 'system' },
        (tx) => purgeFormFiles(tx, IDS.tenantA, later, () => storage),
        { db: workerDb }
      );
    const first = await run();
    expect(first).toBe(2);
    expect(await storage.get(old!.storage_key)).toBeNull();
    expect(await storage.get(orphanKey)).toBeNull();
    const tombs =
      await db.admin`select storage_key, original_name, purged_at, sha256 from form_files where id in (${old!.id}, ${orphanId})`;
    for (const t of tombs) {
      expect(t.storage_key).toBeNull();
      expect(t.original_name).toBeNull();
      expect(t.purged_at).not.toBeNull();
    }
    expect(await run()).toBe(0);
    const left = await db.admin`select count(*)::int as n from form_files
      where tenant_id = ${IDS.tenantA} and purged_at is null`;
    expect(left[0]!.n).toBeGreaterThan(0);
  });

  it('SPEC-5-06-A12 with uploads off, file parts are refused and a form without files still works', async () => {
    setEnv({ FORM_UPLOADS_ENABLED: 'false' });
    await expect(
      submit([{ fieldKey: 'photos', name: 'a.png', bytes: png() }])
    ).rejects.toBeInstanceOf(UploadsPausedError);
    const form = new FormData();
    form.set(
      'payload',
      JSON.stringify({
        values: { name: 'Ned', phone: nextPhone() },
        _t: issueRenderToken(formId, new Date(Date.now() - 60_000))
      })
    );
    form.set('photos', new File([png()], 'a.png', { type: 'image/png' }));
    const res = await publicSubmit(
      new Request(`http://localhost:3000/api/public/forms/${formId}/submit`, {
        method: 'POST',
        headers: { 'x-forwarded-for': nextIp() },
        body: form
      }),
      { params: Promise.resolve({ formId }) }
    );
    expect(res.status).toBe(503);
    expect(await objectsA()).toEqual([]);
    expect((await submit([])).status).toBe('accepted');
    // The hosted page leaves the file fields out while uploads are off, and offers them when on.
    const page = async () =>
      (
        await hostedForm(new Request('http://localhost:3000/f/tenant-a/room-photos'), {
          params: Promise.resolve({ tenantSlug: 'tenant-a', formSlug: 'room-photos' })
        })
      ).text();
    expect(await page()).not.toContain('type="file"');
    setEnv({ FORM_UPLOADS_ENABLED: 'true' });
    const on = await page();
    expect(on).toContain('type="file"');
    expect(on).toContain('enctype="multipart/form-data"');
    expect(on).toContain('Do not upload medical or payment documents.');
  });

  it('SPEC-5-06-A13 at the storage cap uploads are refused and the owner is told', async () => {
    const [used] =
      await db.admin`select coalesce(sum(size_bytes), 0)::bigint as n from form_files where tenant_id = ${IDS.tenantA} and purged_at is null`;
    setEnv({ FORM_TENANT_STORAGE_CAP_BYTES: String(Number(used!.n) + 1000) });
    const before = (await fileRows()).length;
    expect(
      (await refused(submit([{ fieldKey: 'photos', name: 'a.png', bytes: png() }])))._files
    ).toEqual(['storage_full']);
    expect((await fileRows()).length).toBe(before);
    const [note] =
      await db.admin`select count(*)::int as n from notifications where tenant_id = ${IDS.tenantA} and title = 'Form uploads are paused: storage is full'`;
    expect(note!.n).toBe(1);
    // A second refusal the same day does not notify again; tenant B is not affected.
    await refused(submit([{ fieldKey: 'photos', name: 'b.png', bytes: png() }]));
    const [again] =
      await db.admin`select count(*)::int as n from notifications where tenant_id = ${IDS.tenantA} and title = 'Form uploads are paused: storage is full'`;
    expect(again!.n).toBe(1);
    expect(
      (await submit([{ fieldKey: 'photos', name: 'c.png', bytes: png(500) }], {}, formBId)).status
    ).toBe('accepted');
  });
});
