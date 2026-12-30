import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeStorage } from '../../src/server/adapters/storage/fake';
import {
  ARCHIVE_PAGE_SIZE,
  getArchiveAttachmentUrl,
  getNote,
  importArchive,
  listAttachments,
  listNoteTags,
  listRecords,
  searchNotes,
  searchTasks
} from '../../src/server/archive';
import { createDb, type Db } from '../../src/server/db/client';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

// KOS-205: offline tests with a synthetic archive, two synthetic tenants and a fake storage
// adapter. Any outbound network call fails the test.
const staff = { userId: IDS.va, role: 'va' as const };
const admin = { userId: IDS.admin, role: 'admin' as const };
const clientA = { userId: IDS.ownerA, role: 'owner' as const } as never;
const clientB = { userId: IDS.ownerB, role: 'owner' as const } as never;
const NIL = '99999999-9999-4999-8999-999999999999';

let tdb: TestDatabase;
let db: Db;

const noteMd = (id: string, title: string, body: string, created = '2026-01-02') =>
  `# ${title}\n\n_Twenty note \`${id}\`, created ${created}_\n\n${body}\n`;
const taskMd = (id: string, title: string, due = 'none') =>
  `### ${title}\n_\`${id}\`, created 2026-03-01, due ${due}_\nbody of ${title}\n`;

async function makeArchive(opts: {
  notes: Record<string, string>;
  tasks?: string;
  records?: unknown;
  attachments?: Record<string, string>;
}) {
  const dir = await mkdtemp(join(tmpdir(), 'kos205-'));
  await mkdir(join(dir, 'notes'));
  for (const [f, body] of Object.entries(opts.notes)) await writeFile(join(dir, 'notes', f), body);
  await writeFile(join(dir, 'tasks.md'), opts.tasks ?? '# Tasks\n');
  if (opts.records !== undefined)
    await writeFile(
      join(dir, 'records.json'),
      typeof opts.records === 'string' ? opts.records : JSON.stringify(opts.records)
    );
  if (opts.attachments) {
    await mkdir(join(dir, 'attachments'));
    for (const [f, body] of Object.entries(opts.attachments))
      await writeFile(join(dir, 'attachments', f), body);
  }
  return dir;
}

const count = async (t: string) =>
  (await tdb.admin.unsafe(`select count(*)::int as n from ${t}`))[0]!.n as number;
const resetArchive = () =>
  tdb.admin.unsafe(
    'truncate archive_notes, archive_tasks, archive_attachments, archive_records restart identity'
  );

beforeAll(async () => {
  tdb = await createTestDatabase();
  db = createDb(tdb.app);
  await seedTwoTenants(tdb.admin);
});
afterAll(async () => {
  await tdb?.drop();
});
beforeEach(async () => {
  await resetArchive();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('unmocked network call');
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('repeated imports follow the documented duplicate rule (upsert on Twenty id)', () => {
  it('importing the same synthetic archive twice leaves the same counts and rows', async () => {
    const dir = await makeArchive({
      notes: {
        'a.md': noteMd('a1', 'REF: one', 'alpha'),
        'b.md': noteMd('b2', 'REF: two', 'beta')
      },
      tasks: `## TODO (1)\n${taskMd('c1', 'Task one')}`,
      records: {
        records: [
          {
            object: 'companies',
            twentyId: 'r1',
            label: 'Acme',
            data: { x: 1 }
          }
        ]
      }
    });
    const storage = new FakeStorage();
    const first = await importArchive(tdb.admin, dir, { storage });
    const snap = async () => ({
      n: await count('archive_notes'),
      t: await count('archive_tasks'),
      a: await count('archive_attachments'),
      r: await count('archive_records'),
      ids: (await tdb.admin`select id from archive_notes order by twenty_id`).map((r) => r.id)
    });
    const s1 = await snap();
    const second = await importArchive(tdb.admin, dir, { storage });
    expect(second).toEqual(first);
    expect(await snap()).toEqual(s1); // same row ids: updated in place, not re-created
    expect(s1).toMatchObject({ n: 2, t: 1, a: 5, r: 1 });
  });

  it('a second import with changed text updates the row in place and keeps the count', async () => {
    const dir = await makeArchive({
      notes: { 'a.md': noteMd('a1', 'REF: one', 'old text') }
    });
    await importArchive(tdb.admin, dir, { storage: new FakeStorage() });
    const dir2 = await makeArchive({
      notes: { 'a.md': noteMd('a1', 'REF: one v2', 'new text') }
    });
    await importArchive(tdb.admin, dir2, { storage: new FakeStorage() });
    const rows = await tdb.admin`select title, body from archive_notes`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: 'REF: one v2', body: 'new text' });
  });

  it('rows missing from a later import are NOT removed (documented: upsert only)', async () => {
    const dir = await makeArchive({
      notes: {
        'a.md': noteMd('a1', 'REF: one', 'x'),
        'b.md': noteMd('b2', 'REF: two', 'y')
      }
    });
    await importArchive(tdb.admin, dir, { storage: new FakeStorage() });
    const dir2 = await makeArchive({
      notes: { 'a.md': noteMd('a1', 'REF: one', 'x') }
    });
    await importArchive(tdb.admin, dir2, { storage: new FakeStorage() });
    expect(await count('archive_notes')).toBe(2);
  });

  it('two files sharing one Twenty id collapse to one row, but the result still counts both (defect pin)', async () => {
    const dir = await makeArchive({
      notes: {
        'a.md': noteMd('dd01', 'REF: first', 'one'),
        'b.md': noteMd('dd01', 'REF: second', 'two')
      }
    });
    const r = await importArchive(tdb.admin, dir, {
      storage: new FakeStorage()
    });
    expect(await count('archive_notes')).toBe(1);
    expect(r.notes).toBe(2); // DEFECT: reported count overstates stored rows
    expect((await tdb.admin`select title from archive_notes`)[0]!.title).toBe('REF: second');
  });

  it('a file found on a later run is stored once and an earlier key survives a run without it', async () => {
    const storage = new FakeStorage();
    const dir = await makeArchive({
      notes: { 'a.md': noteMd('a1', 'REF: one', 'x') },
      attachments: { 'search-queries.csv': 'q\nsynthetic\n' }
    });
    expect((await importArchive(tdb.admin, dir, { storage })).attachmentFilesUploaded).toBe(1);
    const bare = await makeArchive({
      notes: { 'a.md': noteMd('a1', 'REF: one', 'x') }
    });
    await importArchive(tdb.admin, bare, { storage });
    const [a] =
      await tdb.admin`select file_key, size_bytes from archive_attachments where file_name = 'search-queries.csv'`;
    expect(a).toMatchObject({
      file_key: 'archive/attachments/search-queries.csv'
    });
    expect(Number(a!.size_bytes)).toBe(12);
    expect(await count('archive_attachments')).toBe(5);
  });
});

describe('malformed archives', () => {
  const cases: Array<[string, () => Promise<string>, RegExp | undefined]> = [
    ['note without title', () => makeArchive({ notes: { 'a.md': 'no heading\n' } }), /title/],
    [
      'note without metadata',
      () => makeArchive({ notes: { 'a.md': '# T\n\nbody\n' } }),
      /metadata/
    ],
    [
      'task without metadata',
      () =>
        makeArchive({
          notes: { 'a.md': noteMd('a1', 'REF: x', 'y') },
          tasks: '## TODO (1)\n### T\nbody\n'
        }),
      /metadata/
    ],
    [
      'records.json that is not JSON',
      () =>
        makeArchive({
          notes: { 'a.md': noteMd('a1', 'REF: x', 'y') },
          records: '{oops'
        }),
      undefined
    ]
  ];
  it.each(cases)('%s throws and writes nothing', async (_n, make, msg) => {
    const dir = await make();
    const p = importArchive(tdb.admin, dir, { storage: new FakeStorage() });
    if (msg) await expect(p).rejects.toThrow(msg);
    else await expect(p).rejects.toBeTruthy();
    for (const t of ['archive_notes', 'archive_tasks', 'archive_attachments', 'archive_records'])
      expect(await count(t), t).toBe(0);
  });

  it('a missing notes folder or tasks.md fails before any write', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'kos205-'));
    await expect(
      importArchive(tdb.admin, empty, { storage: new FakeStorage() })
    ).rejects.toBeTruthy();
    const noTasks = await mkdtemp(join(tmpdir(), 'kos205-'));
    await mkdir(join(noTasks, 'notes'));
    await expect(
      importArchive(tdb.admin, noTasks, { storage: new FakeStorage() })
    ).rejects.toBeTruthy();
    expect(await count('archive_notes')).toBe(0);
  });

  it('ignores non-.md files in notes/ and tolerates an absent records.json', async () => {
    const dir = await makeArchive({
      notes: { 'a.md': noteMd('a1', 'REF: x', 'y'), 'junk.txt': 'not a note' }
    });
    const r = await importArchive(tdb.admin, dir, {
      storage: new FakeStorage()
    });
    expect(r).toMatchObject({ notes: 1, records: 0 });
  });

  it('a failing database write rolls back the whole batch (records with a null object)', async () => {
    const dir = await makeArchive({
      notes: { 'a.md': noteMd('a1', 'REF: x', 'y') },
      records: {
        records: [{ object: null, twentyId: 'r1', label: 'bad', data: {} }]
      }
    });
    await expect(
      importArchive(tdb.admin, dir, { storage: new FakeStorage() })
    ).rejects.toBeTruthy();
    expect(await count('archive_notes')).toBe(0);
  });
});

describe('downloads and queries across two synthetic tenants', () => {
  const storage = new FakeStorage();
  let attachmentId: string;
  beforeEach(async () => {
    const dir = await makeArchive({
      notes: {
        'a.md': noteMd('a1', 'REF: roofing 100% notes', 'alpha 50% off_x'),
        'b.md': noteMd('b2', 'D-1 SUPERSEDED: old', 'beta', '2026-02-01')
      },
      tasks: `## TODO (1)\n${taskMd('c1', 'Task one', '2026-05-01')}\n## DONE (1)\n${taskMd('c2', 'Task two')}`,
      attachments: { 'search-queries.csv': 'q\nsynthetic\n' }
    });
    await importArchive(tdb.admin, dir, { storage });
    attachmentId = (
      await tdb.admin`select id from archive_attachments where file_name = 'search-queries.csv'`
    )[0]!.id as string;
  });

  it('staff and admin get a signed link; tenant A and tenant B users are refused', async () => {
    for (const s of [staff, admin]) {
      const { url, fileName } = await getArchiveAttachmentUrl(s, attachmentId, {
        db,
        storage
      });
      expect(fileName).toBe('search-queries.csv');
      expect(Buffer.from(storage.fetchSigned(url)!.body).toString()).toBe('q\nsynthetic\n');
    }
    for (const c of [clientA, clientB])
      await expect(getArchiveAttachmentUrl(c, attachmentId, { db, storage })).rejects.toMatchObject(
        {
          code: 'FORBIDDEN'
        }
      );
  });

  it('every read refuses tenant A and tenant B users, and returns no data', async () => {
    const noteId = (await tdb.admin`select id from archive_notes limit 1`)[0]!.id as string;
    for (const c of [clientA, clientB]) {
      for (const call of [
        () => searchNotes(c, {}, { db }),
        () => searchTasks(c, {}, { db }),
        () => listRecords(c, {}, { db }),
        () => listAttachments(c, { db }),
        () => listNoteTags(c, { db }),
        () => getNote(c, noteId, { db })
      ])
        await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('a malformed id and an unknown id answer NOT_FOUND for staff', async () => {
    for (const id of ['', 'not-a-uuid', '../../etc/passwd', NIL])
      await expect(getArchiveAttachmentUrl(staff, id, { db, storage })).rejects.toMatchObject({
        code: 'NOT_FOUND'
      });
    await expect(getNote(staff, 'nope', { db })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    await expect(getNote(staff, NIL, { db })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
  });

  it('the database itself refuses a stored key outside archive/ (check constraint), so the code guard is a second layer', async () => {
    for (const key of ['tenants/A/secret.csv', '../archive/x', 'Archive/x'])
      await expect(
        tdb.admin`update archive_attachments set file_key = ${key} where id = ${attachmentId}::uuid`
      ).rejects.toThrow(/archive_attachments_file_key_check/);
    const { fileName } = await getArchiveAttachmentUrl(staff, attachmentId, { db, storage });
    expect(fileName).toBe('search-queries.csv');
  });

  it('a key that starts with archive/ but climbs out is not blocked (defect pin)', async () => {
    await tdb.admin`update archive_attachments set file_key = 'archive/../tenants/A/x.csv' where id = ${attachmentId}::uuid`;
    const r = await getArchiveAttachmentUrl(staff, attachmentId, {
      db,
      storage
    });
    expect(r.url).toContain('archive/../tenants/A/x.csv'); // DEFECT: no traversal check; needs DB write access to exploit
  });

  it('invalid filters are rejected and filters narrow results', async () => {
    await expect(searchNotes(staff, { page: 0 }, { db })).rejects.toBeTruthy();
    await expect(searchNotes(staff, { from: '2026-13-40' }, { db })).rejects.toBeTruthy();
    await expect(searchTasks(staff, { status: 'NOPE' as never }, { db })).rejects.toBeTruthy();
    expect((await searchNotes(staff, {}, { db })).rows).toHaveLength(2);
    expect((await searchNotes(staff, { hideSuperseded: true }, { db })).rows).toHaveLength(1);
    expect(
      (await searchNotes(staff, { from: '2026-01-15' }, { db })).rows.map((r) => r.twentyId)
    ).toEqual(['b2']);
    expect((await searchTasks(staff, { status: 'DONE' }, { db })).rows).toHaveLength(1);
    expect((await searchTasks(staff, { dueBefore: '2026-06-01' }, { db })).rows).toHaveLength(1);
  });

  it('treats % and _ in a search as plain text', async () => {
    expect((await searchNotes(staff, { q: '50% off_x' }, { db })).rows).toHaveLength(1);
    expect((await searchNotes(staff, { q: '100%' }, { db })).rows).toHaveLength(1);
    expect((await searchNotes(staff, { q: '%' }, { db })).rows).toHaveLength(1);
  });

  it('pages at the page size and reports hasNext', async () => {
    const values = Array.from(
      { length: ARCHIVE_PAGE_SIZE + 3 },
      (_, i) => `('pg${i}','Page ${i}','b','general',false,'2026-01-01')`
    ).join(',');
    await tdb.admin.unsafe(
      `insert into archive_notes (twenty_id,title,body,tag,superseded,created_on) values ${values}`
    );
    const p1 = await searchNotes(staff, { page: 1 }, { db });
    expect(p1.rows).toHaveLength(ARCHIVE_PAGE_SIZE);
    expect(p1.hasNext).toBe(true);
    const p2 = await searchNotes(staff, { page: 2 }, { db });
    expect(p2.hasNext).toBe(false);
    expect(p2.rows.length).toBe(5);
  });

  it('made no network calls', async () => {
    await searchNotes(staff, {}, { db });
    expect(vi.mocked(globalThis.fetch)).not.toHaveBeenCalled();
  });
});
