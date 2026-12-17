import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { GET as getLink, HEAD as headLink } from '@/app/l/[token]/route';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { createLinkToken } from '@/server/email/link-token';
import {
  archiveTemplate,
  getTemplate,
  listTemplates,
  saveTemplate,
  sendTestEmail,
  TemplateError
} from '@/server/email/templates';
import { stopJobs } from '@/server/jobs';
import { withTenant } from '@/server/tenancy';
import { emailClicks } from '@/server/db/schema';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-6-05: saved templates, tracked links and the test send. PROVIDER_MODE stays stub and
// OUTBOUND_ENABLED false: the test send lands in an in-memory fake.

const SECRET = 'k'.repeat(40);
let tdb: TestDatabase;
let db: Db;
let templateA = '';
let msgA = '';
let contactA = '';
let ipN = 0;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    EMAIL_LINK_SECRET: SECRET,
    PROVIDER_MODE: 'stub',
    OUTBOUND_ENABLED: 'false'
  });
  resetEnvCacheForTests();
  db = createDb(tdb.app);
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantA}, 'email_marketing', true), (${IDS.tenantB}, 'email_marketing', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  templateA = (
    await saveTemplate(
      ctx.ownerA(),
      {
        name: 'Spring offer',
        kind: 'marketing',
        subject: 'Spring offer',
        blocks: [
          {
            type: 'text',
            text: 'Hi {{first_name}}, [see the offer](https://www.example.com/spring)'
          },
          { type: 'footer' }
        ]
      },
      { db }
    )
  ).id;
  const [c] = await tdb.admin`insert into contacts (tenant_id, first_name, primary_email, emails)
    values (${IDS.tenantA}, 'Lee', 'lee@example.test', ${['lee@example.test']}) returning id`;
  contactA = c.id;
  const links = JSON.stringify(['https://www.example.com/spring', 'https://shop.example.com/b']);
  const [m] =
    await tdb.admin`insert into messages (tenant_id, contact_id, channel, direction, actor_type, provider, status, from_address, to_address, subject, body, template_id, link_map)
    values (${IDS.tenantA}, ${contactA}, 'email', 'outbound', 'automation', 'resend', 'sent', 'hello@a.example.test', 'lee@example.test', 'Spring offer', 'x', ${templateA}, ${links}::jsonb)
    returning id`;
  msgA = m.id;
});
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  delete process.env.EMAIL_LINK_SECRET;
  resetEnvCacheForTests();
  await tdb?.drop();
});

const HUMAN =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15';
const open = (token: string, method: 'GET' | 'HEAD' = 'GET', ua = HUMAN) => {
  const req = new Request(`http://localhost/l/${token}`, {
    method,
    headers: { 'user-agent': ua, 'x-forwarded-for': `203.0.113.${++ipN}` }
  });
  const params = { params: Promise.resolve({ token }) };
  return method === 'GET' ? getLink(req, params) : headLink(req, params);
};
const clicks = async () =>
  (await tdb.admin`select url, user_agent_class, ip_hash from email_clicks where message_id = ${msgA} order by clicked_at, id`) as unknown as {
    url: string;
    user_agent_class: string;
    ip_hash: string | null;
  }[];

describe('SPEC-6-05 tracked links', () => {
  it('SPEC-6-05-A5: /l/ redirects only to a URL on the message link map; anything else is a 404', async () => {
    const t1 = createLinkToken(SECRET, {
      tenantId: IDS.tenantA,
      messageId: msgA,
      index: 1
    });
    const res = await open(t1);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://shop.example.com/b');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    const rows = await clicks();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      url: 'https://shop.example.com/b',
      user_agent_class: 'human'
    });
    expect(rows[0]!.ip_hash).toMatch(/^[0-9a-f]+$/); // never the raw address
    const ev = await tdb.admin`select 1 from pgboss.job where name = 'event.dispatch'
      and data->>'name' = 'email.link_clicked' and data->'payload'->>'messageId' = ${msgA}`;
    expect(ev).toHaveLength(1);

    // a tampered token, an index past the map, and a token signed with another key: all 404, no click
    const tampered = t1.slice(0, -2) + (t1.endsWith('AA') ? 'BB' : 'AA');
    expect((await open(tampered)).status).toBe(404);
    const past = createLinkToken(SECRET, {
      tenantId: IDS.tenantA,
      messageId: msgA,
      index: 9
    });
    expect((await open(past)).status).toBe(404);
    const forged = createLinkToken('z'.repeat(40), {
      tenantId: IDS.tenantA,
      messageId: msgA,
      index: 0
    });
    expect((await open(forged)).status).toBe(404);
    expect((await open('not-a-token')).status).toBe(404);
    expect(await clicks()).toHaveLength(1);

    // a map entry that is not an http(s) URL is never a redirect target
    const [bad] =
      await tdb.admin`insert into messages (tenant_id, contact_id, channel, direction, actor_type, provider, status, from_address, to_address, body, link_map)
      values (${IDS.tenantA}, ${contactA}, 'email', 'outbound', 'automation', 'resend', 'sent', 'a@a.example.test', 'lee@example.test', 'x', ${JSON.stringify(['javascript:alert(1)'])}::jsonb)
      returning id`;
    const js = createLinkToken(SECRET, {
      tenantId: IDS.tenantA,
      messageId: bad.id,
      index: 0
    });
    expect((await open(js)).status).toBe(404);

    // a HEAD from a link scanner still redirects but is recorded as not human, and emits nothing
    const t0 = createLinkToken(SECRET, {
      tenantId: IDS.tenantA,
      messageId: msgA,
      index: 0
    });
    const head = await open(t0, 'HEAD');
    expect(head.status).toBe(302);
    expect(head.headers.get('location')).toBe('https://www.example.com/spring');
    expect((await clicks()).map((r) => r.user_agent_class)).toEqual(['human', 'bot']);
    const ev2 = await tdb.admin`select 1 from pgboss.job where name = 'event.dispatch'
      and data->>'name' = 'email.link_clicked' and data->'payload'->>'messageId' = ${msgA}`;
    expect(ev2).toHaveLength(1);

    // with click tracking off the link still works, and no click is stored
    await tdb.admin`update tenant_modules set config = config || '{"track_clicks": false}'::jsonb
      where tenant_id = ${IDS.tenantA} and module_key = 'email_marketing'`;
    try {
      const off = await open(t0);
      expect(off.status).toBe(302);
      expect(await clicks()).toHaveLength(2);
    } finally {
      await tdb.admin`update tenant_modules set config = config - 'track_clicks'
        where tenant_id = ${IDS.tenantA} and module_key = 'email_marketing'`;
    }
  });

  it('SPEC-6-05-A7: tenant B cannot read or change A templates or clicks, or resolve A links', async () => {
    const b = ctx.ownerB();
    expect(await getTemplate(b, templateA, { db })).toBeNull();
    expect(
      (await listTemplates(b, { includeArchived: true }, { db })).map((t) => t.id)
    ).not.toContain(templateA);
    await expect(
      saveTemplate(
        b,
        {
          id: templateA,
          version: 1,
          name: 'Hijack',
          subject: 'x',
          blocks: [{ type: 'footer' }]
        },
        { db }
      )
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(archiveTemplate(b, templateA, { db })).rejects.toBeInstanceOf(TemplateError);
    await expect(
      sendTestEmail(b, templateA, { db, provider: new FakeEmailProvider() })
    ).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    const a = await getTemplate(ctx.ownerA(), templateA, { db });
    expect(a).toMatchObject({
      name: 'Spring offer',
      archivedAt: null,
      version: 1
    });

    // clicks: B sees none of A's rows
    const seen = await withTenant(b, (tx) => tx.select().from(emailClicks), {
      db
    });
    expect(seen.filter((r) => r.messageId === msgA)).toHaveLength(0);
    expect(
      await withTenant(ctx.ownerA(), (tx) => tx.select().from(emailClicks), {
        db
      })
    ).not.toHaveLength(0);

    // a validly signed token that claims tenant B for A's message resolves nothing
    const before = (await clicks()).length;
    const cross = createLinkToken(SECRET, {
      tenantId: IDS.tenantB,
      messageId: msgA,
      index: 0
    });
    expect((await open(cross)).status).toBe(404);
    expect(await clicks()).toHaveLength(before);
  });
});

describe('SPEC-6-05 test send', () => {
  it('SPEC-6-05-A8: a test send goes only to the signed-in user, on the system stream', async () => {
    const fake = new FakeEmailProvider();
    const r = await sendTestEmail(ctx.ownerA(), templateA, {
      db,
      provider: fake
    });
    expect(r).toEqual({ to: 'owner-a@example.test' });
    expect(fake.sent).toHaveLength(1);
    const m = fake.sent[0]!;
    expect(m.to).toBe('owner-a@example.test');
    expect(m.subject).toBe('[Test] Spring offer');
    expect(m.tags).toContainEqual({ name: 'stream', value: 'system' });
    expect(m.html).toContain('Hi there');
    // nothing went to a contact, and the test is not a message row
    const rows = await tdb.admin`select 1 from messages where to_address = 'owner-a@example.test'`;
    expect(rows).toHaveLength(0);
    // no signed-in user, no test send
    await expect(
      sendTestEmail({ tenantId: IDS.tenantA, role: 'owner' } as never, templateA, {
        db,
        provider: fake
      })
    ).rejects.toMatchObject({ code: 'PRECONDITION' });
    expect(fake.sent).toHaveLength(1);
  });
});
