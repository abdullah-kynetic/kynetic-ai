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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { notify } from '@/lib/notify';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { createFormAction } from './actions';

export function NewForm({ label = 'New form' }: { label?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('Request a quote');
  const [pending, start] = useTransition();

  const submit = () =>
    start(async () => {
      const r = await createFormAction(name);
      if (!r.ok) {
        notify.error(r.error.message);
        return;
      }
      setOpen(false);
      router.push(`/dashboard/leads/forms/${r.formId}`);
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button>{label}</Button>} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New form</DialogTitle>
          <DialogDescription>
            It starts as the remodeler lead form: name, phone, email, project, city and details. You
            can change every field before you publish.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Label htmlFor='new-form-name'>Form name</Label>
          <Input
            id='new-form-name'
            value={name}
            maxLength={120}
            required
            onChange={(e) => setName(e.target.value)}
          />
          <DialogFooter className='mt-4'>
            <Button type='submit' disabled={pending || !name.trim()}>
              {pending ? 'Creating' : 'Create form'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
