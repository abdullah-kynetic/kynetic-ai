'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ContactPicker } from '@/components/appointments/contact-picker';
import { callApi, toMinor } from './api-client';
import { usd } from './format';

type Row = { description: string; quantity: string; price: string; taxable: boolean };
const blank = (): Row => ({ description: '', quantity: '1', price: '', taxable: false });

/** Line-item editor shared by the quote and invoice screens. Totals are shown live; the server recomputes them. */
export function DocumentForm({ kind }: { kind: 'quote' | 'invoice' }) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [taxPercent, setTaxPercent] = useState('0');
  const [validUntil, setValidUntil] = useState('');
  const [terms, setTerms] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const parsed = useMemo(
    () =>
      rows.map((r) => ({
        description: r.description.trim(),
        quantity: Number(r.quantity),
        unitPriceMinor: toMinor(r.price),
        taxable: r.taxable
      })),
    [rows]
  );
  const valid =
    parsed.length > 0 &&
    parsed.every((l) => l.description && l.quantity > 0 && l.unitPriceMinor !== null) &&
    (kind === 'invoice' || title.trim().length > 0);
  const bps = Math.round(Number(taxPercent || '0') * 100);
  const subtotal = parsed.reduce((s, l) => s + Math.round(l.quantity * (l.unitPriceMinor ?? 0)), 0);
  const taxable = parsed.reduce(
    (s, l) => s + (l.taxable ? Math.round(l.quantity * (l.unitPriceMinor ?? 0)) : 0),
    0
  );
  const tax = Math.round((taxable * bps) / 10000);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!valid || busy) return;
    const contactId = (new FormData(e.currentTarget).get('contactId') as string) || null;
    setBusy(true);
    setError('');
    const lines = parsed.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      unitPriceMinor: l.unitPriceMinor!,
      taxable: l.taxable
    }));
    const body =
      kind === 'quote'
        ? {
            title: title.trim(),
            contactId,
            taxRateBps: bps,
            validUntil: validUntil || null,
            termsText: terms || null,
            lines
          }
        : {
            contactId,
            taxRateBps: bps,
            dueOn: validUntil || null,
            termsText: terms || null,
            lines
          };
    const res = await callApi<{
      quote?: { quote: { id: string } };
      invoice?: { invoice: { id: string } };
    }>(kind === 'quote' ? '/api/quotes' : '/api/invoices', 'POST', body);
    setBusy(false);
    if (!res.ok) return setError(res.message);
    const id = kind === 'quote' ? res.data.quote?.quote.id : res.data.invoice?.invoice.id;
    router.push(`/dashboard/money/${kind}s/${id ?? ''}`);
  }

  const set = (i: number, patch: Partial<Row>) =>
    setRows((cur) => cur.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <form onSubmit={save} className='grid max-w-3xl gap-4'>
      {kind === 'quote' ? (
        <div className='grid gap-1'>
          <label htmlFor='doc-title' className='text-sm font-medium'>
            Title
          </label>
          <Input id='doc-title' value={title} onChange={(e) => setTitle(e.target.value)} required />
        </div>
      ) : null}
      <ContactPicker />
      <fieldset className='grid gap-3'>
        <legend className='text-sm font-medium'>Line items</legend>
        {rows.map((r, i) => (
          <div
            key={i}
            className='bg-card grid gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_6rem_8rem_auto]'
          >
            <Input
              aria-label={`Description, item ${i + 1}`}
              placeholder='Description'
              value={r.description}
              onChange={(e) => set(i, { description: e.target.value })}
            />
            <Input
              aria-label={`Quantity, item ${i + 1}`}
              inputMode='decimal'
              value={r.quantity}
              onChange={(e) => set(i, { quantity: e.target.value })}
            />
            <Input
              aria-label={`Unit price in dollars, item ${i + 1}`}
              inputMode='decimal'
              placeholder='0.00'
              value={r.price}
              onChange={(e) => set(i, { price: e.target.value })}
            />
            <label className='flex min-h-11 items-center gap-2 text-sm'>
              <input
                type='checkbox'
                className='size-5'
                checked={r.taxable}
                onChange={(e) => set(i, { taxable: e.target.checked })}
              />
              Taxable
            </label>
            {rows.length > 1 ? (
              <Button
                type='button'
                variant='outline'
                className='min-h-11 sm:col-span-4'
                onClick={() => setRows((cur) => cur.filter((_, j) => j !== i))}
              >
                Remove item {i + 1}
              </Button>
            ) : null}
          </div>
        ))}
        <Button
          type='button'
          variant='outline'
          className='min-h-11 justify-self-start'
          onClick={() => setRows((cur) => [...cur, blank()])}
        >
          Add item
        </Button>
      </fieldset>
      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='grid gap-1'>
          <label htmlFor='doc-tax' className='text-sm font-medium'>
            Tax rate (%)
          </label>
          <Input
            id='doc-tax'
            inputMode='decimal'
            value={taxPercent}
            onChange={(e) => setTaxPercent(e.target.value)}
          />
        </div>
        <div className='grid gap-1'>
          <label htmlFor='doc-date' className='text-sm font-medium'>
            {kind === 'quote' ? 'Valid until' : 'Due on'}
          </label>
          <Input
            id='doc-date'
            type='date'
            value={validUntil}
            onChange={(e) => setValidUntil(e.target.value)}
          />
        </div>
      </div>
      <div className='grid gap-1'>
        <label htmlFor='doc-terms' className='text-sm font-medium'>
          Terms (shown to your customer)
        </label>
        <Textarea
          id='doc-terms'
          rows={4}
          value={terms}
          onChange={(e) => setTerms(e.target.value)}
        />
      </div>
      <p aria-live='polite' className='text-sm'>
        Subtotal {usd(subtotal)}
        {tax > 0 ? `, tax ${usd(tax)}` : ''}, total <strong>{usd(subtotal + tax)}</strong>
      </p>
      {error ? (
        <p role='alert' className='text-alert text-sm'>
          {error}
        </p>
      ) : null}
      <Button type='submit' className='min-h-11 justify-self-start' disabled={!valid || busy}>
        {busy ? 'Saving…' : `Save ${kind} as draft`}
      </Button>
    </form>
  );
}
