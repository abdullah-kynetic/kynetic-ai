import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { decideApproval, requestApproval } from '@/server/approvals';
import { runApprovalExpiry } from '@/server/approvals/schedules';
import { sendApprovedDraft } from '@/server/approvals/send-approved';
import type { Actor } from '@/server/auth/permissions';
import { createDb } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { withTenant, type TenantContextInput } from '@/server/tenancy';
import { ctx, IDS } from '../helpers/fixtures';
import { GATE_OPEN, NOON, newCustomer, setupMoney, type MoneyEnv } from '../helpers/money';

// KOS-170. Offline proof that a message needing approval is sent only after a valid approval.
// Synthetic tenants and contacts, a FakeSmsProvider, and a fetch that fails the test if anything
// reaches for the network. No application code is changed by this file.

let env: MoneyEnv;
let n = 0;
const sms = new FakeSmsProvider();
const fetchCalls: string[] = [];

const actor = (tenantId: string, userId: string, role: 'owner' | 'staff'): Actor => ({
  userId,
  kyneticRole: null,
  membership: { tenantId, role, canExport: false, canBulkDelete: false },
  viewAs: null
});
const ownerA = () => actor(IDS.tenantA, IDS.ownerA, 'owner');
const staffA = () => actor(IDS.tenantA, IDS.staffA, 'staff');
const ownerB = () => actor(IDS.tenantB, IDS.ownerB, 'owner');
const outsider: Actor = {
  userId: 'dddddddd-0000-4000-8000-000000000009',
  kyneticRole: null,
  membership: null,
  viewAs: null
};
const vaActor: Actor = {
  userId: IDS.va,
  kyneticRole: 'va',
  membership: null,
  viewAs: null
};

async function draft(kind: 'other' | 'money' = 'other', body = 'Hi, your quote is ready.') {
  const contactId = await newCustomer(env, { consent: 'sms' });
  const { approval } = await withTenant(
    ctx.ownerA(),
    (tx) =>
      requestApproval(tx, IDS.tenantA, {
        kind,
        subjectType: 'message',
        subjectId: `m-${n++}`,
        summary: 'Send a text',
        payload: { action: 'send_message', contactId, channel: 'sms', body }
      }),
    { db: env.appDb }
  );
  return { contactId, approval };
}
const approve = (id: string, a: Actor = ownerA(), c: TenantContextInput = ctx.ownerA()) =>
  decideApproval(c, a, id, { decision: 'approved' }, { db: env.appDb });
const send = (
  id: string,
  over: Record<string, unknown> = {},
  c: TenantContextInput = ctx.ownerA()
) =>
  sendApprovedDraft(c, id, {
    db: env.appDb,
    sms,
    now: NOON,
    gate: GATE_OPEN,
    ...over
  });
const messageCount = async (contactId: string) =>
  (await env.tdb.admin`select id from messages where contact_id = ${contactId}`).length;

beforeAll(async () => {
  env = await setupMoney();
  process.env.OUTBOUND_ENABLED = 'false';
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});
beforeEach(() => {
  fetchCalls.length = 0;
  vi.stubGlobal('fetch', (input: unknown) => {
    fetchCalls.push(String(input));
    throw new Error('Unmocked network call in an offline test');
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  expect(fetchCalls).toEqual([]);
});

describe('KOS-170 pending and approved messages', () => {
  it('a pending approval sends nothing and creates no message', async () => {
    const { contactId, approval } = await draft();
    expect(approval.status).toBe('pending');
    await expect(send(approval.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(sms.sent.filter((s) => s.body.includes('quote is ready'))).toHaveLength(0);
    expect(await messageCount(contactId)).toBe(0);
  });

  it('a rejected or expired approval sends nothing', async () => {
    const rejected = await draft();
    await decideApproval(
      ctx.ownerA(),
      ownerA(),
      rejected.approval.id,
      { decision: 'rejected', note: 'no' },
      { db: env.appDb }
    );
    await expect(send(rejected.approval.id)).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    const expired = await draft();
    await env.tdb
      .admin`update approvals set expires_at = now() - interval '1 minute' where id = ${expired.approval.id}`;
    expect(await runApprovalExpiry({ db: createDb(env.tdb.worker) })).toBeGreaterThanOrEqual(1);
    await expect(send(expired.approval.id)).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    expect(await messageCount(rejected.contactId)).toBe(0);
    expect(await messageCount(expired.contactId)).toBe(0);
  });

  it('an approved message reaches the fake provider exactly once, even if sent twice', async () => {
    const { contactId, approval } = await draft();
    await approve(approval.id);
    const before = sms.sent.length;
    const first = await send(approval.id);
    expect(first.status).toBe('sent');
    // The second call may throw (see D-2). Either way the provider must not see a second send.
    await send(approval.id).catch(() => undefined);
    expect(sms.sent.length - before).toBe(1);
    expect(sms.sent[sms.sent.length - 1]).toMatchObject({
      idempotencyKey: `approval:${approval.id}`
    });
    const sentRows = await env.tdb
      .admin`select id from messages where contact_id = ${contactId} and status = 'sent'`;
    expect(sentRows).toHaveLength(1);
  });

  // DEFECT D-2: a second sendApprovedDraft for the same approval is stopped only by the provider's
  // idempotency key. The portal inserts a second queued message row, then throws a unique-key error
  // (HTTP 500 in a route) and leaves that row queued. Safe expectation: a clean no-op and one row.
  it.fails(
    'D-2: a repeated send of one approval is a clean no-op with one message row',
    async () => {
      const { contactId, approval } = await draft();
      await approve(approval.id);
      await send(approval.id);
      await expect(send(approval.id)).resolves.toBeDefined();
      const rows = await env.tdb.admin`select id from messages where contact_id = ${contactId}`;
      expect(rows).toHaveLength(1);
    }
  );

  it('approving does not send; only the explicit send does', async () => {
    const { contactId, approval } = await draft();
    const before = sms.sent.length;
    await approve(approval.id);
    expect(sms.sent.length).toBe(before);
    expect(await messageCount(contactId)).toBe(0);
  });

  it('an approver-edited payload is what is sent, and the edit is recorded on the approval', async () => {
    const { approval } = await draft();
    await decideApproval(
      ctx.ownerA(),
      ownerA(),
      approval.id,
      {
        decision: 'approved',
        editedPayload: { body: 'Edited by the approver.' }
      },
      { db: env.appDb }
    );
    const before = sms.sent.length;
    await send(approval.id);
    expect(sms.sent[before]?.body).toBe('Edited by the approver.');
  });

  // DEFECT D-1 (documented in docs/reviews/approval-workflow-offline-tests.md): the approval row
  // stores no hash of the approved words, and sendApprovedDraft reads payload at send time. If the
  // payload changes after approval, the old approval covers the new words. The code does not document
  // this as intended, so the safe expectation is a refusal. `it.fails` keeps the suite green while the
  // defect stays open; when the code is fixed this test starts failing and must be switched to `it`.
  it.fails('D-1: changing the message after approval does not reuse the old approval', async () => {
    const { approval } = await draft('other', 'Approved words.');
    await approve(approval.id);
    await env.tdb
      .admin`update approvals set payload = jsonb_set(payload, '{body}', '"Different, unapproved words."') where id = ${approval.id}`;
    const before = sms.sent.length;
    let sentBody: string | undefined;
    try {
      await send(approval.id);
    } catch {
      /* refusing is the safe outcome */
    }
    sentBody = sms.sent[before]?.body;
    expect(sentBody).not.toBe('Different, unapproved words.');
  });
});

describe('KOS-170 unauthorized synthetic approvers', () => {
  it('a person with no membership, a VA and a non-owner on an owner-only kind cannot approve', async () => {
    const { contactId, approval } = await draft('money');
    await expect(approve(approval.id, outsider)).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(approve(approval.id, vaActor)).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(approve(approval.id, staffA(), ctx.staffA())).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(send(approval.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await messageCount(contactId)).toBe(0);
  });

  it('a malformed decision is rejected and leaves the approval pending', async () => {
    const { approval } = await draft();
    await expect(
      decideApproval(ctx.ownerA(), ownerA(), approval.id, { decision: 'sure' }, { db: env.appDb })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const [row] = await env.tdb.admin`select status from approvals where id = ${approval.id}`;
    expect(row.status).toBe('pending');
  });
});

describe('KOS-170 two synthetic tenants', () => {
  it("tenant B's owner cannot approve or read tenant A's approval", async () => {
    const { approval } = await draft();
    await expect(approve(approval.id, ownerB(), ctx.ownerB())).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    await expect(approve(approval.id, ownerB(), ctx.ownerA())).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    const [row] = await env.tdb.admin`select status from approvals where id = ${approval.id}`;
    expect(row.status).toBe('pending');
  });

  it("tenant B cannot send tenant A's approved draft", async () => {
    const { contactId, approval } = await draft();
    await approve(approval.id);
    const before = sms.sent.length;
    await expect(
      send(approval.id, {}, ctx.ownerB() as unknown as TenantContextInput)
    ).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    expect(sms.sent.length).toBe(before);
    expect(await messageCount(contactId)).toBe(0);
  });
});

describe('KOS-170 OUTBOUND_ENABLED=false', () => {
  it('an approved message is blocked by the default gate and the provider is never called', async () => {
    const { contactId, approval } = await draft();
    await approve(approval.id);
    const before = sms.sent.length;
    const r = await sendApprovedDraft(ctx.ownerA(), approval.id, {
      db: env.appDb,
      sms,
      now: NOON
    });
    expect(r).toMatchObject({ status: 'blocked', reason: 'outbound_disabled' });
    const explicit = await send(approval.id, {
      gate: { outboundEnabled: false }
    });
    expect(explicit).toMatchObject({
      status: 'blocked',
      reason: 'outbound_disabled'
    });
    expect(sms.sent.length).toBe(before);
    expect(await messageCount(contactId)).toBe(0);
  });
});
