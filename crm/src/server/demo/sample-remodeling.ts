// Sample-data remodeler demo (Demo-Spec S1-02 to S1-06). Pure constants, guards and a deterministic
// data builder. Nothing here touches a database, a provider or the network.

/** Every row the seed writes is recorded in the demo ledger under this batch. */
export const SAMPLE_BATCH = 'sample-remodeling-demo-v1';
export const SAMPLE_SLUG = 'sample-remodeling';
export const SAMPLE_BEFORE_SLUG = 'sample-remodeling-before';
export const SAMPLE_NAME = 'Sample Remodeling Co.';
export const SAMPLE_BEFORE_NAME = 'Sample Remodeling Co. (before)';
export const SAMPLE_REVIEW_LINK = 'https://example.com/review';

export const DEMO_LABEL = 'Sample data. Demo only.';
export const BANNER_TEXT = 'Sample data. Demo only. Sending is off.';
export const NOT_SENT_LABEL = 'Not sent';
export const ESTIMATE_DISCLAIMER =
  'Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.';

export type DemoVariant = 'after' | 'before';

/** True for the two sample tenants. A slug match only: no database read, nothing a client can set. */
export function isSampleDemoSlug(slug: string | null | undefined): boolean {
  return slug === SAMPLE_SLUG || slug === SAMPLE_BEFORE_SLUG;
}

/**
 * Anything queued, blocked or held on a demo tenant reads "Not sent". Sending is off everywhere the
 * demo runs, so even a row marked sent or delivered must not look like a real send on screen.
 */
export function isNotSent(demo: boolean, _status: string): boolean {
  return demo;
}

// ---------------------------------------------------------------- guards

/** Every flag that can make something leave the system (Demo-Spec rule 1). */
export const SEND_FLAGS = [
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
] as const;

type EnvLike = Record<string, string | undefined>;
const TRUE = new Set(['1', 'true', 'yes', 'on']);

/** The demo runs only in stub mode with every send flag off. */
export function assertDemoSendingOff(env: EnvLike): void {
  if (env.PROVIDER_MODE !== 'stub')
    throw new Error('Demo refused: PROVIDER_MODE=stub is required.');
  for (const flag of SEND_FLAGS)
    if (TRUE.has((env[flag] ?? '').trim().toLowerCase()))
      throw new Error(`Demo refused: ${flag} must be off.`);
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const PRODUCTION_WORDS = /prod|kyneticai|portal\./i;
const SAFE_WORDS = /(^|[^a-z])(staging|stage|dev|demo|test|sandbox)([^a-z]|$)/i;

/**
 * The seed refuses anything that is not clearly local or staging. An allow-list, not a deny-list:
 * an unknown host is refused. The message never repeats the password.
 */
export function assertSafeSeedTarget(databaseUrl: string, env: EnvLike): void {
  assertDemoSendingOff(env);
  if (env.NODE_ENV === 'production') throw new Error('Demo seed refused: NODE_ENV is production.');
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('Demo seed refused: the database URL could not be read.');
  }
  const host = url.hostname.toLowerCase();
  const db = decodeURIComponent(url.pathname.replace(/^\//, '')).toLowerCase();
  const where = `${host}/${db}`;
  if (PRODUCTION_WORDS.test(host) || PRODUCTION_WORDS.test(db))
    throw new Error(`Demo seed refused: ${where} looks like production.`);
  const local = LOCAL_HOSTS.has(host);
  if (!local && !SAFE_WORDS.test(host) && !SAFE_WORDS.test(db))
    throw new Error(`Demo seed refused: ${where} is not a local or staging database.`);
}

// ---------------------------------------------------------------- copy

export const REMODEL_FOLLOWUP_STEPS = [
  {
    channel: 'sms' as const,
    delayMinutes: 2 * 1440,
    body: 'Hi {{firstName}}, checking in on the {{serviceName}} proposal we sent. Happy to walk through any of it. Reply STOP to opt out.'
  },
  {
    channel: 'sms' as const,
    delayMinutes: 5 * 1440,
    body: 'Any questions on the proposal? We can adjust scope or materials if that helps.'
  },
  {
    channel: 'sms' as const,
    delayMinutes: 10 * 1440,
    body: 'Still thinking it over? We can hold your spot on the schedule for a bit.'
  },
  {
    channel: 'sms' as const,
    delayMinutes: 20 * 1440,
    body: "Just making sure the proposal didn't get buried. Want to talk it through?"
  },
  {
    channel: 'sms' as const,
    delayMinutes: 30 * 1440,
    body: "Last note from us on this one. If the timing isn't right, no problem. Reply anytime."
  }
];

export const SPEED_TO_LEAD_TEXT =
  'Hi {{firstName}}, thanks for reaching out to {{businessName}} about your {{serviceName}}. We can come out for a free design consultation. What day works best for you? Reply STOP to opt out.';
export const MISSED_CALL_TEXT =
  'Sorry we missed your call to {{businessName}}. Reply here and our team will get back to you. Reply STOP to opt out.';
export const REACTIVATION_TEXT =
  "Hi {{firstName}}, it's {{businessName}}. We're booking spring projects and thought of you. If you've been thinking about a kitchen, bath or basement, reply and we'll set up a free consult. Reply STOP to opt out.";

export const SERVICES = [
  'Kitchen remodel',
  'Bathroom remodel',
  'Basement finish',
  'Home addition',
  'Design consultation'
] as const;

export const STAGES = [
  ['New lead', 10, false, false],
  ['Consultation booked', 25, false, false],
  ['Design in progress', 40, false, false],
  ['Proposal sent', 55, false, false],
  ['Contract signed', 75, false, false],
  ['Build scheduled', 90, false, false],
  ['Won', 100, true, false],
  ['Lost', 0, false, true]
] as const;

export const SAMPLE_HOURS = {
  mon: [{ open: '07:00', close: '17:00' }],
  tue: [{ open: '07:00', close: '17:00' }],
  wed: [{ open: '07:00', close: '17:00' }],
  thu: [{ open: '07:00', close: '17:00' }],
  fri: [{ open: '07:00', close: '17:00' }],
  sat: [{ open: '08:00', close: '12:00' }],
  sun: []
};

export const SAMPLE_MODULES = [
  'platform',
  'crm',
  'alex_core',
  'missed_call_textback',
  'quote_followup',
  'reactivation',
  'quotes',
  // Owns the reviews screens (review requests and the review link).
  'opm'
] as const;

export function renderTemplate(body: string, vars: Record<string, string>): string {
  // A business name that ends in a period must not double it before the next sentence.
  return body
    .replace(/\{\{(\w+)\}\}/g, (_m, k: string) => vars[k] ?? '')
    .replace(/\.\.(?=\s|$)/g, '.');
}

// ---------------------------------------------------------------- estimate (D06)

export function estimateReactivation(input: {
  contacts: number;
  rate: number;
  avgJobCents: number;
}) {
  const jobs = Math.round(input.contacts * input.rate);
  return { jobs, revenueCents: jobs * input.avgJobCents };
}

// ---------------------------------------------------------------- data

export type SampleContact = {
  key: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  group: 'hero' | 'lead' | 'quote' | 'job' | 'reactivation';
  kind?: 'customer' | 'lead';
  createdDaysAgo: number;
  source: string;
  consented: boolean;
};
export type SampleLead = {
  key: string;
  contactKey: string;
  stage: string;
  service: string;
  daysAgo: number;
  dealKey: string | null;
};
export type SampleCall = {
  key: string;
  contactKey: string;
  missed: boolean;
  daysAgo: number;
  hour: number;
};
export type SampleQuote = {
  key: string;
  contactKey: string;
  dealKey: string;
  service: string;
  valueCents: number;
  state: 'open' | 'won' | 'lost';
  stage: string;
  sentDaysAgo: number;
  hero?: string;
};
export type SampleJob = {
  key: string;
  contactKey: string;
  dealKey: string;
  service: string;
  valueCents: number;
  completedDaysAgo: number;
  hero?: string;
};
export type SampleDraft = {
  key: string;
  contactKey: string;
  kind: 'speed_to_lead' | 'missed_call';
  body: string;
  daysAgo: number;
};
export type SampleRun = {
  key: string;
  quoteKey: string;
  currentStep: number;
  status: 'active' | 'stopped_reply';
  nextInDays: number | null;
};
export type SampleReviewRequest = { key: string; contactKey: string; jobKey: string };
export type SampleTask = { key: string; title: string; contactKey: string; dueInDays: number };

export type SampleData = {
  variant: DemoVariant;
  recipesOn: boolean;
  reviewLink: string;
  contacts: SampleContact[];
  leads: SampleLead[];
  calls: SampleCall[];
  quotes: SampleQuote[];
  jobs: SampleJob[];
  reactivation: SampleContact[];
  tasks: SampleTask[];
  drafts: SampleDraft[];
  followUpRuns: SampleRun[];
  reviewRequests: SampleReviewRequest[];
};

const FIRST = [
  'Alex',
  'Blair',
  'Casey',
  'Drew',
  'Emery',
  'Finley',
  'Gray',
  'Harper',
  'Indigo',
  'Jordan',
  'Kai',
  'Logan',
  'Morgan',
  'Noel',
  'Oakley',
  'Parker',
  'Quinn',
  'Reese',
  'Sage',
  'Taylor',
  'Uma',
  'Val',
  'Wren',
  'Xan',
  'Yael',
  'Zion',
  'Avery',
  'Bailey',
  'Cameron',
  'Devon',
  'Elliot',
  'Frankie',
  'Greer',
  'Hollis',
  'Ira',
  'Jules',
  'Kendall',
  'Lane',
  'Marlow',
  'Nico'
];
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const AREA = ['206', '312', '404', '503', '602', '617', '702', '713', '801', '919', '303', '215'];
const LEAD_SOURCES = [
  ...Array<string>(10).fill('web_form'),
  ...Array<string>(8).fill('phone'),
  ...Array<string>(3).fill('referral'),
  ...Array<string>(3).fill('directory')
];

const HEROES = [
  ['Priya', 'S.'],
  ['Marcus', 'T.'],
  ['Dana', 'R.'],
  ['Kevin', 'L.'],
  ['Erin', 'K.'],
  ['Luis', 'G.'],
  ['Hannah', 'W.']
] as const;
const HERO_NAMES = new Set(HEROES.map(([f, l]) => `${f} ${l}`));

const hero = (n: string) => `hero-${n.toLowerCase()}`;
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/**
 * Builds the whole sample dataset from nothing but the anchor date. Same anchor, same output, so a
 * reseed always looks current and never differs. `before` keeps the same people and history but has
 * no drafts, no follow-up runs and no review requests, with every recipe off.
 */
export function buildSampleData(_anchor: Date, variant: DemoVariant): SampleData {
  const after = variant === 'after';
  const contacts: SampleContact[] = [];
  let phoneSlot = 0;
  let nameSeq = 0;
  const nextPhone = () => `+1${AREA[phoneSlot % AREA.length]}555${pad(100 + phoneSlot++, 4)}`;
  const nextName = (): [string, string] => {
    for (;;) {
      const i = nameSeq++;
      const first = FIRST[(i * 7) % FIRST.length]!;
      const last = `${LETTERS[(i * 11 + Math.floor(i / FIRST.length)) % 26]}.`;
      if (!HERO_NAMES.has(`${first} ${last}`)) return [first, last];
    }
  };
  const add = (
    c: Omit<SampleContact, 'firstName' | 'lastName' | 'phone' | 'email'> & {
      name?: readonly [string, string];
      withPhone: boolean;
    }
  ): SampleContact => {
    const [firstName, lastName] = c.name ?? nextName();
    const { name: _n, withPhone, ...rest } = c;
    const contact: SampleContact = {
      ...rest,
      firstName,
      lastName,
      phone: withPhone ? nextPhone() : null,
      email: `${c.key}@example.com`
    };
    contacts.push(contact);
    return contact;
  };

  // Hero people first, in the order of the spec table.
  const heroDefs: Record<string, { created: number; source: string; consented: boolean }> = {
    Priya: { created: 0, source: 'web_form', consented: true },
    Marcus: { created: 1, source: 'phone', consented: true },
    Dana: { created: 12, source: 'referral', consented: true },
    Kevin: { created: 18, source: 'web_form', consented: true },
    Erin: { created: 40, source: 'web_form', consented: true },
    Luis: { created: 730, source: 'past_customer_import', consented: true },
    Hannah: { created: 30, source: 'web_form', consented: true }
  };
  for (const [first, last] of HEROES) {
    const d = heroDefs[first]!;
    add({
      key: hero(first),
      name: [first, last],
      withPhone: true,
      group: first === 'Luis' ? 'reactivation' : 'hero',
      kind: first === 'Luis' ? 'customer' : undefined,
      createdDaysAgo: d.created,
      source: d.source,
      consented: d.consented
    });
  }
  const byKey = new Map(contacts.map((c) => [c.key, c]));

  // 24 new leads over 30 days: 3 heroes, 21 generated. Spread across the early pipeline stages.
  const leadStages = ['New lead', 'Consultation booked', 'Design in progress', 'Proposal sent'];
  const leads: SampleLead[] = [];
  const leadHeroes = ['priya', 'marcus', 'hannah'];
  for (let i = 0; i < 24; i++) {
    let contactKey: string;
    if (i < 3) contactKey = hero(leadHeroes[i]!);
    else {
      const c = add({
        key: `lead-${pad(i)}`,
        withPhone: true,
        group: 'lead',
        createdDaysAgo: 1 + ((i * 5) % 29),
        source: LEAD_SOURCES[i]!,
        consented: true
      });
      contactKey = c.key;
    }
    const isHannah = contactKey === hero('hannah');
    leads.push({
      key: `lead-${pad(i)}`,
      contactKey,
      stage: i === 0 ? 'New lead' : leadStages[i % leadStages.length]!,
      service: SERVICES[i % 4]!,
      daysAgo: i === 0 ? 0 : 1 + ((i * 5) % 29),
      dealKey: isHannah ? null : `deal-lead-${pad(i)}`
    });
  }

  // 40 inbound calls in 30 days; 9 are missed. Marcus T.'s missed call is the hero.
  const calls: SampleCall[] = [];
  const missedAt = new Set([1, 6, 11, 15, 20, 24, 29, 33, 38]);
  for (let i = 0; i < 40; i++) {
    const missed = missedAt.has(i);
    calls.push({
      key: `call-${pad(i)}`,
      contactKey: i === 1 ? hero('marcus') : leads[(i * 3) % leads.length]!.contactKey,
      missed,
      daysAgo: i === 1 ? 0 : (i * 3) % 30,
      hour: 8 + (i % 9)
    });
  }
  // Marcus must not be tied to a second missed call by the rotation above.
  for (const [i, c] of calls.entries())
    if (i !== 1 && c.contactKey === hero('marcus') && c.missed)
      c.contactKey =
        leads[(i * 3 + 1) % leads.length]!.contactKey === hero('marcus')
          ? leads[(i * 3 + 2) % leads.length]!.contactKey
          : leads[(i * 3 + 1) % leads.length]!.contactKey;

  // 14 quotes in 60 days: 6 open, 4 won, 4 lost. Values are round thousands from $15K to $80K.
  const quotes: SampleQuote[] = [];
  const quoteSpecs: {
    state: SampleQuote['state'];
    hero?: string;
    value: number;
    sent: number;
    contact?: string;
  }[] = [
    { state: 'open', hero: 'Dana R.', value: 45, sent: 3, contact: hero('dana') },
    { state: 'open', hero: 'Kevin L.', value: 28, sent: 9, contact: hero('kevin') },
    { state: 'open', value: 62, sent: 1 },
    { state: 'open', value: 35, sent: 6 },
    { state: 'open', value: 18, sent: 12 },
    { state: 'open', value: 52, sent: 21 },
    { state: 'won', hero: 'Hannah W.', value: 40, sent: 33, contact: hero('hannah') },
    { state: 'won', value: 75, sent: 41 },
    { state: 'won', value: 24, sent: 48 },
    { state: 'won', value: 58, sent: 55 },
    { state: 'lost', value: 80, sent: 30 },
    { state: 'lost', value: 21, sent: 38 },
    { state: 'lost', value: 66, sent: 45 },
    { state: 'lost', value: 15, sent: 52 }
  ];
  for (const [i, s] of quoteSpecs.entries()) {
    const contactKey =
      s.contact ??
      add({
        key: `quote-${pad(i)}`,
        withPhone: true,
        group: 'quote',
        createdDaysAgo: s.sent + 5,
        source: i % 2 ? 'web_form' : 'phone',
        consented: true
      }).key;
    quotes.push({
      key: `quote-${pad(i)}`,
      contactKey,
      dealKey: `deal-quote-${pad(i)}`,
      service: SERVICES[i % 4]!,
      valueCents: s.value * 1_000_00,
      state: s.state,
      stage:
        s.state === 'open'
          ? 'Proposal sent'
          : s.state === 'lost'
            ? 'Lost'
            : s.hero === 'Hannah W.'
              ? 'Build scheduled'
              : 'Won',
      sentDaysAgo: s.sent,
      hero: s.hero
    });
  }

  // 18 completed jobs in 90 days, one review request each. Erin K. finished yesterday.
  const jobs: SampleJob[] = [];
  for (let i = 0; i < 18; i++) {
    const isErin = i === 0;
    const contactKey = isErin
      ? hero('erin')
      : add({
          key: `job-${pad(i)}`,
          withPhone: true,
          group: 'job',
          createdDaysAgo: 30 + i * 3,
          source: 'referral',
          consented: true
        }).key;
    jobs.push({
      key: `job-${pad(i)}`,
      contactKey,
      dealKey: `deal-job-${pad(i)}`,
      service: SERVICES[(i + 1) % 4]!,
      valueCents: isErin ? 22_000_00 : (15 + ((i * 7) % 66)) * 1_000_00,
      completedDaysAgo: isErin ? 1 : 2 + ((i * 5) % 88),
      hero: isErin ? 'Erin K.' : undefined
    });
  }

  // 800 past contacts for reactivation: 320 customers (Luis G. is one) and 480 past leads.
  const reactivation: SampleContact[] = [byKey.get(hero('luis'))!];
  for (let i = 1; i < 800; i++) {
    const kind: 'customer' | 'lead' = i < 320 ? 'customer' : 'lead';
    // 48 have no consent on file, so the preview's eligible count is below the audience count.
    const consented = i % 17 !== 0;
    reactivation.push(
      add({
        key: `past-${pad(i, 3)}`,
        withPhone: false,
        group: 'reactivation',
        kind,
        createdDaysAgo: kind === 'customer' ? 120 + i : 90 + i,
        source: 'past_customer_import',
        consented
      })
    );
  }

  const tasks: SampleTask[] = Array.from({ length: 12 }, (_v, i) => ({
    key: `task-${pad(i)}`,
    title: `Sample task: follow up with ${byKey.get(quotes[i % quotes.length]!.contactKey)?.firstName ?? 'a homeowner'} about the proposal`,
    contactKey: quotes[i % quotes.length]!.contactKey,
    dueInDays: (i % 5) - 1
  }));

  const drafts: SampleDraft[] = [];
  const followUpRuns: SampleRun[] = [];
  const reviewRequests: SampleReviewRequest[] = [];
  if (after) {
    for (const l of leads)
      drafts.push({
        key: `draft-lead-${l.key}`,
        contactKey: l.contactKey,
        kind: 'speed_to_lead',
        body: SPEED_TO_LEAD_TEXT,
        daysAgo: l.daysAgo
      });
    for (const c of calls.filter((x) => x.missed))
      drafts.push({
        key: `draft-${c.key}`,
        contactKey: c.contactKey,
        kind: 'missed_call',
        body: MISSED_CALL_TEXT,
        daysAgo: c.daysAgo
      });
    const open = quotes.filter((q) => q.state === 'open');
    const steps = [2, 1, 3, 2, 4, 5];
    for (const [i, q] of open.entries()) {
      const kevin = q.hero === 'Kevin L.';
      const step = q.hero === 'Dana R.' ? 2 : steps[i]!;
      const delay = REMODEL_FOLLOWUP_STEPS[Math.min(step, 5) - 1]!.delayMinutes / 1440;
      followUpRuns.push({
        key: `run-${q.key}`,
        quoteKey: q.key,
        currentStep: step,
        status: kevin ? 'stopped_reply' : 'active',
        nextInDays: kevin ? null : Math.max(1, delay - q.sentDaysAgo)
      });
    }
    for (const j of jobs)
      reviewRequests.push({ key: `review-${j.key}`, contactKey: j.contactKey, jobKey: j.key });
  }

  return {
    variant,
    recipesOn: after,
    reviewLink: SAMPLE_REVIEW_LINK,
    contacts,
    leads,
    calls,
    quotes,
    jobs,
    reactivation,
    tasks,
    drafts,
    followUpRuns,
    reviewRequests
  };
}
