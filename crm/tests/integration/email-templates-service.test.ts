import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { runRetentionPurge } from '@/server/retention/purge';
import { issueServiceToken } from '@/server/service-auth';
import { GET as listRoute } from '@/app/api/service/email/templates/route';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let db: Db;
let token: string;

const auth = (t: string | null): Record<string, string> =>
  t ? { authorization: `Bearer ${t}` } : {};
const list = (t: string | null, query = '') =>
  listRoute(
    new Request(`http://localhost/api/service/email/templates${query}`, {
      headers: auth(t)
    })
  );

type Row = {
  id: string;
  name: string;
  kind: string;
  subject: string;
  blockCount: number;
};

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  // seedTwoTenants gives each business one marketing template named 'Seed template' and one click.
  await seedTwoTenants(tdb.admin);
  await tdb.admin`delete from tenant_modules where module_key = 'email_marketing' and tenant_id in (${IDS.tenantA}, ${IDS.tenantB})`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level) values
    (${IDS.tenantA}, 'email_marketing', true, ''), (${IDS.tenantB}, 'email_marketing', true, '')`;
  await tdb.admin`insert into email_templates (tenant_id, name, kind, subject, blocks) values
    (${IDS.tenantA}, 'Appointment note', 'system', 'Your visit', '[{"type":"heading","text":"Hi"},{"type":"text","text":"See you soon"}]'::jsonb)`;
  await tdb.admin`insert into email_templates (tenant_id, name, kind, subject, blocks, archived_at) values
    (${IDS.tenantA}, 'Old offer', 'marketing', 'Gone', '[{"type":"footer"}]'::jsonb, now())`;
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  token = (
    await issueServiceToken(
      ctx.ownerA(),
      { label: 'templates', scopes: ['email:templates:read'] },
      { db }
    )
  ).token;
});
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});

describe('read-only email template list for service tokens (SPEC-6-05 section 5)', () => {
  it("lists only this business's templates that are not archived, by name, without the body", async () => {
    const res = await list(token);
    expect(res.status).toBe(200);
    const rows = (await res.json()).data as Row[];
    expect(rows.map((r) => r.name)).toEqual(['Appointment note', 'Seed template']);
    expect(rows[0]).toMatchObject({
      kind: 'system',
      subject: 'Your visit',
      blockCount: 2
    });
    expect(rows[1]).toMatchObject({ kind: 'marketing', blockCount: 1 });
    expect(rows[0]).not.toHaveProperty('blocks');
    const [b] = await tdb.admin`select id from email_templates where tenant_id = ${IDS.tenantB}`;
    expect(rows.map((r) => r.id)).not.toContain(b!.id);
  });

  it('filters by kind and limit, and refuses an unknown filter', async () => {
    const system = (await (await list(token, '?kind=system')).json()).data as Row[];
    expect(system.map((r) => r.name)).toEqual(['Appointment note']);
    const one = (await (await list(token, '?limit=1')).json()).data as Row[];
    expect(one).toHaveLength(1);
    expect((await list(token, '?kind=bogus')).status).toBe(400);
    expect((await list(token, '?blocks=1')).status).toBe(400);
  });

  it('a token without the templates scope is refused like no token, and the module must be on', async () => {
    expect((await list(null)).status).toBe(401);
    const other = (
      await issueServiceToken(
        ctx.ownerA(),
        { label: 'broadcasts', scopes: ['email:broadcasts:read'] },
        { db }
      )
    ).token;
    expect((await list(other)).status).toBe(401);
    await tdb.admin`update tenant_modules set enabled = false where tenant_id = ${IDS.tenantA} and module_key = 'email_marketing'`;
    expect((await list(token)).status).not.toBe(200);
    await tdb.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'email_marketing'`;
  });

  it('records each read in the audit log without template content', async () => {
    const rows = await tdb.admin`
      select after from audit_log where tenant_id = ${IDS.tenantA} and entity = 'email_templates' and action = 'service.read'`;
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain('See you soon');
  });
});

describe('email click retention (SPEC-6-05 section 9: clicks kept 13 months)', () => {
  it('deletes clicks older than 13 months per business, keeps newer ones, and a rerun finds nothing', async () => {
    const now = new Date('2026-12-17T12:00:00Z');
    for (const t of [IDS.tenantA, IDS.tenantB]) {
      await tdb.admin`insert into email_clicks (tenant_id, message_id, url, user_agent_class, clicked_at) values
        (${t}, gen_random_uuid(), 'https://old.example.com', 'human', '2025-11-16T00:00:00Z'),
        (${t}, gen_random_uuid(), 'https://edge.example.com', 'human', '2025-11-18T00:00:00Z')`;
    }
    const worker = createDb(tdb.worker);
    const first = await runRetentionPurge({ db: worker, now });
    expect(first.emailClicksDeleted).toBe(2);
    const left = await tdb.admin`select tenant_id, url from email_clicks order by tenant_id, url`;
    expect(left.map((r) => r.url)).not.toContain('https://old.example.com');
    expect(left.filter((r) => r.url === 'https://edge.example.com')).toHaveLength(2);
    // the clicks seeded today stay for both businesses
    expect(left.filter((r) => r.url === 'https://www.example.com')).toHaveLength(2);
    const second = await runRetentionPurge({ db: worker, now });
    expect(second.emailClicksDeleted).toBe(0);
    const audits = await tdb.admin`
      select tenant_id, after from audit_log where action = 'retention.purge' and after ? 'emailClicksDeleted'`;
    const byTenant = Object.fromEntries(
      audits.map((a) => [
        a.tenant_id,
        (a.after as { emailClicksDeleted: number }).emailClicksDeleted
      ])
    );
    expect(byTenant[IDS.tenantA]).toBe(1);
    expect(byTenant[IDS.tenantB]).toBe(1);
    expect(JSON.stringify(audits)).not.toContain('old.example.com');
  });
});
