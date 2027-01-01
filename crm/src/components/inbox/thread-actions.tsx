'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import {
  snoozeThreadAction,
  assignThreadAction,
  markReadAction,
  setThreadStatusAction
} from '@/app/dashboard/messages/inbox-actions';
import type { ThreadKey } from '@/server/inbox';

export function ThreadActions({
  threadKey,
  status,
  assigneeUserId,
  snoozedUntil,
  members
}: {
  threadKey: ThreadKey;
  status: 'open' | 'snoozed' | 'closed';
  assigneeUserId: string | null;
  snoozedUntil: string | null;
  members: { userId: string; label: string }[];
}) {
  const router = useRouter();
  const [msg, setMsg] = useState('');
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean } & { message?: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? '' : (r.message ?? 'Could not save.'));
      router.refresh();
    });
  return (
    <div className='flex flex-wrap items-end gap-2 border-b p-3'>
      <div className='flex flex-col gap-1 text-sm'>
        <label htmlFor='thread-assignee' className='font-medium'>
          Assigned to
        </label>
        <NativeSelect
          id='thread-assignee'
          disabled={pending}
          value={assigneeUserId ?? ''}
          onChange={(e) => run(() => assignThreadAction(threadKey, e.target.value || null))}
        >
          <option value=''>Nobody</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.label}
            </option>
          ))}
        </NativeSelect>
      </div>
      <Button
        variant='outline'
        size='sm'
        disabled={pending}
        onClick={() =>
          run(() => setThreadStatusAction(threadKey, status === 'closed' ? 'open' : 'closed'))
        }
      >
        {status === 'closed' ? 'Reopen' : 'Close conversation'}
      </Button>
      <Button
        variant='outline'
        size='sm'
        disabled={pending}
        onClick={() => run(() => markReadAction(threadKey))}
      >
        Mark as read
      </Button>
      <p role='status' aria-live='polite' className='text-destructive text-sm'>
        {msg}
      </p>
    </div>
  );
}
