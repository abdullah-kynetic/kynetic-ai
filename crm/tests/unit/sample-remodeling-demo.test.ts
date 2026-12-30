import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BANNER_TEXT,
  DEMO_LABEL,
  ESTIMATE_DISCLAIMER,
  NOT_SENT_LABEL,
  SAMPLE_BEFORE_SLUG,
  SAMPLE_SLUG,
  REMODEL_FOLLOWUP_STEPS,
  assertDemoSendingOff,
  assertSafeSeedTarget,
  buildSampleData,
  estimateReactivation,
  isSampleDemoSlug,
  isNotSent,
  SEND_FLAGS
} from '@/server/demo/sample-remodeling';
import { parseEnv } from '@/server/env';

const now = new Date('2026-12-23T18:00:00.000Z');

describe('SPEC-DEMO-A1 sending stays off', () => {
  it('SPEC-DEMO-A1 passes with stub mode and every send flag off', () => {
    expect(() =>
      assertDemoSendingOff({ PROVIDER_MODE: 'stub', OUTBOUND_ENABLED: 'false' })
    ).not.toThrow();
  });
  it('SPEC-DEMO-A1 refuses live provider mode or any send flag on', () => {
    expect(() => assertDemoSendingOff({ PROVIDER_MODE: 'live' })).toThrow(/PROVIDER_MODE=stub/);
    expect(() => assertDemoSendingOff({})).toThrow(/PROVIDER_MODE=stub/);
    for (const flag of SEND_FLAGS)
      expect(() => assertDemoSendingOff({ PROVIDER_MODE: 'stub', [flag]: 'true' })).toThrow(flag);
  });
  it('SPEC-DEMO-A1 the env check still refuses OUTBOUND_ENABLED=true with stub', () => {
    expect(() => parseEnv({ PROVIDER_MODE: 'stub', OUTBOUND_ENABLED: 'true' })).toThrow();
  });
  it('SPEC-DEMO-A1 lists every send flag from the spec', () => {
    expect([...SEND_FLAGS].sort()).toEqual(
      [
        'OUTBOUND_ENABLED',
        'REVIEW_REQUESTS_ENABLED',
        'QUOTES_SEND_ENABLED',
        'INVOICES_SEND_ENABLED',
        'EMAIL_BROADCASTS_ENABLED',
        'CLIENT_EMAIL_ENABLED',
        'COLLECTIONS_SEND_ENABLED',
        'ELEVENLABS_LIVE_ENABLED',
        'CALCOM_SYNC_ENABLED',
        'GOOGLE_CALENDAR_SYNC_ENABLED'
      ].sort()
    );
  });
});

describe('SPEC-DEMO-A2 production guard', () => {
  const ok = { PROVIDER_MODE: 'stub' };
  it('SPEC-DEMO-A2 allows a local or staging database', () => {
    for (const url of [
      'postgres://u:p@localhost:5432/kynetic_dev',
      'postgres://u:p@127.0.0.1/demo',
      'postgres://u:p@[::1]:5432/x',
      'postgres://u:p@staging-db.internal/portal',
      'postgres://u:p@db.example.test/portal_staging'
    ])
      expect(() => assertSafeSeedTarget(url, ok), url).not.toThrow();
  });
  it('SPEC-DEMO-A2 refuses a production-looking or unknown database URL', () => {
    for (const url of [
      'postgres://u:p@portal.kyneticai.com:5432/portal',
      'postgres://u:p@10.0.0.5:5432/portal',
      'postgres://u:p@db.internal/portal_prod',
      'postgres://u:p@localhost:5432/production',
      'postgres://u:p@prod-db.example.test/portal',
      'not a url',
      ''
    ])
      expect(() => assertSafeSeedTarget(url, ok), url).toThrow(/refus/i);
  });
  it('SPEC-DEMO-A2 refuses when NODE_ENV is production, even on localhost', () => {
    expect(() =>
      assertSafeSeedTarget('postgres://u:p@localhost/x', { ...ok, NODE_ENV: 'production' })
    ).toThrow(/refus/i);
  });
  it('SPEC-DEMO-A2 refuses when sending is not off', () => {
    expect(() =>
      assertSafeSeedTarget('postgres://u:p@localhost/x', { PROVIDER_MODE: 'live' })
    ).toThrow();
  });
  it('SPEC-DEMO-A2 never prints the password in the refusal', () => {
    try {
      assertSafeSeedTarget('postgres://u:hunter2secret@portal.example.com/portal', ok);
    } catch (error) {
      expect(String(error)).not.toContain('hunter2secret');
    }
  });
});

describe('SPEC-DEMO-A5 sample data is fake', () => {
  const data = buildSampleData(now, 'after');
  it('SPEC-DEMO-A5 every contact is a first name plus last initial in the 555-01xx block', () => {
    expect(data.contacts.length).toBeGreaterThan(850);
    for (const c of data.contacts) {
      expect(c.lastName, c.key).toMatch(/^[A-Z]\.$/);
      expect(c.firstName, c.key).toMatch(/^[A-Z][a-z]+$/);
      if (c.phone) expect(c.phone, c.key).toMatch(/^\+1[2-9]\d\d555(01\d\d)$/);
      if (c.email) expect(c.email, c.key).toMatch(/@example\.com$/);
      expect(c.phone || c.email, c.key).toBeTruthy();
    }
  });
  it('SPEC-DEMO-A5 phone numbers are unique inside the tenant', () => {
    const phones = data.contacts.map((c) => c.phone).filter(Boolean);
    expect(new Set(phones).size).toBe(phones.length);
  });
  it('SPEC-DEMO-A5 the review link is a placeholder and no street address exists', () => {
    expect(data.reviewLink).toBe('https://example.com/review');
    expect(JSON.stringify(data)).not.toMatch(/\d{2,5} [A-Z][a-z]+ (St|Ave|Rd|Blvd|Dr)\b/);
  });
  it('SPEC-DEMO-A5 matches the spec counts', () => {
    expect(data.leads).toHaveLength(24);
    expect(data.calls).toHaveLength(40);
    expect(data.calls.filter((c) => c.missed)).toHaveLength(9);
    expect(data.quotes).toHaveLength(14);
    expect(data.quotes.filter((q) => q.state === 'open')).toHaveLength(6);
    expect(data.quotes.filter((q) => q.state === 'won')).toHaveLength(4);
    expect(data.quotes.filter((q) => q.state === 'lost')).toHaveLength(4);
    expect(data.jobs).toHaveLength(18);
    expect(data.reactivation).toHaveLength(800);
    expect(data.reactivation.filter((c) => c.kind === 'customer')).toHaveLength(320);
    expect(data.tasks).toHaveLength(12);
    for (const q of data.quotes) {
      expect(q.valueCents).toBeGreaterThanOrEqual(15_000_00);
      expect(q.valueCents).toBeLessThanOrEqual(80_000_00);
      expect(q.valueCents % 1_000_00).toBe(0);
    }
  });
  it('SPEC-DEMO-A5 a reseed at the same anchor builds identical data', () => {
    expect(buildSampleData(now, 'after')).toEqual(data);
  });
  it('SPEC-DEMO-A5 the before variant has no drafts, runs or review requests', () => {
    const before = buildSampleData(now, 'before');
    expect(before.drafts).toHaveLength(0);
    expect(before.followUpRuns).toHaveLength(0);
    expect(before.reviewRequests).toHaveLength(0);
    expect(before.recipesOn).toBe(false);
    expect(data.recipesOn).toBe(true);
  });
  it('SPEC-DEMO-A5 hero stories match the spec', () => {
    const dana = data.quotes.find((q) => q.hero === 'Dana R.')!;
    expect(dana.valueCents).toBe(45_000_00);
    expect(dana.sentDaysAgo).toBe(3);
    const run = data.followUpRuns.find((r) => r.quoteKey === dana.key)!;
    expect(run.currentStep).toBe(2);
    const kevin = data.quotes.find((q) => q.hero === 'Kevin L.')!;
    expect(kevin.valueCents).toBe(28_000_00);
    expect(data.followUpRuns.find((r) => r.quoteKey === kevin.key)!.status).toBe('stopped_reply');
    expect(data.jobs.some((j) => j.hero === 'Erin K.' && j.valueCents === 22_000_00)).toBe(true);
  });
});

describe('SPEC-DEMO-A6 labels', () => {
  it('SPEC-DEMO-A6 uses the exact banner and badge wording', () => {
    expect(BANNER_TEXT).toBe('Sample data. Demo only. Sending is off.');
    expect(DEMO_LABEL).toBe('Sample data. Demo only.');
    expect(NOT_SENT_LABEL).toBe('Not sent');
  });
  it('SPEC-DEMO-A6 recognises the two demo tenants and nothing else', () => {
    expect(isSampleDemoSlug(SAMPLE_SLUG)).toBe(true);
    expect(isSampleDemoSlug(SAMPLE_BEFORE_SLUG)).toBe(true);
    for (const s of [
      'sample-remodeling-2',
      'tenant-a',
      '',
      null,
      undefined,
      'my-sample-remodeling'
    ])
      expect(isSampleDemoSlug(s)).toBe(false);
  });
});

describe('SPEC-DEMO-A7 not sent', () => {
  it('SPEC-DEMO-A7 every queued or blocked item on a demo tenant reads Not sent', () => {
    for (const status of ['queued', 'ready', 'failed', 'blocked', 'pending'])
      expect(isNotSent(true, status)).toBe(true);
  });
  it('SPEC-DEMO-A7 never marks anything on a normal tenant', () => {
    expect(isNotSent(false, 'queued')).toBe(false);
  });
  it('SPEC-DEMO-A7 nothing is ever shown as sent on a demo tenant', () => {
    for (const status of ['sent', 'delivered']) expect(isNotSent(true, status)).toBe(true);
  });
});

describe('SPEC-DEMO-A10 follow-up steps', () => {
  it('SPEC-DEMO-A10 has the five remodel steps at day 2, 5, 10, 20, 30', () => {
    expect(REMODEL_FOLLOWUP_STEPS.map((s) => s.delayMinutes / 1440)).toEqual([2, 5, 10, 20, 30]);
    expect(REMODEL_FOLLOWUP_STEPS[0]!.body).toContain('{{firstName}}');
    expect(REMODEL_FOLLOWUP_STEPS[0]!.body).toContain('Reply STOP to opt out.');
  });
});

describe('SPEC-DEMO-A12 estimate', () => {
  it('SPEC-DEMO-A12 800 contacts at 0.75% and $25,000 is about 6 jobs and $150,000', () => {
    expect(estimateReactivation({ contacts: 800, rate: 0.0075, avgJobCents: 25_000_00 })).toEqual({
      jobs: 6,
      revenueCents: 150_000_00
    });
  });
  it('SPEC-DEMO-A12 carries the exact disclaimer', () => {
    expect(ESTIMATE_DISCLAIMER).toBe(
      'Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.'
    );
  });
});

describe('SPEC-DEMO-A13 and A14 hygiene', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n: string) =>
      statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]
    );
  const demoFiles = [
    ...walk('src/server/demo'),
    ...walk('src/app/dashboard/demo'),
    ...walk('src/components/demo'),
    'src/server/db/seed/sample-remodeling-cli.ts',
    'src/config/demo-nav.ts',
    'tests/unit/sample-remodeling-demo.test.ts',
    'tests/integration/sample-remodeling-seed.test.ts',
    'tests/integration/sample-remodeling-views.test.ts',
    'tests/e2e/sample-demo.spec.ts',
    'tests/unit/sample-remodeling-content.test.ts',
    'tests/integration/sample-remodeling-booking.test.ts',
    '../docs/saas/specs/demo/SPEC-DEMO.md'
  ];
  // Obviously fictional placeholders, built from pieces so this file does not trip its own scan.
  // The real names the demo must avoid live in a private list (DEMO_PRIVATE_NAMES_FILE).
  const publicNames = ['Example' + ' Remodel Co', 'Example' + ' Builders LLC', 'Example' + ' Kitchens Inc'];
  const protectedNames = ['No' + 'ra', 'Em' + 'ily', 'Restor' + 'ation', 'agent_' + '[0-9a-z]{10}'];
  const read = (f: string) => readFileSync(f, 'utf8');

  it('SPEC-DEMO-A13 no real-looking business name from the existing seeds appears in the demo', () => {
    for (const f of demoFiles)
      for (const name of publicNames) expect(read(f), `${f}: ${name}`).not.toContain(name);
  });
  it('SPEC-DEMO-A13 a private list of names, when supplied locally, is not found anywhere in the demo files', () => {
    const file = process.env.DEMO_PRIVATE_NAMES_FILE;
    if (!file || !existsSync(file)) return;
    const names = read(file)
      .split('\n')
      .map((l: string) => l.trim())
      .filter(Boolean);
    for (const f of demoFiles)
      for (const n of names)
        expect(read(f).toLowerCase(), `${f}: private name`).not.toContain(n.toLowerCase());
  });
  it('SPEC-DEMO-A14 the demo never references the protected agents or the Restoration demo', () => {
    for (const f of demoFiles.filter((x) => !x.endsWith('.md') && !x.includes('unit/sample')))
      for (const name of protectedNames)
        expect(read(f), `${f}: ${name}`).not.toMatch(new RegExp(name));
  });
});
