'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';

/** SPEC-6-01 section 10: one Copy button per DNS record, labelled with the record's name, 44 px. */
export function CopyValue({ value, recordName }: { value: string; recordName: string }) {
  const [state, setState] = useState('');
  return (
    <span className='inline-flex items-center gap-2'>
      <Button
        type='button'
        variant='outline'
        className='min-h-11 min-w-11'
        aria-label={`Copy value for ${recordName}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setState('Copied.');
          } catch {
            setState('Could not copy. Select the value and copy it.');
          }
        }}
      >
        Copy
      </Button>
      <span role='status' aria-live='polite' className='text-sm'>
        {state}
      </span>
    </span>
  );
}
