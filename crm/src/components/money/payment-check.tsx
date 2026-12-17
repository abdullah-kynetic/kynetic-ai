'use client';

import { useEffect, useState } from 'react';

type S = 'checking' | 'paid' | 'void' | 'timeout';

/** Polls the read-only status for up to 60 seconds. It cannot mark anything paid. */
export function PaymentCheck({ token }: { token: string }) {
  const [state, setState] = useState<S>('checking');
  useEffect(() => {
    let stop = false;
    const started = Date.now();
    async function poll() {
      while (!stop && Date.now() - started < 60_000) {
        try {
          const res = await fetch(`/api/public/invoices/${encodeURIComponent(token)}/status`, {
            cache: 'no-store'
          });
          if (res.ok) {
            const body = (await res.json()) as { status?: { state: 'paid' | 'void' | 'checking' } };
            if (body.status?.state === 'paid' || body.status?.state === 'void') {
              if (!stop) setState(body.status.state);
              return;
            }
          }
        } catch {
          // keep trying until the minute is up
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (!stop) setState('timeout');
    }
    void poll();
    return () => {
      stop = true;
    };
  }, [token]);
  return (
    <p role='status' aria-live='polite' className='font-medium'>
      {state === 'checking'
        ? 'Checking your payment…'
        : state === 'paid'
          ? 'Paid. Thank you.'
          : state === 'void'
            ? 'This invoice is not available.'
            : 'We will email you when it clears.'}
    </p>
  );
}
