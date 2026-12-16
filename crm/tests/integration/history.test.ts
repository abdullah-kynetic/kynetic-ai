import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { getHistory, HISTORY_PAGE_SIZE } from '@/server/history';
import { maskText } from '@/server/history/mask';
import { ctx, IDS, seedTwoTenants, type SeededTenant } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let db: Db;
let a: SeededTenant;
let b: SeededTenant;
const adminCtx = (tenantId: string) => ({
  tenantId,
  userId: IDS.admin,
  role: 'admin' as const,
  readOnly: true
});
const vaCtx = (tenantId: string) => ({
  tenantId,
  userId: IDS.va,
  role: 'va' as const,
  readOnly: true
});

beforeAll(async () => {
  tdb = await createTestDatabase();
  ({ a, b } = await seedTwoTenants(tdb.admin));
  db = createDb(tdb.app);
  const s = tdb.admin;
  // A gate block with a rule version, an audit row, a decision, a run, and a phone number in text.
  await s`insert into activities (tenant_id, contact_id, type, summary, actor_type, occurred_at, meta)
    values (${IDS.tenantA}, ${a.contactId}, 'system', 'blocked: no_consent (sms)', 'system', now() - interval '3 minutes',
    ${s.json({ check: 'outbound_gate', channel: 'sms', allowed: false, reason: 'no_consent', ruleVersion: '2026-10-26-draft' })}
    )`;
  await s`insert into activities (tenant_id, contact_id, type, summary, actor_type, occurred_at)
    values (${IDS.tenantA}, ${a.contactId}, 'note', 'Called +1 (415) 555-0134 or jo@example.com', 'user', now() - interval '2 minutes')`;
  await s`insert into audit_log (tenant_id, actor_user_id, action, entity, entity_id, created_at)
    values (${IDS.tenantA}, ${IDS.admin}, 'contact.update', 'contact', ${a.contactId}, now() - interval '4 minutes')`;
  await s`insert into contact_decisions (tenant_id, event_id, contact_id, payload, payload_hash, created_at)
    values (${IDS.tenantA}, gen_random_uuid(), ${a.contactId},
    ${s.json({ contactId: a.contactId, channel: 'sms', decision: 'deny', reasonCode: 'no_consent', ruleVersion: '2026-10-26-draft', firedRule: 'consent' })},
    ${'a'.repeat(64)}, now() - interval '5 minutes')`;
  const [safe] =
    await s`insert into runs (tenant_id, kind, source, correlation_id, status, entity_type, entity_id, client_safe, started_at)
    values (${IDS.tenantA}, 'runs.test', 'user', gen_random_uuid(), 'ok', 'contact', ${a.contactId}, true, now() - interval '6 minutes') returning id`;
  await s`insert into runs (tenant_id, kind, source, correlation_id, status, entity_type, entity_id, client_safe, started_at)
    values (${IDS.tenantA}, 'runs.test.platform', 'job', gen_random_uuid(), 'failed', 'contact', ${a.contactId}, false, now() - interval '7 minutes')`;
  void safe;
});
afterAll(async () => {
  await tdb?.drop();
});

describe('SPEC-O2 history', () => {
  it('SPEC-O2-A1 a blocked text shows rule and version for staff and plain words for a client', async () => {
    const staff = await getHistory(
      adminCtx(IDS.tenantA),
      { entityType: 'contact', entityId: a.contactId },
      { db }
    );
    const blocked = staff.rows.find((r) => r.outcome === 'blocked' && r.source === 'activity');
    expect(blocked?.detail).toBe('Rule no_consent, version 2026-10-26-draft');
    const client = await getHistory(
      ctx.ownerA(),
      { entityType: 'contact', entityId: a.contactId },
      { db }
    );
    const cblocked = client.rows.find((r) => r.outcome === 'blocked' && r.source === 'activity');
    expect(cblocked?.title).toBe('Text not sent');
    expect(cblocked?.detail).toContain('has not agreed to get text messages');
    expect(cblocked?.reason).toBeNull();
    expect(cblocked?.ruleVersion).toBeNull();
    expect(JSON.stringify(client.rows)).not.toContain('no_consent');
  });

  it('SPEC-O2-A2 merges sources newest first with stable cursor paging', async () => {
    const page = await getHistory(
      adminCtx(IDS.tenantA),
      { entityType: 'contact', entityId: a.contactId },
      { db }
    );
    const times = page.rows.map((r) => r.at);
    expect(times).toEqual([...times].sort().reverse());
    const sources = new Set(page.rows.map((r) => r.source));
    expect(sources).toEqual(new Set(['activity', 'audit', 'decision', 'run']));
    // 120 extra activities: paging returns each exactly once.
    await tdb.admin`insert into activities (tenant_id, contact_id, type, summary, actor_type, occurred_at)
      select ${IDS.tenantA}::uuid, ${a.contactId}::uuid, 'system', 'bulk ' || g, 'system', now() - (g || ' seconds')::interval - interval '1 hour'
      from generate_series(1, 120) g`;
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const p = await getHistory(
        adminCtx(IDS.tenantA),
        { entityType: 'contact', entityId: a.contactId, cursor },
        { db }
      );
      expect(p.rows.length).toBeLessThanOrEqual(HISTORY_PAGE_SIZE);
      seen.push(...p.rows.map((r) => `${r.source}|${r.id}`));
      if (!p.nextCursor) break;
      cursor = p.nextCursor;
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBeGreaterThanOrEqual(124);
  });

  it('SPEC-O2-A3 tenant A cannot read tenant B history for a contact id of B', async () => {
    const r = await getHistory(
      ctx.ownerA(),
      { entityType: 'contact', entityId: b.contactId },
      { db }
    );
    expect(r.rows).toEqual([]);
    const staff = await getHistory(
      adminCtx(IDS.tenantA),
      { entityType: 'contact', entityId: b.contactId },
      { db }
    );
    expect(staff.rows).toEqual([]);
  });

  it('SPEC-O2-A4 a partner sees masked phone and email; owner unmask writes an audit row', async () => {
    const partner = await getHistory(
      vaCtx(IDS.tenantA),
      { entityType: 'contact', entityId: a.contactId },
      { db }
    );
    const note = partner.rows.find((r) => r.title.startsWith('Called'));
    expect(note?.title).not.toContain('555-0134');
    expect(note?.title).not.toContain('jo@example.com');
    expect(note?.title).toContain('j***@example.com');
    await expect(
      getHistory(
        vaCtx(IDS.tenantA),
        { entityType: 'contact', entityId: a.contactId, unmask: true },
        { db }
      )
    ).rejects.toThrow();
    const owner = await getHistory(
      adminCtx(IDS.tenantA),
      { entityType: 'contact', entityId: a.contactId, unmask: true },
      { db }
    );
    expect(owner.rows.find((r) => r.title.startsWith('Called'))?.title).toContain('jo@example.com');
    const [audited] =
      await tdb.admin`select count(*)::int as n from audit_log where action = 'history.unmask' and tenant_id = ${IDS.tenantA}`;
    expect(audited!.n).toBe(1);
  });

  it('SPEC-O2-A5 a client does not see non-client-safe runs', async () => {
    const client = await getHistory(
      ctx.ownerA(),
      { entityType: 'contact', entityId: a.contactId },
      { db }
    );
    const runs = client.rows.filter((r) => r.source === 'run');
    expect(runs).toHaveLength(1);
    expect(runs[0]!.detail).toBe('Status: ok');
    const staff = await getHistory(
      adminCtx(IDS.tenantA),
      { entityType: 'contact', entityId: a.contactId },
      { db }
    );
    expect(staff.rows.filter((r) => r.source === 'run')).toHaveLength(2);
    // a client sees no audit rows at all
    expect(client.rows.some((r) => r.source === 'audit')).toBe(false);
  });

  it('SPEC-O2-A6 one failing source still returns the others with a partial flag', async () => {
    const r = await getHistory(
      ctx.ownerA(),
      { entityType: 'contact', entityId: a.contactId },
      {
        db,
        loaders: {
          decision: async () => {
            throw new Error('boom');
          }
        }
      }
    );
    expect(r.failedSources).toEqual(['decision']);
    expect(r.rows.length).toBeGreaterThan(0);
  });

  it('SPEC-O2-A7 a merged contact history includes the merged record', async () => {
    const [loser] =
      await tdb.admin`insert into contacts (tenant_id, first_name, last_name, primary_email)
      values (${IDS.tenantA}, 'Old', 'Record', 'old@example.com') returning id`;
    await tdb.admin`insert into activities (tenant_id, contact_id, type, summary, actor_type)
      values (${IDS.tenantA}, ${loser!.id}, 'note', 'From the old record', 'user')`;
    await tdb.admin`update contacts set merged_into_id = ${a.contactId}, deleted_at = now() where id = ${loser!.id}`;
    const r = await getHistory(
      ctx.ownerA(),
      { entityType: 'contact', entityId: a.contactId },
      { db }
    );
    expect(r.rows.some((x) => x.title === 'From the old record')).toBe(true);
  });

  it('SPEC-O2-A1 the blocked filter keeps only refused sends', async () => {
    const r = await getHistory(
      adminCtx(IDS.tenantA),
      { entityType: 'contact', entityId: a.contactId, filter: 'blocked' },
      { db }
    );
    expect(r.rows.length).toBeGreaterThan(0);
    expect(r.rows.every((x) => x.outcome === 'blocked')).toBe(true);
  });

  it('SPEC-O2 maskText masks only phone and email', () => {
    expect(maskText('Hi ann@x.com 415-555-0134 on 2026-01-02, $1200')).toBe(
      'Hi a***@x.com ***34 on 2026-01-02, $1200'
    );
  });
});
