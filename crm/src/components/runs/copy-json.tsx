'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';

export function CopyJson({ value }: { value: unknown }) {
  const [state, setState] = useState('');
  return (
    <>
      <Button
        variant='outline'
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(JSON.stringify(value, null, 2));
            setState('Copied.');
          } catch {
            setState('Could not copy.');
          }
        }}
      >
        Copy as JSON
      </Button>
      <span role='status' aria-live='polite' className='text-sm'>
        {state}
      </span>
    </>
  );
}
