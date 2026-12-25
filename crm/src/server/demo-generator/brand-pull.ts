import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { KYNETIC_FALLBACK_COLORS } from './constants';

// Brand pull (free): plain HTTP GET of the prospect's homepage and linked CSS. Parsing works on strings
// so it can be tested on saved sample HTML. Every value carries the URL it came from.

export type Sourced<T> = { value: T; source: string };
export type BrandProfile = {
  name: Sourced<string> | null;
  logoUrl: Sourced<string> | null;
  faviconUrl: Sourced<string> | null;
  colors: {
    primary: Sourced<string>;
    accent: Sourced<string> | null;
    dark: Sourced<string> | null;
  };
  phone: Sourced<string> | null;
  services: Sourced<string[]> | null;
  reviewsLink: Sourced<string> | null;
  socials: Sourced<string>[];
  /** True when the site could not be read or had no usable colors, and Kynetic colors were used. */
  usedFallbackColors: boolean;
  /** True when no logo was found and a text logo is used. */
  textLogo: boolean;
  notes: string[];
};

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g
  )) {
    out[m[1].toLowerCase()] = decode(m[3] ?? m[4] ?? m[5] ?? '');
  }
  return out;
}

export function resolveUrl(href: string, base: string): string | null {
  try {
    const u = new URL(href, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

// ---- colors ----

export function normalizeColor(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return `#${m[1].replace(/./g, (c) => c + c)}`;
  m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(s);
  if (m) return `#${m[1]}`;
  m = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/.exec(s);
  if (m) {
    const [r, g, b] = [m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)));
    return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
  }
  return null;
}

function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colors (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Text color to put on a brand-colored background: white or near-black, whichever reads better (WCAG AA). */
export function readableOn(bg: string): string {
  return contrastRatio(bg, '#ffffff') >= contrastRatio(bg, '#1a1a1a') ? '#ffffff' : '#1a1a1a';
}

/** The brand color for text on white: the color itself when it passes 4.5:1, else the dark brand color. */
export function inkOnWhite(color: string, dark: string): string {
  if (contrastRatio(color, '#ffffff') >= 4.5) return color;
  return contrastRatio(dark, '#ffffff') >= 4.5 ? dark : '#1a1a1a';
}

/** A brand color: not white, not black, not a flat grey. */
export function isBrandColor(hex: string): boolean {
  const [r, g, b] = rgb(hex);
  const spread = Math.max(r, g, b) - Math.min(r, g, b);
  const l = luminance(hex);
  return spread >= 28 && l > 0.02 && l < 0.85;
}

const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g;

export type ColorFindings = {
  themeColor: string | null;
  variables: { name: string; color: string }[];
  uiColors: string[];
  frequent: string[];
  darkest: string | null;
};

export function extractColors(html: string, css: string): ColorFindings {
  const metaTheme = /<meta[^>]+name=["']theme-color["'][^>]*>/i.exec(html);
  const themeColor = metaTheme ? normalizeColor(attrs(metaTheme[0]).content ?? '') : null;

  const variables: { name: string; color: string }[] = [];
  for (const m of css.matchAll(
    /(--[a-z0-9-]*(?:primary|brand|accent|main|theme|color-1|secondary)[a-z0-9-]*)\s*:\s*([^;}]+)/gi
  )) {
    const color = normalizeColor(m[2].trim().split(/\s+/)[0] ?? '');
    if (color) variables.push({ name: m[1].toLowerCase(), color });
  }

  // background colors of buttons, headers and calls to action
  const uiColors: string[] = [];
  for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    if (!/(btn|button|cta|header|\.nav|navbar|banner|hero)/i.test(m[1])) continue;
    const bg = /background(?:-color)?\s*:\s*([^;]+)/i.exec(m[2]);
    const c = bg ? normalizeColor((bg[1].match(COLOR_RE) ?? [])[0] ?? '') : null;
    if (c) uiColors.push(c);
  }

  const counts = new Map<string, number>();
  for (const m of `${css}\n${html}`.matchAll(COLOR_RE)) {
    const c = normalizeColor(m[0]);
    if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const ranked = [...counts.entries()].toSorted((a, b) => b[1] - a[1]).map(([c]) => c);
  const frequent = ranked.filter(isBrandColor).slice(0, 5);
  const darks = ranked.filter((c) => luminance(c) < 0.05);
  return { themeColor, variables, uiColors, frequent, darkest: darks[0] ?? null };
}

export function chooseColors(
  f: ColorFindings,
  pageUrl: string
): {
  primary: Sourced<string>;
  accent: Sourced<string> | null;
  dark: Sourced<string> | null;
  fallback: boolean;
} {
  const picks: Sourced<string>[] = [];
  const add = (value: string | null | undefined, source: string) => {
    if (value && isBrandColor(value) && !picks.some((p) => p.value === value))
      picks.push({ value, source });
  };
  for (const v of f.variables.filter((x) => /primary|brand/.test(x.name)))
    add(v.color, `${pageUrl} (CSS ${v.name})`);
  add(f.themeColor, `${pageUrl} (theme-color meta)`);
  for (const c of f.uiColors) add(c, `${pageUrl} (button or header color)`);
  for (const v of f.variables.filter((x) => !/primary|brand/.test(x.name)))
    add(v.color, `${pageUrl} (CSS ${v.name})`);
  for (const c of f.frequent) add(c, `${pageUrl} (most used color)`);
  const dark = f.darkest ? { value: f.darkest, source: `${pageUrl} (darkest color)` } : null;
  if (picks.length === 0) {
    return {
      primary: { value: KYNETIC_FALLBACK_COLORS.primary, source: 'Kynetic fallback color' },
      accent: null,
      dark: { value: KYNETIC_FALLBACK_COLORS.dark, source: 'Kynetic fallback color' },
      fallback: true
    };
  }
  return { primary: picks[0], accent: picks[1] ?? null, dark, fallback: false };
}

// ---- html ----

const SERVICE_WORDS =
  /(kitchen|bath|bathroom|remodel|renovat|addition|basement|flooring|roof|siding|window|deck|patio|paint|cabinet|countertop|garage|whole.?home|outdoor|design)/i;
const SOCIAL_HOSTS =
  /^(?:www\.)?(facebook\.com|instagram\.com|youtube\.com|linkedin\.com|twitter\.com|x\.com|houzz\.com|yelp\.com|nextdoor\.com|tiktok\.com|pinterest\.com)$/i;
const REVIEW_LINK =
  /(g\.page\/|search\.google\.com\/local\/(?:write)?reviews?|google\.com\/maps\/place|maps\.app\.goo\.gl|g\.co\/kgs|google\.com\/maps\?cid=)/i;

function stripTags(s: string): string {
  return decode(
    s
      .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
  );
}

export function cssLinks(html: string, pageUrl: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if (/stylesheet/i.test(a.rel ?? '') && a.href) {
      const u = resolveUrl(a.href, pageUrl);
      if (u && !out.includes(u)) out.push(u);
    }
  }
  return out.slice(0, 3);
}

export function parseBrandHtml(html: string, css: string, pageUrl: string): BrandProfile {
  const notes: string[] = [];
  const metas: Record<string, string> = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property ?? a.name ?? '').toLowerCase();
    if (key && a.content && !(key in metas)) metas[key] = a.content;
  }

  // name
  let name: Sourced<string> | null = null;
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (metas['og:site_name'])
    name = { value: metas['og:site_name'], source: `${pageUrl} (og:site_name)` };
  else if (metas['application-name'])
    name = { value: metas['application-name'], source: `${pageUrl} (application-name)` };
  else if (titleMatch) {
    const parts = stripTags(titleMatch[1])
      .split(/\s[|\-–—:]\s|\s[|\-–—]\s?/)
      .map((p) => p.trim())
      .filter(Boolean);
    const pick = parts.length > 1 ? parts[parts.length - 1] : parts[0];
    if (pick) name = { value: pick.slice(0, 120), source: `${pageUrl} (page title)` };
  }

  // logo: an image inside the header or nav that looks like a logo, then og:image, then touch icon
  let logoUrl: Sourced<string> | null = null;
  const header = /<(header|nav)\b[\s\S]*?<\/\1>/i.exec(html)?.[0] ?? html.slice(0, 20000);
  const imgs = [...header.matchAll(/<img\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const logoImg =
    imgs.find((a) =>
      /logo/i.test(`${a.class ?? ''} ${a.id ?? ''} ${a.alt ?? ''} ${a.src ?? a['data-src'] ?? ''}`)
    ) ?? imgs[0];
  const logoSrc = logoImg?.src ?? logoImg?.['data-src'];
  if (logoSrc) {
    const u = resolveUrl(logoSrc, pageUrl);
    if (u) logoUrl = { value: u, source: `${pageUrl} (header logo)` };
    if (!name && logoImg?.alt)
      name = { value: logoImg.alt.slice(0, 120), source: `${pageUrl} (logo alt text)` };
  }
  if (!logoUrl && metas['og:image']) {
    const u = resolveUrl(metas['og:image'], pageUrl);
    if (u) logoUrl = { value: u, source: `${pageUrl} (og:image)` };
  }

  // favicon
  let faviconUrl: Sourced<string> | null = null;
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if (/icon/i.test(a.rel ?? '') && a.href) {
      const u = resolveUrl(a.href, pageUrl);
      if (u && (!faviconUrl || /apple-touch/i.test(a.rel ?? '')))
        faviconUrl = { value: u, source: `${pageUrl} (link rel icon)` };
    }
  }

  // phone
  let phone: Sourced<string> | null = null;
  const tel = /href=["']tel:([^"']+)["']/i.exec(html);
  if (tel) {
    const digits = decodeURIComponent(tel[1])
      .replace(/\D/g, '')
      .replace(/^1(?=\d{10}$)/, '');
    if (digits.length === 10)
      phone = {
        value: `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`,
        source: `${pageUrl} (tel link)`
      };
  }

  // services: nav links and headings that name a service
  const serviceSet = new Set<string>();
  for (const m of html.matchAll(/<(a|h2|h3)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
    const t = stripTags(m[2]);
    if (t.length >= 4 && t.length <= 40 && SERVICE_WORDS.test(t)) serviceSet.add(t);
    if (serviceSet.size >= 8) break;
  }
  const services = serviceSet.size
    ? { value: [...serviceSet], source: `${pageUrl} (navigation and headings)` }
    : null;

  // reviews link and socials
  let reviewsLink: Sourced<string> | null = null;
  const socials: Sourced<string>[] = [];
  for (const m of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = attrs(m[0]).href;
    const u = href ? resolveUrl(href, pageUrl) : null;
    if (!u) continue;
    if (!reviewsLink && REVIEW_LINK.test(u))
      reviewsLink = { value: u, source: `${pageUrl} (link)` };
    const host = new URL(u).hostname;
    if (SOCIAL_HOSTS.test(host) && !socials.some((s) => s.value === u) && socials.length < 8)
      socials.push({ value: u, source: `${pageUrl} (link)` });
  }

  const colorPick = chooseColors(extractColors(html, css), pageUrl);
  if (colorPick.fallback) notes.push('No usable brand colors found. Kynetic colors used.');
  if (!logoUrl) notes.push('No logo found. A text logo is used.');
  if (!name) notes.push('No business name found on the page.');

  return {
    name,
    logoUrl,
    faviconUrl,
    colors: { primary: colorPick.primary, accent: colorPick.accent, dark: colorPick.dark },
    phone,
    services,
    reviewsLink,
    socials,
    usedFallbackColors: colorPick.fallback,
    textLogo: !logoUrl,
    notes
  };
}

/** The profile used when the site cannot be read at all. */
export function fallbackBrand(businessName: string, website: string, why: string): BrandProfile {
  return {
    name: { value: businessName, source: 'Entered by hand' },
    logoUrl: null,
    faviconUrl: null,
    colors: {
      primary: { value: KYNETIC_FALLBACK_COLORS.primary, source: 'Kynetic fallback color' },
      accent: null,
      dark: { value: KYNETIC_FALLBACK_COLORS.dark, source: 'Kynetic fallback color' }
    },
    phone: null,
    services: null,
    reviewsLink: null,
    socials: [],
    usedFallbackColors: true,
    textLogo: true,
    notes: [why, `Site: ${website}`]
  };
}

// ---- fetching ----

const BLOCK_MARKERS = [
  'just a moment',
  'checking your browser',
  'cf-chl',
  'attention required',
  'captcha',
  '_incapsula_',
  'access denied'
];

function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  const v = ip.toLowerCase();
  return (
    v === '::1' ||
    v === '::' ||
    v.startsWith('fc') ||
    v.startsWith('fd') ||
    v.startsWith('fe80') ||
    v.startsWith('::ffff:')
  );
}

/** Only public http(s) hosts are read. Private and local addresses are refused. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  const u = new URL(raw);
  if (u.protocol !== 'http:' && u.protocol !== 'https:')
    throw new Error('Only http and https addresses are read');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal'))
    throw new Error('Local addresses are not read');
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new Error('Private addresses are not read');
  } else {
    const found = await lookup(host, { all: true });
    if (found.length === 0 || found.some((f) => isPrivateAddress(f.address)))
      throw new Error('Private addresses are not read');
  }
  return u;
}

export type Fetcher = (
  url: string
) => Promise<{ status: number; text: string; finalUrl: string } | null>;

export const httpFetcher: Fetcher = async (url) => {
  try {
    await assertPublicUrl(url);
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; KyneticPublicRead/1.0; passive read)',
        Accept: 'text/html,text/css,*/*'
      }
    });
    const buf = await res.arrayBuffer();
    const text = new TextDecoder().decode(buf.slice(0, 2_000_000));
    return { status: res.status, text, finalUrl: res.url || url };
  } catch {
    return null;
  }
};

/** Reads the homepage and up to 3 linked stylesheets. Never throws; falls back to Kynetic colors. */
export async function pullBrand(
  businessName: string,
  website: string,
  fetcher: Fetcher = httpFetcher
): Promise<BrandProfile> {
  const url = /^https?:\/\//i.test(website) ? website : `https://${website}`;
  const page = await fetcher(url);
  if (!page) return fallbackBrand(businessName, website, 'The site could not be read.');
  if (page.status >= 400)
    return fallbackBrand(businessName, website, `The site answered ${page.status}.`);
  const lower = page.text.slice(0, 4000).toLowerCase();
  if (BLOCK_MARKERS.some((m) => lower.includes(m)) && page.text.length < 20000)
    return fallbackBrand(businessName, website, 'The site blocked the read (bot challenge).');
  let css = [...page.text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1])
    .join('\n');
  for (const link of cssLinks(page.text, page.finalUrl)) {
    const sheet = await fetcher(link);
    if (sheet && sheet.status < 400) css += `\n${sheet.text}`;
  }
  const profile = parseBrandHtml(page.text, css, page.finalUrl);
  if (!profile.name) profile.name = { value: businessName, source: 'Entered by hand' };
  return profile;
}

const IMAGE_TYPES = /^image\/(png|jpeg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon)/i;

/** Downloads a logo (at most 300 KB) as a data address, so the share page never loads from the prospect's site. */
export async function fetchLogoDataUri(logoUrl: string): Promise<string | null> {
  try {
    await assertPublicUrl(logoUrl);
    const res = await fetch(logoUrl, {
      signal: AbortSignal.timeout(15000),
      redirect: 'follow',
      headers: { 'User-Agent': 'KyneticPublicRead/1.0' }
    });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !IMAGE_TYPES.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > 300_000) return null;
    return `data:${type.split(';')[0]};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}
