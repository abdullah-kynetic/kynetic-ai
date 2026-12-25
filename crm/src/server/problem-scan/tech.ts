import { evidence, normUrl, today, type PassivePage } from './passive';
import type { CollectorResult } from './types';

// Tech-stack detection in the spirit of wappalyzergo (github.com/projectdiscovery/wappalyzergo, MIT).
// The detection idea is ported: a small table of fingerprints matched against the homepage HTML and
// response headers the scan already fetched. The fingerprints below are written fresh for the stacks a
// home-remodeling business is likely to use; no wappalyzergo code is copied. Nothing here makes a request.
//
// Third-party notice for the idea and the rule format: Wappalyzer fingerprints (c) the Wappalyzer authors and
// wappalyzergo (c) ProjectDiscovery, both MIT licensed. If their fingerprint data is ever copied in, keep
// their MIT notice with it.

export type TechKind = 'builder' | 'cms' | 'booking' | 'chat' | 'analytics' | 'ecommerce' | 'old';

type Rule = {
  name: string;
  kind: TechKind;
  html?: RegExp;
  /** header name -> pattern (empty pattern = header just present). */
  headers?: Record<string, RegExp>;
  /** A meta generator tag pattern. */
  generator?: RegExp;
};

const RULES: Rule[] = [
  // Site builders and CMS
  { name: 'WordPress', kind: 'cms', html: /wp-content\/|wp-includes\//i, generator: /wordpress/i },
  {
    name: 'Wix',
    kind: 'builder',
    html: /static\.wixstatic\.com|wix-code|X-Wix-/i,
    headers: { 'x-wix-request-id': /./ },
    generator: /wix\.com/i
  },
  {
    name: 'Squarespace',
    kind: 'builder',
    html: /static1\.squarespace\.com|squarespace-cdn|sqs-block/i,
    generator: /squarespace/i
  },
  {
    name: 'GoDaddy Website Builder',
    kind: 'builder',
    html: /img1\.wsimg\.com|websitebuilder\.godaddy|godaddy\.com\/website/i,
    generator: /godaddy/i
  },
  {
    name: 'Webflow',
    kind: 'builder',
    html: /assets\.website-files\.com|cdn\.prod\.website-files\.com|data-wf-(page|site)/i,
    generator: /webflow/i
  },
  {
    name: 'Weebly',
    kind: 'builder',
    html: /editmysite\.com|weebly\.com\/|cdn\d*\.editmysite/i,
    generator: /weebly/i
  },
  { name: 'Duda', kind: 'builder', html: /irp\.cdn-website\.com|dudaone|multiscreensite\.com/i },
  { name: 'Shopify', kind: 'ecommerce', html: /cdn\.shopify\.com|Shopify\.theme/i },
  { name: 'Joomla', kind: 'cms', html: /\/media\/jui\/|\/components\/com_/i, generator: /joomla/i },
  {
    name: 'Drupal',
    kind: 'cms',
    html: /sites\/(all|default)\/(themes|modules|files)\//i,
    generator: /drupal/i
  },
  {
    name: 'HubSpot CMS',
    kind: 'cms',
    html: /hs-sites\.com|hubspotusercontent|hs-scripts\.com\/\d+\.js/i
  },
  { name: 'GoHighLevel', kind: 'builder', html: /leadconnectorhq\.com|msgsndr\.com|gohighlevel/i },
  {
    name: 'Elementor',
    kind: 'builder',
    html: /elementor(-frontend|\/assets)|class="[^"]*elementor-/i
  },
  { name: 'Divi', kind: 'builder', html: /et-boc|et_pb_|\/themes\/Divi\//i },
  {
    name: 'Next.js',
    kind: 'cms',
    html: /_next\/static|__NEXT_DATA__/i,
    headers: { 'x-powered-by': /next\.js/i }
  },
  // Booking and chat widgets
  { name: 'Calendly', kind: 'booking', html: /calendly\.com/i },
  { name: 'Acuity Scheduling', kind: 'booking', html: /acuityscheduling\.com|as\.me\//i },
  { name: 'Housecall Pro', kind: 'booking', html: /housecallpro\.com/i },
  { name: 'Jobber', kind: 'booking', html: /getjobber\.com|clienthub\.getjobber/i },
  { name: 'Tidio', kind: 'chat', html: /code\.tidio\.co|tidiochat/i },
  { name: 'Podium', kind: 'chat', html: /connect\.podium\.com|webchat\.podium|podiumwebchat/i },
  { name: 'Intercom', kind: 'chat', html: /widget\.intercom\.io|intercomcdn/i },
  { name: 'Tawk.to', kind: 'chat', html: /embed\.tawk\.to/i },
  { name: 'LiveChat', kind: 'chat', html: /cdn\.livechatinc\.com/i },
  { name: 'Drift', kind: 'chat', html: /js\.driftt\.com/i },
  { name: 'Crisp', kind: 'chat', html: /client\.crisp\.chat/i },
  { name: 'HubSpot chat', kind: 'chat', html: /js\.usemessages\.com|hubspotconversations/i },
  // Analytics and tag managers
  {
    name: 'Google Analytics',
    kind: 'analytics',
    html: /google-analytics\.com\/(analytics|ga)\.js|gtag\/js\?id=(G|UA)-|googletagmanager\.com\/gtag/i
  },
  {
    name: 'Google Tag Manager',
    kind: 'analytics',
    html: /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]+/
  },
  {
    name: 'Meta Pixel',
    kind: 'analytics',
    html: /connect\.facebook\.net\/[^"']*fbevents\.js|fbq\(\s*['"]init/i
  },
  { name: 'Hotjar', kind: 'analytics', html: /static\.hotjar\.com/i },
  { name: 'Microsoft Clarity', kind: 'analytics', html: /clarity\.ms\/tag/i },
  // Signs of an old or abandoned build
  { name: 'Microsoft FrontPage', kind: 'old', generator: /frontpage/i },
  { name: 'Adobe Flash', kind: 'old', html: /<embed[^>]+\.swf|<object[^>]+shockwave|\.swf["'?]/i },
  {
    name: 'Dreamweaver template',
    kind: 'old',
    html: /<!--\s*InstanceBegin|MM_preloadImages|MM_swapImage/i
  },
  { name: 'Table layout and spacer GIFs', kind: 'old', html: /spacer\.gif|<font\s[^>]*face=/i },
  {
    name: 'GoDaddy Website Builder (legacy)',
    kind: 'old',
    html: /websitetonight|wsb\.godaddy|\/\/ws\.godaddy\.com/i
  },
  {
    name: 'Wix ADI / old Wix',
    kind: 'old',
    html: /wix\.com\/website-template|wixsite\.com\/[^"']+\/_partials/i
  }
];

export type TechHit = { name: string; kind: TechKind };

export type TechData = {
  technologies: TechHit[];
  builder: string | null;
  booking: string[];
  chat: string[];
  analytics: string[];
  /** Fingerprints of an old or abandoned build (FrontPage, Flash, Dreamweaver templates and similar). */
  oldSigns: string[];
  generator: string | null;
  /** Latest year found in the copyright line, when the page shows one. */
  copyrightYear: number | null;
};

/** Pure: matches fingerprints against HTML and headers. No network. */
export function detectTech(html: string, headers: Record<string, string> = {}): TechData {
  const gen =
    /<meta[^>]+name=["']generator["'][^>]*content=["']([^"']+)["']/i.exec(html) ??
    /<meta[^>]+content=["']([^"']+)["'][^>]*name=["']generator["']/i.exec(html);
  const generator = gen?.[1]?.slice(0, 80) ?? null;
  const hits: TechHit[] = [];
  for (const r of RULES) {
    const byHtml = r.html?.test(html) ?? false;
    const byGen = !!generator && (r.generator?.test(generator) ?? false);
    const byHdr = r.headers
      ? Object.entries(r.headers).some(([h, re]) => h in headers && re.test(headers[h]))
      : false;
    if (byHtml || byGen || byHdr) hits.push({ name: r.name, kind: r.kind });
  }
  const uniq = [...new Map(hits.map((h) => [h.name, h])).values()];
  const names = (k: TechKind) => uniq.filter((h) => h.kind === k).map((h) => h.name);
  // Plugins like Elementor and Divi sit on WordPress; the site builder is the first of builder, then cms.
  const builder =
    names('builder').find((n) => !['Elementor', 'Divi'].includes(n)) ??
    names('cms')[0] ??
    names('builder')[0] ??
    null;
  const years = [
    ...html.matchAll(
      /(?:©|&copy;|copyright)[^<]{0,40}?((?:19|20)\d{2})(?:\s*[-–]\s*((?:19|20)\d{2}))?/gi
    )
  ].map((m) => Number(m[2] ?? m[1]));
  return {
    technologies: uniq,
    builder,
    booking: names('booking'),
    chat: names('chat'),
    analytics: names('analytics'),
    oldSigns: names('old'),
    generator,
    copyrightYear: years.length ? Math.max(...years) : null
  };
}

export function collectTech(
  input: { website: string },
  page: PassivePage | null,
  now: Date = new Date()
): CollectorResult<Partial<TechData>> {
  const checkedAt = today(now);
  const base = { collector: 'tech' as const, checkedAt };
  if (!page || page.status !== 200 || page.text.length < 300)
    return {
      ...base,
      status: 'unknown',
      data: {},
      evidence: [],
      note: 'homepage not readable, no stack detected'
    };
  const data = detectTech(page.text, page.headers);
  return {
    ...base,
    status: 'ok',
    data,
    evidence: [
      evidence(
        normUrl(input.website),
        'homepage HTML and headers matched against tech fingerprints',
        checkedAt
      )
    ],
    note: ''
  };
}
