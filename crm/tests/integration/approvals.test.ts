import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { issueServiceToken } from '@/server/service-auth';
import { SERVICE_TOKEN_SCOPES } from '@/server/service-auth/scopes';
import type { Actor } from '@/server/auth/permissions';
import {
  decideApproval,
  isFirstMessage,
  listApprovals,
  requestApproval,
  REQUIRED_ROLE
} from '@/server/approvals';
import { runApprovalExpiry } from '@/server/approvals/schedules';
import { withTenant } from '@/server/tenancy';
import { GET as listService, POST as postService } from '@/app/api/service/approvals/route';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let db: Db;
let workerDb: Db;
let n = 0;

const actor = (tenantId: string, userId: string, role: 'owner' | 'staff'): Actor => ({
  userId,
  kyneticRole: null,
  membership: { tenantId, role, canExport: false, canBulkDelete: false },
  viewAs: null
});
const ownerA = () => actor(IDS.tenantA, IDS.ownerA, 'owner');
const staffA = () => actor(IDS.tenantA, IDS.staffA, 'staff');

const request = (kind: 'money' | 'legal' | 'licensed' | 'first_message' | 'other') =>
  withTenant(
    ctx.ownerA(),
    (tx) =>
      requestApproval(tx, IDS.tenantA, {
        kind,
        subjectType: 'quote',
        subjectId: `q-${n++}`,
        summary: 'Send a revised quote of $4,200 to the customer'
      }),
    { db }
  );

const tok = async (scopes: string[]) =>
  (await issueServiceToken(ctx.ownerA(), { label: 't', scopes }, { db })).token;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  db = createDb(tdb.app);
  workerDb = createDb(tdb.worker);
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
});
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});

describe('SPEC-4-08 human checkpoints', () => {
  it('A1: a money request stays pending, the portal lists it, an owner approves it once', async () => {
    const { approval, created } = await request('money');
    expect(created).toBe(true);
    expect(approval.status).toBe('pending');
    expect(approval.requiredRole).toBe('owner');
    const pending = await listApprovals(ctx.ownerA(), { status: 'pending', db });
    expect(pending.some((r) => r.id === approval.id)).toBe(true);
    const done = await decideApproval(
      ctx.ownerA(),
      ownerA(),
      approval.id,
      {
        decision: 'approved'
      },
      { db }
    );
    expect(done.status).toBe('approved');
    expect(done.decidedBy).toBe(IDS.ownerA);
    // Approval authorizes content, never delivery: no message was created by deciding.
    const [{ c }] =
      await tdb.admin`select count(*)::int c from messages where tenant_id = ${IDS.tenantA} and body like '%4,200%'`;
    expect(c).toBe(0);
  });

  it('A1b: a retried request returns the same approval', async () => {
    const first = await withTenant(
      ctx.ownerA(),
      (tx) =>
        requestApproval(tx, IDS.tenantA, {
          kind: 'legal',
          subjectType: 'contract',
          subjectId: 'c-retry',
          summary: 'Send contract'
        }),
      { db }
    );
    const again = await withTenant(
      ctx.ownerA(),
      (tx) =>
        requestApproval(tx, IDS.tenantA, {
          kind: 'legal',
          subjectType: 'contract',
          subjectId: 'c-retry',
          summary: 'Send contract'
        }),
      { db }
    );
    expect(again.created).toBe(false);
    expect(again.approval.id).toBe(first.approval.id);
  });

  it('SPEC-4-08-A2: a second decision is a 409 and the stored decision stays', async () => {
    const { approval } = await request('other');
    await decideApproval(ctx.ownerA(), ownerA(), approval.id, { decision: 'approved' }, { db });
    await expect(
      decideApproval(
        ctx.ownerA(),
        ownerA(),
        approval.id,
        { decision: 'rejected', note: 'changed my mind' },
        { db }
      )
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const [row] = await tdb.admin`select status from approvals where id = ${approval.id}`;
    expect(row.status).toBe('approved');
  });

  it('A3: a staff member cannot decide an owner-only approval; a reject needs a note', async () => {
    const { approval } = await request('money');
    await expect(
      decideApproval(ctx.staffA(), staffA(), approval.id, { decision: 'approved' }, { db })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      decideApproval(ctx.ownerA(), ownerA(), approval.id, { decision: 'rejected' }, { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const ok = await decideApproval(
      ctx.ownerA(),
      ownerA(),
      approval.id,
      { decision: 'rejected', note: 'Wrong amount' },
      { db }
    );
    expect(ok.status).toBe('rejected');
  });

  it('SPEC-4-08-A3: tenant B cannot see or decide tenant A approvals', async () => {
    const { approval } = await request('other');
    const visible = await listApprovals(ctx.ownerB(), { db });
    expect(visible.some((r) => r.id === approval.id)).toBe(false);
    await expect(
      decideApproval(
        ctx.ownerB(),
        actor(IDS.tenantB, IDS.ownerB, 'owner'),
        approval.id,
        { decision: 'approved' },
        { db }
      )
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('SPEC-4-08-A5: no service scope can decide an approval', async () => {
    expect(SERVICE_TOKEN_SCOPES.filter((s) => s.startsWith('approvals:'))).toEqual([
      'approvals:read',
      'approvals:write'
    ]);
    expect((SERVICE_TOKEN_SCOPES as readonly string[]).includes('approvals:decide')).toBe(false);
  });

  it('A6: the service API requests and lists, with the right scopes', async () => {
    const t = await tok(['approvals:write', 'approvals:read']);
    const res = await postService(
      new Request('http://localhost/api/service/approvals', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${t}`,
          'content-type': 'application/json',
          'idempotency-key': `ap-${Date.now()}`
        },
        body: JSON.stringify({
          kind: 'licensed',
          subjectType: 'estimate',
          subjectId: 'e-1',
          summary: 'Structural advice'
        })
      })
    );
    expect(res.status).toBe(201);
    const list = await listService(
      new Request('http://localhost/api/service/approvals?status=pending', {
        headers: { authorization: `Bearer ${t}` }
      })
    );
    const body = (await list.json()) as { data: { kind: string }[] };
    expect(body.data.some((r) => r.kind === 'licensed')).toBe(true);
    const noScope = await tok(['contacts:read']);
    const denied = await listService(
      new Request('http://localhost/api/service/approvals', {
        headers: { authorization: `Bearer ${noScope}` }
      })
    );
    expect([401, 403]).toContain(denied.status);
  });

  it('SPEC-4-08-A7: silence means no action: an overdue approval expires and cannot then be decided', async () => {
    const { approval } = await request('other');
    await tdb.admin`update approvals set expires_at = now() - interval '1 hour' where id = ${approval.id}`;
    const expired = await runApprovalExpiry({ db: workerDb });
    expect(expired).toBeGreaterThanOrEqual(1);
    const [row] = await tdb.admin`select status from approvals where id = ${approval.id}`;
    expect(row.status).toBe('expired');
    await expect(
      decideApproval(ctx.ownerA(), ownerA(), approval.id, { decision: 'approved' }, { db })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('A8: the portal detects a first message to a never-messaged contact', async () => {
    const [fresh] =
      await tdb.admin`insert into contacts (tenant_id, first_name, primary_email) values (${IDS.tenantA}, 'Fresh', 'fresh@example.test') returning id`;
    const [seeded] =
      await tdb.admin`select contact_id id from messages where tenant_id = ${IDS.tenantA} and direction = 'outbound' limit 1`;
    await withTenant(
      ctx.ownerA(),
      async (tx) => {
        expect(await isFirstMessage(tx, fresh.id)).toBe(true);
        if (seeded) expect(await isFirstMessage(tx, seeded.id)).toBe(false);
      },
      { db }
    );
  });

  it('A9: money, legal and licensed need the owner; first message and other need staff', () => {
    expect(REQUIRED_ROLE).toEqual({
      money: 'owner',
      legal: 'owner',
      licensed: 'owner',
      first_message: 'staff',
      other: 'staff'
    });
  });
});
