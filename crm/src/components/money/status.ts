import type { Tone } from '@/components/ui/status-pill';

const INVOICE_TONE: Record<string, Tone> = {
  draft: 'neutral',
  sent: 'attention',
  viewed: 'attention',
  partially_paid: 'attention',
  paid: 'gain',
  void: 'neutral'
};
const QUOTE_TONE: Record<string, Tone> = {
  draft: 'neutral',
  sent: 'attention',
  viewed: 'attention',
  accepted: 'gain',
  declined: 'alert',
  expired: 'alert',
  void: 'neutral'
};

const words = (s: string) =>
  s === 'partially_paid' ? 'Partly paid' : s.charAt(0).toUpperCase() + s.slice(1);

export const invoiceStatus = (s: string) => ({
  tone: INVOICE_TONE[s] ?? 'neutral',
  label: words(s)
});
export const quoteStatus = (s: string) => ({ tone: QUOTE_TONE[s] ?? 'neutral', label: words(s) });

/** The filter choices for a list, in the order a document moves through them. */
export const statusFilters = (of: typeof invoiceStatus, values: string[]) =>
  values.map((v): [string, string] => [v, of(v).label]);
