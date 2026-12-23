'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { callApi } from './api-client';

/** Approve or skip one waiting reminder. Approving sends through the outbound gate, which is off until the owner's go-live. */
export function ActionButtons({ id }: { id: string }) {
  const router = useRouter();
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  async function go(kind: 'approve' | 'skip') {
    setBusy(true);
    setMsg('');
    const res = await callApi(`/api/collections/actions/${id}/${kind}`, 'POST', {});
    setBusy(false);
    if (!res.ok) return setMsg(res.message);
    setMsg(kind === 'skip' ? 'Skipped.' : 'Approved. It goes out only if sending is switched on.');
    router.refresh();
  }
  return (
    <div className='grid gap-1'>
      <div className='flex gap-2'>
        <Button className='min-h-11' disabled={busy} onClick={() => go('approve')}>
          Approve
        </Button>
        <Button className='min-h-11' variant='outline' disabled={busy} onClick={() => go('skip')}>
          Skip
        </Button>
      </div>
      <p role='status' className='text-sm'>
        {msg}
      </p>
    </div>
  );
}

type Policy = {
  firstReminderAuto: boolean;
  minDaysBetween: number;
  maxReminders: number;
};

/** The owner can make the caps stricter, never looser; the server refuses anything else. */
export function PolicyForm({ policy }: { policy: Policy }) {
  const router = useRouter();
  const [auto, setAuto] = useState(policy.firstReminderAuto);
  const [gap, setGap] = useState(String(policy.minDaysBetween));
  const [max, setMax] = useState(String(policy.maxReminders));
  const [msg, setMsg] = useState('');
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const res = await callApi('/api/collections/policy', 'PATCH', {
      firstReminderAuto: auto,
      minDaysBetween: Number(gap),
      maxReminders: Number(max)
    });
    if (!res.ok) return setMsg(res.message);
    setMsg('Saved.');
    router.refresh();
  }
  return (
    <form onSubmit={save} className='grid max-w-md gap-3 text-sm' aria-label='Reminder rules'>
      <label className='flex min-h-11 items-center gap-2'>
        <input type='checkbox' checked={auto} onChange={(e) => setAuto(e.target.checked)} />
        Send the first reminder automatically
      </label>
      <label className='grid gap-1'>
        Days between reminders (5 or more)
        <input
          className='bg-secondary h-11 rounded-md px-2'
          inputMode='numeric'
          value={gap}
          onChange={(e) => setGap(e.target.value)}
        />
      </label>
      <label className='grid gap-1'>
        Most reminders per invoice (up to 5)
        <input
          className='bg-secondary h-11 rounded-md px-2'
          inputMode='numeric'
          value={max}
          onChange={(e) => setMax(e.target.value)}
        />
      </label>
      <Button type='submit' className='min-h-11 justify-self-start'>
        Save rules
      </Button>
      <p role='status'>{msg}</p>
    </form>
  );
}
