'use client';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog';
import { notify } from '@/lib/notify';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { deleteRecordingAction } from './actions';

/** SPEC-1-10-A7. Owner only: deletes this call's recording. The transcript stays. */
export function DeleteRecording({ callId }: { callId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();

  const submit = () =>
    start(async () => {
      const r = await deleteRecordingAction(callId);
      if (!r.ok) {
        notify.error(r.message);
        return;
      }
      notify.success('Recording deleted');
      setOpen(false);
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant='outline' size='sm'>
            Delete recording
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this recording?</DialogTitle>
          <DialogDescription>
            The audio is removed for good. The transcript and the call record stay. This is logged.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant='outline' onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant='destructive' onClick={submit} disabled={pending}>
            Delete recording
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
