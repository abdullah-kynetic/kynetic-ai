// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import { toMinor } from './api-client';
import { longDate } from './format';
import { Paper, PaperMeta, PaperTerms } from './paper';
import { PaperLines } from './public-lines';

export type DraftValues = {
  title: string;
  lines: { description: string; quantity: string; price: string; taxable: boolean }[];
  date: string;
  terms: string;
};

/**
 * The paper as it is being typed. It repeats what was entered and computes nothing: line amounts,
 * tax and totals come from the server once the draft is saved.
 */
export function DocumentPreview({
  kind,
  values
}: {
  kind: 'quote' | 'invoice';
  values: DraftValues;
}) {
  return (
    <section aria-label='Preview' className='grid content-start gap-2'>
      <h2 className='font-medium'>Preview</h2>
      <Paper>
        <div className='min-w-0'>
          <p className='text-muted-foreground text-xs font-medium tracking-wide uppercase'>
            {kind}
          </p>
          <p className='text-xl font-medium break-words'>
            {kind === 'quote' ? values.title.trim() || 'Untitled quote' : 'Draft invoice'}
          </p>
        </div>
        <PaperMeta items={[[kind === 'quote' ? 'Valid until' : 'Due', longDate(values.date)]]} />
        <PaperLines
          lines={values.lines.map((l) => ({
            description: l.description.trim() || 'Item',
            quantity: l.quantity.trim() || '0',
            unitPriceMinor: toMinor(l.price),
            lineTotalMinor: null
          }))}
        />
        <p className='text-muted-foreground border-t pt-3 text-sm'>
          Final amounts are worked out when you save the draft.
        </p>
        <PaperTerms text={values.terms.trim()} />
      </Paper>
    </section>
  );
}
