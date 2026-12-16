'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Refetch every 15 seconds while the page is visible (SPEC-1-07 section 6). */
export function AutoRefresh({ seconds = 15 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}
