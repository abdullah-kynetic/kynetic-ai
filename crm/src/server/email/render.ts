import { z } from 'zod';

// SPEC-6-02 section 3 / 6-05: the frozen body of a broadcast is a short list of blocks. This is the
// minimal renderer the broadcast sender needs; the block editor (SPEC-6-05) produces the same shape.
// Merge fields are a whitelist: first_name, business_name, unsubscribe_url. Anything else is refused
// when the broadcast is scheduled, so a typo never reaches a customer.

export const MERGE_FIELDS = ['first_name', 'business_name', 'unsubscribe_url'] as const;
export type MergeValues = Record<(typeof MERGE_FIELDS)[number], string>;

const text = z.string().max(5000);
const httpsUrl = z.url({ protocol: /^https$/ }).max(2000);

export const blockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('heading'), text: text }),
  z.object({ type: z.literal('paragraph'), text: text }),
  z.object({ type: z.literal('button'), text: z.string().max(80), url: httpsUrl }),
  z.object({ type: z.literal('divider') })
]);
export const bodySnapshotSchema = z.object({ blocks: z.array(blockSchema).min(1).max(60) });
export type BodySnapshot = z.infer<typeof bodySnapshotSchema>;

export const MAX_BODY_BYTES = 100_000;

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const TOKEN = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** Merge tokens that are not on the whitelist, for the schedule-time check. */
export function unknownMergeFields(body: BodySnapshot, subject: string): string[] {
  const found = new Set<string>();
  const scan = (s: string) => {
    for (const m of s.matchAll(TOKEN)) {
      if (!(MERGE_FIELDS as readonly string[]).includes(m[1]!)) found.add(m[1]!);
    }
  };
  scan(subject);
  for (const b of body.blocks) {
    if ('text' in b) scan(b.text);
  }
  return [...found];
}

const fill = (s: string, v: MergeValues) =>
  s.replace(TOKEN, (_, k: string) => (k in v ? v[k as keyof MergeValues] : ''));

/** HTML and plain text for one recipient. Values are escaped in the HTML part. */
export function renderBody(body: BodySnapshot, v: MergeValues): { html: string; text: string } {
  const html: string[] = [];
  const plain: string[] = [];
  for (const b of body.blocks) {
    if (b.type === 'divider') {
      html.push('<hr>');
      plain.push('----');
    } else if (b.type === 'button') {
      html.push(`<p><a href="${esc(b.url)}">${esc(fill(b.text, v))}</a></p>`);
      plain.push(`${fill(b.text, v)}: ${b.url}`);
    } else {
      const t = fill(b.text, v);
      const safe = esc(t).replace(/\n/g, '<br>');
      html.push(b.type === 'heading' ? `<h2>${safe}</h2>` : `<p>${safe}</p>`);
      plain.push(t);
    }
  }
  return { html: html.join('\n'), text: plain.join('\n\n') };
}

export function renderSubject(subject: string, v: MergeValues): string {
  return fill(subject, v)
    .replace(/[\r\n]+/g, ' ')
    .trim();
}
