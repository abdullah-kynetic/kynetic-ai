import { gzipSync } from 'node:zlib';
import { BUDGET, weightBudget, type SurfaceKind } from './budget';
import { contrastRatio } from './color';
import type { Brand } from './html';

// SPEC-5-07 section 5: static checks run on the rendered HTML of a public surface. They run at publish
// (blocking), in CI against every template, and in the weekly audit. They read generated markup, so a
// small tag scanner is enough; no browser is needed for these.

export type CheckStatus = 'pass' | 'warn' | 'fail';
export type CheckResult = { check: string; status: CheckStatus; detail: Record<string, unknown> };
export type CheckReport = { results: CheckResult[]; blocking: boolean };

type Tag = { name: string; attrs: Record<string, string>; index: number; closing: boolean };

function scanTags(html: string): Tag[] {
  const out: Tag[] = [];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const attrs: Record<string, string> = {};
    const are = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let a: RegExpExecArray | null;
    while ((a = are.exec(m[3] ?? ''))) attrs[a[1]!.toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? '';
    out.push({ name: m[2]!.toLowerCase(), attrs, index: m.index, closing: m[1] === '/' });
  }
  return out;
}

function textBetween(html: string, tag: Tag): string {
  const close = html.toLowerCase().indexOf(`</${tag.name}`, tag.index);
  const start = html.indexOf('>', tag.index) + 1;
  return html
    .slice(start, close < 0 ? start : close)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const GENERIC_LINK = /^(click here|here|read more|more|learn more|link)$/i;
const AUTOCOMPLETE_BY_TYPE: Record<string, string> = { tel: 'tel', email: 'email' };

export function checkDocument(html: string): CheckResult[] {
  const tags = scanTags(html);
  const open = tags.filter((t) => !t.closing);
  const out: CheckResult[] = [];
  const add = (check: string, ok: boolean, detail: Record<string, unknown> = {}) =>
    out.push({ check, status: ok ? 'pass' : 'fail', detail });

  const htmlTag = open.find((t) => t.name === 'html');
  const title = open.find((t) => t.name === 'title');
  add('title_lang', Boolean(htmlTag?.attrs.lang) && Boolean(title && textBetween(html, title)));

  const headings = open.filter((t) => /^h[1-6]$/.test(t.name)).map((t) => Number(t.name[1]));
  let orderOk = headings.filter((h) => h === 1).length === 1;
  for (let i = 1; i < headings.length; i++)
    if (headings[i]! - headings[i - 1]! > 1) orderOk = false;
  add('heading_order', orderOk, { headings });

  const badImgs = open.filter((t) => t.name === 'img' && t.attrs.alt === undefined).length;
  const noSize = open.filter((t) => t.name === 'img' && (!t.attrs.width || !t.attrs.height)).length;
  add('alt_text', badImgs === 0, { missing: badImgs });
  add('image_size_attrs', noSize === 0, { missing: noSize });

  const generic: string[] = [];
  for (const t of open)
    if (t.name === 'a') {
      const text = textBetween(html, t);
      if (!text || GENERIC_LINK.test(text)) generic.push(text || '(empty)');
    }
  add('link_text', generic.length === 0, { generic });

  const labelFor = new Set(
    open.filter((t) => t.name === 'label' && t.attrs.for).map((t) => t.attrs.for)
  );
  const unlabeled: string[] = [];
  const noAutocomplete: string[] = [];
  for (const t of open) {
    if (!['input', 'textarea', 'select'].includes(t.name)) continue;
    const type = (t.attrs.type ?? 'text').toLowerCase();
    if (['hidden', 'submit', 'button'].includes(type)) continue;
    if (t.attrs.class === 'hp') continue;
    const labelled = Boolean(t.attrs['aria-label']) || (t.attrs.id && labelFor.has(t.attrs.id));
    // Radios and checkboxes are wrapped in their own <label>; accept an enclosing label.
    const wrapped =
      ['radio', 'checkbox'].includes(type) &&
      html.slice(0, t.index).lastIndexOf('<label') > html.slice(0, t.index).lastIndexOf('</label');
    if (!labelled && !wrapped) unlabeled.push(t.attrs.name ?? t.attrs.id ?? t.name);
    if (AUTOCOMPLETE_BY_TYPE[type] && !t.attrs.autocomplete)
      noAutocomplete.push(t.attrs.name ?? '');
  }
  add('form_labels', unlabeled.length === 0, { unlabeled });
  add('autocomplete', noAutocomplete.length === 0, { missing: noAutocomplete });

  const external: string[] = [];
  for (const t of open) {
    const ref = t.name === 'a' || t.name === 'form' ? '' : (t.attrs.src ?? t.attrs.href ?? '');
    if (/^(https?:)?\/\//i.test(ref) && t.name !== 'base') external.push(ref.slice(0, 80));
  }
  add('third_party', external.length === 0, { external });

  const scripts = open.filter(
    (t) => t.name === 'script' || Object.keys(t.attrs).some((k) => /^on[a-z]+$/.test(k))
  );
  add('no_script', scripts.length === 0, { count: scripts.length });

  const moving = open.filter(
    (t) =>
      t.attrs.autoplay !== undefined ||
      /carousel|slider|marquee/i.test(t.attrs.class ?? '') ||
      t.name === 'marquee'
  );
  add('no_motion', moving.length === 0, { count: moving.length });

  return out;
}

export function checkWeight(
  html: string,
  kind: SurfaceKind,
  imageBytes = 0,
  heroBytes = 0
): CheckResult[] {
  const bytes = gzipSync(Buffer.from(html)).length + imageBytes;
  const budget = weightBudget(kind);
  const status: CheckStatus =
    bytes > budget ? 'fail' : bytes > budget * BUDGET.warnShare ? 'warn' : 'pass';
  const imageStatus: CheckStatus =
    imageBytes > BUDGET.imageBytes.total || heroBytes > BUDGET.imageBytes.hero ? 'fail' : 'pass';
  const requests = 1 + (html.match(/<img\b/gi)?.length ?? 0);
  return [
    { check: 'weight', status, detail: { bytes, budget } },
    { check: 'image_weight', status: imageStatus, detail: { imageBytes, heroBytes } },
    {
      check: 'requests',
      status: requests > BUDGET.requests ? 'fail' : 'pass',
      detail: { requests, budget: BUDGET.requests }
    }
  ];
}

/** Contrast of the brand pairs the page actually uses: body text, button label, link text. */
export function checkBrandContrast(brand: Brand): CheckResult {
  const pairs = {
    body: [brand.ink, brand.bg, BUDGET.contrast.body],
    button: [brand.onAccent, brand.accent, BUDGET.contrast.body],
    link: [brand.accent, brand.bg, BUDGET.contrast.body]
  } as const;
  const failing: Record<string, number | null> = {};
  for (const [name, [fg, bg, min]] of Object.entries(pairs)) {
    const r = contrastRatio(fg, bg);
    if (r === null || r < min) failing[name] = r === null ? null : Math.round(r * 100) / 100;
  }
  return {
    check: 'contrast',
    status: Object.keys(failing).length ? 'fail' : 'pass',
    detail: { failing }
  };
}

export function runPublishChecks(input: {
  html: string;
  kind: SurfaceKind;
  brand?: Brand;
  imageBytes?: number;
  heroBytes?: number;
}): CheckReport {
  const results = [
    ...checkDocument(input.html),
    ...checkWeight(input.html, input.kind, input.imageBytes, input.heroBytes),
    ...(input.brand ? [checkBrandContrast(input.brand)] : [])
  ];
  return { results, blocking: results.some((r) => r.status === 'fail') };
}
