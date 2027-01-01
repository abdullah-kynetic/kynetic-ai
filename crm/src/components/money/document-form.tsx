// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from '@tanstack/react-form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Icons } from '@/components/icons';
import { ContactPicker } from '@/components/appointments/contact-picker';
import { callApi, toMinor } from './api-client';
import { DocumentPreview, type DraftValues } from './document-preview';
import { usd } from './format';

type Values = DraftValues & { taxPercent: string };

const blank = () => ({ description: '', quantity: '1', price: '', taxable: false });
const taxBps = (v: Values) => Math.round(Number(v.taxPercent || '0') * 100);
const parse = (v: Values) =>
  v.lines.map((r) => ({
    description: r.description.trim(),
    quantity: Number(r.quantity),
    unitPriceMinor: toMinor(r.price),
    taxable: r.taxable
  }));

const isValid = (kind: 'quote' | 'invoice', v: Values) => {
  const lines = parse(v);
  return (
    lines.length > 0 &&
    lines.every((l) => l.description && l.quantity > 0 && l.unitPriceMinor !== null) &&
    (kind === 'invoice' || v.title.trim().length > 0)
  );
};

/** The running total shown while typing. It is a guide only: the server recomputes on save. */
function runningTotal(v: Values) {
  const amount = (l: ReturnType<typeof parse>[number]) =>
    Math.round(l.quantity * (l.unitPriceMinor ?? 0));
  const lines = parse(v);
  const subtotal = lines.reduce((s, l) => s + amount(l), 0);
  const taxable = lines.reduce((s, l) => s + (l.taxable ? amount(l) : 0), 0);
  const tax = Math.round((taxable * taxBps(v)) / 10000);
  return { subtotal, tax };
}

const label = 'text-sm font-medium';

/** Line-item editor shared by the quote and invoice screens, with the paper beside it. */
export function DocumentForm({ kind }: { kind: 'quote' | 'invoice' }) {
  const router = useRouter();
  const [error, setError] = useState('');

  const form = useForm({
    defaultValues: {
      title: '',
      lines: [blank()],
      taxPercent: '0',
      date: '',
      terms: ''
    } as Values,
    onSubmitMeta: { contactId: null as string | null },
    onSubmit: async ({ value, meta }) => {
      if (!isValid(kind, value)) return;
      setError('');
      const shared = {
        contactId: meta.contactId,
        taxRateBps: taxBps(value),
        termsText: value.terms || null,
        lines: parse(value).map((l) => ({ ...l, unitPriceMinor: l.unitPriceMinor! }))
      };
      const body =
        kind === 'quote'
          ? { ...shared, title: value.title.trim(), validUntil: value.date || null }
          : { ...shared, dueOn: value.date || null };
      const res = await callApi<{
        quote?: { quote: { id: string } };
        invoice?: { invoice: { id: string } };
      }>(kind === 'quote' ? '/api/quotes' : '/api/invoices', 'POST', body);
      if (!res.ok) return setError(res.message);
      const id = kind === 'quote' ? res.data.quote?.quote.id : res.data.invoice?.invoice.id;
      router.push(`/dashboard/money/${kind}s/${id ?? ''}`);
    }
  });

  return (
    <div className='grid items-start gap-5 xl:grid-cols-2'>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const contactId = (new FormData(e.currentTarget).get('contactId') as string) || null;
          if (!form.state.isSubmitting) void form.handleSubmit({ contactId });
        }}
        className='bg-card grid min-w-0 gap-4 rounded-xl border p-4'
      >
        {kind === 'quote' ? (
          <form.Field name='title'>
            {(field) => (
              <div className='grid gap-1'>
                <label htmlFor='doc-title' className={label}>
                  Title
                </label>
                <Input
                  id='doc-title'
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  required
                />
              </div>
            )}
          </form.Field>
        ) : null}
        <ContactPicker />
        <form.Field name='lines' mode='array'>
          {(lines) => (
            <fieldset className='grid min-w-0 gap-3'>
              <legend className={`${label} mb-2`}>Line items</legend>
              {lines.state.value.map((_, i) => (
                <div
                  key={i}
                  className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 border-b pb-3'
                >
                  <form.Field name={`lines[${i}].description`}>
                    {(field) => (
                      <Input
                        className='col-span-3'
                        aria-label={`Description, item ${i + 1}`}
                        placeholder='Description'
                        value={field.state.value}
                        onChange={(e) => field.handleChange(e.target.value)}
                      />
                    )}
                  </form.Field>
                  <form.Field name={`lines[${i}].quantity`}>
                    {(field) => (
                      <Input
                        aria-label={`Quantity, item ${i + 1}`}
                        inputMode='decimal'
                        value={field.state.value}
                        onChange={(e) => field.handleChange(e.target.value)}
                      />
                    )}
                  </form.Field>
                  <form.Field name={`lines[${i}].price`}>
                    {(field) => (
                      <Input
                        aria-label={`Unit price in dollars, item ${i + 1}`}
                        inputMode='decimal'
                        placeholder='0.00'
                        value={field.state.value}
                        onChange={(e) => field.handleChange(e.target.value)}
                      />
                    )}
                  </form.Field>
                  <form.Field name={`lines[${i}].taxable`}>
                    {(field) => (
                      <label className='flex min-h-11 items-center gap-2 text-sm'>
                        <input
                          type='checkbox'
                          className='size-5'
                          checked={field.state.value}
                          onChange={(e) => field.handleChange(e.target.checked)}
                        />
                        Taxable
                      </label>
                    )}
                  </form.Field>
                  {lines.state.value.length > 1 ? (
                    <Button
                      type='button'
                      variant='ghost'
                      className='col-span-3 min-h-11 justify-self-end'
                      onClick={() => lines.removeValue(i)}
                    >
                      <Icons.trash aria-hidden='true' />
                      Remove item {i + 1}
                    </Button>
                  ) : null}
                </div>
              ))}
              <Button
                type='button'
                variant='outline'
                className='min-h-11 justify-self-start'
                onClick={() => lines.pushValue(blank())}
              >
                Add item
              </Button>
            </fieldset>
          )}
        </form.Field>
        <div className='grid gap-3 sm:grid-cols-2'>
          <form.Field name='taxPercent'>
            {(field) => (
              <div className='grid gap-1'>
                <label htmlFor='doc-tax' className={label}>
                  Tax rate (%)
                </label>
                <Input
                  id='doc-tax'
                  inputMode='decimal'
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
              </div>
            )}
          </form.Field>
          <form.Field name='date'>
            {(field) => (
              <div className='grid gap-1'>
                <label htmlFor='doc-date' className={label}>
                  {kind === 'quote' ? 'Valid until' : 'Due on'}
                </label>
                <Input
                  id='doc-date'
                  type='date'
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
              </div>
            )}
          </form.Field>
        </div>
        <form.Field name='terms'>
          {(field) => (
            <div className='grid gap-1'>
              <label htmlFor='doc-terms' className={label}>
                Terms (shown to your customer)
              </label>
              <Textarea
                id='doc-terms'
                rows={4}
                value={field.state.value}
                onChange={(e) => field.handleChange(e.target.value)}
              />
            </div>
          )}
        </form.Field>
        <form.Subscribe selector={(s) => [s.values, s.isSubmitting] as const}>
          {([values, busy]) => {
            const { subtotal, tax } = runningTotal(values);
            return (
              <>
                <p aria-live='polite' className='text-sm tabular-nums'>
                  Subtotal {usd(subtotal)}
                  {tax > 0 ? `, tax ${usd(tax)}` : ''}, total <strong>{usd(subtotal + tax)}</strong>
                </p>
                {error ? (
                  <p role='alert' className='text-alert text-sm'>
                    {error}
                  </p>
                ) : null}
                <Button
                  type='submit'
                  className='min-h-11 justify-self-start'
                  disabled={!isValid(kind, values) || busy}
                >
                  {busy ? 'Saving…' : `Save ${kind} as draft`}
                </Button>
              </>
            );
          }}
        </form.Subscribe>
      </form>
      <form.Subscribe selector={(s) => s.values}>
        {(values) => <DocumentPreview kind={kind} values={values} />}
      </form.Subscribe>
    </div>
  );
}
