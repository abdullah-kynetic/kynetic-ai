import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { approveCollectionAction, updateCollectionPolicy } from '@/server/collections';
import { runCollectionsDaily } from '@/server/collections/jobs';
import { stopJobs } from '@/server/jobs';
import { ctx } from '../helpers/fixtures';
import { NOON, setupMoney, type MoneyEnv } from '../helpers/money';
import {
  actionsFor,
  DAY,
  enableCollections,
  overdueInvoice,
  senders
} from '../helpers/collections';

// SPEC-3-09-A1 and A2: the hourly collections job, end to end on the worker connection. Nothing goes out
// unless the owner has turned on the automatic first reminder; every later reminder waits for approval.

let env: MoneyEnv;
let worker: Db;
const owner = ctx.ownerA();

beforeAll(async () => {
  env = await setupMoney();
  worker = createDb(env.tdb.worker);
  await enableCollections(env);
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});

describe('SPEC-3-09 collections sequence', () => {
  it('SPEC-3-09-A2 with the default policy the job drafts for approval and sends nothing', async () => {
    const s = senders();
    const inv = await overdueInvoice(env);
    const r = await runCollectionsDaily({ ...s.deps(env, NOON), db: worker });
    expect(r).toMatchObject({ opened: 1, drafted: 1, sent: 0 });
    expect(await actionsFor(env, inv.id)).toMatchObject([{ step: 1, status: 'pending_approval' }]);
    expect(s.email.sent).toHaveLength(0);
    // Running again the same hour adds nothing.
    expect(await runCollectionsDaily({ ...s.deps(env, NOON), db: worker })).toMatchObject({
      drafted: 0,
      sent: 0
    });
    await env.tdb.admin`update collection_cases set status = 'closed' where invoice_id = ${inv.id}`;
  });

  it('SPEC-3-09-A2 with the automatic first reminder turned on, only that one goes out', async () => {
    await updateCollectionPolicy(owner, { firstReminderAuto: true }, { db: env.appDb });
    const s = senders();
    const inv = await overdueInvoice(env);
    const r = await runCollectionsDaily({ ...s.deps(env, NOON), db: worker });
    expect(r).toMatchObject({ drafted: 1, sent: 1 });
    expect(s.email.sent).toHaveLength(1);
    expect(s.email.sent[0]!.text).not.toContain('[pay link]');
    expect(s.email.sent[0]!.text).toContain('/i/');
    expect(await actionsFor(env, inv.id)).toMatchObject([{ step: 1, status: 'sent' }]);
  });

  it('SPEC-3-09-A1 the second overdue reminder is held for approval and not sent', async () => {
    const s = senders();
    const [{ id: invoiceId }] = await env.tdb
      .admin`select c.invoice_id as id from collection_cases c
      where c.status = 'open' order by c.opened_at desc limit 1`;
    // Seven days after the first reminder the second is drafted, and waits.
    const week = new Date(NOON.getTime() + 7 * DAY);
    const r = await runCollectionsDaily({ ...s.deps(env, week), db: worker });
    expect(r).toMatchObject({ drafted: 1, sent: 0 });
    const actions = await actionsFor(env, invoiceId);
    expect(actions.map((a) => [a.step, a.status])).toEqual([
      [1, 'sent'],
      [2, 'pending_approval']
    ]);
    expect(s.email.sent).toHaveLength(0);
    // Once the owner approves it, it goes out.
    const second = actions.find((a) => a.step === 2)!;
    await expect(
      approveCollectionAction(owner, second.id, {}, { db: env.appDb })
    ).resolves.toMatchObject({ toSend: true });
  });
});
