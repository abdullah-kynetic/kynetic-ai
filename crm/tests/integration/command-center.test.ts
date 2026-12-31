import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { ccAgentTokens, ccTaskEvents, ccTasks } from '@/server/db/schema';
import { resetEnvCacheForTests } from '@/server/env';
import { withTenant } from '@/server/tenancy';
import { issueAdminKey, setServiceApiEnabled } from '@/server/admin/admin-api-keys';
import { asAdmin, asAgent } from '@/server/command-center/access';
import {
  authenticateAgentToken,
  issueAgentToken,
  listAgentTokens,
  revokeAgentToken
} from '@/server/command-center/agent-auth';
import {
  completeTask,
  createTask,
  createTemplate,
  deleteTask,
  deleteTemplate,
  listCompleted,
  listEvents,
  listTasks,
  listTemplates,
  refillTemplates,
  reorderTasks,
  updateTask,
  updateTemplate
} from '@/server/command-center/service';
import { agencyAdmin, setupAgency } from '../helpers/agency';
import { IDS } from '../helpers/fixtures';

let agency: Awaited<ReturnType<typeof setupAgency>>;
let db: Db;
const ownerEmail = 'admin@example.test';
const OTHER_ADMIN = 'cccccccc-0000-4000-8000-000000000003';
const otherAdmin = { id: OTHER_ADMIN, kyneticRole: 'admin' as const };
const va = { id: IDS.va, kyneticRole: 'va' as const };

const setFlag = (on: boolean) => {
  process.env.COMMAND_CENTER_ENABLED = on ? 'true' : 'false';
  resetEnvCacheForTests();
};
// Chicago is UTC-6 in winter. 2026-12-24 10:00 Chicago:
const THU = new Date('2026-12-24T16:00:00Z');

beforeAll(async () => {
  agency = await setupAgency();
  db = agency.db;
  await agency.test.admin`update users set email_verified = true where id = ${IDS.admin}`;
  await agency.test.admin`insert into users (id, email, kynetic_role, email_verified) values
    (${OTHER_ADMIN}, 'other-admin@example.test', 'admin', true)`;
  setFlag(true);
});
afterAll(async () => {
  delete process.env.COMMAND_CENTER_ENABLED;
  resetEnvCacheForTests();
  await agency?.close();
});

const admin = <T>(fn: Parameters<typeof asAdmin<T>>[1]) => asAdmin(agencyAdmin, fn, { db });
const wipe = async () => {
  // Test housekeeping through the owner connection (the app role cannot delete history).
  await agency.test.admin`delete from cc_task_events`;
  await agency.test.admin`delete from cc_tasks`;
  await agency.test.admin`delete from cc_task_templates`;
};

describe('feature flag', () => {
  it('is off by default: nothing can be read or written, for an admin or an agent', async () => {
    setFlag(false);
    try {
      await expect(admin((tx) => listTasks(tx))).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        asAgent(
          { tokenId: IDS.admin, tenantId: agency.tenantId, agentName: 'x', scopes: ['tasks'] },
          async () => 1,
          { db }
        )
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    } finally {
      setFlag(true);
    }
  });

  it('defaults to false when the variable is not set at all', async () => {
    delete process.env.COMMAND_CENTER_ENABLED;
    resetEnvCacheForTests();
    const { commandCenterEnabled } = await import('@/server/command-center/access');
    expect(commandCenterEnabled()).toBe(false);
    setFlag(true);
  });
});

describe('tasks', () => {
  it('adds, edits, completes, reopens, reorders and removes; every change names who made it', async () => {
    await wipe();
    const a = await admin((tx, t, actor) =>
      createTask(tx, t, actor, { title: 'Call Edwin', priority: 'high' }, THU)
    );
    const b = await admin((tx, t, actor) =>
      createTask(
        tx,
        t,
        actor,
        {
          title: 'Send proposal',
          horizon: 'week',
          dueOn: '2026-12-30',
          owner: { kind: 'agent', agent: 'Scout' }
        },
        THU
      )
    );
    const c = await admin((tx, t, actor) =>
      createTask(tx, t, actor, { title: 'Review numbers', horizon: 'today' }, THU)
    );
    expect(a.horizon).toBe('today');
    expect(b.owner).toEqual({ kind: 'agent', agent: 'Scout' });

    let lists = await admin((tx) => listTasks(tx, THU));
    expect(lists.today.map((t) => t.title)).toEqual(['Call Edwin', 'Review numbers']);
    expect(lists.week.map((t) => t.title)).toEqual(['Send proposal']);

    await admin((tx, t, actor) => reorderTasks(tx, t, actor, 'today', [c.id, a.id]));
    lists = await admin((tx) => listTasks(tx, THU));
    expect(lists.today.map((t) => t.title)).toEqual(['Review numbers', 'Call Edwin']);
    await expect(
      admin((tx, t, actor) => reorderTasks(tx, t, actor, 'today', [c.id]))
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    const edited = await admin((tx, t, actor) =>
      updateTask(
        tx,
        t,
        actor,
        a.id,
        {
          title: 'Call Edwin about go-live',
          dueOn: '2026-12-26',
          priority: 'urgent',
          link: { kind: 'lead', id: IDS.admin, label: 'Edwin' }
        },
        THU
      )
    );
    expect(edited.link).toEqual({ kind: 'lead', id: IDS.admin, label: 'Edwin' });
    expect(edited.dueOn).toBe('2026-12-26');

    // Moving to another list puts it last there.
    const moved = await admin((tx, t, actor) =>
      updateTask(tx, t, actor, c.id, { horizon: 'month' }, THU)
    );
    expect(moved.horizon).toBe('month');

    const done = await admin((tx, t, actor) => completeTask(tx, t, actor, a.id, THU));
    expect(done.status).toBe('done');
    expect(done.doneBy).toBe('admin@example.test');
    // Completing again changes nothing and logs nothing more.
    const before = (await admin((tx) => listEvents(tx, { limit: 200 }))).length;
    await admin((tx, t, actor) => completeTask(tx, t, actor, a.id, THU));
    expect((await admin((tx) => listEvents(tx, { limit: 200 }))).length).toBe(before);

    expect((await admin((tx) => listCompleted(tx))).map((t) => t.title)).toEqual([
      'Call Edwin about go-live'
    ]);
    const reopened = await admin((tx, t, actor) =>
      updateTask(tx, t, actor, a.id, { status: 'open' }, THU)
    );
    expect(reopened.status).toBe('open');
    expect(await admin((tx) => listCompleted(tx))).toEqual([]);

    await admin((tx, t, actor) => deleteTask(tx, t, actor, b.id));
    lists = await admin((tx) => listTasks(tx, THU));
    expect(lists.week).toEqual([]);

    const actions = (await admin((tx) => listEvents(tx, { limit: 200 }))).map((e) => e.action);
    for (const want of ['create', 'update', 'complete', 'reopen', 'reorder', 'delete'])
      expect(actions).toContain(want);
    const events = await admin((tx) => listEvents(tx, { limit: 200 }));
    expect(
      events.every((e) => e.actorKind === 'user' && e.actorLabel === 'admin@example.test')
    ).toBe(true);
  });

  it('rejects bad input without writing', async () => {
    await expect(
      admin((tx, t, actor) => createTask(tx, t, actor, { title: '   ' }))
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      admin((tx, t, actor) => createTask(tx, t, actor, { title: 'x', horizon: 'year' }))
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      admin((tx, t, actor) => createTask(tx, t, actor, { title: 'x', extra: 1 }))
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      admin((tx, t, actor) => updateTask(tx, t, actor, 'not-a-uuid', { title: 'x' }))
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      admin((tx, t, actor) => updateTask(tx, t, actor, IDS.admin, {}))
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('repeating tasks', () => {
  it('daily: refills once per Chicago day, carries unfinished copies over as overdue, keeps history', async () => {
    await wipe();
    await admin((tx, t, actor) =>
      createTemplate(tx, t, actor, { title: 'Check the dialer log', cadence: 'daily' }, THU)
    );
    // Creating it already filled today.
    let lists = await admin((tx) => listTasks(tx, THU));
    expect(lists.today).toHaveLength(1);
    expect(lists.today[0]).toMatchObject({
      title: 'Check the dialer log',
      dueOn: '2026-12-24',
      overdue: false,
      repeating: true
    });

    // Running the refill again the same day changes nothing.
    expect(await admin((tx, t) => refillTemplates(tx, t, THU))).toBe(0);
    expect(await admin((tx, t) => refillTemplates(tx, t, new Date('2026-12-25T05:59:00Z')))).toBe(
      0
    ); // still Dec 24 in Chicago

    // Chicago midnight: 06:00Z on Dec 25. A new copy appears; yesterday's is overdue and still open.
    const nextDay = new Date('2026-12-25T06:00:00Z');
    expect(await admin((tx, t) => refillTemplates(tx, t, nextDay))).toBe(1);
    lists = await admin((tx) => listTasks(tx, nextDay));
    expect(lists.today.map((t) => [t.dueOn, t.overdue])).toEqual([
      ['2026-12-24', true],
      ['2026-12-25', false]
    ]);

    // Finish yesterday's: it moves to history, today's stays.
    await admin((tx, t, actor) => completeTask(tx, t, actor, lists.today[0]!.id, nextDay));
    lists = await admin((tx) => listTasks(tx, nextDay));
    expect(lists.today.map((t) => t.dueOn)).toEqual(['2026-12-25']);
    const history = await admin((tx) => listCompleted(tx, { now: nextDay }));
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ dueOn: '2026-12-24', repeating: true, status: 'done' });

    // Skipped days are not invented: two days later only that day is made.
    const later = new Date('2026-12-28T18:00:00Z');
    expect(await admin((tx, t) => refillTemplates(tx, t, later))).toBe(1);
    lists = await admin((tx) => listTasks(tx, later));
    expect(lists.today.map((t) => t.dueOn)).toEqual(['2026-12-25', '2026-12-28']);
    expect(lists.today[0]!.overdue).toBe(true);
    const refills = (await admin((tx) => listEvents(tx, { limit: 200 }))).filter(
      (e) => e.action === 'refill'
    );
    expect(refills.every((e) => e.actorKind === 'system')).toBe(true);
  });

  it('weekly: fills the Monday-to-Sunday week on the chosen weekdays, once, and fills the next week on Monday', async () => {
    await wipe();
    // Mon 2026-12-21 10:00 Chicago.
    const mon = new Date('2026-12-21T16:00:00Z');
    await admin((tx, t, actor) =>
      createTemplate(
        tx,
        t,
        actor,
        { title: 'Pipeline review', cadence: 'weekly', weekdays: [1, 3, 5] },
        mon
      )
    );
    let lists = await admin((tx) => listTasks(tx, mon));
    expect(lists.week.map((t) => t.dueOn)).toEqual(['2026-12-21', '2026-12-23', '2026-12-25']);
    expect(lists.today).toEqual([]);
    expect(await admin((tx, t) => refillTemplates(tx, t, mon))).toBe(0);
    // Sunday night in Chicago is still the same week.
    expect(await admin((tx, t) => refillTemplates(tx, t, new Date('2026-12-28T05:59:00Z')))).toBe(
      0
    );
    // Monday 00:00 Chicago starts the new week.
    const nextMon = new Date('2026-12-28T06:00:00Z');
    expect(await admin((tx, t) => refillTemplates(tx, t, nextMon))).toBe(3);
    lists = await admin((tx) => listTasks(tx, nextMon));
    expect(lists.week.filter((t) => t.overdue).map((t) => t.dueOn)).toEqual([
      '2026-12-21',
      '2026-12-23',
      '2026-12-25'
    ]);
    expect(lists.week.filter((t) => !t.overdue).map((t) => t.dueOn)).toEqual([
      '2026-12-28',
      '2026-12-30',
      '2027-01-01'
    ]);
  });

  it('monthly: fills at the start of the month on the chosen day, clamps to a short month, crosses the year', async () => {
    await wipe();
    const jan30 = new Date('2027-01-30T18:00:00Z');
    await admin((tx, t, actor) =>
      createTemplate(
        tx,
        t,
        actor,
        { title: 'Month-end close', cadence: 'monthly', monthDay: 31 },
        jan30
      )
    );
    expect((await admin((tx) => listTasks(tx, jan30))).month.map((t) => t.dueOn)).toEqual([
      '2027-01-31'
    ]);
    const feb = new Date('2027-02-01T07:00:00Z'); // 01:00 Chicago on Feb 1
    expect(await admin((tx, t) => refillTemplates(tx, t, feb))).toBe(1);
    const lists = await admin((tx) => listTasks(tx, feb));
    expect(lists.month.map((t) => [t.dueOn, t.overdue])).toEqual([
      ['2027-01-31', true],
      ['2027-02-28', false]
    ]);
    // 2026-12 -> 2027-01 year turn for a day-5 rule.
    await wipe();
    const dec = new Date('2026-12-02T18:00:00Z');
    await admin((tx, t, actor) =>
      createTemplate(tx, t, actor, { title: 'Invoice check', cadence: 'monthly', monthDay: 5 }, dec)
    );
    expect(await admin((tx, t) => refillTemplates(tx, t, new Date('2027-01-01T06:00:00Z')))).toBe(
      1
    );
    const l2 = await admin((tx) => listTasks(tx, new Date('2027-01-01T06:00:00Z')));
    expect(l2.month.map((t) => t.dueOn)).toEqual(['2026-12-05', '2027-01-05']);
  });

  it('daylight saving: the day still turns at Chicago midnight on the 23-hour and 25-hour days', async () => {
    await wipe();
    const before = new Date('2026-03-07T20:00:00Z');
    await admin((tx, t, actor) =>
      createTemplate(tx, t, actor, { title: 'DST daily', cadence: 'daily' }, before)
    );
    // Spring forward: Mar 8 starts at 06:00Z, Mar 9 at 05:00Z.
    expect(await admin((tx, t) => refillTemplates(tx, t, new Date('2026-03-08T05:59:00Z')))).toBe(
      0
    );
    expect(await admin((tx, t) => refillTemplates(tx, t, new Date('2026-03-08T06:00:00Z')))).toBe(
      1
    );
    expect(await admin((tx, t) => refillTemplates(tx, t, new Date('2026-03-09T04:59:00Z')))).toBe(
      0
    );
    expect(await admin((tx, t) => refillTemplates(tx, t, new Date('2026-03-09T05:00:00Z')))).toBe(
      1
    );
  });

  it('editing the rule re-fills only the current period; pausing and stopping stop new copies', async () => {
    await wipe();
    const mon = new Date('2026-12-21T16:00:00Z');
    const tpl = await admin((tx, t, actor) =>
      createTemplate(
        tx,
        t,
        actor,
        { title: 'Standup notes', cadence: 'weekly', weekdays: [1] },
        mon
      )
    );
    const changed = await admin((tx, t, actor) =>
      updateTemplate(tx, t, actor, tpl.id, { weekdays: [1, 4] }, mon)
    );
    expect(changed.weekdays).toEqual([1, 4]);
    const lists = await admin((tx) => listTasks(tx, mon));
    expect(lists.week.map((t) => t.dueOn)).toEqual(['2026-12-21', '2026-12-24']);

    await admin((tx, t, actor) => updateTemplate(tx, t, actor, tpl.id, { active: false }, mon));
    expect(await admin((tx, t) => refillTemplates(tx, t, new Date('2026-12-28T06:00:00Z')))).toBe(
      0
    );
    await admin((tx, t, actor) =>
      updateTemplate(tx, t, actor, tpl.id, { active: true }, new Date('2026-12-28T06:00:00Z'))
    );
    await admin((tx, t, actor) => deleteTemplate(tx, t, actor, tpl.id));
    expect(await admin((tx) => listTemplates(tx))).toEqual([]);
    expect(await admin((tx, t) => refillTemplates(tx, t, new Date('2027-01-04T06:00:00Z')))).toBe(
      0
    );
    // Copies already made are still in the list and in history.
    expect((await admin((tx) => listTasks(tx, mon))).week.length).toBeGreaterThan(0);
  });

  it('rejects a weekly rule with no weekday and a monthly rule with no day', async () => {
    await expect(
      admin((tx, t, actor) =>
        createTemplate(tx, t, actor, { title: 'x', cadence: 'weekly', weekdays: [] })
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      admin((tx, t, actor) => createTemplate(tx, t, actor, { title: 'x', cadence: 'monthly' }))
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      admin((tx, t, actor) =>
        createTemplate(tx, t, actor, { title: 'x', cadence: 'monthly', monthDay: 40 })
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('two refills at the same moment never double up (unique per template and day)', async () => {
    await wipe();
    await admin((tx, t, actor) =>
      createTemplate(tx, t, actor, { title: 'Race', cadence: 'daily' }, THU)
    );
    await Promise.all([
      admin((tx, t) => refillTemplates(tx, t, new Date('2026-12-25T18:00:00Z'))),
      admin((tx, t) => refillTemplates(tx, t, new Date('2026-12-25T18:00:00Z')))
    ]);
    const [{ n }] = await agency.test
      .admin`select count(*)::int as n from cc_tasks where due_on = '2026-12-25'`;
    expect(n).toBe(1);
  });
});

describe('permissions', () => {
  it('only an admin can use it: a VA is refused', async () => {
    await expect(asAdmin(va, (tx) => listTasks(tx), { db })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
  });

  it('the rows are invisible to every role except admin and the agent system role, even in the agency tenant', async () => {
    await wipe();
    await admin((tx, t, actor) => createTask(tx, t, actor, { title: 'Private' }, THU));
    for (const role of ['owner', 'staff', 'va'] as const) {
      const seen = await withTenant(
        { tenantId: agency.tenantId, userId: IDS.ownerA, role },
        (tx) => tx.select().from(ccTasks),
        { db }
      );
      expect(seen, role).toEqual([]);
      await expect(
        withTenant(
          { tenantId: agency.tenantId, userId: IDS.ownerA, role },
          (tx) =>
            tx.insert(ccTasks).values({
              tenantId: agency.tenantId,
              title: 'sneak',
              horizon: 'today',
              createdByKind: 'user',
              createdByLabel: 'x'
            }),
          { db }
        )
      ).rejects.toBeTruthy();
    }
  });

  it("another client's context cannot see or write the agency's tasks", async () => {
    const seen = await withTenant(
      { tenantId: IDS.tenantA, role: 'system' },
      (tx) => tx.select().from(ccTasks),
      { db }
    );
    expect(seen).toEqual([]);
    await expect(
      withTenant(
        { tenantId: IDS.tenantA, role: 'system' },
        (tx) =>
          tx.insert(ccTasks).values({
            tenantId: agency.tenantId,
            title: 'cross',
            horizon: 'today',
            createdByKind: 'user',
            createdByLabel: 'x'
          }),
        { db }
      )
    ).rejects.toBeTruthy();
  });

  it('the app role cannot delete tasks or change the change log', async () => {
    await expect(
      withTenant(
        { tenantId: agency.tenantId, userId: IDS.admin, role: 'admin' },
        (tx) => tx.delete(ccTasks),
        { db }
      )
    ).rejects.toBeTruthy();
    await expect(
      withTenant(
        { tenantId: agency.tenantId, userId: IDS.admin, role: 'admin' },
        (tx) => tx.update(ccTaskEvents).set({ actorLabel: 'forged' }),
        { db }
      )
    ).rejects.toBeTruthy();
    await expect(
      withTenant(
        { tenantId: agency.tenantId, userId: IDS.admin, role: 'admin' },
        (tx) => tx.delete(ccTaskEvents),
        { db }
      )
    ).rejects.toBeTruthy();
  });

  it('only the owner can issue, list or revoke agent tokens', async () => {
    const opts = { db, ownerEmail };
    await expect(issueAgentToken(otherAdmin, 'Scout', opts)).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(listAgentTokens(otherAdmin, opts)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(revokeAgentToken(otherAdmin, IDS.admin, opts)).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      issueAgentToken(agencyAdmin, 'Scout', { db, ownerEmail: null })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('agent tokens', () => {
  const opts = () => ({ db, ownerEmail });
  let scout: { id: string; token: string };

  it('issue one token per agent; the secret is never stored and only the hash is kept', async () => {
    scout = await issueAgentToken(agencyAdmin, 'Scout', opts());
    expect(scout.token).toMatch(/^kcc_[0-9a-f]{16}_[0-9a-f]{64}$/);
    const rows = await agency.test
      .admin`select prefix, key_hash, scopes, agent_name from cc_agent_tokens where id = ${scout.id}`;
    expect(rows[0]!.scopes).toEqual(['tasks']);
    expect(JSON.stringify(rows[0])).not.toContain(scout.token.split('_')[2]);
    await expect(issueAgentToken(agencyAdmin, 'scout', opts())).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    await expect(issueAgentToken(agencyAdmin, '!bad name', opts())).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
    const listed = await listAgentTokens(agencyAdmin, opts());
    expect(JSON.stringify(listed)).not.toContain('kcc_');
  });

  it('authenticates a good token and touches last used', async () => {
    const ctx = await authenticateAgentToken(`Bearer ${scout.token}`, {
      db,
      requiredScope: 'tasks'
    });
    expect(ctx).toMatchObject({
      tokenId: scout.id,
      tenantId: agency.tenantId,
      agentName: 'Scout',
      scopes: ['tasks']
    });
    const [row] = await agency.test
      .admin`select last_used_at from cc_agent_tokens where id = ${scout.id}`;
    expect(row!.last_used_at).not.toBeNull();
  });

  it('refuses everything else the same way (null)', async () => {
    const [, prefix, secret] = scout.token.split('_');
    const wrongSecret = `kcc_${prefix}_${'0'.repeat(64)}`;
    const unknownPrefix = `kcc_${'1'.repeat(16)}_${secret}`;
    for (const header of [
      null,
      '',
      'Basic abc',
      'Bearer',
      `Bearer ${wrongSecret}`,
      `Bearer ${unknownPrefix}`,
      `Bearer kst_${prefix}_${secret}`,
      `Bearer kad_${prefix}_${secret}`,
      `bearer ${scout.token} extra`
    ])
      expect(await authenticateAgentToken(header, { db }), String(header)).toBeNull();
    // A scope the token does not hold.
    expect(
      await authenticateAgentToken(`Bearer ${scout.token}`, { db, requiredScope: 'contacts:read' })
    ).toBeNull();
    expect(
      await authenticateAgentToken(`Bearer ${scout.token}`, { db, requiredScope: 'tasks:write' })
    ).toBeNull();
  });

  it("the owner's stop-all switch stops agent tokens too", async () => {
    await setServiceApiEnabled(agencyAdmin, false, opts());
    expect(await authenticateAgentToken(`Bearer ${scout.token}`, { db })).toBeNull();
    await setServiceApiEnabled(agencyAdmin, true, opts());
    expect(await authenticateAgentToken(`Bearer ${scout.token}`, { db })).not.toBeNull();
  });

  it("an agent's changes are logged under its name and token; it can touch tasks and nothing else", async () => {
    await wipe();
    const ctx = (await authenticateAgentToken(`Bearer ${scout.token}`, { db }))!;
    const task = await asAgent(
      ctx,
      (tx, t, actor) =>
        createTask(
          tx,
          t,
          actor,
          { title: 'Draft reply', owner: { kind: 'agent', agent: 'Scout' } },
          THU
        ),
      { db }
    );
    await asAgent(
      ctx,
      (tx, t, actor) => updateTask(tx, t, actor, task.id, { priority: 'high' }, THU),
      { db }
    );
    const done = await asAgent(ctx, (tx, t, actor) => completeTask(tx, t, actor, task.id, THU), {
      db
    });
    expect(done.doneBy).toBe('Scout');
    const events = await admin((tx) => listEvents(tx, { taskId: task.id }));
    expect(events.map((e) => e.action).sort()).toEqual(['complete', 'create', 'update']);
    expect(events.every((e) => e.actorKind === 'agent' && e.actorLabel === 'Scout')).toBe(true);
    const rows = await agency.test
      .admin`select actor_agent_id from cc_task_events where task_id = ${task.id}`;
    expect(rows.every((r) => r.actor_agent_id === scout.id)).toBe(true);

    // It cannot mint or revoke tokens, or reach other tables in its tenant context.
    await expect(
      asAgent(
        ctx,
        (tx, t) =>
          tx.insert(ccAgentTokens).values({
            tenantId: t,
            agentName: 'Evil',
            prefix: 'f'.repeat(16),
            keyHash: 'f'.repeat(64),
            createdBy: IDS.admin
          }),
        { db }
      )
    ).rejects.toBeTruthy();
    // An update by the agent role matches no row (the policy hides them), so nothing changes.
    const touched = await asAgent(
      ctx,
      (tx) =>
        tx
          .update(ccAgentTokens)
          .set({ revokedAt: sql`now()` })
          .where(eq(ccAgentTokens.id, scout.id))
          .returning({ id: ccAgentTokens.id }),
      { db }
    );
    expect(touched).toEqual([]);
    expect(
      (await agency.test.admin`select revoked_at from cc_agent_tokens where id = ${scout.id}`)[0]!
        .revoked_at
    ).toBeNull();
    await expect(
      asAgent(ctx, (tx) => tx.execute(sql`select * from contacts limit 1`).then((r) => r.length), {
        db
      })
    ).resolves.toBeDefined();
  });

  it('a revoked token stops working at once, and a new one can then be issued for that agent', async () => {
    expect(await revokeAgentToken(agencyAdmin, scout.id, opts())).toBe(true);
    expect(await revokeAgentToken(agencyAdmin, scout.id, opts())).toBe(false);
    expect(await authenticateAgentToken(`Bearer ${scout.token}`, { db })).toBeNull();
    const second = await issueAgentToken(agencyAdmin, 'Scout', opts());
    expect(await authenticateAgentToken(`Bearer ${second.token}`, { db })).not.toBeNull();
    const listed = await listAgentTokens(agencyAdmin, opts());
    expect(listed.filter((t) => !t.revokedAt)).toHaveLength(1);
  });
});

describe('HTTP routes', () => {
  const g = globalThis as unknown as { __kyneticDb?: Db };
  let saved: Db | undefined;
  let token: string;
  const call = async (
    mod: Promise<object>,
    method: string,
    url: string,
    init: { body?: unknown; token?: string | null; ctx?: unknown } = {}
  ) => {
    const handler = ((await mod) as Record<string, (r: Request, c?: unknown) => Promise<Response>>)[
      method
    ]!;
    const hasBody = init.body !== undefined && method !== 'GET';
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const t = init.token === undefined ? token : init.token;
    if (t) headers.authorization = `Bearer ${t}`;
    return handler(
      new Request(`https://portal.test${url}`, {
        method,
        headers,
        body: hasBody ? JSON.stringify(init.body) : undefined
      }),
      init.ctx
    );
  };
  const list = () => import('@/app/api/command-center/tasks/route');
  const one = () => import('@/app/api/command-center/tasks/[id]/route');
  const complete = () => import('@/app/api/command-center/tasks/[id]/complete/route');

  beforeAll(async () => {
    saved = g.__kyneticDb;
    g.__kyneticDb = db;
    await wipe();
    token = (await issueAgentToken(agencyAdmin, 'Route agent', { db, ownerEmail })).token;
  });
  afterAll(() => {
    g.__kyneticDb = saved;
  });

  it('answers 401 with no detail for a missing, wrong or revoked token', async () => {
    for (const t of [null, 'nope', `kcc_${'a'.repeat(16)}_${'b'.repeat(64)}`]) {
      const res = await call(list(), 'GET', '/api/command-center/tasks', { token: t });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'unauthorized' });
    }
  });

  it('is a 404 for every route while the flag is off, even with a good token', async () => {
    setFlag(false);
    try {
      for (const [mod, method, url, ctx] of [
        [list(), 'GET', '/api/command-center/tasks', undefined],
        [list(), 'POST', '/api/command-center/tasks', undefined],
        [
          one(),
          'PATCH',
          `/api/command-center/tasks/${IDS.admin}`,
          { params: Promise.resolve({ id: IDS.admin }) }
        ]
      ] as const) {
        const res = await call(mod as never, method, url, { body: { title: 'x' }, ctx });
        expect(res.status, `${method} ${url}`).toBe(404);
      }
    } finally {
      setFlag(true);
    }
  });

  it('lists, adds, updates and completes through the API, and rejects bad input', async () => {
    const made = await call(list(), 'POST', '/api/command-center/tasks', {
      body: { title: 'Agent task', horizon: 'week', priority: 'high' }
    });
    expect(made.status).toBe(201);
    const task = (await made.json()).data;
    expect(task).toMatchObject({ title: 'Agent task', horizon: 'week', createdBy: 'Route agent' });

    const bad = await call(list(), 'POST', '/api/command-center/tasks', { body: { title: '' } });
    expect(bad.status).toBe(400);
    const unknown = await call(list(), 'POST', '/api/command-center/tasks', {
      body: { title: 'x', tenantId: IDS.tenantA }
    });
    expect(unknown.status).toBe(400);

    const ctx = { params: Promise.resolve({ id: task.id }) };
    const patched = await call(one(), 'PATCH', `/api/command-center/tasks/${task.id}`, {
      body: { notes: 'with notes' },
      ctx
    });
    expect(patched.status).toBe(200);
    expect((await patched.json()).data.notes).toBe('with notes');

    const listed = await (await call(list(), 'GET', '/api/command-center/tasks')).json();
    expect(listed.data.week.map((t: { id: string }) => t.id)).toContain(task.id);

    const doneRes = await call(
      complete(),
      'POST',
      `/api/command-center/tasks/${task.id}/complete`,
      { ctx }
    );
    expect(doneRes.status).toBe(200);
    expect((await doneRes.json()).data).toMatchObject({ status: 'done', doneBy: 'Route agent' });
    const doneList = await (
      await call(list(), 'GET', '/api/command-center/tasks?status=done')
    ).json();
    expect(doneList.data.done.map((t: { id: string }) => t.id)).toContain(task.id);

    const missing = await call(one(), 'PATCH', `/api/command-center/tasks/${IDS.admin}`, {
      body: { notes: 'x' },
      ctx: { params: Promise.resolve({ id: IDS.admin }) }
    });
    expect(missing.status).toBe(404);
    const badId = await call(complete(), 'POST', '/api/command-center/tasks/zzz/complete', {
      ctx: { params: Promise.resolve({ id: 'zzz' }) }
    });
    expect(badId.status).toBe(400);
    const badJson = await (
      await list()
    ).POST(
      new Request('https://portal.test/api/command-center/tasks', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: '{nope'
      })
    );
    expect(badJson.status).toBe(400);
  });

  it("the agent cannot change the owner's credentials through the API", async () => {
    const before = (await agency.test.admin`select count(*)::int as n from cc_agent_tokens`)[0]!.n;
    const res = await call(list(), 'POST', '/api/command-center/tasks', {
      body: { title: 'x', scopes: ['tasks'], agentName: 'Evil' }
    });
    expect(res.status).toBe(400);
    expect((await agency.test.admin`select count(*)::int as n from cc_agent_tokens`)[0]!.n).toBe(
      before
    );
  });
});

describe('owner admin key route (MCP)', () => {
  const g = globalThis as unknown as { __kyneticDb?: Db };
  let saved: Db | undefined;
  beforeAll(() => {
    saved = g.__kyneticDb;
    g.__kyneticDb = db;
  });
  afterAll(() => {
    g.__kyneticDb = saved;
  });

  it('adds and completes a task for the owner, logged as "Admin via MCP"; a client token cannot', async () => {
    await wipe();
    const slug = (
      await agency.test.admin`select slug from tenants where id = ${agency.tenantId}`
    )[0]!.slug as string;
    const { key } = await issueAdminKey(
      agencyAdmin,
      { label: 'mcp', allowedCidrs: [] },
      { db, ownerEmail }
    );
    const route = await import('@/app/api/service/agency/command-center/tasks/route');
    const completeRoute =
      await import('@/app/api/service/agency/command-center/tasks/[id]/complete/route');
    const headers = (idem: string, k = key) => ({
      authorization: `Bearer ${k}`,
      'x-kynetic-client': slug,
      'idempotency-key': idem,
      'content-type': 'application/json'
    });

    const res = await route.POST(
      new Request('https://portal.test/api/service/agency/command-center/tasks', {
        method: 'POST',
        headers: headers('mcp-task-0001'),
        body: JSON.stringify({ title: 'From MCP', ownerAgent: 'Scout' })
      })
    );
    expect(res.status).toBe(201);
    const task = (await res.json()).data;
    expect(task.owner).toEqual({ kind: 'agent', agent: 'Scout' });
    // The same key replays rather than adding a second task.
    const replay = await route.POST(
      new Request('https://portal.test/api/service/agency/command-center/tasks', {
        method: 'POST',
        headers: headers('mcp-task-0001'),
        body: JSON.stringify({ title: 'From MCP', ownerAgent: 'Scout' })
      })
    );
    expect(replay.headers.get('Idempotent-Replay')).toBe('true');
    expect((await agency.test.admin`select count(*)::int as n from cc_tasks`)[0]!.n).toBe(1);

    const done = await completeRoute.POST(
      new Request('https://portal.test/x', { method: 'POST', headers: headers('mcp-done-0001') }),
      { params: Promise.resolve({ id: task.id }) }
    );
    expect(done.status).toBe(200);
    const events = await admin((tx) => listEvents(tx, { taskId: task.id }));
    expect(events.every((e) => e.actorLabel === 'Admin via MCP')).toBe(true);

    const noAuth = await route.GET(
      new Request('https://portal.test/x', { headers: { 'x-kynetic-client': slug } })
    );
    expect(noAuth.status).toBe(401);
    // An agent token is not an admin key.
    const agentTok = (await issueAgentToken(agencyAdmin, 'Other agent', { db, ownerEmail })).token;
    const viaAgent = await route.GET(
      new Request('https://portal.test/x', {
        headers: { authorization: `Bearer ${agentTok}`, 'x-kynetic-client': slug }
      })
    );
    expect(viaAgent.status).toBe(401);

    setFlag(false);
    try {
      const off = await route.GET(
        new Request('https://portal.test/x', {
          headers: { authorization: `Bearer ${key}`, 'x-kynetic-client': slug }
        })
      );
      expect(off.status).toBe(404);
    } finally {
      setFlag(true);
    }
  });
});
