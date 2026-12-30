import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb } from '@/server/db/client';
import type { Actor } from '@/server/auth/permissions';
import {
  getOwnSupportThread,
  getStaffSupportThread,
  listOwnSupportRequests,
  listSupportAlerts,
  listSupportQueue,
  replyAsStaff,
  replyToOwnSupportRequest,
  sanitizeSupportText,
  setSupportRequestStatus,
  submitSupportRequest
} from '@/server/support';
import { QUEUES } from '@/server/jobs';
import { resetEnvCacheForTests } from '@/server/env';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';

// KOS-206: offline tests for support request access. A throwaway local Postgres, two synthetic
// tenants, fixed ids, no network. Email never leaves: the only "provider" is the pg-boss job table,
// and no worker runs, so a queued notification.email job is the counter for "an email was requested".

let tdb: TestDatabase;
let db: ReturnType<typeof createDb>;
const fetchSpy = vi.fn(async () => {
  throw new Error('network call attempted in an offline test');
});

const ownerA: Actor = {
  userId: IDS.ownerA,
  kyneticRole: null,
  membership: { tenantId: IDS.tenantA, role: 'owner', canExport: true, canBulkDelete: true },
  viewAs: null
};
const staffA: Actor = {
  userId: IDS.staffA,
  kyneticRole: null,
  membership: { tenantId: IDS.tenantA, role: 'staff', canExport: false, canBulkDelete: false },
  viewAs: null
};
const ownerB: Actor = {
  userId: IDS.ownerB,
  kyneticRole: null,
  membership: { tenantId: IDS.tenantB, role: 'owner', canExport: true, canBulkDelete: true },
  viewAs: null
};
const vaNoViewAs: Actor = { userId: IDS.va, kyneticRole: 'va', membership: null, viewAs: null };
const adminNoViewAs: Actor = {
  userId: IDS.admin,
  kyneticRole: 'admin',
  membership: null,
  viewAs: null
};
const adminViewAsRead: Actor = {
  userId: IDS.admin,
  kyneticRole: 'admin',
  membership: null,
  viewAs: { tenantId: IDS.tenantA, write: false }
};
const nobody: Actor = { userId: IDS.ownerA, kyneticRole: null, membership: null, viewAs: null };
const admin = { userId: IDS.admin, role: 'admin' as const };
const va = { userId: IDS.va, role: 'va' as const };
const clientAsStaff = { userId: IDS.ownerA, role: 'owner' as never };

async function emailJobs(): Promise<number> {
  const [row] = await tdb.admin`
    select count(*)::int as n from pgboss.job where name = 'notification.email'`;
  return row!.n as number;
}

beforeAll(async () => {
  vi.stubGlobal('fetch', fetchSpy);
  tdb = await createTestDatabase({ jobs: true, jobQueues: QUEUES });
  await seedTwoTenants(tdb.admin);
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = tdb.urls.app;
  process.env.DATABASE_URL_AUTH = tdb.authUrl;
  process.env.DATABASE_URL_WORKER = tdb.urls.worker;
  process.env.BETTER_AUTH_SECRET = 'integration-only-secret-not-for-real-use';
  process.env.APP_ENCRYPTION_KEY = 'integration-only-encryption-key-not-real';
  process.env.PROVIDER_MODE = 'stub';
  process.env.OUTBOUND_ENABLED = 'false';
  delete process.env.SUPPORT_ALERT_EMAIL_ENABLED;
  resetEnvCacheForTests();
  db = createDb(tdb.app);
});
afterEach(() => {
  delete process.env.SUPPORT_ALERT_EMAIL_ENABLED;
  resetEnvCacheForTests();
});
afterAll(async () => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  await tdb?.drop();
});

describe('KOS-206 tenant isolation', () => {
  it('stores a request for the caller tenant and hides it from the other tenant', async () => {
    const { id } = await submitSupportRequest(
      ctx.ownerA(),
      ownerA,
      { subject: 'Offline A', body: 'Tenant A synthetic request.', category: 'system_request' },
      { db }
    );
    const [stored] = await tdb.admin`
      select tenant_id, submitted_by, status, category from support_requests where id = ${id}`;
    expect(stored).toMatchObject({
      tenant_id: IDS.tenantA,
      submitted_by: IDS.ownerA,
      status: 'open',
      category: 'system_request'
    });

    const own = await getOwnSupportThread(ctx.ownerA(), ownerA, id, { db });
    expect(own).toMatchObject({ id, subject: 'Offline A', messages: [] });
    // Tenant B cannot view the thread, list it, or reply to it.
    expect(await getOwnSupportThread(ctx.ownerB(), ownerB, id, { db })).toBeNull();
    expect((await listOwnSupportRequests(ctx.ownerB(), ownerB, { db })).map((r) => r.id)).not.toContain(
      id
    );
    await expect(
      replyToOwnSupportRequest(ctx.ownerB(), ownerB, id, 'Trying to post into A.', { db })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const [{ n }] = await tdb.admin`
      select count(*)::int as n from support_request_messages where request_id = ${id}`;
    expect(n).toBe(0);
  });

  it('refuses a caller whose context names a tenant they do not belong to', async () => {
    const { id } = await submitSupportRequest(
      ctx.ownerA(),
      ownerA,
      { subject: 'Spoof target', body: 'Belongs to A.' },
      { db }
    );
    // Tenant B user, tenant A context: every client entry point denies before touching data.
    await expect(
      submitSupportRequest(ctx.ownerA(), ownerB, { subject: 'x', body: 'y' }, { db })
    ).rejects.toBeDefined();
    await expect(listOwnSupportRequests(ctx.ownerA(), ownerB, { db })).rejects.toBeDefined();
    await expect(getOwnSupportThread(ctx.ownerA(), ownerB, id, { db })).rejects.toBeDefined();
    await expect(
      replyToOwnSupportRequest(ctx.ownerA(), ownerB, id, 'spoof', { db })
    ).rejects.toBeDefined();
    const [{ n }] = await tdb.admin`
      select count(*)::int as n from support_request_messages where request_id = ${id}`;
    expect(n).toBe(0);
  });

  it('lets staff in the same tenant see and reply, and keeps the reply on the right request', async () => {
    const a = await submitSupportRequest(
      ctx.ownerA(),
      ownerA,
      { subject: 'Shared A', body: 'Visible to A staff.' },
      { db }
    );
    const b = await submitSupportRequest(
      ctx.ownerB(),
      ownerB,
      { subject: 'Only B', body: 'Visible to B only.' },
      { db }
    );
    const staffList = await listOwnSupportRequests(ctx.staffA(), staffA, { db });
    expect(staffList.map((r) => r.id)).toContain(a.id);
    expect(staffList.map((r) => r.id)).not.toContain(b.id);
    await replyToOwnSupportRequest(ctx.staffA(), staffA, a.id, 'Extra detail from staff.', { db });
    const thread = await getOwnSupportThread(ctx.ownerA(), ownerA, a.id, { db });
    expect(thread?.messages).toHaveLength(1);
    expect(thread?.messages[0]).toMatchObject({
      authorSide: 'client',
      authorUserId: IDS.staffA,
      body: 'Extra detail from staff.'
    });
    const otherThread = await getOwnSupportThread(ctx.ownerB(), ownerB, b.id, { db });
    expect(otherThread?.messages).toEqual([]);
  });
});

describe('KOS-206 unauthorized callers', () => {
  it('denies Kynetic users outside a view-as session and callers with no membership', async () => {
    for (const actor of [vaNoViewAs, adminNoViewAs, nobody]) {
      await expect(
        submitSupportRequest(ctx.ownerA(), actor, { subject: 'x', body: 'y' }, { db })
      ).rejects.toBeDefined();
      await expect(listOwnSupportRequests(ctx.ownerA(), actor, { db })).rejects.toBeDefined();
    }
  });

  it('lets a read-only view-as session read but refuses and audits its writes', async () => {
    const { id } = await submitSupportRequest(
      ctx.ownerA(),
      ownerA,
      { subject: 'View-as target', body: 'Read only for staff.' },
      { db }
    );
    const viewCtx = { tenantId: IDS.tenantA, userId: IDS.admin, role: 'admin' as const };
    expect((await listOwnSupportRequests(viewCtx, adminViewAsRead, { db })).map((r) => r.id)).toContain(
      id
    );
    const before = await tdb.admin`
      select count(*)::int as n from audit_log where action = 'viewas.write_denied' and tenant_id = ${IDS.tenantA}`;
    await expect(
      submitSupportRequest(viewCtx, adminViewAsRead, { subject: 'x', body: 'y' }, { db })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      replyToOwnSupportRequest(viewCtx, adminViewAsRead, id, 'blocked', { db })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const after = await tdb.admin`
      select count(*)::int as n from audit_log where action = 'viewas.write_denied' and tenant_id = ${IDS.tenantA}`;
    expect(after[0]!.n - before[0]!.n).toBe(2);
    const [{ n }] = await tdb.admin`
      select count(*)::int as n from support_request_messages where request_id = ${id}`;
    expect(n).toBe(0);
  });

  it('keeps a client out of every staff entry point', async () => {
    const { id } = await submitSupportRequest(
      ctx.ownerA(),
      ownerA,
      { subject: 'Staff only paths', body: 'Clients must not reach these.' },
      { db }
    );
    await expect(listSupportQueue(clientAsStaff, { db })).rejects.toBeDefined();
    await expect(listSupportAlerts(clientAsStaff, { db })).rejects.toBeDefined();
    await expect(getStaffSupportThread(clientAsStaff, id, { db })).rejects.toBeDefined();
    await expect(replyAsStaff(clientAsStaff, id, 'I am not staff', { db })).rejects.toBeDefined();
    await expect(setSupportRequestStatus(clientAsStaff, id, 'resolved', { db })).rejects.toBeDefined();
    const [{ n }] = await tdb.admin`
      select count(*)::int as n from support_request_messages where request_id = ${id}`;
    expect(n).toBe(0);
    const [row] = await tdb.admin`select status from support_requests where id = ${id}`;
    expect(row!.status).toBe('open');
  });
});

describe('KOS-206 invalid input', () => {
  it('rejects non-object, null and malformed submissions without storing anything', async () => {
    const [{ before }] = await tdb.admin`select count(*)::int as before from support_requests`;
    for (const input of [
      null,
      undefined,
      'a string',
      42,
      [],
      {},
      { subject: 'only subject' },
      { body: 'only body' },
      { subject: 1, body: 'x' },
      { subject: 'x', body: 'y', category: 'billing' },
      { subject: '<>', body: 'markup only subject' },
      { subject: 'markup only body', body: '<<>>' },
      { subject: '\u0000\u0007', body: 'control only subject' }
    ])
      await expect(
        submitSupportRequest(ctx.ownerA(), ownerA, input, { db })
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const [{ after }] = await tdb.admin`select count(*)::int as after from support_requests`;
    expect(after).toBe(before);
  });

  it('accepts exactly the maximum lengths and rejects one more', async () => {
    const ok = await submitSupportRequest(
      ctx.ownerA(),
      ownerA,
      { subject: 's'.repeat(200), body: 'b'.repeat(5000) },
      { db }
    );
    const [row] = await tdb.admin`
      select length(subject) as s, length(body) as b from support_requests where id = ${ok.id}`;
    expect(row).toMatchObject({ s: 200, b: 5000 });
    await expect(
      submitSupportRequest(ctx.ownerA(), ownerA, { subject: 's'.repeat(201), body: 'x' }, { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      submitSupportRequest(ctx.ownerA(), ownerA, { subject: 'x', body: 'b'.repeat(5001) }, { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('stores plain text only: markup and control characters are dropped', async () => {
    const { id } = await submitSupportRequest(
      ctx.ownerA(),
      ownerA,
      { subject: '  Hi <b>there</b>\u0000 ', body: 'Line one\nLine\ttwo <script>alert(1)</script>\u007f' },
      { db }
    );
    const [row] = await tdb.admin`select subject, body from support_requests where id = ${id}`;
    expect(row!.subject).toBe('Hi bthere/b');
    expect(row!.body).toBe('Line one\nLine\ttwo scriptalert(1)/script');
    expect(sanitizeSupportText('a<b>c\u001fd')).toBe('abcd');
    expect(sanitizeSupportText('  keep\r\nnewlines  ')).toBe('keep\r\nnewlines');
  });

  it('validates replies, ids and staff inputs', async () => {
    const { id } = await submitSupportRequest(
      ctx.ownerA(),
      ownerA,
      { subject: 'Reply validation', body: 'Body.' },
      { db }
    );
    for (const body of ['', '   ', '<>', 5, null, undefined, {}, 'r'.repeat(5001)])
      await expect(
        replyToOwnSupportRequest(ctx.ownerA(), ownerA, id, body, { db })
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      replyToOwnSupportRequest(ctx.ownerA(), ownerA, 'not-a-uuid', 'hello', { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      replyToOwnSupportRequest(ctx.ownerA(), ownerA, crypto.randomUUID(), 'hello', { db })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await getOwnSupportThread(ctx.ownerA(), ownerA, 'not-a-uuid', { db })).toBeNull();
    expect(await getOwnSupportThread(ctx.ownerA(), ownerA, crypto.randomUUID(), { db })).toBeNull();

    // Staff side.
    for (const body of ['', '  ', '<>', 5, null, 'r'.repeat(5001)])
      await expect(replyAsStaff(admin, id, body, { db })).rejects.toMatchObject({
        code: 'VALIDATION_FAILED'
      });
    await expect(replyAsStaff(admin, 'nope', 'hi', { db })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
    await expect(replyAsStaff(admin, crypto.randomUUID(), 'hi', { db })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    expect(await getStaffSupportThread(admin, 'nope', { db })).toBeNull();
    expect(await getStaffSupportThread(admin, crypto.randomUUID(), { db })).toBeNull();
    await expect(
      listSupportQueue(admin, { db, category: 'billing' as never })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      listSupportQueue(admin, { db, status: 'closed' as never })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(setSupportRequestStatus(va, id, 'closed', { db })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
    await expect(setSupportRequestStatus(va, 'nope', 'open', { db })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
  });
});

describe('KOS-206 notifications through the fake provider', () => {
  it('raises an in-app staff alert for a new request and queues no email', async () => {
    const before = await emailJobs();
    const { id } = await submitSupportRequest(
      ctx.ownerA(),
      ownerA,
      { subject: 'Alert check', body: 'Staff should see this in app.' },
      { db }
    );
    const alerts = await listSupportAlerts(admin, { db });
    const alert = alerts.find((a) => a.link === `/admin/support/${id}`);
    expect(alert).toMatchObject({ tenantId: IDS.tenantA, title: 'New support request' });
    expect(await emailJobs()).toBe(before);
    // The alert is not in tenant B's notifications.
    const rows = await tdb.admin`
      select tenant_id from notifications where link = ${`/admin/support/${id}`}`;
    expect(rows.map((r) => r.tenant_id)).toEqual([IDS.tenantA]);
  });

  it('with the support email flag off, a staff reply is in-app only and queues zero emails', async () => {
    const { id } = await submitSupportRequest(
      ctx.ownerA(),
      ownerA,
      { subject: 'Flag off', body: 'Reply should stay in app.' },
      { db }
    );
    const before = await emailJobs();
    await replyAsStaff(va, id, 'Flag off reply.', { db });
    expect(await emailJobs()).toBe(before);
    const notes = await tdb.admin`
      select tenant_id, user_id from notifications
      where link = ${`/dashboard/support/${id}`} and kind = 'support_reply'`;
    expect(notes).toEqual([{ tenant_id: IDS.tenantA, user_id: IDS.ownerA }]);
    expect(process.env.OUTBOUND_ENABLED).toBe('false');
  });

  it('with the support email flag on, a staff reply queues exactly one job, for tenant A only', async () => {
    process.env.SUPPORT_ALERT_EMAIL_ENABLED = 'true';
    resetEnvCacheForTests();
    const a = await submitSupportRequest(
      ctx.ownerA(),
      ownerA,
      { subject: 'Flag on A', body: 'Email requested for this one.' },
      { db }
    );
    const b = await submitSupportRequest(
      ctx.ownerB(),
      ownerB,
      { subject: 'Flag on B', body: 'No reply to this one.' },
      { db }
    );
    // Submitting never emails, even with the flag on.
    const afterSubmit = await emailJobs();
    await replyAsStaff(admin, a.id, 'Flag on reply.', { db });
    expect(await emailJobs()).toBe(afterSubmit + 1);
    const [note] = await tdb.admin`
      select id, tenant_id from notifications
      where link = ${`/dashboard/support/${a.id}`} and kind = 'support_reply'`;
    expect(note!.tenant_id).toBe(IDS.tenantA);
    const jobs = await tdb.admin`
      select data from pgboss.job where name = 'notification.email' and data->>'notificationId' = ${note!.id}`;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.data).toMatchObject({ tenantId: IDS.tenantA });
    const bNotes = await tdb.admin`
      select id from notifications where link = ${`/dashboard/support/${b.id}`}`;
    expect(bNotes).toEqual([]);
  });

  it('does not notify or queue anything when a staff reply fails validation or targets nothing', async () => {
    process.env.SUPPORT_ALERT_EMAIL_ENABLED = 'true';
    resetEnvCacheForTests();
    const jobsBefore = await emailJobs();
    const [{ notesBefore }] = await tdb.admin`
      select count(*)::int as "notesBefore" from notifications where kind = 'support_reply'`;
    await expect(replyAsStaff(admin, crypto.randomUUID(), 'ghost', { db })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    await expect(replyAsStaff(admin, crypto.randomUUID(), '<>', { db })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
    expect(await emailJobs()).toBe(jobsBefore);
    const [{ notesAfter }] = await tdb.admin`
      select count(*)::int as "notesAfter" from notifications where kind = 'support_reply'`;
    expect(notesAfter).toBe(notesBefore);
  });
});

describe('KOS-206 staff queue across the two tenants', () => {
  it('shows staff both tenants, filters by status and category, and records audited reads', async () => {
    const a = await submitSupportRequest(
      ctx.ownerA(),
      ownerA,
      { subject: 'Queue A', body: 'A.', category: 'alex_change' },
      { db }
    );
    const b = await submitSupportRequest(
      ctx.ownerB(),
      ownerB,
      { subject: 'Queue B', body: 'B.', category: 'alex_change' },
      { db }
    );
    const queue = await listSupportQueue(admin, { db, category: 'alex_change' });
    expect(queue.find((r) => r.id === a.id)?.tenantId).toBe(IDS.tenantA);
    expect(queue.find((r) => r.id === b.id)?.tenantId).toBe(IDS.tenantB);
    await setSupportRequestStatus(va, b.id, 'in_progress', { db });
    const inProgress = await listSupportQueue(admin, { db, status: 'in_progress' });
    expect(inProgress.map((r) => r.id)).toContain(b.id);
    expect(inProgress.map((r) => r.id)).not.toContain(a.id);
    // Status change on B leaves A untouched, and client A cannot see B's status.
    const [rowA] = await tdb.admin`select status from support_requests where id = ${a.id}`;
    expect(rowA!.status).toBe('open');
    const thread = await getStaffSupportThread(va, b.id, { db });
    expect(thread).toMatchObject({ tenantId: IDS.tenantB, status: 'in_progress' });
    const reads = await tdb.admin`
      select tenant_id from audit_log where action = 'support.view' and entity_id = ${b.id}`;
    expect(reads.map((r) => r.tenant_id)).toEqual([IDS.tenantB]);
  });
});
