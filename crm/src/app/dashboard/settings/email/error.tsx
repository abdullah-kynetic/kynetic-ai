'use client';
import { ErrorState } from '@/components/ui/states';

export default function Error({ reset }: { reset: () => void }) {
  return (
    <div className='p-4'>
      <ErrorState
        message='Could not reach the email service. Your settings are safe. Try again.'
        onRetry={reset}
      />
    </div>
  );
}
