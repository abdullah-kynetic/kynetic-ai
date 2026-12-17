'use client';
import { ErrorState } from '@/components/ui/states';

export default function Error({ reset }: { reset: () => void }) {
  return (
    <div className='p-4'>
      <ErrorState message='We could not load email templates. Try again.' onRetry={reset} />
    </div>
  );
}
