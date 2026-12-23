import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createDb } from '@/server/db/client';
import { stopContactRuns } from '@/server/automations/worker';
import { autoRequestReview } from '@/server/reviews/auto';
import { withTenant } from '@/server/tenancy';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { TwilioSmsProvider } from '@/server/adapters/sms/twilio';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import {
  getQuoteFollowUps,
  getReactivationPreview,
  simulateFormLead,
  stopQuoteFollowUp
} from '@/server/demo/views';
import { seedSampleRemodeling } from '@/server/demo/sample-remodeling-seed';
import { buildSampleData, SAMPLE_SLUG } from '@/server/demo/sample-remodeling';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let opts: { db: ReturnType<typeof createDb> };
let tenantId: string;
const now = new Date('2026-12-23T18:00:00.000Z');
const owner = () => ({ tenantId, userId: IDS.ownerA, role: 'owner' as const });

const spies: ReturnType<typeof vi.spyOn>[] = [];

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = tdb.urls.app;
  process.env.DATABASE_URL_WORKER = tdb.urls.worker;
  process.env.DATABASE_URL_AUTH = tdb.authUrl;
  process.env.BETTER_AUTH_SECRET = 'x'.repeat(32);
  process.env.APP_ENCRYPTION_KEY = 'y'.repeat(32);
  opts = { db: createDb(tdb.app) };
  await seedSampleRemodeling(tdb.admin, { now, apply: true });
  tenantId = (await tdb.admin`select id from tenants where slug = ${SAMPLE_SLUG}`)[0]!.id as string;
  // A4: any call into a provider adapter or onto the network fails the test that made it.
  spies.push(
    vi.spyOn(FakeSmsProvider.prototype, 'send'),
    vi.spyOn(TwilioSmsProvider.prototype, 'send'),
    vi.spyOn(FakeEmailProvider.prototype, 'send'),
    vi.spyOn(globalThis, 'fetch')
  );
});
afterAll(async () => {
  for (const s of spies) s.mockRestore();
  await tdb?.drop();
});

describe('SPEC-DEMO-A10 quote follow-up view', () => {
  it('SPEC-DEMO-A10 lists the five steps in order with Sent, Next and Pending', async () => {
    const runs = await getQuoteFollowUps(owner(), opts);
    expect(runs).toHaveLength(6);
    const dana = runs.find((r) => r.customerName === 'Dana R.')!;
    expect(dana.steps.map((s) => s.position)).toEqual([1, 2, 3, 4, 5]);
    expect(dana.steps.map((s) => s.state)).toEqual([
      'sent',
      'next',
      'pending',
      'pending',
      'pending'
    ]);
    expect(dana.steps.map((s) => s.delayMinutes / 1440)).toEqual([2, 5, 10, 20, 30]);
    expect(dana.valueCents).toBe(45_000_00);
    expect(dana.stoppable).toBe(true);
  });

  it('SPEC-DEMO-A10 a run the customer replied to is stopped, shown as replied, and cannot be stopped again', async () => {
    const kevin = (await getQuoteFollowUps(owner(), opts)).find(
      (r) => r.customerName === 'Kevin L.'
    )!;
    expect(kevin.replied).toBe(true);
    expect(kevin.status).toBe('stopped_reply');
    expect(kevin.stoppable).toBe(false);
    expect(kevin.steps.every((s) => s.state !== 'next')).toBe(true);
    expect((await stopQuoteFollowUp(owner(), kevin.id, opts)).stopped).toBe(false);
  });

  it("SPEC-DEMO-A10 a new reply stops the contact's active run through the real exit path", async () => {
    const runs = await getQuoteFollowUps(owner(), opts);
    const target = runs.find((r) => r.stoppable && r.customerName !== 'Dana R.')!;
    const [row] = await tdb.admin`select contact_id from automation_runs where id = ${target.id}`;
    await stopContactRuns(tenantId, row!.contact_id as string, 'reply');
    const after = (await getQuoteFollowUps(owner(), opts)).find((r) => r.id === target.id)!;
    expect(after.replied).toBe(true);
    expect(after.stoppable).toBe(false);
  });

  it('SPEC-DEMO-A10 the Stop button stops an active run, audits it, and works once', async () => {
    const dana = (await getQuoteFollowUps(owner(), opts)).find(
      (r) => r.customerName === 'Dana R.'
    )!;
    expect((await stopQuoteFollowUp(owner(), dana.id, { ...opts, now })).stopped).toBe(true);
    const after = (await getQuoteFollowUps(owner(), opts)).find((r) => r.id === dana.id)!;
    expect(after.status).toBe('stopped_manual');
    expect(after.stoppable).toBe(false);
    expect(after.steps.every((s) => s.state !== 'next')).toBe(true);
    expect((await stopQuoteFollowUp(owner(), dana.id, opts)).stopped).toBe(false);
    const [{ n }] = await tdb.admin`select count(*)::int n from audit_log
      where tenant_id = ${tenantId} and action = 'automation_run.stop' and entity_id = ${dana.id}`;
    expect(Number(n)).toBe(1);
  });

  it('SPEC-DEMO-A10 only an owner, staff or admin can stop a run', async () => {
    const run = (await getQuoteFollowUps(owner(), opts)).find((r) => r.stoppable)!;
    await expect(
      stopQuoteFollowUp({ tenantId, userId: IDS.va, role: 'va' }, run.id, opts)
    ).rejects.toThrow();
    await expect(stopQuoteFollowUp({ ...owner(), readOnly: true }, run.id, opts)).rejects.toThrow();
  });

  it("SPEC-DEMO-A10 another client cannot see or stop this tenant's runs", async () => {
    const run = (await getQuoteFollowUps(owner(), opts)).find((r) => r.stoppable)!;
    const other = { tenantId: IDS.tenantA, userId: IDS.ownerA, role: 'owner' as const };
    expect(
      (await stopQuoteFollowUp(other, run.id, opts).catch(() => ({ stopped: false }))).stopped
    ).toBe(false);
  });
});

describe('SPEC-DEMO-A11 reactivation preview', () => {
  it('SPEC-DEMO-A11 shows the audience, the eligible count and the message, and cannot launch', async () => {
    const data = buildSampleData(now, 'after');
    const expectedBlocked = data.reactivation.filter((c) => !c.consented).length;
    const p = await getReactivationPreview(owner(), opts);
    expect(p.requested).toBe(800);
    expect(p.pastCustomers).toBe(320);
    expect(p.pastLeads).toBe(480);
    expect(p.blocked).toBe(expectedBlocked);
    expect(p.eligible).toBe(800 - expectedBlocked);
    expect(p.message).toContain('Reply STOP to opt out.');
    expect(p.message).not.toContain('..');
    expect(p.canLaunch).toBe(false);
  });

  it('SPEC-DEMO-A11 previewing starts no batch and enrolls nobody', async () => {
    await getReactivationPreview(owner(), opts);
    const [{ b }] =
      await tdb.admin`select count(*)::int b from reactivation_batches where tenant_id = ${tenantId}`;
    expect(Number(b)).toBe(0);
    const [{ r }] = await tdb.admin`select count(*)::int r from automation_runs ar
      join automations a on a.id = ar.automation_id
      where ar.tenant_id = ${tenantId} and a.template_key = 'reactivation'`;
    expect(Number(r)).toBe(0);
    const [{ e }] = await tdb.admin`select count(*)::int e from automations
      where tenant_id = ${tenantId} and template_key = 'reactivation' and enabled`;
    expect(Number(e)).toBe(0);
  });
});

describe('SPEC-DEMO-A9 review requests go to every customer', () => {
  it('SPEC-DEMO-A9 a 1-star and a 5-star customer both get a queued request', async () => {
    const make = async (first: string, n: number) => {
      const [c] =
        await tdb.admin`insert into contacts (tenant_id, first_name, last_name, phones, emails, primary_phone_e164, primary_email, imported_source)
        values (${tenantId}, ${first}, 'Z.', ${[`+1415555${String(180 + n).padStart(4, '0')}`]}, ${[`${first.toLowerCase()}@example.com`]},
          ${`+1415555${String(180 + n).padStart(4, '0')}`}, ${`${first.toLowerCase()}@example.com`}, 'sample-remodeling-demo-v1') returning id`;
      await tdb.admin`insert into consents (tenant_id, contact_id, channel, kind, source) values (${tenantId}, ${c!.id}, 'sms', 'express_written', 'sample_data')`;
      return c!.id as string;
    };
    const oneStar = await make('Onestar', 0);
    const fiveStar = await make('Fivestar', 1);
    // The sample "ratings" live on the customers' own notes; the request code must never read them.
    const results = await Promise.all(
      [oneStar, fiveStar].map((contactId, i) =>
        withTenant(
          owner(),
          (tx) =>
            autoRequestReview(
              owner(),
              tx,
              {
                contactId,
                source: 'job',
                sourceRef:
                  i === 0
                    ? '11111111-1111-4111-8111-111111111111'
                    : '22222222-2222-4222-8222-222222222222'
              },
              now
            ),
          opts
        )
      )
    );
    expect(results.map((r) => r.status)).toEqual(['queued', 'queued']);
    const rows = await tdb.admin`select contact_id, status, sent_at from review_requests
      where tenant_id = ${tenantId} and contact_id in (${oneStar}, ${fiveStar})`;
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.status).toBe('queued');
      expect(r.sent_at).toBeNull();
    }
  });

  it('SPEC-DEMO-A9 no screen offers a star filter', () => {
    for (const file of [
      'src/app/dashboard/reviews/page.tsx',
      'src/app/dashboard/reputation/reviews/page.tsx'
    ]) {
      const src = readFileSync(file, 'utf8');
      expect(src, file).not.toMatch(
        /star[s]?[ -]?filter|minRating|filter by (star|rating)|rating[_ ]?gate/i
      );
    }
  });

  it('SPEC-DEMO-A9 the seeded demo has one queued request per completed job', async () => {
    const [{ n }] = await tdb.admin`select count(*)::int n from review_requests
      where tenant_id = ${tenantId} and source = 'job' and source_ref in
        (select id from deals where tenant_id = ${tenantId}
         and external_id like 'sample-deal-job-%')`;
    expect(Number(n)).toBe(18);
  });
});

describe('SPEC-DEMO-A4 and A7 the flows send nothing', () => {
  it('SPEC-DEMO-A4 a simulated form lead is drafted, the gate denies, and the message stays queued', async () => {
    const lead = await simulateFormLead(owner(), { seq: 7 }, { ...opts, now });
    expect(lead.gate).toBe('denied');
    expect(lead.gateReason).toBeTruthy();
    const [m] = await tdb.admin`select status, provider_message_id, sent_at, body, to_address
      from messages where id = ${lead.messageId}`;
    expect(m).toMatchObject({ status: 'queued', provider_message_id: null, sent_at: null });
    expect(m!.body).toContain('free design consultation');
    expect(String(m!.to_address)).toMatch(/^\+1[2-9]\d\d5550\d{3}$/);
    const [c] =
      await tdb.admin`select last_name, primary_email from contacts where id = ${lead.contactId}`;
    expect(c!.last_name).toMatch(/^[A-Z]\.$/);
    expect(c!.primary_email).toMatch(/@example\.com$/);
    const [{ n }] = await tdb.admin`select count(*)::int n from activities
      where contact_id = ${lead.contactId} and summary like 'blocked:%'`;
    expect(Number(n)).toBe(1);
  });

  it('SPEC-DEMO-A4 across every flow, no provider adapter and no network call was made', () => {
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });

  it('SPEC-DEMO-A7 nothing in the tenant is sent, delivered or has a provider id', async () => {
    const [{ n }] = await tdb.admin`select count(*)::int n from messages
      where tenant_id = ${tenantId} and (status <> 'queued' or provider_message_id is not null or sent_at is not null)`;
    expect(Number(n)).toBe(0);
    const [{ r }] = await tdb.admin`select count(*)::int r from review_requests
      where tenant_id = ${tenantId} and (status <> 'queued' or sent_at is not null)`;
    expect(Number(r)).toBe(0);
  });
});
