// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import type { ReactNode } from 'react';
import { usd } from './format';

type Line = {
  description: string;
  quantity: number | string;
  unitPriceMinor: number | null;
  /** Null on a draft that is still being typed: only the server works out amounts. */
  lineTotalMinor: number | null;
  optional?: boolean;
};

const base = 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3';
const withAmounts = `${base} sm:grid-cols-[minmax(0,1fr)_10rem_7rem]`;

/** The lines of a quote or invoice as the paper shows them. One column of text on a phone, three on wider screens. */
export function PaperLines({ lines }: { lines: Line[] }) {
  // A preview has no amounts yet, so it gives that column's room to the description.
  const priced = lines.some((l) => l.lineTotalMinor !== null);
  const columns = priced ? withAmounts : `${base} sm:grid-cols-[minmax(0,1fr)_auto]`;
  return (
    <div>
      <div
        aria-hidden='true'
        className={`${columns} text-muted-foreground border-b pb-2 text-xs font-medium tracking-wide uppercase max-sm:hidden`}
      >
        <span>Description</span>
        <span className='text-right'>Qty × price</span>
        {priced ? <span className='text-right'>Amount</span> : null}
      </div>
      <ul className='divide-y'>
        {lines.map((l, i) => (
          <li key={i} className={`${columns} items-baseline py-3`}>
            <span className='min-w-0 break-words'>
              {l.description}
              {l.optional ? <span className='text-muted-foreground'> (optional)</span> : null}
            </span>
            <span className='text-muted-foreground col-start-1 row-start-2 text-sm tabular-nums sm:col-start-2 sm:row-start-1 sm:text-right'>
              {l.quantity} × {l.unitPriceMinor === null ? '–' : usd(l.unitPriceMinor)}
            </span>
            {l.lineTotalMinor === null ? null : (
              <span className='col-start-2 row-start-1 text-right font-medium tabular-nums sm:col-start-3'>
                {usd(l.lineTotalMinor)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Label and amount rows under the lines, against the right edge on wider screens. */
export function PaperTotals({
  rows
}: {
  rows: { label: ReactNode; minor: number; strong?: boolean }[];
}) {
  return (
    <dl className='grid gap-1 border-t pt-3 text-sm sm:ml-auto sm:w-64'>
      {rows.map((r, i) => (
        <div
          key={i}
          className={`flex justify-between gap-4 tabular-nums ${r.strong ? 'text-base font-semibold' : ''}`}
        >
          <dt>{r.label}</dt>
          <dd>{usd(r.minor)}</dd>
        </div>
      ))}
    </dl>
  );
}

export const totalRows = (t: {
  subtotalMinor: number;
  taxMinor: number;
  taxLabel?: string | null;
  totalMinor: number;
}) => [
  { label: 'Subtotal', minor: t.subtotalMinor },
  ...(t.taxMinor > 0 ? [{ label: t.taxLabel || 'Tax', minor: t.taxMinor }] : []),
  { label: 'Total', minor: t.totalMinor, strong: true }
];

/** Lines and totals together, as the customer's quote and invoice pages show them. */
export function PublicLines({
  lines,
  ...totals
}: {
  lines: Line[];
  subtotalMinor: number;
  taxMinor: number;
  taxLabel?: string | null;
  totalMinor: number;
}) {
  return (
    <section aria-label='Items' className='grid gap-3'>
      <PaperLines lines={lines} />
      <PaperTotals rows={totalRows(totals)} />
    </section>
  );
}
