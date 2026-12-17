import { z } from 'zod';
import { RESERVED_SLUGS } from '@/lib/public-surface/budget';

// SPEC-5-05 section 3. Blocks are plain text only. No HTML, no script, no arbitrary links.

const text = (max: number) => z.string().trim().min(1).max(max);
const PHONE_LIKE = /(?:\+?\d[\s().-]?){7,}/;
const EMAIL_LIKE = /[^\s@]+@[^\s@]+\.[^\s@]+/;

const heroBlock = z.strictObject({
  type: z.literal('hero'),
  headline: text(90),
  subhead: z.string().trim().max(200).default(''),
  imageAssetId: z.uuid().optional(),
  ctaLabel: text(40),
  ctaTarget: z.enum(['form', 'booking', 'phone'])
});

const proofItem = z.strictObject({
  kind: z.enum(['review', 'stat', 'license', 'photo']),
  text: text(280),
  source: z.string().trim().max(80).optional(),
  assetId: z.uuid().optional(),
  // A review must be typed by the client with their own attestation: no reviews table holds text yet.
  typedByClient: z.literal(true).optional()
});
const proofBlock = z.strictObject({
  type: z.literal('proof'),
  items: z.array(proofItem).min(1).max(6)
});
const formBlock = z.strictObject({ type: z.literal('form'), formId: z.uuid() });
const bookingBlock = z.strictObject({ type: z.literal('booking'), label: text(40) });
const textBlock = z.strictObject({ type: z.literal('text'), heading: text(80), body: text(800) });
const footerBlock = z.strictObject({
  type: z.literal('footer'),
  businessName: text(120),
  phone: z.string().trim().max(30).default(''),
  address: z.string().trim().max(200).default(''),
  licenseLine: z.string().trim().max(120).default(''),
  privacyUrl: z.string().regex(/^(https:\/\/|\/)\S+$/),
  termsUrl: z.string().regex(/^(https:\/\/|\/)\S+$/)
});

export const blockSchema = z.discriminatedUnion('type', [
  heroBlock,
  proofBlock,
  formBlock,
  bookingBlock,
  textBlock,
  footerBlock
]);
export const blocksSchema = z.array(blockSchema).min(1).max(12);
export type Block = z.output<typeof blockSchema>;
export type HeroBlock = z.output<typeof heroBlock>;
export type FooterBlock = z.output<typeof footerBlock>;

export const TEMPLATE_KEYS = ['remodeler-lead', 'remodeler-booking', 'simple-contact'] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

/** Block order each template allows. A page keeps its template's order; content is what changes. */
export const TEMPLATE_BLOCKS: Record<TemplateKey, Block['type'][]> = {
  'remodeler-lead': ['hero', 'proof', 'form', 'footer'],
  'remodeler-booking': ['hero', 'booking', 'proof', 'footer'],
  'simple-contact': ['hero', 'text', 'form', 'footer']
};

export const slugSchema = z
  .string()
  .regex(/^[a-z0-9-]{3,60}$/)
  .refine((s) => !(RESERVED_SLUGS as readonly string[]).includes(s), 'reserved_slug');

/** Problems that block publishing but are not schema errors. Each names its block. */
export function contentProblems(blocks: Block[]): { block: string; problem: string }[] {
  const out: { block: string; problem: string }[] = [];
  blocks.forEach((b, i) => {
    const at = `${i}:${b.type}`;
    if (b.type === 'proof')
      b.items.forEach((it, j) => {
        if (it.kind === 'review' && !it.typedByClient)
          out.push({ block: `${at}.${j}`, problem: 'review_needs_attestation' });
        if (PHONE_LIKE.test(it.text) || EMAIL_LIKE.test(it.text))
          out.push({ block: `${at}.${j}`, problem: 'contact_detail_in_proof' });
      });
    if (b.type === 'hero' && b.ctaTarget === 'phone') {
      const footer = blocks.find((x) => x.type === 'footer');
      if (!footer || !(footer as FooterBlock).phone)
        out.push({ block: at, problem: 'phone_cta_needs_footer_phone' });
    }
  });
  if (!blocks.some((b) => b.type === 'footer'))
    out.push({ block: 'footer', problem: 'footer_required' });
  return out;
}
