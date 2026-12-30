import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * KOS-83. Offline safety tests for the outreach tracker (CSV, templates, flag gate).
 * Synthetic data only. No network, no database. Any send path is replaced by a fake sender
 * whose call count must stay at zero.
 */
const sender = vi.hoisted(() => ({ calls: 0 }));
const fakeSend = vi.hoisted(() => async () => {
  sender.calls++;
  throw new Error('fake sender must never be called by the outreach tracker');
});
vi.mock('@/server/messaging', () => ({
  sendSms: fakeSend,
  sendEmailToContact: fakeSend,
  getSmsProvider: () => ({ send: fakeSend }),
  resolveEmailProvider: () => ({ send: fakeSend })
}));
vi.mock('@/server/messaging/sms', () => ({ sendSms: fakeSend }));
vi.mock('@/server/messaging/email', () => ({ sendEmailToContact: fakeSend }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  }
}));
vi.mock('next/link', () => ({ default: () => null }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));

import { mapHeaders, parseCsv, OUTREACH_FIELDS } from '@/server/outreach/csv';
import {
  DEFAULT_TOUCH_PLAN,
  renderMessage,
  type TemplateVars
} from '@/server/outreach/templates';
import * as outreach from '@/server/outreach';
import { resetEnvCacheForTests } from '@/server/env';

const ENV_KEYS = ['OUTREACH_TRACKER_ENABLED', 'PROVIDER_MODE', 'OUTBOUND_ENABLED'] as const;
let saved: Record<string, string | undefined>;
let fetchSpy: ReturnType<typeof vi.fn>;
let realFetch: typeof fetch;
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  Object.assign(process.env, {
    APP_BASE_URL: 'https://dev.kyneticai.com',
    DATABASE_URL: 'postgres://u:p@127.0.0.1:1/none',
    DATABASE_URL_WORKER: 'postgres://u:p@127.0.0.1:1/none',
    DATABASE_URL_AUTH: 'postgres://u:p@127.0.0.1:1/none',
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    PROVIDER_MODE: 'stub',
    OUTBOUND_ENABLED: 'false'
  });
  delete process.env.OUTREACH_TRACKER_ENABLED;
  resetEnvCacheForTests();
  sender.calls = 0;
  realFetch = globalThis.fetch;
  fetchSpy = vi.fn(async () => {
    throw new Error('network call attempted');
  });
  globalThis.fetch = fetchSpy as unknown as typeof fetch;
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  resetEnvCacheForTests();
  globalThis.fetch = realFetch;
});

describe('csv.ts parsing', () => {
  const valid = 'business_name,owner_name,email\nTest Co,"Test Owner",test@example.com\n';
  it('parses one valid synthetic prospect', () => {
    const t = parseCsv(valid);
    expect(t).toHaveLength(2);
    const { index, unknown } = mapHeaders(t[0]!);
    expect(unknown).toEqual([]);
    expect(t[1]![index.business_name!]).toBe('Test Co');
    expect(t[1]![index.owner_name!]).toBe('Test Owner');
    expect(t[1]![index.email!]).toBe('test@example.com');
  });
  it('strips a BOM and handles bare CR, CRLF and no trailing newline', () => {
    expect(parseCsv('\uFEFFa,b\r1,2\r\n3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4']
    ]);
  });
  it('keeps newlines and commas inside quoted cells', () => {
    expect(parseCsv('a,b\n"line1\nline2","x,y"')[1]).toEqual(['line1\nline2', 'x,y']);
  });
  it('drops fully blank lines but keeps short rows as-is', () => {
    expect(parseCsv('a,b,c\n\n,,\n1\n')).toEqual([['a', 'b', 'c'], ['1']]);
  });
  it('does not throw on an unterminated quote and returns what it read', () => {
    expect(() => parseCsv('a,b\n"open,1')).not.toThrow();
  });
  it('returns no rows for empty input', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('\n\n')).toEqual([]);
  });
  it('reports unknown columns and ignores duplicates of a mapped field', () => {
    const { index, unknown } = mapHeaders(['Company', 'Name', 'Secret Sauce', '']);
    expect(index.business_name).toBe(0);
    expect(unknown).toEqual(['Name', 'Secret Sauce']);
  });
  it('reports a file with no business_name column as unmapped', () => {
    expect(mapHeaders(['owner_name', 'email']).index.business_name).toBeUndefined();
  });
  it('only maps fields from the allowed list', () => {
    const { index } = mapHeaders(['send_now', 'api_key', 'business_name']);
    for (const k of Object.keys(index)) expect(OUTREACH_FIELDS).toContain(k);
    expect(Object.keys(index)).toEqual(['business_name']);
  });
});

describe('templates.ts rendering', () => {
  const base: TemplateVars = { businessName: 'Test Co', ownerName: 'Test Owner' };
  it('every default template renders with a visible marker, never a blank', () => {
    for (const t of DEFAULT_TOUCH_PLAN) {
      const { text, missing } = renderMessage(t.template, base);
      expect(text).not.toMatch(/\{\{/);
      for (const m of missing) expect(text).toContain(`[${m} missing]`);
    }
  });
  it('falls back to "there" with no owner name and to the default source', () => {
    const { text } = renderMessage(DEFAULT_TOUCH_PLAN[0]!.template, {
      businessName: 'Test Co',
      mainProblem: 'x',
      source: 'manual'
    });
    expect(text).toContain('Hi there,');
    expect(text).toContain('your Google business profile');
  });
  it('uses a custom source when given, and trims whitespace-only values as missing', () => {
    const { text, missing } = renderMessage('{{found_on}} {{main_problem}}', {
      businessName: 'Test Co',
      source: ' a synthetic list ',
      mainProblem: '   '
    });
    expect(text).toBe('a synthetic list [main_problem missing]');
    expect(missing).toEqual(['main_problem']);
  });
  it('does not execute or expand unknown placeholders or injected markup', () => {
    const { text, missing } = renderMessage('{{ nope }} {{business_name}}', {
      businessName: '{{owner_first_name}}'
    });
    expect(text).toBe('[nope missing] {{owner_first_name}}');
    expect(missing).toEqual(['nope']);
  });
  it('plan has increasing seq and offsets, and only hand channels', () => {
    expect(DEFAULT_TOUCH_PLAN.map((t) => t.seq)).toEqual([1, 2, 3, 4]);
    const offs = DEFAULT_TOUCH_PLAN.map((t) => t.dayOffset);
    expect([...offs].sort((a, b) => a - b)).toEqual(offs);
    for (const t of DEFAULT_TOUCH_PLAN) expect(['call', 'linkedin', 'instagram']).toContain(t.channel);
  });
});

describe('feature flag off (default)', () => {
  const touched = () => {
    throw new Error('database touched while flag is off');
  };
  const db = new Proxy({}, { get: touched }) as never;
  const caller = { id: '00000000-0000-4000-8000-000000000001', kyneticRole: 'admin' as const };
  const uuid = '00000000-0000-4000-8000-000000000002';

  it('defaults to disabled', async () => {
    const { getEnv } = await import('@/server/env');
    expect(getEnv().OUTREACH_TRACKER_ENABLED).toBe(false);
    expect(getEnv().OUTBOUND_ENABLED).toBe(false);
    expect(getEnv().PROVIDER_MODE).toBe('stub');
  });
  it('requireOutreachEnabled throws NOT_FOUND', () => {
    expect(() => outreach.requireOutreachEnabled()).toThrow();
  });
  it('every service entry point refuses before touching the database', async () => {
    const opts = { db };
    await expect(
      outreach.importOutreachCsv(caller, { csv: 'business_name\nX', startDate: '2027-01-04', dryRun: false }, opts)
    ).rejects.toThrow();
    await expect(outreach.listTodaysTouches(caller, '2027-01-04', opts)).rejects.toThrow();
    await expect(outreach.markTouch(caller, { touchId: uuid, action: 'done' }, opts)).rejects.toThrow();
    await expect(
      outreach.setOwnerStatus(caller, { ownerId: uuid, status: 'declined' }, opts)
    ).rejects.toThrow();
    await expect(
      outreach.setMetroActiveBatches(caller, { metroId: uuid, activeBatches: 2 }, opts)
    ).rejects.toThrow();
    await expect(outreach.listMetros(caller, opts)).rejects.toThrow();
    expect(sender.calls).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('the tracker pages return not-found while the flag is off', async () => {
    const today = (await import('@/app/admin/prospecting/outreach/page')).default;
    const imp = (await import('@/app/admin/prospecting/outreach/import/page')).default;
    await expect(today()).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(Promise.resolve().then(() => (imp as () => unknown)())).rejects.toThrow('NEXT_NOT_FOUND');
  });
  it('the server actions fail closed while the flag is off', async () => {
    vi.doMock('../../src/app/admin/agency/caller', () => ({ agencyCaller: async () => caller }));
    const a = await import('@/app/admin/prospecting/outreach/actions');
    for (const r of [
      await a.markTouchAction(uuid, 'done', ''),
      await a.setOwnerStatusAction(uuid, 'declined'),
      await a.openNextBatchAction(uuid, 2),
      await a.importCsvAction('business_name\nX', '2027-01-04', false)
    ])
      expect(r.ok).toBe(false);
    expect(sender.calls).toBe(0);
  });
});
