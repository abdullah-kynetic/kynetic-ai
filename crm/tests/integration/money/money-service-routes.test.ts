import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Db } from '@/server/db/client';
import { issueAdminKey } from '@/server/admin/admin-api-keys';
import { POST as replayMoney } from '@/app/api/service/platform/money-webhooks/[id]/replay/route';
import { POST as draftPlan } from '@/app/api/service/platform/billing/plans/route';
import { POST as startPlan } from '@/app/api/admin/billing/plans/[id]/start/route';
import { POST as adminDraftPlan } from '@/app/api/admin/billing/plans/route';
import { IDS } from '../../helpers/fixtures';
import { setupAgency } from '../../helpers/agency';

// The money replay route and the billing draft route on the service API, and the admin-session-only
// billing routes refusing an admin key.

let setup: Awaited<ReturnType<typeof setupAgency>>;
let adminKey = '';
let deadId = '';
const CLIENT = IDS.tenantB;
const DEAL = 'dddddddd-0000-4000-8000-0000000000e1';
const owner = { id: IDS.admin, kyneticRole: 'admin' as const };
const ownerEmail = 'admin@example.test';
const post = (url: string, body: unknown) =>
  new Request(`https://dev.kyneticai.com${url}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${adminKey}`,
      'content-type': 'application/json',
      origin: 'https://dev.kyneticai.com'
    },
    body: JSON.stringify(body)
  });
const ctxId = (id: string) => ({ params: Promise.resolve({ id }) });
const planDraft = {
  tenantId: CLIENT,
  dealId: DEAL,
  name: 'Route plan',
  setupMinor: 1000,
  setupSchedule: [{ label: 'Setup', amountMinor: 1000, trigger: 'on_start' }],
  monthlyMinor: 2000,
  graceDays: 5
};

beforeAll(async () => {
  setup = await setupAgency();
  await setup.test.admin`insert into users (id, email, kynetic_role, email_verified) values
    (${IDS.admin}, ${ownerEmail}, 'admin', true) on conflict (id) do update set email_verified = true`;
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = setup.db;
  adminKey = (
    await issueAdminKey(owner, { label: 't3f', allowedCidrs: [] }, { db: setup.db, ownerEmail })
  ).key;
  const [row] = await setup.test
    .admin`insert into webhook_events (source, external_id, tenant_id, payload, status, attempts, dead_at, event_type)
    values ('pay.stripe', 'evt_route_dead', ${CLIENT}, '{}'::jsonb, 'dead', 8, now(), 'invoice.paid') returning id`;
  deadId = row!.id as string;
});
afterAll(async () => {
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await setup?.close();
});

describe('SPEC-3-01 money replay route', () => {
  it('SPEC-3-01-A6 the money replay route replays a dead event once with an audit row; a second replay without force is refused', async () => {
    const url = `/api/service/platform/money-webhooks/${deadId}/replay`;
    const first = await replayMoney(post(url, { reason: 'connection fixed' }), ctxId(deadId));
    expect(first.status).toBe(200);
    expect((await first.json()).data).toEqual({ replayed: true });
    const ev = await setup.test
      .admin`select status, attempts from webhook_events where id = ${deadId}`;
    expect(ev[0]).toMatchObject({ status: 'received', attempts: 0 });
    const audit = await setup.test
      .admin`select reason from webhook_replays where webhook_event_id = ${deadId}`;
    expect(audit.map((a) => a.reason)).toEqual(['connection fixed']);
    const again = await replayMoney(post(url, { reason: 'again' }), ctxId(deadId));
    expect(again.status).toBe(404);
  });

  it('SPEC-3-01-A6 the money replay route refuses a non-money event and a body with no reason', async () => {
    const [other] = await setup.test
      .admin`insert into webhook_events (source, external_id, payload, status)
      values ('retell', 'evt_route_other', '{}'::jsonb, 'dead') returning id`;
    const id = other!.id as string;
    const r = await replayMoney(
      post(`/api/service/platform/money-webhooks/${id}/replay`, { reason: 'try' }),
      ctxId(id)
    );
    expect(r.status).toBe(404);
    expect(
      (await setup.test.admin`select status from webhook_events where id = ${id}`)[0]!.status
    ).toBe('dead');
    const bad = await replayMoney(
      post(`/api/service/platform/money-webhooks/${deadId}/replay`, {}),
      ctxId(deadId)
    );
    expect(bad.status).toBe(400);
  });
});

describe('SPEC-3-02 billing routes', () => {
  it('SPEC-3-02-A9 the service API can draft a plan (idempotent per deal) and creates no subscription', async () => {
    const a = await draftPlan(post('/api/service/platform/billing/plans', planDraft));
    expect(a.status).toBe(201);
    const planId = (await a.json()).data.plan.id as string;
    const b = await draftPlan(post('/api/service/platform/billing/plans', planDraft));
    expect(b.status).toBe(200);
    expect((await b.json()).data.plan.id).toBe(planId);
    expect(
      (
        await setup.test
          .admin`select count(*)::int as n from billing_subscriptions where plan_id = ${planId}`
      )[0]!.n
    ).toBe(0);
  });

  it('SPEC-3-02-A2 the admin start and draft routes refuse an admin key (no session)', async () => {
    const [plan] = await setup.test
      .admin`select id from billing_plans where tenant_id = ${CLIENT} and deal_id = ${DEAL}`;
    const id = plan!.id as string;
    const r = await startPlan(
      post(`/api/admin/billing/plans/${id}/start`, {
        tenantId: CLIENT,
        confirmAmounts: { setupMinor: 1000, monthlyMinor: 2000 }
      }),
      ctxId(id)
    );
    expect(r.status).toBe(403);
    const d = await adminDraftPlan(post('/api/admin/billing/plans', planDraft), {
      params: Promise.resolve({})
    });
    expect(d.status).toBe(403);
    expect(
      (
        await setup.test
          .admin`select count(*)::int as n from billing_subscriptions where plan_id = ${id}`
      )[0]!.n
    ).toBe(0);
  });
});
