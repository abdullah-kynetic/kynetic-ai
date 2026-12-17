import { z } from 'zod';

// SPEC-6-05 section 3: the block list an email template holds. Text blocks carry a small inline
// markup (**bold**, *italic*, [label](url), line breaks) and never raw HTML: every character a person
// types is escaped when rendered. Links are limited to https, http, mailto and tel, so a
// `javascript:` link is refused when the template is saved (SPEC-6-05-A3).

export const MAX_BLOCKS = 200;
export const MAX_HTML_BYTES = 100_000;

const SAFE_SCHEME = /^(https?:\/\/|mailto:|tel:)/i;
/** True for a link a person may put in an email: http(s), mailto or tel, no spaces or control chars. */
export function isSafeLink(url: string): boolean {
  const u = url.trim();
  if (!u || u.length > 2000 || /[\s<>"'`]/.test(u)) return false;
  for (let i = 0; i < u.length; i += 1) if (u.charCodeAt(i) < 0x20) return false;
  if (!SAFE_SCHEME.test(u)) return false;
  if (/^https?:\/\//i.test(u)) {
    try {
      const parsed = new URL(u);
      return Boolean(parsed.hostname);
    } catch {
      return false;
    }
  }
  return true;
}

const safeLink = z.string().max(2000).refine(isSafeLink, { message: 'unsafe_link' });

/** Inline markup in a text block: **bold**, *italic*, [label](url). Shared with the renderer. */
export const INLINE_MARKUP = /\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;

/** The link targets written inline in a text block, in order. */
export function inlineLinks(text: string): string[] {
  return [...text.matchAll(INLINE_MARKUP)].filter((m) => m[4] !== undefined).map((m) => m[4]!);
}
const httpsImage = z
  .string()
  .max(2000)
  .refine((u) => /^https:\/\//i.test(u) && isSafeLink(u), {
    message: 'image_must_be_https'
  });
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'color_hex');
const inlineText = z
  .string()
  .max(5000)
  .refine((t) => inlineLinks(t).every(isSafeLink), { message: 'unsafe_link' });

const heading = z.strictObject({
  type: z.literal('heading'),
  text: z.string().min(1).max(200),
  level: z.union([z.literal(1), z.literal(2)]).default(2)
});
const text = z.strictObject({ type: z.literal('text'), text: inlineText });
const image = z.strictObject({
  type: z.literal('image'),
  src: httpsImage,
  // checked separately so the editor can say "Add a description of this image" (SPEC-6-05-A9)
  alt: z.string().max(300).default(''),
  href: safeLink.optional()
});
const button = z.strictObject({
  type: z.literal('button'),
  text: z.string().min(1).max(80),
  url: safeLink,
  color: color.default('#1f4fd8'),
  textColor: color.default('#ffffff')
});
const divider = z.strictObject({ type: z.literal('divider') });
const spacer = z.strictObject({
  type: z.literal('spacer'),
  height: z.number().int().min(4).max(80).default(16)
});
const footer = z.strictObject({ type: z.literal('footer') });

const columnBlock = z.discriminatedUnion('type', [heading, text, image, button]);
const columns2 = z.strictObject({
  type: z.literal('columns2'),
  left: z.array(columnBlock).max(10),
  right: z.array(columnBlock).max(10)
});

export const templateBlockSchema = z.discriminatedUnion('type', [
  heading,
  text,
  image,
  button,
  divider,
  spacer,
  columns2,
  footer
]);
export type TemplateBlock = z.output<typeof templateBlockSchema>;
export type ColumnBlock = z.output<typeof columnBlock>;
export const BLOCK_TYPES = [
  'heading',
  'text',
  'image',
  'button',
  'divider',
  'spacer',
  'columns2',
  'footer'
] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

export const templateKindSchema = z.enum(['marketing', 'system']);
export type TemplateKind = z.infer<typeof templateKindSchema>;

export const templateBlocksSchema = z.array(templateBlockSchema).max(MAX_BLOCKS);

/** Plain-language problems that stop a save. Keys are stable for tests and the editor. */
export type TemplateProblem =
  | { code: 'footer_required'; message: string }
  | { code: 'footer_once'; message: string }
  | { code: 'image_alt_required'; message: string; index: number }
  | { code: 'too_many_blocks'; message: string }
  | { code: 'invalid'; message: string };

const ALT_MESSAGE = 'Add a description of this image';

function countBlocks(blocks: TemplateBlock[]): number {
  return blocks.reduce(
    (n, b) => n + 1 + (b.type === 'columns2' ? b.left.length + b.right.length : 0),
    0
  );
}

/**
 * Checks that go beyond the shape: a marketing template must keep its footer (SPEC-6-05-A2, the
 * unsubscribe link and address live there), every image needs a description (A9), and the size limit.
 */
export function templateProblems(kind: TemplateKind, blocks: TemplateBlock[]): TemplateProblem[] {
  const out: TemplateProblem[] = [];
  const footers = blocks.filter((b) => b.type === 'footer').length;
  if (kind === 'marketing' && footers === 0) {
    out.push({
      code: 'footer_required',
      message: 'Marketing emails must keep the footer with your address and the unsubscribe link.'
    });
  }
  if (footers > 1) out.push({ code: 'footer_once', message: 'Use one footer block.' });
  blocks.forEach((b, index) => {
    const images =
      b.type === 'image' ? [b] : b.type === 'columns2' ? [...b.left, ...b.right] : ([] as const);
    for (const img of images) {
      if (img.type === 'image' && !img.alt.trim()) {
        out.push({ code: 'image_alt_required', message: ALT_MESSAGE, index });
      }
    }
  });
  if (countBlocks(blocks) > MAX_BLOCKS) {
    out.push({
      code: 'too_many_blocks',
      message: `Use at most ${MAX_BLOCKS} blocks.`
    });
  }
  return out;
}

/** Parses raw editor input. Returns the blocks or the first problems in plain words. */
export function parseTemplateBlocks(
  kind: TemplateKind,
  raw: unknown
): { ok: true; blocks: TemplateBlock[] } | { ok: false; problems: TemplateProblem[] } {
  const parsed = templateBlocksSchema.safeParse(raw);
  if (!parsed.success) {
    const unsafe = parsed.error.issues.some((i) => i.message === 'unsafe_link');
    const image = parsed.error.issues.some((i) => i.message === 'image_must_be_https');
    return {
      ok: false,
      problems: [
        {
          code: 'invalid',
          message: unsafe
            ? 'One of the links is not allowed. Use a web address, an email or a phone link.'
            : image
              ? 'Images must use a secure (https) address.'
              : 'Some blocks are not valid. Check the highlighted block.'
        }
      ]
    };
  }
  const problems = templateProblems(kind, parsed.data);
  return problems.length ? { ok: false, problems } : { ok: true, blocks: parsed.data };
}

/** WCAG contrast ratio between two #rrggbb colours. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const [r, g, bl] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [
      number,
      number,
      number
    ];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Buttons whose text and background fall below 4.5:1. A warning, not a block on saving. */
export function contrastWarnings(blocks: TemplateBlock[]): number[] {
  const out: number[] = [];
  blocks.forEach((b, i) => {
    const buttons =
      b.type === 'button' ? [b] : b.type === 'columns2' ? [...b.left, ...b.right] : ([] as const);
    for (const btn of buttons) {
      if (btn.type === 'button' && contrastRatio(btn.color, btn.textColor) < 4.5) {
        out.push(i);
        break;
      }
    }
  });
  return out;
}

/** A new block with sensible defaults, for the editor's "Add block" menu. */
export function newBlock(type: BlockType): TemplateBlock {
  switch (type) {
    case 'heading':
      return { type, text: 'Heading', level: 2 };
    case 'text':
      return { type, text: 'Write your message here.' };
    case 'image':
      return { type, src: 'https://', alt: '' };
    case 'button':
      return {
        type,
        text: 'Learn more',
        url: 'https://',
        color: '#1f4fd8',
        textColor: '#ffffff'
      };
    case 'divider':
      return { type };
    case 'spacer':
      return { type, height: 16 };
    case 'columns2':
      return {
        type,
        left: [{ type: 'text', text: 'Left column' }],
        right: [{ type: 'text', text: 'Right column' }]
      };
    case 'footer':
      return { type };
  }
}
