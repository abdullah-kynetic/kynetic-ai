// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import type { ReactNode } from 'react';

/**
 * The paper a quote or invoice is drawn on, on screen and in print (see money/print.css). It takes
 * the theme's card colors; printing turns it black on white.
 */
export function Paper({ children }: { children: ReactNode }) {
  return (
    <article
      data-print-paper
      className='bg-card grid content-start gap-6 rounded-xl border p-4 shadow-sm sm:p-8'
    >
      {children}
    </article>
  );
}

/** Small label over a value, for the dates and names at the top of the paper. */
export function PaperMeta({ items }: { items: [label: string, value: ReactNode][] }) {
  const shown = items.filter(([, value]) => value);
  if (shown.length === 0) return null;
  return (
    <dl className='flex flex-wrap gap-x-8 gap-y-2 text-sm'>
      {shown.map(([label, value]) => (
        <div key={label}>
          <dt className='text-muted-foreground text-xs font-medium tracking-wide uppercase'>
            {label}
          </dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PaperTerms({ text }: { text: string | null | undefined }) {
  if (!text) return null;
  return (
    <section aria-label='Terms' className='border-t pt-3 text-sm break-words whitespace-pre-wrap'>
      {text}
    </section>
  );
}
