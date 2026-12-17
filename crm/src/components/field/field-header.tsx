'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { signOutSafely } from '@/lib/pwa/client';
import { useField } from './field-provider';

export function FieldHeader() {
  const { items } = useField();
  const [warning, setWarning] = useState<string | null>(null);
  const waiting = items.filter((i) => i.status === 'waiting').length;

  async function signOut() {
    const result = await signOutSafely();
    if (result.blocked) setWarning(result.message);
    else window.location.assign('/sign-in');
  }

  return (
    <header className='bg-background border-border sticky top-0 z-10 border-b px-4 pt-[env(safe-area-inset-top)]'>
      <div className='flex min-h-14 items-center justify-between gap-2'>
        <Link href='/field' className='inline-flex min-h-12 items-center text-lg font-semibold'>
          Today’s visits
        </Link>
        <div className='flex items-center gap-2'>
          {waiting > 0 ? (
            <span className='text-muted-foreground text-xs' data-testid='waiting-count'>
              {waiting} waiting to upload
            </span>
          ) : null}
          <Button variant='outline' className='min-h-12' onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
      </div>
      {warning ? (
        <p role='alert' className='text-destructive pb-3 text-sm'>
          {warning}
        </p>
      ) : null}
    </header>
  );
}
