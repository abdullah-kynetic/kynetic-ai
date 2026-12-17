import { MERGE_FIELDS, type MergeValues } from './render';
import {
  INLINE_MARKUP,
  isSafeLink,
  MAX_HTML_BYTES,
  templateProblems,
  type ColumnBlock,
  type TemplateBlock,
  type TemplateKind
} from './template-blocks';

// SPEC-6-05: one pure render function for previews, test sends and sequence steps, so the stub and live
// paths are the same code. The HTML is a 600px table layout that works in Gmail, Apple Mail and
// Outlook; the plain-text part is built from the blocks (not by stripping HTML) and carries the same
// links. When tracking is on, each link (never the unsubscribe link) is swapped for a `/l/` token.

export type RenderFooter = {
  businessName: string;
  /** Required for a marketing render (SPEC-6-04): the physical address under every marketing email. */
  businessAddress: string | null;
  /** Required for a marketing render. */
  unsubscribeUrl: string | null;
};

export type RenderInput = {
  kind: TemplateKind;
  subject: string;
  preheader?: string | null;
  blocks: TemplateBlock[];
  merge: Omit<MergeValues, 'unsubscribe_url'>;
  footer: RenderFooter;
  /** When set, link i becomes `track(i)`. The unsubscribe link is never tracked. */
  track?: (index: number) => string;
};

export type RenderOutput = {
  subject: string;
  html: string;
  text: string;
  /** Original URLs in link order; stored on the message as `link_map` so `/l/` can only go there. */
  links: string[];
};

export class TemplateRenderError extends Error {
  constructor(
    readonly code: 'footer_required' | 'footer_needs_address' | 'too_big' | 'invalid',
    message: string
  ) {
    super(message);
    this.name = 'TemplateRenderError';
  }
}

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
/** Only web links are tracked; mailto and tel stay as they are. */
const isWeb = (url: string) => /^https?:\/\//i.test(url);
const TOKEN = /\{\{\s*([a-z_]+)\s*\}\}/g;

class Linker {
  readonly links: string[] = [];
  constructor(private readonly track?: (i: number) => string) {}
  href(url: string): string {
    const i = this.links.push(url) - 1;
    return this.track && isWeb(url) ? this.track(i) : url;
  }
}

type Ctx = { merge: MergeValues; linker: Linker };

const fill = (s: string, v: MergeValues) =>
  s.replace(TOKEN, (_, k: string) =>
    (MERGE_FIELDS as readonly string[]).includes(k) ? v[k as keyof MergeValues] : ''
  );

// Inline markup: **bold**, *italic*, [label](url), newline. Everything else is literal text. A link
// whose target is not a safe scheme stays literal text (saving refuses it too, SPEC-6-05-A3).
const INLINE = INLINE_MARKUP;

// Markup is parsed on the template text first and merge values are filled into the pieces after, so a
// contact's name can never add a link or formatting to an email.
function inlineHtml(raw: string, c: Ctx): string {
  const lit = (t: string) => esc(fill(t, c.merge)).replace(/\n/g, '<br>');
  let out = '';
  let last = 0;
  for (const m of raw.matchAll(INLINE)) {
    out += lit(raw.slice(last, m.index));
    if (m[1] !== undefined) out += `<strong>${lit(m[1])}</strong>`;
    else if (m[2] !== undefined) out += `<em>${lit(m[2])}</em>`;
    else if (!isSafeLink(m[4]!)) out += lit(m[0]);
    else out += `<a href="${esc(c.linker.href(m[4]!))}" style="color:#1f4fd8">${lit(m[3]!)}</a>`;
    last = m.index! + m[0].length;
  }
  return out + lit(raw.slice(last));
}

function inlineText(raw: string, c: Ctx, hrefs: string[]): string {
  const lit = (t: string) => fill(t, c.merge);
  let out = '';
  let last = 0;
  for (const m of raw.matchAll(INLINE)) {
    out += lit(raw.slice(last, m.index));
    if (m[1] !== undefined) out += lit(m[1]);
    else if (m[2] !== undefined) out += lit(m[2]);
    else if (!isSafeLink(m[4]!)) out += lit(m[0]);
    else out += `${lit(m[3]!)} (${hrefs.shift()})`;
    last = m.index! + m[0].length;
  }
  return out + lit(raw.slice(last));
}

const FONT = 'font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1a1a1a';

function blockHtml(b: TemplateBlock | ColumnBlock, c: Ctx): string {
  switch (b.type) {
    case 'heading': {
      const size = b.level === 1 ? 28 : 22;
      return `<tr><td style="padding:8px 24px"><h${b.level} style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:${size}px;line-height:1.25;color:#1a1a1a">${esc(fill(b.text, c.merge))}</h${b.level}></td></tr>`;
    }
    case 'text':
      return `<tr><td style="padding:8px 24px;${FONT}">${inlineHtml(b.text, c)}</td></tr>`;
    case 'image': {
      const img = `<img src="${esc(b.src)}" alt="${esc(b.alt)}" width="552" style="display:block;width:100%;max-width:552px;height:auto;border:0">`;
      const inner = b.href ? `<a href="${esc(c.linker.href(b.href))}">${img}</a>` : img;
      return `<tr><td style="padding:8px 24px">${inner}</td></tr>`;
    }
    case 'button':
      return `<tr><td style="padding:12px 24px"><a href="${esc(c.linker.href(b.url))}" style="display:inline-block;padding:12px 24px;border-radius:6px;background:${b.color};color:${b.textColor};font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;text-decoration:none">${esc(fill(b.text, c.merge))}</a></td></tr>`;
    case 'divider':
      return `<tr><td style="padding:8px 24px"><hr style="border:0;border-top:1px solid #d9d9d9;margin:0"></td></tr>`;
    case 'spacer':
      return `<tr><td style="height:${b.height}px;line-height:${b.height}px;font-size:1px">&nbsp;</td></tr>`;
    case 'columns2': {
      const col = (items: ColumnBlock[]) =>
        `<td class="kc" width="50%" valign="top" style="width:50%;vertical-align:top"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${items.map((x) => blockHtml(x, c)).join('')}</table></td>`;
      return `<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${col(b.left)}${col(b.right)}</tr></table></td></tr>`;
    }
    case 'footer':
      return ''; // rendered by renderFooter so its links are never tracked
  }
}

function blockText(b: TemplateBlock | ColumnBlock, c: Ctx, hrefs: string[]): string {
  switch (b.type) {
    case 'heading':
      return fill(b.text, c.merge).toUpperCase();
    case 'text':
      return inlineText(b.text, c, hrefs);
    case 'image': {
      const alt = b.alt.trim();
      return b.href ? `${alt} (${hrefs.shift()})` : alt ? `[${alt}]` : '';
    }
    case 'button':
      return `${fill(b.text, c.merge)}: ${hrefs.shift()}`;
    case 'divider':
      return '----';
    case 'spacer':
    case 'footer':
      return '';
    case 'columns2':
      return [...b.left, ...b.right]
        .map((x) => blockText(x, c, hrefs))
        .filter(Boolean)
        .join('\n\n');
  }
}

function footerParts(input: RenderInput): { html: string; text: string } {
  const f = input.footer;
  const name = esc(f.businessName);
  if (input.kind === 'system') {
    return {
      html: `<tr><td style="padding:16px 24px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#595959">${name}${f.businessAddress ? `, ${esc(f.businessAddress)}` : ''}</td></tr>`,
      text: `${f.businessName}${f.businessAddress ? `, ${f.businessAddress}` : ''}`
    };
  }
  if (!f.businessAddress?.trim() || !f.unsubscribeUrl) {
    throw new TemplateRenderError(
      'footer_needs_address',
      'Marketing emails need your business address and an unsubscribe link.'
    );
  }
  return {
    html: `<tr><td style="padding:16px 24px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#595959">${name}, ${esc(f.businessAddress)}<br><a href="${esc(f.unsubscribeUrl)}" style="color:#595959">Unsubscribe</a></td></tr>`,
    text: `${f.businessName}, ${f.businessAddress}\nUnsubscribe: ${f.unsubscribeUrl}`
  };
}

/**
 * Renders one email. Refuses a marketing template without its footer (SPEC-6-05-A2) and anything over
 * the size limit. Merge values are escaped in the HTML part like every other piece of text.
 */
export function renderTemplate(input: RenderInput): RenderOutput {
  const footerProblem = templateProblems(input.kind, input.blocks).find(
    (p) => p.code === 'footer_required'
  );
  if (footerProblem) throw new TemplateRenderError('footer_required', footerProblem.message);
  const merge: MergeValues = {
    ...input.merge,
    unsubscribe_url: input.footer.unsubscribeUrl ?? ''
  };
  const linker = new Linker(input.track);
  const c: Ctx = { merge, linker };

  const rows: string[] = [];
  let footerRow = '';
  let footerText = '';
  const textParts: string[] = [];
  // first pass: HTML, which also numbers the links in order
  for (const b of input.blocks) {
    if (b.type === 'footer') {
      const f = footerParts(input);
      footerRow = f.html;
      footerText = f.text;
      rows.push(footerRow);
      continue;
    }
    rows.push(blockHtml(b, c));
  }
  if (input.kind === 'system' && !footerRow) {
    // a system email without a footer block still names the sender
    const f = footerParts(input);
    footerText = f.text;
    rows.push(f.html);
  }
  // second pass: text, using the same hrefs (tracked when tracking is on)
  const hrefs = linker.links.map((u, i) => (input.track && isWeb(u) ? input.track(i) : u));
  const queue = [...hrefs];
  for (const b of input.blocks) {
    if (b.type === 'footer') {
      textParts.push(footerText);
      continue;
    }
    const t = blockText(b, c, queue);
    if (t) textParts.push(t);
  }
  if (input.kind === 'system' && !input.blocks.some((b) => b.type === 'footer')) {
    textParts.push(footerText);
  }

  const subject = fill(input.subject, merge)
    .replace(/[\r\n]+/g, ' ')
    .trim();
  const pre = input.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(fill(input.preheader, merge))}</div>`
    : '';
  const html = [
    '<!DOCTYPE html>',
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">',
    `<title>${esc(subject)}</title>`,
    '<style>@media (max-width:620px){.kw{width:100%!important}.kc{display:block!important;width:100%!important}}</style>',
    '</head>',
    '<body style="margin:0;padding:0;background:#f4f4f5">',
    pre,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5"><tr><td align="center" style="padding:16px 8px">',
    '<table role="presentation" class="kw" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:8px">',
    rows.join('\n'),
    '</table></td></tr></table></body></html>'
  ].join('\n');
  if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) {
    throw new TemplateRenderError('too_big', 'This email is too large. Remove some blocks.');
  }
  return { subject, html, text: textParts.join('\n\n'), links: linker.links };
}
