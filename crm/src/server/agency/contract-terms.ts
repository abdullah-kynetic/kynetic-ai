// SPEC-PR-15. Pure contract-term pricing: no I/O, no price or percent constant. The term discounts and the
// founder percent are passed in from pricing settings (DN-19 is open).
export type TermChoice = 'minimum' | '6' | '12';

/** The minimum term is setup plus this many days, counted from go-live. */
export const MINIMUM_TERM_DAYS = 90;

export type TermInput = {
  setupCents: number;
  monthlyCents: number;
  /** Founder percent when the client holds a founder slot, else null. */
  founderPercent: number | null;
  term: TermChoice;
  termDiscount6Percent: number;
  termDiscount12Percent: number;
  /** YYYY-MM-DD, or null until the client is live. */
  goLiveDate: string | null;
};

export type TermPricing = {
  setupCents: number;
  monthlyBeforeTermCents: number;
  monthlyCents: number;
  termDiscountPercent: number;
  /** Months committed, or null for the minimum term then month to month. */
  committedMonths: 6 | 12 | null;
  termStart: string | null;
  minimumTermEnd: string | null;
  termEnd: string | null;
};

const off = (cents: number, percent: number) => Math.round((cents * (100 - percent)) / 100);

function parse(date: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid date: ${date}`);
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) throw new Error(`Invalid date: ${date}`);
  return t;
}
const iso = (t: Date) => t.toISOString().split('T')[0]!;

export function addDays(date: string, days: number): string {
  const t = parse(date);
  t.setUTCDate(t.getUTCDate() + days);
  return iso(t);
}

export function addMonths(date: string, months: number): string {
  const t = parse(date);
  const day = t.getUTCDate();
  t.setUTCDate(1);
  t.setUTCMonth(t.getUTCMonth() + months);
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return iso(t);
}

export function priceTerm(i: TermInput): TermPricing {
  const founder = i.founderPercent ?? 0;
  const setupCents = off(i.setupCents, founder);
  const monthlyBeforeTermCents = off(i.monthlyCents, founder);
  const termDiscountPercent =
    i.term === '6' ? i.termDiscount6Percent : i.term === '12' ? i.termDiscount12Percent : 0;
  const committedMonths = i.term === '6' ? 6 : i.term === '12' ? 12 : null;
  const termStart = i.goLiveDate;
  return {
    setupCents,
    monthlyBeforeTermCents,
    monthlyCents: off(monthlyBeforeTermCents, termDiscountPercent),
    termDiscountPercent,
    committedMonths,
    termStart,
    minimumTermEnd: termStart ? addDays(termStart, MINIMUM_TERM_DAYS) : null,
    termEnd: termStart && committedMonths ? addMonths(termStart, committedMonths) : null
  };
}
