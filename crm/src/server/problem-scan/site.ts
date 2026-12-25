import { parseHtml, resolveUrl, type RawForm } from './html';
import { domainOf, evidence, isChallenge, normUrl, today, type PassiveFetcher } from './passive';
import type { CollectorResult, Evidence } from './types';

// Site read: homepage plus one contact page, GET only. Port of Tools/problem-scan/site_signals.py and
// booking_path.py (kynetic-brain, branch tools/problem-scan-item-23).

// Chat vendors are detected only by a real script or iframe. The word "chat" in text never counts.
const CHAT_WIDGETS: Record<string, RegExp> = {
  tidio: /code\.tidio\.co|tidiochat/i,
  podium: /connect\.podium\.com|podium\.com\/widget|webchat\.podium|podiumwebchat/i,
  intercom: /widget\.intercom\.io|intercomcdn|intercomsettings/i,
  drift: /js\.driftt\.com|drift\.com\/include/i,
  livechat: /cdn\.livechatinc\.com|livechatinc\.com\/tracking/i,
  tawk: /embed\.tawk\.to/i,
  crisp: /client\.crisp\.chat/i,
  hubspot_chat: /js\.usemessages\.com|hubspotconversations/i,
  zendesk: /static\.zdassets\.com|zopim/i,
  freshchat: /wchat\.freshchat\.com|freshchat/i,
  gohighlevel: /widgets\.leadconnectorhq\.com\/loader\.js|chat-widget|leadconnectorhq\.com\/chat/i,
  birdeye: /webchat\.birdeye|birdeye\.com\/.*(webchat|widget)/i,
  smith_ai: /smith\.ai/i,
  ngage: /ngagelive|ngage\.com/i,
  olark: /static\.olark\.com/i,
  userlike: /userlike-cdn/i,
  textus_widget: /textus\.io|textmagic|trumpia|clickatell|textedly/i
};
const BOOKING_TOOLS: Record<string, RegExp> = {
  calendly: /calendly\.com/i,
  acuity: /acuityscheduling\.com|as\.me\//i,
  square_appointments: /squareup\.com\/appointments|square\.site\/book/i,
  setmore: /setmore\.com/i,
  cal_com: /cal\.com\/|app\.cal\.com/i,
  hubspot_meetings: /meetings\.hubspot\.com/i,
  housecall_pro: /housecallpro\.com/i,
  jobber: /getjobber\.com|clienthub\.getjobber/i,
  ghl_calendar: /leadconnectorhq\.com\/widget\/booking|msgsndr\.com\/widget\/booking/i,
  servicetitan: /servicetitan\.com|st-scheduler/i,
  typeform: /typeform\.com/i,
  jotform: /jotform\.com/i
};
const SOCIALS: Record<string, RegExp> = {
  facebook: /facebook\.com\/(?!sharer|plugins|tr\b)/i,
  instagram: /instagram\.com\//i,
  linkedin: /linkedin\.com\//i,
  youtube: /youtube\.com\/(?!embed)|youtu\.be\//i,
  x_twitter: /(twitter|x)\.com\/(?!intent)/i,
  tiktok: /tiktok\.com\//i,
  houzz: /houzz\.com\//i,
  yelp: /yelp\.com\/biz/i,
  nextdoor: /nextdoor\.com\//i,
  pinterest: /pinterest\.com\//i
};
const ESTIMATE_RE =
  /(free\s+)?(estimate|quote)\b|get\s+(a\s+)?(quote|estimate)|request\s+(a\s+)?(quote|estimate|consultation)|schedule\s+(a\s+)?(consult|estimate|visit|appointment)|book\s+(online|now|a\s+(consult|call|visit|estimate))|get\s+started/i;
const STRONG_ESTIMATE_RE =
  /(free\s+)?(estimate|quote)|request\s+(a\s+)?consultation|schedule\s+(a\s+)?(consult|estimate|visit)|book\s+(online|a\s+(consult|call|visit|estimate))/i;
const GALLERY_RE = /gallery|portfolio|our[\s-]work|projects|before[\s-]*(and|&)[\s-]*after|photos/i;
const REFERRAL_RE = /referral|refer[\s-]+(a[\s-]+)?(friend|neighbor)|refer-a/i;
const FINANCING_RE =
  /financing|finance\s+(your|options)|affirm|synchrony|greensky|wisetack|hearth\b|payment\s+plans?/i;
const CONTACT_HREF_RE = /contact|get-in-touch|reach-us/i;
const NEWSLETTER_RE = /newsletter|subscribe|join\s+our\s+(list|email)/i;
const TEXT_US_RE = /\btext\s+us\b|\btext\s+(me|our)\b|\bsms\s+us\b|\btext\s+\(?\d{3}/i;
const AFTER_HOURS_RE = /24\/7|after[\s-]hours|emergency\s+(service|calls)|we\s+answer/i;

export type FormType =
  | 'mailto'
  | 'search'
  | 'login'
  | 'newsletter'
  | 'estimate'
  | 'contact'
  | 'other';
export type SiteForm = { type: FormType; action: string; method: string; fields: number };

export function classifyForm(f: RawForm): FormType {
  const types = f.inputs.map((i) => i.type);
  const names = f.inputs.map((i) => `${i.name} ${i.placeholder.toLowerCase()}`).join(' ');
  const blob = `${f.action} ${f.id} ${f.cls} ${f.text}`.toLowerCase();
  const visible = f.inputs.filter((i) => !['hidden', 'submit', 'button', 'image'].includes(i.type));
  if (f.action.toLowerCase().startsWith('mailto:')) return 'mailto';
  if (
    types.includes('search') ||
    f.role === 'search' ||
    (blob.includes('search') && visible.length <= 1)
  )
    return 'search';
  if (types.includes('password')) return 'login';
  if (
    visible.length <= 1 &&
    (NEWSLETTER_RE.test(blob) || types.includes('email') || names.includes('email'))
  )
    return 'newsletter';
  if (visible.length < 2) return 'other';
  if (STRONG_ESTIMATE_RE.test(blob) || /address|project|service/.test(names)) return 'estimate';
  return 'contact';
}

export type YearSignals = {
  foundedYear?: number;
  copyrightYear?: number;
  copyrightFirstYear?: number;
  yearsClaimed?: number;
};

export function yearSignals(text: string): YearSignals {
  const out: YearSignals = {};
  const since =
    /(?:since|established(?:\s+in)?|founded(?:\s+in)?|serving[^.]{0,40}since)\s+((?:19|20)\d{2})/i.exec(
      text
    );
  if (since) out.foundedYear = Number(since[1]);
  const cp = /(?:©|copyright)\s*(?:\(c\)\s*)?((?:19|20)\d{2})(?:\s*[-–]\s*((?:19|20)\d{2}))?/i.exec(
    text
  );
  if (cp) {
    out.copyrightYear = Number(cp[2] ?? cp[1]);
    if (cp[2]) out.copyrightFirstYear = Number(cp[1]);
  }
  const claimed = /(\d{1,2})\+?\s+years?\s+(?:of\s+)?(?:experience|in\s+business|serving)/i.exec(
    text
  );
  if (claimed) out.yearsClaimed = Number(claimed[1]);
  return out;
}

export type SiteData = {
  title: string;
  viewport: boolean;
  forms: SiteForm[];
  formTypes: FormType[];
  hasContactOrEstimateForm: boolean;
  estimateLinks: string[];
  estimateCta: boolean;
  bookingTools: string[];
  chatWidgets: string[];
  chatKeywordWithoutWidget: boolean;
  telLinks: string[];
  smsLinks: string[];
  textUs: boolean;
  gallery: boolean;
  referral: boolean;
  financing: boolean;
  newsletter: boolean;
  socials: string[];
  yearSignals: YearSignals;
  jsonLd: Record<string, unknown>;
  contactLinks: string[];
  afterHoursWording: boolean;
  careersLinks: string[];
  contactPage: { url: string } | null;
};

function flattenLd(items: unknown[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const it of items) {
    if (Array.isArray(it)) out.push(...flattenLd(it));
    else if (it && typeof it === 'object') {
      const o = it as Record<string, unknown>;
      if (Array.isArray(o['@graph'])) out.push(...flattenLd(o['@graph']));
      else out.push(o);
    }
  }
  return out;
}

const LOCAL_TYPE_RE =
  /LocalBusiness|HomeAndConstruction|GeneralContractor|Contractor|Roofing|Plumber|Electrician|HVAC/i;
const LD_KEYS = [
  'openingHours',
  'openingHoursSpecification',
  'sameAs',
  'aggregateRating',
  'areaServed',
  'address',
  'telephone',
  'foundingDate',
  'numberOfEmployees',
  'hasMap'
];

export function analyzeHtml(html: string, baseUrl: string): SiteData {
  const p = parseHtml(html);
  const scriptBlob = p.scripts.map((s) => `${s.src} ${s.text.slice(0, 4000)}`).join(' ');
  const iframeBlob = p.iframes.join(' ');
  const hrefs = p.anchors.map((a) => a.href);
  const chat = Object.entries(CHAT_WIDGETS)
    .filter(([, rx]) => rx.test(`${scriptBlob} ${iframeBlob}`))
    .map(([k]) => k)
    .toSorted();
  const bookingBlob = `${hrefs.join(' ')} ${iframeBlob} ${scriptBlob}`;
  const booking = Object.entries(BOOKING_TOOLS)
    .filter(([, rx]) => rx.test(bookingBlob))
    .map(([k]) => k)
    .toSorted();
  const forms: SiteForm[] = p.forms.map((f) => ({
    type: classifyForm(f),
    action: f.action,
    method: f.method,
    fields: f.inputs.filter((i) => !['hidden', 'submit', 'button'].includes(i.type)).length
  }));
  const labels = [...p.anchors.map((a) => `${a.text} ${a.href}`), ...p.buttons];
  const estHits = labels.filter((l) => ESTIMATE_RE.test(l)).map((l) => l.trim().slice(0, 80));
  const tel = [...new Set(hrefs.filter((h) => h.toLowerCase().startsWith('tel:')))].slice(0, 5);
  const sms = [...new Set(hrefs.filter((h) => h.toLowerCase().startsWith('sms:')))].slice(0, 3);
  const text = p.text;
  const ld: unknown[] = [];
  for (const s of p.scripts)
    if (s.ld)
      try {
        ld.push(JSON.parse(s.text));
      } catch {
        /* unreadable JSON-LD is ignored */
      }
  const local = flattenLd(ld).find((x) => LOCAL_TYPE_RE.test(JSON.stringify(x['@type'] ?? '')));
  const jsonLd: Record<string, unknown> = {};
  if (local) for (const k of LD_KEYS) if (local[k]) jsonLd[k] = local[k];
  const contactLinks = [
    ...new Set(
      p.anchors
        .filter(
          (a) =>
            a.href &&
            !/^(tel:|mailto:|sms:|#|javascript:)/i.test(a.href) &&
            (CONTACT_HREF_RE.test(a.href) || /^\s*contact(\s+us)?\s*$/i.test(a.text))
        )
        .map((a) => resolveUrl(a.href, baseUrl))
        .filter((u): u is string => !!u)
    )
  ].slice(0, 3);
  const careersLinks = [
    ...new Set(
      p.anchors
        .filter((a) =>
          /careers|jobs|join[\s-]our[\s-]team|employment|work[\s-]with[\s-]us/i.test(
            `${a.href} ${a.text}`
          )
        )
        .map((a) => resolveUrl(a.href, baseUrl))
        .filter((u): u is string => !!u)
    )
  ].slice(0, 2);
  return {
    title: p.title,
    viewport: p.metas.some((m) => (m.name ?? '').toLowerCase() === 'viewport'),
    forms,
    formTypes: [...new Set(forms.map((f) => f.type))].toSorted(),
    hasContactOrEstimateForm: forms.some((f) => ['contact', 'estimate', 'mailto'].includes(f.type)),
    estimateLinks: estHits.slice(0, 8),
    estimateCta: estHits.some((l) => STRONG_ESTIMATE_RE.test(l)),
    bookingTools: booking,
    chatWidgets: chat,
    chatKeywordWithoutWidget:
      /\blive\s+chat\b|\bchat\s+with\s+us\b/i.test(text) && chat.length === 0,
    telLinks: tel,
    smsLinks: sms,
    textUs: TEXT_US_RE.test(text) || sms.length > 0,
    gallery: labels.some((l) => GALLERY_RE.test(l)),
    referral: REFERRAL_RE.test(labels.join(' ')) || REFERRAL_RE.test(text),
    financing: FINANCING_RE.test(text),
    newsletter: NEWSLETTER_RE.test(text) || forms.some((f) => f.type === 'newsletter'),
    socials: Object.entries(SOCIALS)
      .filter(([, rx]) => hrefs.some((h) => rx.test(h)))
      .map(([k]) => k)
      .toSorted(),
    yearSignals: yearSignals(`${text} ${html.slice(-3000)}`),
    jsonLd,
    contactLinks,
    afterHoursWording: AFTER_HOURS_RE.test(text),
    careersLinks,
    contactPage: null
  };
}

export async function collectSite(
  input: { website: string },
  fetcher: PassiveFetcher,
  now: Date = new Date()
): Promise<CollectorResult<Partial<SiteData> & { fetchStatus?: number }>> {
  const checkedAt = today(now);
  const url = normUrl(input.website);
  if (!url)
    return {
      collector: 'site',
      status: 'unknown',
      checkedAt,
      data: {},
      evidence: [],
      note: 'no website'
    };
  const home = await fetcher(url);
  if (isChallenge(home))
    return {
      collector: 'site',
      status: 'unknown',
      checkedAt,
      data: { fetchStatus: home.status },
      evidence: [
        evidence(
          url,
          'homepage not readable (error or bot challenge); nothing concluded',
          checkedAt
        )
      ],
      note: 'homepage unreadable; not treated as "no form"'
    };
  const d = analyzeHtml(home.text, home.finalUrl);
  const ev: Evidence[] = [evidence(home.finalUrl, 'homepage read', checkedAt)];
  for (const link of d.contactLinks) {
    if (domainOf(link) !== domainOf(home.finalUrl)) continue;
    const page = await fetcher(link);
    if (isChallenge(page)) continue;
    const c = analyzeHtml(page.text, page.finalUrl);
    d.contactPage = { url: page.finalUrl };
    d.bookingTools = [...new Set([...d.bookingTools, ...c.bookingTools])].toSorted();
    d.chatWidgets = [...new Set([...d.chatWidgets, ...c.chatWidgets])].toSorted();
    d.forms = [...d.forms, ...c.forms];
    d.formTypes = [...new Set([...d.formTypes, ...c.formTypes])].toSorted();
    d.hasContactOrEstimateForm = d.hasContactOrEstimateForm || c.hasContactOrEstimateForm;
    d.estimateCta = d.estimateCta || c.estimateCta;
    d.textUs = d.textUs || c.textUs;
    ev.push(evidence(page.finalUrl, 'contact page read', checkedAt));
    break;
  }
  return { collector: 'site', status: 'ok', checkedAt, data: d, evidence: ev, note: '' };
}

export type BookingPath = 'estimate_or_booking' | 'contact_form_only' | 'none';
export type BookingData = {
  path: BookingPath;
  signals: string[];
  plainContactForm: boolean;
  textOption: boolean;
  chat: string[];
};

/** Can a homeowner request an estimate or book online? Built only on the site result (no extra reads). */
export function bookingPath(
  site: CollectorResult<Partial<SiteData>>
): CollectorResult<BookingData> {
  if (site.status !== 'ok')
    return {
      collector: 'booking',
      status: 'unknown',
      checkedAt: site.checkedAt,
      data: {} as BookingData,
      evidence: [],
      note: 'site not readable'
    };
  const d = site.data as SiteData;
  const kinds: string[] = [];
  if (d.bookingTools.length) kinds.push(`booking tool: ${d.bookingTools.join(', ')}`);
  if (d.forms.some((f) => f.type === 'estimate')) kinds.push('estimate request form');
  if (d.estimateCta) kinds.push('estimate or quote link or button');
  const plain = d.forms.some((f) => f.type === 'contact' || f.type === 'mailto');
  const path: BookingPath = kinds.length
    ? 'estimate_or_booking'
    : plain
      ? 'contact_form_only'
      : 'none';
  return {
    collector: 'booking',
    status: 'ok',
    checkedAt: site.checkedAt,
    data: {
      path,
      signals: kinds,
      plainContactForm: plain,
      textOption: d.textUs,
      chat: d.chatWidgets
    },
    evidence: site.evidence.slice(0, 1),
    note: ''
  };
}
