'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { TodayTouch } from '@/server/outreach';
import { markTouchAction, setOwnerStatusAction } from './actions';

const channelLabel: Record<string, string> = {
  call: 'Call',
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
  other: 'Other'
};

function TouchCard({ touch }: { touch: TodayTouch }) {
  const router = useRouter();
  const [outcome, setOutcome] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  async function copy() {
    try {
      await navigator.clipboard.writeText(touch.message);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Could not copy. Select the text and copy it by hand.');
    }
  }
  function run(fn: () => Promise<{ ok: boolean; message?: string }>) {
    setError(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.message ?? 'Try again.');
      else router.refresh();
    });
  }

  return (
    <li className='bg-card space-y-3 rounded-lg border p-4'>
      <div className='flex flex-wrap items-baseline justify-between gap-2'>
        <div>
          <p className='font-medium'>{touch.businessName}</p>
          <p className='text-muted-foreground text-sm'>
            {[
              touch.ownerName,
              touch.metro && `${touch.metro}${touch.rank ? ` #${touch.rank}` : ''}`
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <p className='text-sm'>
          Touch {touch.seq}: {channelLabel[touch.channel] ?? touch.channel}
          {touch.overdueDays > 0
            ? ` · ${touch.overdueDays} day${touch.overdueDays === 1 ? '' : 's'} late`
            : ''}
        </p>
      </div>
      {touch.contactValue ? (
        <p className='text-sm'>
          {touch.contactKind === 'business_phone'
            ? 'Business line (not confirmed as owner cell): '
            : ''}
          <span className='font-mono'>{touch.contactValue}</span>
        </p>
      ) : (
        <p className='text-sm text-amber-700'>No contact saved for this channel.</p>
      )}
      <pre className='bg-muted/50 rounded-md p-3 font-sans text-sm whitespace-pre-wrap'>
        {touch.message}
      </pre>
      {touch.missing.length > 0 && (
        <p role='alert' className='text-sm text-amber-700'>
          Fill in before using: {touch.missing.join(', ')}.
        </p>
      )}
      <div className='flex flex-wrap items-center gap-2'>
        <button type='button' onClick={copy} className='rounded-md border px-3 py-2 text-sm'>
          {copied ? 'Copied' : 'Copy message'}
        </button>
        <input
          aria-label={`Outcome for ${touch.businessName}`}
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          placeholder='What happened (optional)'
          maxLength={500}
          className='min-w-48 flex-1 rounded-md border px-3 py-2 text-sm'
        />
        <button
          type='button'
          disabled={pending}
          onClick={() => run(() => markTouchAction(touch.id, 'done', outcome))}
          className='bg-primary text-primary-foreground rounded-md px-3 py-2 text-sm disabled:opacity-50'
        >
          Mark done
        </button>
        <button
          type='button'
          disabled={pending}
          onClick={() => run(() => markTouchAction(touch.id, 'skipped', outcome))}
          className='rounded-md border px-3 py-2 text-sm disabled:opacity-50'
        >
          Skip
        </button>
      </div>
      <OwnerStatus touch={touch} run={run} pending={pending} />
      {error && (
        <p role='alert' className='text-sm text-red-700'>
          {error}
        </p>
      )}
    </li>
  );
}

function OwnerStatus({
  touch,
  run,
  pending
}: {
  touch: TodayTouch;
  run: (fn: () => Promise<{ ok: boolean; message?: string }>) => void;
  pending: boolean;
}) {
  const options: [string, string][] = [
    ['replied', 'Replied'],
    ['booked', 'Booked'],
    ['declined', 'Declined'],
    ['do_not_contact', 'Do not contact']
  ];
  return (
    <div className='text-muted-foreground flex flex-wrap items-center gap-2 text-sm'>
      <span>Stop this owner:</span>
      {options.map(([value, label]) => (
        <button
          key={value}
          type='button'
          disabled={pending}
          onClick={() => run(() => setOwnerStatusAction(touch.ownerId, value))}
          className='rounded-md border px-2 py-1 disabled:opacity-50'
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function TodayList({ touches }: { touches: TodayTouch[] }) {
  if (touches.length === 0)
    return (
      <p className='text-muted-foreground text-sm'>
        Nothing due today. Import a list or open the next batch.
      </p>
    );
  return (
    <ul className='space-y-3'>
      {touches.map((t) => (
        <TouchCard key={t.id} touch={t} />
      ))}
    </ul>
  );
}
