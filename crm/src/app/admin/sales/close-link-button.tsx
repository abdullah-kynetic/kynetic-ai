'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { createCloseLinkAction } from './actions';

/** Creates the one-time close-call link and shows it for a person to hand over. Nothing is sent. */
export function CloseLinkButton({ appointmentId }: { appointmentId: string }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ url?: string; message?: string }>({});
  return (
    <div className='flex min-w-0 flex-col gap-2'>
      <Button
        type='button'
        variant='outline'
        className='min-h-11'
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await createCloseLinkAction(appointmentId);
            setResult(r.ok ? { url: r.url } : { message: r.message });
          })
        }
      >
        {pending ? 'Creating link' : 'Create close-call link'}
      </Button>
      {result.url && (
        <label className='text-muted-foreground text-xs'>
          Give this link to the prospect yourself. It works for 14 days.
          <input
            readOnly
            value={result.url}
            onFocus={(e) => e.currentTarget.select()}
            className='bg-card mt-1 min-h-11 w-full rounded-md border px-3 text-sm'
          />
        </label>
      )}
      {result.message && (
        <p role='alert' className='text-sm'>
          {result.message}
        </p>
      )}
    </div>
  );
}
