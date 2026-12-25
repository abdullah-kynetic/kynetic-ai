'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { openNextBatchAction } from './actions';

type Metro = { id: string; name: string; owners: number; batchSize: number; activeBatches: number };

export function MetroPanel({ metros }: { metros: Metro[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (metros.length === 0) return null;
  return (
    <section className='space-y-3'>
      <h2 className='text-lg font-medium'>Metros</h2>
      <p className='text-muted-foreground text-sm'>
        Owners are worked top down in batches. Open the next batch when the current one is done.
      </p>
      <ul className='divide-y rounded-lg border'>
        {metros.map((m) => {
          const total = Math.max(1, Math.ceil(m.owners / m.batchSize));
          return (
            <li
              key={m.id}
              className='flex flex-wrap items-center justify-between gap-2 p-3 text-sm'
            >
              <span>
                {m.name}: {m.owners} owners, batch {Math.min(m.activeBatches, total)} of {total}{' '}
                open (batches of {m.batchSize})
              </span>
              <button
                type='button'
                disabled={pending || m.activeBatches >= total}
                onClick={() => {
                  setError(null);
                  start(async () => {
                    const r = await openNextBatchAction(m.id, m.activeBatches + 1);
                    if (!r.ok) setError(r.message);
                    else router.refresh();
                  });
                }}
                className='rounded-md border px-3 py-2 disabled:opacity-50'
              >
                Open next batch
              </button>
            </li>
          );
        })}
      </ul>
      {error && (
        <p role='alert' className='text-sm text-red-700'>
          {error}
        </p>
      )}
    </section>
  );
}
