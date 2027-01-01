'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { call } from './call';

/** The page's main action. Only staff can be invited from here. */
export function InviteStaff() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setOpen(false);
    setError(null);
  };

  return (
    <>
      <Button onClick={() => setOpen(true)}>Invite staff</Button>
      {/* Mounted on first use: the closed dialog would only add work to the first load. */}
      {open && (
        <Modal
          title='Invite staff'
          description='They can work with your leads and bookings. Only you can manage the team.'
          isOpen={open}
          onClose={close}
        >
          <form
            className='space-y-4'
            onSubmit={async (e) => {
              e.preventDefault();
              setPending(true);
              const r = await call('/api/settings/team/invites', 'POST', { email });
              setPending(false);
              if (!r.ok) return setError(r.message ?? 'Something went wrong.');
              setEmail('');
              close();
              router.refresh();
            }}
          >
            <div className='space-y-1.5'>
              <Label htmlFor='invite-email'>Email</Label>
              <Input
                id='invite-email'
                type='email'
                required
                autoComplete='off'
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            {error && (
              <p role='alert' className='text-destructive text-sm'>
                {error}
              </p>
            )}
            <div className='flex justify-end gap-2'>
              <Button type='button' variant='outline' onClick={close}>
                Cancel
              </Button>
              <Button type='submit' disabled={pending}>
                Send invite
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
