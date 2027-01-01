'use client';

import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import * as React from 'react';
import { InviteForm } from './invite-form';

/** The page's main action: the same invite form, in a dialog. */
export function InviteUser({ tenants }: { tenants: { id: string; name: string }[] }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Invite user</Button>
      {/* Mounted on first use: the closed dialog would only add work to the first load. */}
      {open && (
        <Modal
          title='Invite a client user'
          description='They get access to the client you choose, as an owner or as staff.'
          isOpen={open}
          onClose={() => setOpen(false)}
        >
          <InviteForm tenants={tenants} />
        </Modal>
      )}
    </>
  );
}
