import { randomBytes } from 'node:crypto';
import { vi } from 'vitest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as publicSubmit } from '@/app/api/public/forms/[formId]/submit/route';
import type { Actor } from '@/server/auth/permissions';
import { setStorage, tenantKey } from '@/server/adapters/storage';
import { FakeStorage } from '@/server/adapters/storage/fake';
import { createDb } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { AppError } from '@/server/errors';
import {
  formFileUrlIn,
  issueRenderToken,
  publishForm,
  saveFormDraft,
  submitForm,
  type UploadedFile
} from '@/server/forms';
import { stopJobs } from '@/server/jobs';
import { registerLeadProcessor } from '@/server/leads';
import { withTenant } from '@/server/tenancy';
import { clearWebhookProcessors } from '@/server/webhooks';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

// KOS-201. Offline tests: two synthetic tenants, public form submissions with files, malformed bodies.
// Any network call fails the test (fetch is replaced). Storage is the in-memory FakeStorage.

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
const ownerA = {
  tenantId: IDS.tenantA,
  userId: IDS.ownerA,
  role: 'owner' as const
};
const ownerB = {
  tenantId: IDS.tenantB,
  userId: IDS.ownerB,
  role: 'owner' as const
};
const actorA: Actor = {
  userId: IDS.ownerA,
  kyneticRole: null,
  membership: {
    tenantId: IDS.tenantA,
    role: 'owner',
    canExport: true,
    canBulkDelete: true
  },
  viewAs: null
};

const definition = {
  fields: [
    {
      key: 'name',
      type: 'text',
      label: 'Your name',
      required: true,
      mapsTo: 'firstName'
    },
    {
      key: 'phone',
      type: 'phone',
      label: 'Phone',
      required: true,
      mapsTo: 'phone'
    },
    { key: 'photos', type: 'file', label: 'Photos of the room' },
    {
      key: 'plan',
      type: 'file',
      label: 'Your plan',
      allowPdf: true,
      maxFiles: 1
    }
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

let fetchCalls: unknown[] = [];
beforeEach(() => {
  fetchCalls = [];
  vi.stubGlobal('fetch', (...a: unknown[]) => {
    fetchCalls.push(a);
    throw new Error('network call attempted in an offline test');
  });
});
afterEach(() => {
  expect(fetchCalls).toEqual([]);
  vi.unstubAllGlobals();
});

const objectsB = async () => (await storage.list(`${IDS.tenantB}/forms/`)).map((o) => o.key);
const submissionsFor = (tenant: string) =>
  db.admin`select * from form_submissions where tenant_id = ${tenant} order by created_at, id`;

function multipart(form: string, files: Array<[string, string, Uint8Array]>, payload?: unknown) {
  const fd = new FormData();
  fd.set(
    'payload',
    JSON.stringify(
      payload ?? {
        values: { name: 'Zed', phone: nextPhone() },
        _t: issueRenderToken(form, new Date(Date.now() - 60_000))
      }
    )
  );
  for (const [k, n, b] of files) fd.append(k, new File([b as Uint8Array<ArrayBuffer>], n));
  return fd;
}
function post(form: string, body: BodyInit, headers: Record<string, string> = {}) {
  return publicSubmit(
    new Request(`http://localhost:3000/api/public/forms/${form}/submit`, {
      method: 'POST',
      headers: { 'x-forwarded-for': nextIp(), ...headers },
      body,
      duplex: 'half'
    } as RequestInit),
    { params: Promise.resolve({ formId: form }) }
  );
}

describe('KOS-201 form submissions with files, two tenants', () => {
  it('stores a small allowed file for its own tenant only, and the other tenant sees nothing', async () => {
    const phone = nextPhone();
    const res = await submit([{ fieldKey: 'photos', name: 'room.png', bytes: png(4096) }], {
      values: { name: 'Ana', phone }
    });
    expect(res.status).toBe('accepted');
    const [row] = await filesForPhone(phone);
    expect(row!.tenant_id).toBe(IDS.tenantA);
    expect(row!.storage_key.startsWith(`${IDS.tenantA}/forms/${formId}/`)).toBe(true);
    expect(await objectsA()).toEqual([row!.storage_key]);
    expect(await objectsB()).toEqual([]);
    const seenByB = await withTenant(
      ownerB,
      (tx) => tx.execute(`select id from form_files where id = '${row!.id}'`),
      { db: appDb }
    );
    expect(Array.from(seenByB)).toHaveLength(0);
    const subsB = await withTenant(
      ownerB,
      (tx) => tx.execute(`select id from form_submissions where id = '${row!.submission_id}'`),
      { db: appDb }
    );
    expect(Array.from(subsB)).toHaveLength(0);
  });

  it('the same bytes posted to tenant B land under tenant B, never A', async () => {
    const phone = nextPhone();
    await submit(
      [{ fieldKey: 'photos', name: 'b.png', bytes: png(1024) }],
      {
        values: { name: 'Bo', phone }
      },
      formBId
    );
    const rows =
      await db.admin`select f.* from form_files f join form_submissions s on s.id = f.submission_id
      where s.values->>'phone' = ${`+1${phone.replace(/\D/g, '')}`}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tenant_id).toBe(IDS.tenantB);
    expect(rows[0]!.storage_key.startsWith(`${IDS.tenantB}/forms/${formBId}/`)).toBe(true);
    expect(await objectsA()).toEqual([]);
    expect((await objectsB()).length).toBe(1);
  });

  it('rejects an oversized file and a disallowed file without storing a row, an object or a submission', async () => {
    const subsBefore = (await submissionsFor(IDS.tenantA)).length;
    const filesBefore = (await fileRows()).length;
    const big = await refused(
      submit([{ fieldKey: 'photos', name: 'big.png', bytes: png(10 * MB + 1) }])
    );
    expect(big).toEqual({ photos: ['file_too_large'] });
    const bad = await refused(
      submit([
        {
          fieldKey: 'photos',
          name: 'x.exe',
          bytes: new Uint8Array(Buffer.from('MZ\x90\x00'))
        }
      ])
    );
    expect(bad).toEqual({ photos: ['file_type_blocked'] });
    expect((await submissionsFor(IDS.tenantA)).length).toBe(subsBefore);
    expect((await fileRows()).length).toBe(filesBefore);
    expect(await objectsA()).toEqual([]);
    expect(await objectsB()).toEqual([]);
  });

  it('a file of exactly 10 MB is stored; 10 MB + 1 byte is refused', async () => {
    const phone = nextPhone();
    await submit([{ fieldKey: 'photos', name: 'edge.png', bytes: png(10 * MB) }], {
      values: { name: 'Ed', phone }
    });
    const [row] = await filesForPhone(phone);
    expect(Number(row!.size_bytes)).toBe(10 * MB);
    await refused(submit([{ fieldKey: 'photos', name: 'edge.png', bytes: png(10 * MB + 1) }]));
    expect((await objectsA()).length).toBe(1);
  });

  it('a hidden or unknown file field is refused and nothing is stored', async () => {
    const e = await refused(submit([{ fieldKey: 'ghost', name: 'a.png', bytes: png() }]));
    expect(e.ghost).toEqual(['unknown_field']);
    expect(await objectsA()).toEqual([]);
  });

  it('a disallowed file posted to tenant B form is refused and neither tenant stores anything', async () => {
    await refused(submit([{ fieldKey: 'photos', name: 'a.html', bytes: html() }], {}, formBId));
    expect(await objectsA()).toEqual([]);
    expect(await objectsB()).toEqual([]);
  });
});

describe('KOS-201 malformed submissions through the public route', () => {
  const before = async () => ({
    subs: (await submissionsFor(IDS.tenantA)).length,
    files: (await fileRows()).length
  });

  it('unsupported content type is 415', async () => {
    const b = await before();
    const res = await post(formId, 'name=x', {
      'content-type': 'application/x-www-form-urlencoded'
    });
    expect(res.status).toBe(415);
    expect(await before()).toEqual(b);
  });
  it('multipart with no payload part is 400', async () => {
    const fd = new FormData();
    fd.append('photos', new File([png()], 'a.png'));
    const res = await post(formId, fd);
    expect(res.status).toBe(400);
    expect(await objectsA()).toEqual([]);
  });
  it('multipart with a broken body is 400 and stores nothing', async () => {
    const b = await before();
    const res = await post(formId, 'not multipart at all', {
      'content-type': 'multipart/form-data; boundary=zzz'
    });
    expect(res.status).toBe(400);
    expect(await before()).toEqual(b);
    expect(await objectsA()).toEqual([]);
  });
  it('a declared multipart length above the cap is 413 before anything is read', async () => {
    const res = await post(formId, 'x', {
      'content-type': 'multipart/form-data; boundary=zzz',
      'content-length': String(25 * MB + 256 * 1024 + 1)
    });
    expect(res.status).toBe(413);
  });
  it('a real multipart body over the cap is 413', async () => {
    const big = new Uint8Array(25 * MB + 256 * 1024 + 10);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const res = await post(formId, multipart(formId, [['photos', 'a.png', big]]));
    expect(res.status).toBe(413);
    expect(await objectsA()).toEqual([]);
  });
  it('payload that is not JSON, or has unknown keys, is refused and stores nothing', async () => {
    const b = await before();
    const bad1 = await post(formId, multipart(formId, [['photos', 'a.png', png()]], 'not json {'));
    expect(bad1.status).toBeGreaterThanOrEqual(400);
    expect(bad1.status).toBeLessThan(500);
    const bad2 = await post(
      formId,
      multipart(formId, [['photos', 'a.png', png()]], {
        values: {},
        evil: 'x'
      })
    );
    expect(bad2.status).toBeGreaterThanOrEqual(400);
    expect(bad2.status).toBeLessThan(500);
    expect(await before()).toEqual(b);
    expect(await objectsA()).toEqual([]);
  });
  it('missing required values with a good file is refused and the file is not stored', async () => {
    const e = await refused(
      submit([{ fieldKey: 'photos', name: 'a.png', bytes: png() }], {
        values: {}
      })
    );
    expect(e.name).toBeDefined();
    expect(await objectsA()).toEqual([]);
  });
  it('a stale or missing render token is refused', async () => {
    const e = await refused(
      submit([{ fieldKey: 'photos', name: 'a.png', bytes: png() }], {
        renderToken: 'garbage'
      })
    );
    expect(e._t).toEqual(['stale_token']);
    expect(await objectsA()).toEqual([]);
  });
  it('a honeypot hit looks like success and stores neither a submission nor a file', async () => {
    const b = await before();
    const res = await submit([{ fieldKey: 'photos', name: 'a.png', bytes: png() }], {
      honeypot: 'bot'
    });
    expect(res.status).toBe('accepted');
    expect(await before()).toEqual(b);
    expect(await objectsA()).toEqual([]);
  });
  it('an unknown form id is NOT_FOUND', async () => {
    await expect(submit([], {}, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
  });
  it('a too-short idempotency key is refused with no file stored', async () => {
    const e = await refused(
      submit([{ fieldKey: 'photos', name: 'a.png', bytes: png() }], {
        idempotencyKey: 'short'
      })
    );
    expect(e.clientSubmissionId).toEqual(['length']);
    expect(await objectsA()).toEqual([]);
  });
  it('a valid multipart post through the route is accepted and stores the file for tenant A', async () => {
    const res = await post(formId, multipart(formId, [['photos', 'ok.png', png(2048)]]));
    expect(res.status).toBe(200);
    expect(await objectsA()).toHaveLength(1);
    expect(await objectsB()).toEqual([]);
  });
});
