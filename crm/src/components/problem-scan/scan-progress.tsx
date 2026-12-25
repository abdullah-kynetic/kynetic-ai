'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

type Progress = {
  total: number;
  queued: number;
  running: number;
  done: number;
  failed: number;
  pending: boolean;
};

/** Progress for the scans queued in the last few hours. Refreshes every 5 seconds while any are waiting. */
export function ScanProgress({ progress }: { progress: Progress }) {
  const router = useRouter();
  useEffect(() => {
    if (!progress.pending) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [progress.pending, router]);
  if (progress.total === 0) return null;
  const finished = progress.done + progress.failed;
  const pct = Math.round((finished / progress.total) * 100);
  return (
    <section aria-label='Scan progress' className='rounded-md border border-black/15 p-3 text-sm'>
      <p>
        {progress.pending ? 'Scanning' : 'Finished'}: {finished} of {progress.total} done ·{' '}
        {progress.queued} waiting · {progress.running} running · {progress.failed} failed
      </p>
      <progress className='mt-2 w-full' max={100} value={pct} aria-label='Scan progress'>
        {pct}%
      </progress>
      {progress.pending ? (
        <p className='mt-1 text-neutral-600'>
          Scans run one at a time on the worker. This page refreshes itself.
        </p>
      ) : null}
    </section>
  );
}
