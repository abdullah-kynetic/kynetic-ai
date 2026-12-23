'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { callApi } from './api-client';
import { bpsToPercent, percentToBps } from './billing-screens';

type Initial = {
  taxLabel: string | null;
  defaultRateBps: number | null;
  taxRegistrationText: string | null;
  showTaxLine: boolean;
  acknowledged: boolean;
  disclaimer: string;
};

/** SPEC-3-10 settings. No rate is pre-filled: the owner types their own, and accepts the note once. */
export function TaxForm({ initial, canEdit }: { initial: Initial; canEdit: boolean }) {
  const router = useRouter();
  const ids = [useId(), useId(), useId()];
  const [label, setLabel] = useState(initial.taxLabel ?? '');
  const [rate, setRate] = useState(bpsToPercent(initial.defaultRateBps));
  const [reg, setReg] = useState(initial.taxRegistrationText ?? '');
  const [show, setShow] = useState(initial.showTaxLine);
  const [ack, setAck] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const bps = rate.trim() === '' ? null : percentToBps(rate);
    if (rate.trim() !== '' && bps === null)
      return setMsg('Type the rate as a percent from 0 to 30, for example 7.25.');
    if (!initial.acknowledged && !ack) return setMsg('Tick the box to accept the tax note first.');
    setBusy(true);
    setMsg('');
    const res = await callApi('/api/settings/tax', 'PUT', {
      taxLabel: label.trim() || null,
      defaultRateBps: bps,
      taxRegistrationText: reg.trim() || null,
      showTaxLine: show,
      ...(ack ? { acknowledge: true } : {})
    });
    setBusy(false);
    if (!res.ok) return setMsg(res.message);
    setMsg('Saved.');
    router.refresh();
  }

  return (
    <form onSubmit={save} className='grid max-w-xl gap-4' aria-label='Tax settings'>
      <p className='text-muted-foreground text-sm'>{initial.disclaimer}</p>
      <div className='grid gap-1 text-sm'>
        <label htmlFor={ids[0]}>Tax name on documents</label>
        <Input
          id={ids[0]}
          value={label}
          disabled={!canEdit}
          onChange={(e) => setLabel(e.target.value)}
          placeholder='Sales tax'
          maxLength={60}
        />
      </div>
      <div className='grid gap-1 text-sm'>
        <label htmlFor={ids[1]}>Your tax rate, percent</label>
        <Input
          id={ids[1]}
          inputMode='decimal'
          value={rate}
          disabled={!canEdit}
          onChange={(e) => setRate(e.target.value)}
          placeholder='Type your own rate'
        />
        <span className='text-muted-foreground'>Up to 30. No rate is set for you.</span>
      </div>
      <div className='grid gap-1 text-sm'>
        <label htmlFor={ids[2]}>Registration line on documents (optional)</label>
        <Input
          id={ids[2]}
          value={reg}
          disabled={!canEdit}
          onChange={(e) => setReg(e.target.value)}
          maxLength={200}
        />
      </div>
      <label className='flex min-h-11 items-center gap-2 text-sm'>
        <input
          type='checkbox'
          checked={show}
          disabled={!canEdit}
          onChange={(e) => setShow(e.target.checked)}
        />
        Show the tax line on quotes and invoices
      </label>
      {!initial.acknowledged && canEdit ? (
        <label className='flex min-h-11 items-center gap-2 text-sm'>
          <input type='checkbox' checked={ack} onChange={(e) => setAck(e.target.checked)} />
          I have read the tax note above
        </label>
      ) : null}
      {canEdit ? (
        <Button type='submit' className='min-h-11 justify-self-start' disabled={busy}>
          Save tax settings
        </Button>
      ) : (
        <p className='text-muted-foreground text-sm'>Only the owner can change these.</p>
      )}
      <p role='status' className='text-sm'>
        {msg}
      </p>
    </form>
  );
}
