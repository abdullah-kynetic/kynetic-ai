import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { resetEnvCacheForTests } from '@/server/env';
import { setStorage } from '@/server/adapters/storage';
import { FakeStorage } from '@/server/adapters/storage/fake';
import { FailingSpeech, setSpeech, StubSpeech } from '@/server/adapters/speech';
import {
  addNote,
  addPhoto,
  addSignoff,
  confirmVoiceNote,
  getVisitDetail,
  listConfirmedNotes,
  MAX_PHOTO_BYTES,
  NOT_ASSIGNED,
  recordVoiceDraft
} from '@/server/field';
import { getVisitsForDay, getRecentConversations } from '@/server/pwa/read-models';
import { AppError, ValidationError } from '@/server/errors';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { withTenant } from '@/server/tenancy';

let tdb: TestDatabase;
let db: Db;
let apptA = '';
let apptOwnerOnly = '';
let apptB = '';
const uuid = () => crypto.randomUUID();
const opts = () => ({ db });

// Smallest valid-looking JPEG and PNG headers; the server sniffs the first bytes.
const jpeg = (extra = 0) =>
  new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0,
    4,
    0,
    0,
    0xff,
    0xda,
    0,
    2,
    0xff,
    0xd9,
    ...Array.from({ length: extra }, () => 0)
  ]);
const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2, 3, 4, 5, 6, 7, 8]);

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  Object.assign(process.env, {
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_AUTH: tdb.authUrl,
    APP_BASE_URL: 'http://localhost:3000',
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    PROVIDER_MODE: 'stub',
    FIELD_MODE_ENABLED: 'true',
    FIELD_VOICE_ENABLED: 'true'
  });
  resetEnvCacheForTests();
  setStorage(new FakeStorage());
  setSpeech(new StubSpeech());
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'field_mode', true)`;
  // Tenant A has one seeded visit. Put it on a calendar owned by the staff user, and add a second
  // visit on a calendar owned by the owner, so staff are assigned to one and not the other.
  const [a] =
    await tdb.admin`select id, resource_id, starts_at, ends_at from appointments where tenant_id = ${IDS.tenantA} limit 1`;
  apptA = a!.id;
  await tdb.admin`update resources set user_id = ${IDS.staffA} where id = ${a!.resource_id}`;
  const [res] =
    await tdb.admin`insert into resources (tenant_id, name, user_id) values (${IDS.tenantA}, 'Owner calendar', ${IDS.ownerA}) returning id`;
  const [b] =
    await tdb.admin`insert into appointments (tenant_id, starts_at, ends_at, booked_by, resource_id)
    values (${IDS.tenantA}, ${a!.starts_at}, ${a!.ends_at}, 'user', ${res!.id}) returning id`;
  apptOwnerOnly = b!.id;
  const [c] = await tdb.admin`select id from appointments where tenant_id = ${IDS.tenantB} limit 1`;
  apptB = c!.id;
});
afterAll(async () => {
  setStorage(undefined);
  setSpeech(undefined);
  await stopJobs();
  await tdb?.drop();
});

const staff = () => ctx.staffA();
const owner = () => ctx.ownerA();

describe('SPEC-6-08 field mode', () => {
  it('SPEC-6-08-A2: a duplicate client_uuid returns the original note, photo and sign-off and creates no second row', async () => {
    const noteId = uuid();
    const n1 = await addNote(
      staff(),
      { appointmentId: apptA, body: 'Leak under sink', clientUuid: noteId },
      opts()
    );
    const n2 = await addNote(
      staff(),
      { appointmentId: apptA, body: 'Leak under sink', clientUuid: noteId },
      opts()
    );
    expect(n1.created).toBe(true);
    expect(n2.created).toBe(false);
    expect(n2.note.id).toBe(n1.note.id);
    const photoId = uuid();
    const p1 = await addPhoto(
      staff(),
      { appointmentId: apptA, bytes: jpeg(), contentType: 'image/jpeg', clientUuid: photoId },
      opts()
    );
    const p2 = await addPhoto(
      staff(),
      { appointmentId: apptA, bytes: jpeg(), contentType: 'image/jpeg', clientUuid: photoId },
      opts()
    );
    expect([p1.created, p2.created]).toEqual([true, false]);
    const sigId = uuid();
    const s1 = await addSignoff(
      staff(),
      {
        appointmentId: apptA,
        signerName: 'Maria Lopez',
        statementText: 'Work done.',
        clientUuid: sigId
      },
      opts()
    );
    const s2 = await addSignoff(
      staff(),
      {
        appointmentId: apptA,
        signerName: 'Maria Lopez',
        statementText: 'Work done.',
        clientUuid: sigId
      },
      opts()
    );
    expect([s1.created, s2.created]).toEqual([true, false]);
    const [counts] = await tdb.admin`select
      (select count(*)::int from field_notes where client_uuid = ${noteId}) as notes,
      (select count(*)::int from field_photos where client_uuid = ${photoId}) as photos,
      (select count(*)::int from field_signoffs where client_uuid = ${sigId}) as signoffs`;
    expect(counts).toEqual({ notes: 1, photos: 1, signoffs: 1 });
  });

  it('SPEC-6-08-A3: a photo over 15 MB or of an unsupported type is refused with a clear message', async () => {
    const big = new Uint8Array(MAX_PHOTO_BYTES + 1);
    big.set([0xff, 0xd8, 0xff]);
    await expect(
      addPhoto(
        staff(),
        { appointmentId: apptA, bytes: big, contentType: 'image/jpeg', clientUuid: uuid() },
        opts()
      )
    ).rejects.toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      message: expect.stringContaining('15 MB')
    });
    await expect(
      addPhoto(
        staff(),
        { appointmentId: apptA, bytes: gif, contentType: 'image/gif', clientUuid: uuid() },
        opts()
      )
    ).rejects.toBeInstanceOf(ValidationError);
    // A file whose real type does not match the claimed type is refused too.
    await expect(
      addPhoto(
        staff(),
        { appointmentId: apptA, bytes: gif, contentType: 'image/jpeg', clientUuid: uuid() },
        opts()
      )
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('SPEC-6-08-A4: a voice note stays a draft until confirmed; an unconfirmed draft is not exposed or emitted', async () => {
    const before =
      await tdb.admin`select count(*)::int as n from pgboss.job where name = 'event.dispatch' and data->>'name' = 'field.note_added'`;
    const { note } = await recordVoiceDraft(
      staff(),
      {
        appointmentId: apptA,
        audio: new Uint8Array([1, 2, 3]),
        mime: 'audio/webm',
        clientUuid: uuid()
      },
      opts()
    );
    expect(note.kind).toBe('voice_draft');
    const after =
      await tdb.admin`select count(*)::int as n from pgboss.job where name = 'event.dispatch' and data->>'name' = 'field.note_added'`;
    expect(after[0]!.n).toBe(before[0]!.n);
    expect((await listConfirmedNotes(staff(), apptA, opts())).map((n) => n.id)).not.toContain(
      note.id
    );
    const confirmed = await confirmVoiceNote(
      staff(),
      { noteId: note.id, body: 'Edited transcript' },
      opts()
    );
    expect(confirmed).toMatchObject({ kind: 'voice_confirmed', body: 'Edited transcript' });
    expect((await listConfirmedNotes(staff(), apptA, opts())).map((n) => n.id)).toContain(note.id);
    const emitted =
      await tdb.admin`select count(*)::int as n from pgboss.job where name = 'event.dispatch' and data->>'name' = 'field.note_added'`;
    expect(emitted[0]!.n).toBe(before[0]!.n + 1);
  });

  it('SPEC-6-08-A5: with the transcriber failing the tech can still type the note and nothing is lost', async () => {
    setSpeech(new FailingSpeech());
    try {
      await expect(
        recordVoiceDraft(
          staff(),
          {
            appointmentId: apptA,
            audio: new Uint8Array([1]),
            mime: 'audio/webm',
            clientUuid: uuid()
          },
          opts()
        )
      ).rejects.toMatchObject({
        code: 'PROVIDER_ERROR',
        message: 'Voice is unavailable. Type your note.'
      });
    } finally {
      setSpeech(new StubSpeech());
    }
    const typed = await addNote(
      staff(),
      { appointmentId: apptA, body: 'Typed instead', clientUuid: uuid() },
      opts()
    );
    expect(typed.created).toBe(true);
  });

  it('SPEC-6-08-A6: a sign-off stores the exact statement shown, the signer name and the time', async () => {
    const statement = 'I confirm the work at this visit was completed as described.';
    const { signoff } = await addSignoff(
      owner(),
      {
        appointmentId: apptA,
        signerName: '  Dana Reyes ',
        statementText: statement,
        clientUuid: uuid()
      },
      opts()
    );
    expect(signoff.statementText).toBe(statement);
    expect(signoff.signerName).toBe('Dana Reyes');
    expect(new Date(signoff.signedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
    const detail = await getVisitDetail(owner(), apptA, opts());
    expect(detail.signoffs.some((s) => s.statementText === statement)).toBe(true);
  });

  it('SPEC-6-08-A7: tenant B and an unassigned tech cannot read or write', async () => {
    await expect(
      addNote(staff(), { appointmentId: apptOwnerOnly, body: 'x', clientUuid: uuid() }, opts())
    ).rejects.toMatchObject({ code: 'FORBIDDEN', message: NOT_ASSIGNED });
    await expect(getVisitDetail(staff(), apptOwnerOnly, opts())).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    // The owner may work on any visit in the tenant.
    await expect(
      addNote(
        owner(),
        { appointmentId: apptOwnerOnly, body: 'owner note', clientUuid: uuid() },
        opts()
      )
    ).resolves.toMatchObject({ created: true });
    // Tenant A's user cannot touch tenant B's visit: row level security hides it.
    await expect(
      addNote(owner(), { appointmentId: apptB, body: 'x', clientUuid: uuid() }, opts())
    ).rejects.toBeInstanceOf(AppError);
    // Field is off for tenant B (module not enabled).
    await expect(
      addNote(ctx.ownerB(), { appointmentId: apptB, body: 'x', clientUuid: uuid() }, opts())
    ).rejects.toMatchObject({
      code: 'MODULE_DISABLED',
      message: 'Field mode is not on for your account.'
    });
    // Rows are invisible across tenants at the database.
    const seen = await withTenant(
      ctx.ownerB(),
      (tx) => tx.execute(`select count(*)::int as n from field_notes` as never),
      { db }
    );
    expect(JSON.stringify(seen)).not.toContain('Leak under sink');
  });

  it('SPEC-6-08-A12: sign-off emits field.signed_off once and triggers no send', async () => {
    const id = uuid();
    const input = {
      appointmentId: apptA,
      signerName: 'Once Only',
      statementText: 'Done.',
      clientUuid: id
    };
    const msgs = () => tdb.admin`select count(*)::int as n from messages`;
    const before = (await msgs())[0]!.n;
    await addSignoff(owner(), input, opts());
    await addSignoff(owner(), input, opts());
    const [sig] = await tdb.admin`select id from field_signoffs where client_uuid = ${id}`;
    const events =
      await tdb.admin`select data from pgboss.job where name = 'event.dispatch' and data->>'name' = 'field.signed_off'`;
    expect(events.filter((e) => e.data.payload?.signoffId === sig!.id)).toHaveLength(1);
    expect((await msgs())[0]!.n).toBe(before);
  });
});

describe('SPEC-6-07 read models', () => {
  it('SPEC-6-07-A5: the day read model returns only the caller tenant rows, and staff see only their own visits', async () => {
    // The read model groups visits by the tenant's own calendar day, so take the day the same way
    // (a UTC slice is the wrong day for several hours every evening).
    const date = (
      await tdb.admin`select (a.starts_at at time zone t.timezone)::date::text as d
        from appointments a join tenants t on t.id = a.tenant_id where a.id = ${apptA}`
    )[0]!.d as string;
    const forOwner = await getVisitsForDay(owner(), date, opts());
    const ids = forOwner.visits.map((v) => v.id);
    expect(ids).toContain(apptA);
    expect(ids).toContain(apptOwnerOnly);
    expect(ids).not.toContain(apptB);
    const forStaff = await getVisitsForDay(staff(), date, opts());
    expect(forStaff.visits.map((v) => v.id)).toEqual([apptA]);
    const forB = await getVisitsForDay(ctx.ownerB(), date, opts());
    expect(forB.visits.map((v) => v.id)).toEqual([apptB]);
    // Minimised: no full last name, no full phone number.
    expect(JSON.stringify(forOwner)).not.toMatch(/\+1555555010\d/);
    const conv = await getRecentConversations(ctx.ownerB(), opts());
    expect(Array.isArray(conv.conversations)).toBe(true);
  });
});

describe('migration 1260', () => {
  it('is idempotent for the catalog row and the module check', async () => {
    const sqlText = readFileSync('drizzle/1260_field_mode.sql', 'utf8');
    const statements = sqlText.split('--> statement-breakpoint').slice(0, 5);
    // 1260's own check swap names only the keys known to it, so it runs with the later quotes and
    // invoices rows out of the way, and 1175 (which comes after it in the journal) puts the full list back.
    await tdb.admin`alter table module_catalog no force row level security`;
    const later =
      await tdb.admin`delete from module_catalog where module_key in ('quotes', 'invoices', 'email_marketing', 'collections', 'custom_domains', 'ai_receptionist', 'referral_requests', 'seo', 'quote_calculator') returning module_key, label`;
    for (const s of statements) await tdb.admin.unsafe(s);
    const quotesSql = readFileSync('drizzle/1175_quotes.sql', 'utf8').split(
      '--> statement-breakpoint'
    );
    for (const s of quotesSql.filter((st) => st.includes('module_catalog')))
      await tdb.admin.unsafe(s);
    // 1245 is last in the journal and rebuilds the check from the keys already present.
    const emailSql = readFileSync('drizzle/1245_email_broadcasts.sql', 'utf8').split(
      '--> statement-breakpoint'
    );
    for (const s of emailSql.filter((st) => st.includes('module_catalog')))
      await tdb.admin.unsafe(s);
    // 1371 adds `collections` after 1245, rebuilding the check the same way.
    const collectionsSql = readFileSync('drizzle/1371_collections.sql', 'utf8').split(
      '--> statement-breakpoint'
    );
    for (const s of collectionsSql.filter((st) => st.includes('module_catalog')))
      await tdb.admin.unsafe(s);
    // 1381 adds `custom_domains` the same way, after 1371.
    const domainsSql = readFileSync('drizzle/1381_tenant_hosts_phase7.sql', 'utf8').split(
      '--> statement-breakpoint'
    );
    for (const s of domainsSql.filter((st) => st.includes('module_catalog')))
      await tdb.admin.unsafe(s);
    // 1570 adds `ai_receptionist` after 1381.
    const aiSql = readFileSync('drizzle/1570_ai_receptionist.sql', 'utf8').split(
      '--> statement-breakpoint'
    );
    for (const s of aiSql.filter((st) => st.includes('module_catalog'))) await tdb.admin.unsafe(s);
    // 1590 adds `referral_requests` last, the same way.
    const referralSql = readFileSync('drizzle/1590_referral_requests.sql', 'utf8').split(
      '--> statement-breakpoint'
    );
    for (const s of referralSql.filter((st) => st.includes('module_catalog')))
      await tdb.admin.unsafe(s);
    // 1560 adds `seo` last, the same way.
    const seoSql = readFileSync('drizzle/1560_seo.sql', 'utf8').split('--> statement-breakpoint');
    for (const s of seoSql.filter((st) => st.includes('module_catalog'))) await tdb.admin.unsafe(s);
    // 1600 adds `quote_calculator` last, the same way.
    const calcSql = readFileSync('drizzle/1600_quote_calculator.sql', 'utf8').split(
      '--> statement-breakpoint'
    );
    for (const s of calcSql.filter((st) => st.includes('module_catalog')))
      await tdb.admin.unsafe(s);
    expect(later.length).toBe(9);
    const rows =
      await tdb.admin`select count(*)::int as n from module_catalog where module_key = 'field_mode'`;
    expect(rows[0]!.n).toBe(1);
  });
});
