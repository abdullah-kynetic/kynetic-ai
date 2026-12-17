import { usd } from './format';

type Line = {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
  optional?: boolean;
};

/** Line items as a table on wide screens and as cards on a phone (the table collapses to blocks). */
export function PublicLines({
  lines,
  subtotalMinor,
  taxMinor,
  taxLabel,
  totalMinor
}: {
  lines: Line[];
  subtotalMinor: number;
  taxMinor: number;
  taxLabel?: string | null;
  totalMinor: number;
}) {
  return (
    <section aria-label='Items' className='grid gap-3'>
      <ul className='grid gap-2'>
        {lines.map((l, i) => (
          <li
            key={i}
            className='bg-card flex flex-wrap items-baseline justify-between gap-2 rounded-lg border p-3'
          >
            <span className='min-w-0 flex-1 break-words'>
              {l.description}
              {l.optional ? <span className='text-muted-foreground'> (optional)</span> : null}
              <span className='text-muted-foreground block text-sm'>
                {l.quantity} × {usd(l.unitPriceMinor)}
              </span>
            </span>
            <span className='font-medium'>{usd(l.lineTotalMinor)}</span>
          </li>
        ))}
      </ul>
      <dl className='grid gap-1 text-sm'>
        <div className='flex justify-between'>
          <dt>Subtotal</dt>
          <dd>{usd(subtotalMinor)}</dd>
        </div>
        {taxMinor > 0 ? (
          <div className='flex justify-between'>
            <dt>{taxLabel || 'Tax'}</dt>
            <dd>{usd(taxMinor)}</dd>
          </div>
        ) : null}
        <div className='flex justify-between text-base font-semibold'>
          <dt>Total</dt>
          <dd>{usd(totalMinor)}</dd>
        </div>
      </dl>
    </section>
  );
}
