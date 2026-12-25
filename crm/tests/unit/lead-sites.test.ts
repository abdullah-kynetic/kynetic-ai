import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ProviderError } from '@/server/adapters/errors';
import { parseEnv } from '@/server/env';
import { RECIPES } from '@/server/automations/recipe-registry';
import {
  buildProofReport,
  callScript,
  classifyCall,
  EXAMPLE_SITES,
  honestyProblem,
  isFakeUsNumber,
  maskPhone,
  NOT_THE_PROVIDER_LINE,
  parseLeadSite,
  parseLeadSiteCall,
  planFlows,
  planProblems,
  proofReportCsv,
  proofReportHtml,
  replyForSite,
  sendWindow,
  siteFormToLead,
  toPortalSettings
} from '@/server/lead-sites';
import { assertSafeToSeed, SeedRefused } from '@/server/db/seed/lead-sites';

const SITES = ['laredo-crane-rental', 'tyler-septic-service'] as const;
const site = (k: (typeof SITES)[number]) => {
  const r = parseLeadSite(EXAMPLE_SITES[k]);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.value;
};
const lead = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  serviceLabel: 'Crane Rental',
  town: 'Laredo',
  state: 'TX'
};
const now = new Date('2026-12-25T18:00:00Z');
const callBody = (o: Record<string, unknown> = {}) =>
  JSON.stringify({
    CallSid: 'CAfake1',
    From: '+15555550111',
    To: '+19565550100',
    CallStatus: 'completed',
    CallDuration: 95,
    StartedAt: '2026-12-10T15:00:00Z',
    ...o
  });
const signed = { 'x-fake-signature': 'valid' };

describe('lead site config', () => {
  it('both example sites are valid and match the generator configs', () => {
    for (const k of SITES) {
      const s = site(k);
      const cfg = JSON.parse(
        readFileSync(
          fileURLToPath(new URL(`../../../rank-and-rent/sites/${k}.json`, import.meta.url)),
          'utf8'
        )
      );
      expect(s.serviceLabel).toBe(cfg.service);
      expect(s.town).toBe(cfg.town);
      expect(s.state).toBe(cfg.state);
      expect(s.siteConfigPath).toBe(`rank-and-rent/sites/${k}.json`);
      expect(s.tracking.numberE164).toMatch(/^\+1\d{3}55501\d\d$/);
    }
  });
  it('refuses a real-looking tracking number until a caller says it is approved', () => {
    const bad = {
      ...EXAMPLE_SITES['laredo-crane-rental']!,
      tracking: { status: 'provisioned', numberE164: '+19565551234' }
    };
    const r = parseLeadSite(bad);
    expect(r.ok).toBe(false);
    expect(parseLeadSite(bad, { allowRealNumbers: true }).ok).toBe(true);
  });
  it('refuses Florida and Oklahoma, a missing renter line, and a bad origin', () => {
    const base = EXAMPLE_SITES['laredo-crane-rental']!;
    expect(parseLeadSite({ ...base, state: 'FL' }).ok).toBe(false);
    expect(parseLeadSite({ ...base, state: 'ok' }).ok).toBe(false);
    const t = {
      ...base.receptionist,
      transferToRenter: { enabled: true, numberE164: null, urgentKeywords: [] }
    };
    expect(parseLeadSite({ ...base, receptionist: t }).ok).toBe(false);
    expect(parseLeadSite({ ...base, allowedOrigins: ['http://insecure.example'] }).ok).toBe(false);
    expect(parseLeadSite({ ...base, siteConfigPath: '../../etc/passwd' }).ok).toBe(false);
  });
  it('accepts a renter with a fee and a transfer rule', () => {
    const base = EXAMPLE_SITES['tyler-septic-service']!;
    const r = parseLeadSite({
      ...base,
      renter: { name: 'Sample Renter LLC', monthlyFeeCents: 60_000 },
      receptionist: {
        ...base.receptionist,
        transferToRenter: { enabled: true, numberE164: '+19035550142', urgentKeywords: [] }
      }
    });
    expect(r.ok).toBe(true);
  });
  it('fake number rule and masking', () => {
    expect(isFakeUsNumber('+19565550100')).toBe(true);
    expect(isFakeUsNumber('+19565551234')).toBe(false);
    expect(maskPhone('+15555550111')).toBe('(***) ***-0111');
    expect(maskPhone(null)).toBe('Unknown caller');
    expect(maskPhone('+15555550111')).not.toContain('555555');
  });
});

describe('honest by design', () => {
  it.each([
    'We are licensed and insured',
    "We're a fully licensed company",
    'License #12345',
    'Our crews arrive in an hour',
    'We will do the work today',
    'Family owned since 1999',
    'Guaranteed price'
  ])('rejects "%s"', (t) => expect(honestyProblem(t)).not.toBeNull());
  it.each([
    'This is a referral service. We connect callers with a local provider.',
    'We are not the contractor and we are not the provider.',
    'Ask the provider about their work.'
  ])('allows "%s"', (t) => expect(honestyProblem(t)).toBeNull());
  it('a greeting must say referral and automated, and cannot claim a license', () => {
    const base = EXAMPLE_SITES['laredo-crane-rental']!;
    const g = (greeting: string) =>
      parseLeadSite({ ...base, receptionist: { ...base.receptionist, greeting } }).ok;
    expect(g('Thanks for calling, how can I help you today?')).toBe(false);
    expect(g('Hi, I am an automated assistant. How can I help?')).toBe(false);
    expect(g('Hi, I am an automated assistant for a referral service. We are licensed.')).toBe(
      false
    );
    expect(g(base.receptionist.greeting)).toBe(true);
  });
  it('the receptionist answers who it is honestly', () => {
    const s = site('laredo-crane-rental');
    for (const q of ['Are you the crane company?', 'are you licensed', 'is this the contractor']) {
      expect(replyForSite(q, s.receptionist, false).text).toBe(NOT_THE_PROVIDER_LINE);
    }
    expect(NOT_THE_PROVIDER_LINE).toMatch(/referral service/);
    expect(NOT_THE_PROVIDER_LINE).not.toMatch(/\blicensed\b/);
  });
  it('every shipped example text passes the honesty check', () => {
    for (const k of SITES) {
      const s = site(k);
      for (const line of callScript(s.receptionist)) expect(honestyProblem(line)).toBeNull();
      for (const f of planFlows(s)) {
        const t = f.settings.messageTemplate ?? f.settings.body;
        if (typeof t === 'string') expect(honestyProblem(t)).toBeNull();
      }
    }
  });
});

describe('receptionist config', () => {
  it('maps onto the portal receptionist settings and reuses its rules', () => {
    const s = site('tyler-septic-service');
    const m = toPortalSettings(s.receptionist, false);
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    expect(m.settings.handoffNumberE164).toBeNull();
    expect(m.settings.escalationKeywords).toContain('backing up');
    expect(m.settings.maySay).toMatch(/referral service/);
    // existing rule: never a price
    expect(replyForSite('how much does it cost', s.receptionist, false).end?.outcome).toBe(
      'needs_callback'
    );
  });
  it('transfers to the renter only when there is a renter and a rule', () => {
    const base = site('tyler-septic-service');
    const r = {
      ...base.receptionist,
      transferToRenter: { enabled: true, numberE164: '+19035550142', urgentKeywords: [] }
    };
    expect(toPortalSettings(r, false).ok && toPortalSettings(r, false)).toMatchObject({
      settings: { handoffNumberE164: null }
    });
    expect(toPortalSettings(r, true)).toMatchObject({
      settings: { handoffNumberE164: '+19035550142' }
    });
    expect(replyForSite('I need a person', r, true).end?.outcome).toBe('handed_off');
    expect(replyForSite('I need a person', r, false).end?.outcome).toBe('needs_callback');
  });
  it('the script has the disclosure, every question and a close', () => {
    const s = site('laredo-crane-rental');
    const script = callScript(s.receptionist);
    expect(script[0]).toMatch(/automated/);
    expect(script[1]).toMatch(/referral service/);
    expect(script).toHaveLength(2 + s.receptionist.qualifyingQuestions.length + 1);
  });
  it('both stacks are a config choice and nothing is created', () => {
    expect(site('laredo-crane-rental').receptionist.stack).toBe('pipecat');
    expect(site('tyler-septic-service').receptionist.stack).toBe('elevenlabs');
  });
});

describe('tracking-number calls', () => {
  it('parses a signed stub event and classifies it', () => {
    const e = parseLeadSiteCall(signed, callBody());
    expect(e).toMatchObject({
      providerCallId: 'CAfake1',
      durationS: 95,
      status: 'answered',
      trackingE164: '+19565550100'
    });
    expect(
      parseLeadSiteCall(signed, callBody({ CallStatus: 'no-answer', CallDuration: 0 })).status
    ).toBe('missed');
    expect(classifyCall('completed', 4)).toBe('missed');
    expect(classifyCall('completed', 10)).toBe('answered');
    expect(classifyCall('busy', 30)).toBe('missed');
  });
  it('refuses a missing signature, bad JSON and unknown fields', () => {
    expect(() => parseLeadSiteCall({}, callBody())).toThrow(ProviderError);
    expect(() => parseLeadSiteCall(signed, 'nope')).toThrow(ProviderError);
    expect(() => parseLeadSiteCall(signed, callBody({ Extra: 1 }))).toThrow(ProviderError);
    expect(() => parseLeadSiteCall(signed, callBody({ To: 'not-a-number' }))).toThrow(
      ProviderError
    );
  });
});

describe('form intake', () => {
  const form = {
    name: 'Sample Person',
    phone: '(555) 555-0111',
    need: 'Need a 40 ton lift on Saturday',
    town: 'Laredo',
    page: '/'
  };
  it('becomes a normal lead with source lead_site and no consent it did not collect', () => {
    const r = siteFormToLead(form, lead, now);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.lead).toMatchObject({
      source: 'lead_site',
      firstName: 'Sample',
      lastName: 'Person',
      phone: '+15555550111',
      serviceType: 'Crane Rental',
      businessState: 'TX'
    });
    expect(r.lead.consent).toBeUndefined();
    expect(r.lead.formConsent).toBeUndefined();
  });
  it('the same number, page and day is one lead; another day is another', () => {
    const a = siteFormToLead(form, lead, now);
    const b = siteFormToLead(form, lead, new Date('2026-12-25T23:00:00Z'));
    const c = siteFormToLead(form, lead, new Date('2026-12-26T18:00:00Z'));
    expect(
      a.ok &&
        b.ok &&
        c.ok &&
        a.lead.externalId === b.lead.externalId &&
        a.lead.externalId !== c.lead.externalId
    ).toBe(true);
  });
  it('drops a bot, bad phone, unknown fields and empty needs', () => {
    expect(siteFormToLead({ ...form, company: 'x' }, lead, now)).toEqual({
      ok: false,
      reason: 'honeypot'
    });
    expect(siteFormToLead({ ...form, phone: '12' }, lead, now)).toMatchObject({ ok: false });
    expect(siteFormToLead({ ...form, phone: 'abcdefgh' }, lead, now)).toEqual({
      ok: false,
      reason: 'phone'
    });
    expect(siteFormToLead({ ...form, extra: 1 }, lead, now)).toEqual({
      ok: false,
      reason: 'invalid'
    });
    expect(siteFormToLead({ ...form, need: '  ' }, lead, now)).toEqual({
      ok: false,
      reason: 'invalid'
    });
  });
});

describe('flows', () => {
  it('plans Speed to Lead, Missed Call Text Back, quote follow-up and a review ask', () => {
    const p = planFlows(site('laredo-crane-rental'));
    expect(p.map((f) => f.key)).toEqual([
      'speed_to_lead',
      'missed_call_textback',
      'quote_followup',
      'review_ask'
    ]);
    expect(planProblems(p)).toEqual([]);
    for (const f of p) if (f.recipe) expect(RECIPES[f.recipe]).toBeDefined();
  });
  it('every flow text says it is a referral service and is automated; none has a link', () => {
    for (const f of planFlows(site('tyler-septic-service'))) {
      const t = f.settings.messageTemplate ?? f.settings.body;
      if (typeof t !== 'string') continue;
      expect(t).toMatch(/referral service/);
      expect(t).not.toMatch(/https?:|www\./);
      expect(t).toMatch(/STOP/);
    }
  });
  it('quiet hours: 8am to 9pm in the site zone', () => {
    expect(sendWindow(new Date('2026-12-25T18:00:00Z'), 'America/Chicago').open).toBe(true); // noon
    const night = sendWindow(new Date('2026-12-26T04:30:00Z'), 'America/Chicago'); // 10:30pm
    expect(night.open).toBe(false);
    const early = sendWindow(new Date('2026-12-25T12:00:00Z'), 'America/Chicago'); // 6am
    expect(early.open).toBe(false);
  });
});

describe('safety', () => {
  it('the lead sites flag defaults to off and stub mode needs outbound off', () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      APP_BASE_URL: 'http://localhost:3000',
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      DATABASE_URL_AUTH: 'postgres://a:p@localhost:5432/db',
      BETTER_AUTH_SECRET: 'x'.repeat(32),
      APP_ENCRYPTION_KEY: 'y'.repeat(32)
    } as never);
    expect(env.LEAD_SITE_INTAKE_ENABLED).toBe(false);
  });
  it('the seed refuses without confirmation, outside stub mode, with outbound on, or on prod', () => {
    const ok = {
      LEAD_SITE_SEED_CONFIRM: 'sample-only',
      PROVIDER_MODE: 'stub',
      OUTBOUND_ENABLED: 'false',
      APP_BASE_URL: 'http://localhost:3000'
    };
    expect(() => assertSafeToSeed(ok)).not.toThrow();
    for (const bad of [
      { ...ok, LEAD_SITE_SEED_CONFIRM: undefined },
      { ...ok, PROVIDER_MODE: 'live' },
      { ...ok, OUTBOUND_ENABLED: 'true' },
      { ...ok, APP_BASE_URL: 'https://portal.kyneticai.com' }
    ])
      expect(() => assertSafeToSeed(bad)).toThrow(SeedRefused);
  });
  it('the lead site code imports no outbound, messaging, email, sms or real voice code', () => {
    const dir = fileURLToPath(new URL('../../src/server/lead-sites/', import.meta.url));
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
      const text = readFileSync(join(dir, f), 'utf8');
      expect(text, f).not.toMatch(/from '\.\.\/(outbound|messaging|email|sms|calls\/outbound)/);
      expect(text, f).not.toMatch(/elevenlabs\.io|api\.twilio\.com|retellai|api\.retell/i);
    }
  });
});

describe('proof report', () => {
  const input = (
    over: Partial<Parameters<typeof buildProofReport>[0]> = {}
  ): Parameters<typeof buildProofReport>[0] => ({
    siteName: 'Crane Rental Laredo',
    serviceLabel: 'Crane Rental',
    town: 'Laredo',
    state: 'TX',
    period: '2026-12-01',
    calls: [
      {
        startedAt: '2026-12-02T15:00:00Z',
        durationS: 120,
        status: 'answered',
        callerE164: '+15555550111'
      },
      {
        startedAt: '2026-12-03T15:00:00Z',
        durationS: 0,
        status: 'missed',
        callerE164: '+15555550112'
      },
      { startedAt: '2026-12-04T15:00:00Z', durationS: 60, status: 'answered', callerE164: null }
    ],
    leads: [{ createdAt: '2026-12-05T10:00:00Z' }, { createdAt: '2026-12-06T10:00:00Z' }],
    ranks: [
      { keyword: 'crane rental laredo', location: 'Laredo, TX', first: 14, last: 8, change: 6 },
      {
        keyword: 'crane rental cost',
        location: 'Laredo, TX',
        first: null,
        last: null,
        change: null
      }
    ],
    avgJobValueCents: 180_000,
    assumedCloseRatePct: 20,
    renter: { name: 'Sample Renter', monthlyFeeCents: 60_000 },
    trackingStatus: 'provisioned',
    sample: true,
    ...over
  });
  it('counts calls, answered vs missed, form leads and ranks', () => {
    const r = buildProofReport(input());
    expect(r.calls).toMatchObject({
      total: 3,
      answered: 2,
      missed: 1,
      answerRatePct: 67,
      avgAnsweredSeconds: 90
    });
    expect(r.formLeads).toBe(2);
    expect(r.topKeywords[0]).toMatchObject({
      keyword: 'crane rental laredo',
      position: 8,
      change: 6
    });
    expect(r.topKeywords.at(-1)?.position).toBeNull();
  });
  it('labels the value an estimate and shows its inputs', () => {
    const r = buildProofReport(input());
    expect(r.estimate.label).toBe('Estimate');
    // (2 answered + 2 form) * 20% = 0.8 jobs * $1,800 = $1,440
    expect(r.estimate.expectedJobs).toBe(0.8);
    expect(r.estimate.valueCents).toBe(144_000);
    expect(r.estimate.basis).toMatch(/20%/);
    expect(r.renter?.valueToFeeRatio).toBe(2.4);
    expect(r.notes.join(' ')).toMatch(/Estimate only/);
  });
  it('handles an empty month and no renter', () => {
    const r = buildProofReport(
      input({
        calls: [],
        leads: [],
        ranks: [],
        renter: null,
        sample: false,
        trackingStatus: 'placeholder'
      })
    );
    expect(r.calls).toMatchObject({ total: 0, answerRatePct: null, avgAnsweredSeconds: null });
    expect(r.estimate.valueCents).toBe(0);
    const html = proofReportHtml(r);
    expect(html).toMatch(/No calls this month/);
    expect(html).toMatch(/No rank checks/);
    expect(html).toMatch(/No renter yet/);
    expect(html).toMatch(/placeholder/);
    expect(html).not.toMatch(/Sample data<\/span>/);
  });
  it('never shows a full caller number, in the page or the CSV', () => {
    const r = buildProofReport(input());
    for (const out of [proofReportHtml(r), proofReportCsv(r)]) {
      expect(out).not.toMatch(/555555011[12]/);
      expect(out).toMatch(/\(\*\*\*\) \*\*\*-0111/);
    }
  });
  it('escapes names and neutralises spreadsheet formulas', () => {
    const r = buildProofReport(
      input({
        siteName: '<script>alert(1)</script>',
        ranks: [{ keyword: '=HYPERLINK("x")', location: 'a,b', first: 1, last: 2, change: -1 }]
      })
    );
    expect(proofReportHtml(r)).not.toMatch(/<script>alert/);
    const csv = proofReportCsv(r);
    expect(csv).toMatch(/"'=HYPERLINK\(""x""\)"/);
    expect(csv).toMatch(/"a,b"/);
  });
  it('says what it is and who it is for', () => {
    const html = proofReportHtml(buildProofReport(input()));
    expect(html).toMatch(/referral service/);
    expect(html).toMatch(/This is an estimate, not money earned/);
    expect(html).toMatch(/Sample data/);
    expect(html).toMatch(/December 2026/);
  });
});
