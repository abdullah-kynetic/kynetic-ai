'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { callApi, toMinor } from './api-client';

/** Skip a preview month, or approve it by typing its total back. Approval needs the flag, which is off. */
export function RunActions({
  runId,
  tenantId,
  totalLabel,
  canApprove,
  needsAck
}: {
  runId: string;
  tenantId: string;
  totalLabel: string;
  canApprove: boolean;
  needsAck: boolean;
}) {
  const router = useRouter();
  const [typed, setTyped] = useState('');
  const [ack, setAck] = useState(false);
  const [msg, setMsg] = useState('');
  async function post(kind: 'skip' | 'approve') {
    setMsg('');
    const minor = toMinor(typed);
    if (kind === 'approve' && minor === null)
      return setMsg('Type the month total, for example 124.50.');
    const body =
      kind === 'skip'
        ? { tenantId }
        : {
            tenantId,
            confirmTotalMinor: minor,
            ...(needsAck ? { acknowledgeUnknown: ack } : {})
          };
    const res = await callApi(`/api/admin/rebill/runs/${runId}/${kind}`, 'POST', body);
    if (!res.ok) return setMsg(res.message);
    router.refresh();
  }
  return (
    <div className='grid gap-2 text-sm'>
      {canApprove ? (
        <>
          <label className='grid gap-1'>
            Type the total ({totalLabel}) to approve
            <input
              className='bg-secondary h-11 rounded-md px-2'
              inputMode='decimal'
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </label>
          {needsAck ? (
            <label className='flex min-h-11 items-center gap-2'>
              <input type='checkbox' checked={ack} onChange={(e) => setAck(e.target.checked)} />
              Days with unknown cost are left out of the bill
            </label>
          ) : null}
        </>
      ) : null}
      <div className='flex gap-2'>
        {canApprove ? (
          <Button className='min-h-11' onClick={() => post('approve')}>
            Approve month
          </Button>
        ) : null}
        <Button className='min-h-11' variant='outline' onClick={() => post('skip')}>
          Skip month
        </Button>
      </div>
      <p role='status'>{msg}</p>
    </div>
  );
}
