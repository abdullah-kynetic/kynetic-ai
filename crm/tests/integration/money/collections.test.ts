import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  approveCollectionAction,
  listCollectionCases,
  moveCollectionCase,
  runCollectionsSweep,
  sendCollectionAction,
  updateCollectionPolicy
} from '@/server/collections';
import { recordManualPayment } from '@/server/invoices';
import { stopJobs } from '@/server/jobs';
import { ctx, IDS } from '../../helpers/fixtures';
import { NIGHT, NOON, setupMoney, type MoneyEnv } from '../../helpers/money';
import {
  actionsFor,
  DAY,
  enableCollections,
  overdueInvoice,
  senders
} from '../../helpers/collections';

// SPEC-3-09 collections: send-time checks, payments, disputes, caps, isolation and idempotency.
// Stub email and SMS providers only; the gate runs for real with OUTBOUND_ENABLED forced on in the call.

let env: MoneyEnv;
const s = senders();
const owner = ctx.ownerA();
const sweep = (now = NOON) => runCollectionsSweep(IDS.tenantA, { db: env.appDb, now });
const send = (id: string, now = NOON) => sendCollectionAction(IDS.tenantA, id, s.deps(env, now));
const approve = (id: string, body?: unknown) =>
  approveCollectionAction(owner, id, body ?? {}, { db: env.appDb });
const policy = (p: unknown) => updateCollectionPolicy(owner, p, { db: env.appDb });

/** Drafts the first reminder for a fresh overdue invoice and returns the invoice and the action. */
async function drafted(opts: { consent?: 'sms' | 'email' | null } = {}) {
  const inv = await overdueInvoice(env, opts);
  await sweep();
  const [a] = await actionsFor(env, inv.id);
  return { inv, action: a! };
}

beforeAll(async () => {
  env = await setupMoney();
  await enableCollections(env);
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});

describe('SPEC-3-09 collections', () => {
  it('SPEC-3-09-A3 a send-time gate refusal (quiet hours, DNC, no consent) blocks and reschedules', async () => {
    // Quiet hours apply to calls and texts, so this case uses the SMS channel.
    await policy({ channels: ['sms'] });
    const { inv, action } = await drafted({ consent: 'sms' });
    expect(action.channel).toBe('sms');
    await approve(action.id);
    // Late evening for the customer.
    expect(await send(action.id, NIGHT)).toBe('blocked');
    let [a] = await actionsFor(env, inv.id);
    expect(a!.status).toBe('blocked');
    expect(a!.retry_at).not.toBeNull();
    expect(a!.gate_decision).toMatchObject({ status: 'blocked', reason: 'quiet_hours' });
    expect(s.sms.sent).toHaveLength(0);
    // The sweep hands it back once its retry time has come, and then the gate lets it through.
    const later = new Date(Date.parse(a!.retry_at) + 60_000);
    expect((await sweep(later)).toSend).toContain(action.id);
    expect(await send(action.id, later)).toBe('sent');
    expect(s.sms.sent).toHaveLength(1);

    // A contact with email consent only: the text is refused at send time.
    const noSms = await drafted({ consent: 'email' });
    await approve(noSms.action.id);
    expect(await send(noSms.action.id)).toBe('blocked');
    [a] = await actionsFor(env, noSms.inv.id);
    expect(a!.status).toBe('blocked');
    expect(s.sms.sent).toHaveLength(1);

    // A number on the do-not-contact list: refused too, even with consent.
    const dnc = await drafted({ consent: 'sms' });
    await env.tdb.admin`insert into dnc_entries (tenant_id, e164, source)
      select tenant_id, primary_phone_e164, 'staff' from contacts where id = ${dnc.inv.contactId}`;
    await approve(dnc.action.id);
    expect(await send(dnc.action.id)).toBe('blocked');
    [a] = await actionsFor(env, dnc.inv.id);
    expect(a!.gate_decision).toMatchObject({ status: 'blocked', reason: 'internal_dnc' });
    expect(s.sms.sent).toHaveLength(1);
    await policy({ channels: ['email'] });
  });

  it('SPEC-3-09-A4 a payment between approval and send cancels the send', async () => {
    // Recorded payment: the reminder waiting is cancelled in the payment's own transaction.
    const one = await drafted();
    await approve(one.action.id);
    await recordManualPayment(
      owner,
      one.inv.id,
      { amountMinor: 100000, method: 'check', idempotencyKey: 'collections-paid-0001' },
      { db: env.appDb }
    );
    expect(await send(one.action.id)).toBe('not_ready');
    const [a] = await actionsFor(env, one.inv.id);
    expect(a).toMatchObject({ status: 'cancelled', case_status: 'closed' });

    // A payment the portal has not processed yet still stops the send: it re-reads the invoice first.
    const two = await drafted();
    await approve(two.action.id);
    await env.tdb
      .admin`update invoices set status = 'paid', amount_paid_minor = total_minor where id = ${two.inv.id}`;
    const before = s.email.sent.length;
    expect(await send(two.action.id)).toBe('cancelled');
    expect(s.email.sent).toHaveLength(before);
    const [b] = await actionsFor(env, two.inv.id);
    expect(b!.gate_decision).toMatchObject({ reason: 'paid' });
  });

  it('SPEC-3-09-A5 dispute and pause stop all drafts and sends', async () => {
    const d = await drafted();
    const caseId = (
      await env.tdb.admin`select id from collection_cases where invoice_id = ${d.inv.id}`
    )[0]!.id;
    await moveCollectionCase(owner, caseId, 'dispute', { db: env.appDb });
    expect((await actionsFor(env, d.inv.id))[0]!.status).toBe('cancelled');
    await expect(approve(d.action.id)).resolves.toMatchObject({ toSend: false });
    expect(await send(d.action.id)).toBe('not_ready');
    // Weeks later the sweep still drafts nothing for a disputed case.
    await sweep(new Date(NOON.getTime() + 40 * DAY));
    expect(await actionsFor(env, d.inv.id)).toHaveLength(1);

    const p = await drafted();
    const pCase = (
      await env.tdb.admin`select id from collection_cases where invoice_id = ${p.inv.id}`
    )[0]!.id;
    await approve(p.action.id);
    await moveCollectionCase(owner, pCase, 'pause', { db: env.appDb });
    expect(await send(p.action.id)).toBe('not_ready');
    await sweep(new Date(NOON.getTime() + 40 * DAY));
    expect(await actionsFor(env, p.inv.id)).toHaveLength(1);
  });

  it('SPEC-3-09-A7 one reminder per 5 days and 5 per invoice; the owner can tighten but not loosen them', async () => {
    await expect(policy({ maxReminders: 6 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(policy({ minDaysBetween: 3 })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
    await expect(policy({ maxReminders: 3, minDaysBetween: 7 })).resolves.toMatchObject({
      maxReminders: 3,
      minDaysBetween: 7
    });
    await policy({ maxReminders: 5, minDaysBetween: 5 });

    const { inv, action } = await drafted();
    await approve(action.id);
    expect(await send(action.id)).toBe('sent');
    // A second reminder two days later is held until five days after the first.
    const caseRow = (
      await env.tdb.admin`select id from collection_cases where invoice_id = ${inv.id}`
    )[0]!;
    const [second] = await env.tdb
      .admin`insert into collection_actions (tenant_id, case_id, step, channel, body, status)
      values (${IDS.tenantA}, ${caseRow.id}, 2, 'email', 'Hi, a reminder about your invoice. Pay here: [pay link]', 'approved') returning id`;
    expect(await send(second!.id, new Date(NOON.getTime() + 2 * DAY))).toBe('blocked');
    const held = (await actionsFor(env, inv.id)).find((a) => a.step === 2)!;
    expect(held.gate_decision).toMatchObject({ reason: 'cadence_cap' });
    expect(new Date(held.retry_at).getTime()).toBe(NOON.getTime() + 5 * DAY);
    // Once five have gone out, nothing more is sent.
    await env.tdb
      .admin`update collection_cases set reminders_sent = 5, last_sent_at = ${new Date(NOON.getTime() - 30 * DAY)} where id = ${caseRow.id}`;
    expect(await send(second!.id, new Date(NOON.getTime() + 6 * DAY))).toBe('cancelled');
    expect((await actionsFor(env, inv.id)).find((a) => a.step === 2)!.gate_decision).toMatchObject({
      reason: 'cap_reached'
    });
  });

  it('SPEC-3-09-A8 another tenant cannot read or decide this tenant’s reminders, and staff cannot approve', async () => {
    const { action } = await drafted();
    await env.tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled)
      values (${IDS.tenantB}, 'collections', true) on conflict (tenant_id, module_key) do update set enabled = true`;
    const seen = JSON.stringify(await listCollectionCases(ctx.ownerB(), {}, { db: env.appDb }));
    expect(seen).not.toContain(action.id);
    expect(seen).not.toContain(IDS.tenantA);
    await expect(
      approveCollectionAction(ctx.ownerB(), action.id, {}, { db: env.appDb })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      approveCollectionAction(ctx.staffA(), action.id, {}, { db: env.appDb })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    // A service context (no user) cannot approve either.
    await expect(
      approveCollectionAction(
        { tenantId: IDS.tenantA, role: 'system' },
        action.id,
        {},
        { db: env.appDb }
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await listCollectionCases(owner, {}, { db: env.appDb })).length).toBeGreaterThan(0);
  });

  it('SPEC-3-09-A9 approving twice sends once', async () => {
    const { inv, action } = await drafted();
    const first = await approve(action.id);
    const second = await approve(action.id);
    expect(first.toSend).toBe(true);
    expect(second.toSend).toBe(false);
    const before = s.email.sent.length;
    const results = await Promise.all([send(action.id), send(action.id)]);
    expect(results.filter((r) => r === 'sent')).toHaveLength(1);
    expect(s.email.sent.length - before).toBe(1);
    expect((await actionsFor(env, inv.id))[0]!.status).toBe('sent');
  });

  it('an edited reminder with a banned phrase is refused', async () => {
    const { action } = await drafted();
    await expect(
      approve(action.id, { body: 'Pay now or we take legal action.' })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
