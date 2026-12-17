'use client';

import { Button } from '@/components/ui/button';
import { notify } from '@/lib/notify';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { replaySubmissionAction } from '../../actions';

export function ReplayButton({ formId, submissionId }: { formId: string; submissionId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      type='button'
      variant='outline'
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await replaySubmissionAction(formId, submissionId);
          if (!r.ok) {
            notify.error(r.error.message);
            return;
          }
          notify.success('Sent again. It will show as a lead in a moment.');
          router.refresh();
        })
      }
    >
      {pending ? 'Trying again' : 'Try again'}
    </Button>
  );
}

/** Asks for a five-minute link only when pressed, so links in the page never go stale. */
export function FileLink({ fileId, name }: { fileId: string; name: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type='button'
      variant='link'
      className='h-auto min-h-6 p-0'
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const res = await fetch(`/api/forms/files/${fileId}/url`);
          const body = (await res.json()) as {
            ok: boolean;
            data?: { url: string };
            error?: { message: string };
          };
          if (!res.ok || !body.data?.url) {
            notify.error(body.error?.message ?? 'Could not open the file.');
            return;
          }
          window.open(body.data.url, '_blank', 'noopener,noreferrer');
        } catch {
          notify.error('Could not open the file. Check your connection and try again.');
        } finally {
          setBusy(false);
        }
      }}
    >
      Open {name}
    </Button>
  );
}
