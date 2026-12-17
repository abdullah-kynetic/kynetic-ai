'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** While a run is working, reload its data every few seconds so new steps appear (SPEC-4-07 "running (live)"). */
export function LiveRefresh({ seconds = 5 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return (
    <p role='status' className='text-sm'>
      Still working. New steps show up here on their own.
    </p>
  );
}
