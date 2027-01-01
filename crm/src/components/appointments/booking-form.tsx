'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { createAppointmentAction } from '@/app/dashboard/appointments/actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ContactPicker } from './contact-picker';
import { zonedInputToIso } from './model';

/**
 * The booking form. The two times are wall time in the business zone, so they are turned into
 * instants here, before the action reads them (the server's own zone must not decide the hour).
 */
export function BookingForm({ timeZone }: { timeZone: string }) {
  const router = useRouter();
  const [formKey, setFormKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      key={formKey}
      method='post'
      className='grid gap-3'
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        for (const name of ['startsAt', 'endsAt'])
          data.set(name, zonedInputToIso(String(data.get(name) ?? ''), timeZone));
        setError(null);
        startTransition(async () => {
          try {
            await createAppointmentAction(data);
          } catch {
            setError(
              'That could not be booked. Pick a free time inside business hours, with the end after the start.'
            );
            return;
          }
          toast('Appointment booked');
          setFormKey((value) => value + 1);
          router.refresh();
        });
      }}
    >
      <ContactPicker />
      <div className='grid gap-1 text-sm'>
        <label htmlFor='book-starts-at'>Start time</label>
        <Input id='book-starts-at' name='startsAt' type='datetime-local' required />
      </div>
      <div className='grid gap-1 text-sm'>
        <label htmlFor='book-ends-at'>End time</label>
        <Input id='book-ends-at' name='endsAt' type='datetime-local' required />
      </div>
      <p className='text-muted-foreground text-xs'>Times are {timeZone}.</p>
      {error ? (
        <p role='alert' className='border-destructive rounded border p-3 text-sm'>
          {error}
        </p>
      ) : null}
      <Button type='submit' disabled={pending}>
        Book
      </Button>
    </form>
  );
}
