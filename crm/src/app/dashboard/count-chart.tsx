/** A ranked list with thin bars. The bar that matters carries the accent, the rest sit in neutral. */
export function CountChart({
  name,
  rows,
  empty,
  ranked = false,
  highlight = 'max'
}: {
  name: string;
  rows: { label: string; value: number }[];
  empty: string;
  /** Sort largest first (sources). Leave off for ordered steps (funnel, pipeline stages). */
  ranked?: boolean;
  highlight?: 'max' | 'last';
}) {
  const none = !rows.length || rows.every((r) => r.value === 0);
  const list = ranked ? rows.toSorted((a, b) => b.value - a.value) : rows;
  const top = Math.max(...list.map((r) => r.value), 1);
  const lead = highlight === 'last' ? list.length - 1 : list.findIndex((r) => r.value === top);
  return (
    <section
      aria-label={name}
      className='bg-card min-w-0 rounded-[var(--radius-card)] border p-4 sm:p-5'
    >
      <h2 className='text-base font-medium'>{name}</h2>
      {none ? (
        <p className='text-muted-foreground mt-3 text-sm'>{empty}</p>
      ) : (
        <ol className='mt-4 space-y-3'>
          {list.map((row, index) => (
            <li key={row.label}>
              <div className='flex items-baseline justify-between gap-3 text-sm'>
                <span className='min-w-0 truncate'>{row.label.replaceAll('_', ' ')}</span>
                <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                  {row.value}
                </span>
              </div>
              <div className='bg-muted mt-1.5 h-1 overflow-hidden rounded-full' aria-hidden='true'>
                <div
                  className={`h-full rounded-full ${index === lead ? 'bg-chart-1' : 'bg-muted-foreground/40'}`}
                  style={{ width: `${Math.max((row.value / top) * 100, row.value ? 3 : 0)}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
