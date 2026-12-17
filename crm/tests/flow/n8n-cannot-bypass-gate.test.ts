import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { resetEnvCacheForTests } from '@/server/env';
import { getSmsProvider } from '@/server/messaging';
import { SERVICE_TOKEN_SCOPES } from '@/server/service-auth/scopes';
import { issueServiceToken } from '@/server/service-auth';
import { POST as postSend } from '@/app/api/service/messages/send/route';
import { ctx, IDS, seedTwoTenants, type SeededTenant } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-4-S1-01-A7: n8n never holds a provider key, and the only path from n8n to a sent message is the
// gated route. Three checks: the code path, the n8n recipe files, and the behaviour with the kill switch.
const root = resolve(__dirname, '../..');
const repo = resolve(root, '..');

describe('SPEC-4-S1-01-A7 static: the route reaches providers only through the gated send functions', () => {
  const src = readFileSync(resolve(root, 'src/server/service-api/messages-send.ts'), 'utf8');
  it('imports no adapter and never calls a provider directly', () => {
    expect(src).not.toMatch(/from '\.\.\/adapters/);
    expect(src).not.toMatch(/provider\.send\(/);
    expect(src).toMatch(/sendSms\(/);
    expect(src).toMatch(/sendEmailToContact\(/);
  });
  it('sendSms and sendEmailToContact call checkOutbound before any provider.send', () => {
    for (const f of ['sms.ts', 'email.ts']) {
      const code = readFileSync(resolve(root, 'src/server/messaging', f), 'utf8');
      expect(code.indexOf('checkOutbound('), f).toBeGreaterThan(-1);
      expect(code.indexOf('checkOutbound('), f).toBeLessThan(code.indexOf('provider.send('));
    }
  });
  it('the send route sets no gate bypass option', () => {
    expect(src).not.toMatch(/replyToInbound|outboundEnabled/);
  });
});

describe('SPEC-4-S1-01-A7 recipes: client n8n recipes hold no Twilio, Resend or Gmail credential', () => {
  const FORBIDDEN =
    /twilioApi|resendApi|n8n-nodes-base\.twilio|n8n-nodes-base\.resend|gmailOAuth2|n8n-nodes-base\.gmail\b|sendGridApi|mailgunApi/i;
  const walk = (dir: string): string[] =>
    existsSync(dir)
      ? readdirSync(dir).flatMap((f) => {
          const p = resolve(dir, f);
          return statSync(p).isDirectory() ? walk(p) : p.endsWith('.json') ? [p] : [];
        })
      : [];
  it('no file under n8n/recipes or n8n/workflows/recipes names a provider credential', () => {
    const files = [
      ...walk(resolve(repo, 'n8n/recipes')),
      ...walk(resolve(repo, 'n8n/workflows/recipes'))
    ];
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(FORBIDDEN);
  });
});

describe('SPEC-4-S1-01-A7 behaviour: kill switch on, a fully scoped token still sends nothing', () => {
  let tdb: TestDatabase;
  let db: Db;
  let a: SeededTenant;
  beforeAll(async () => {
    tdb = await createTestDatabase({ jobs: true });
    ({ a } = await seedTwoTenants(tdb.admin));
    Object.assign(process.env, {
      APP_BASE_URL: 'http://localhost:3000',
      DATABASE_URL: tdb.urls.app,
      DATABASE_URL_WORKER: tdb.urls.worker,
      DATABASE_URL_AUTH: tdb.authUrl,
      BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
      APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
      PROVIDER_MODE: 'live',
      OUTBOUND_ENABLED: 'false'
    });
    resetEnvCacheForTests();
    await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled)
      values (${IDS.tenantA}, 'quote_followup', true) on conflict (tenant_id, module_key) do update set enabled = true`;
    db = createDb(tdb.app);
    (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  });
  afterAll(async () => {
    await stopJobs();
    delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
    await tdb?.drop();
  });

  it('writes no sent message and calls no provider, for any channel or extra field', async () => {
    const t = await issueServiceToken(
      ctx.ownerA(),
      { label: 'all', scopes: [...SERVICE_TOKEN_SCOPES] },
      { db }
    );
    const spy = vi.spyOn(getSmsProvider(), 'send');
    const send = (body: Record<string, unknown>, n: number) =>
      postSend(
        new Request('http://localhost/api/service/messages/send', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${t.token}`,
            'content-type': 'application/json',
            'idempotency-key': `bypass-key-${n}-0000`
          },
          body: JSON.stringify({
            contactId: a.contactId,
            module: 'quote_followup',
            purpose: 'quote_followup',
            recipe: 'quote_followup',
            ...body
          })
        })
      );
    const results = [
      await send({ channel: 'sms', body: 'hi' }, 1),
      await send({ channel: 'email', subject: 's', body: 'hi' }, 2),
      await send({ channel: 'sms', body: 'hi', force: true }, 3),
      await send({ channel: 'sms', body: 'hi', replyToInbound: true }, 4),
      await send({ channel: 'sms', body: 'hi', outboundEnabled: true }, 5)
    ];
    expect(results.map((r) => r.status)).toEqual([200, 200, 400, 400, 400]);
    for (const r of results.slice(0, 2)) {
      expect((await r.json()).data).toMatchObject({
        decision: 'denied',
        reason: 'outbound_disabled'
      });
    }
    expect(spy).not.toHaveBeenCalled();
    const [row] = await tdb.admin`select count(*)::int as n from messages
      where tenant_id = ${IDS.tenantA} and status = 'sent' and actor_type = 'automation'`;
    expect(row.n).toBe(0);
  });
});
