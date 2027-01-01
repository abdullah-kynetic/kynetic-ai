'use client';

import Link from 'next/link';
import { useState, useTransition, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { KIND_LABEL, KIND_SWATCH } from './appointment-types';
import {
  READ_ONLY_TEXT,
  STATUS_TEXT,
  nameOf,
  type CalendarActions,
  type InteractiveItem
} from './calendar-interactive';
import { zonedDateTime, zonedLocalTime, zonedTimeLabel } from './model';

type Props = Pick<CalendarActions, 'statusAction' | 'cancelAction'> & {
  timeZone: string;
  canEdit: boolean;
  alert: ReactNode;
  moveTo: (item: InteractiveItem, startMs: number) => void;
  onClose: () => void;
  onDone: () => void;
};

/** The detail sheet: what was booked, then move, complete, no show and cancel. */
export function AppointmentSheet({ item, ...props }: Props & { item: InteractiveItem | null }) {
  return (
    <Sheet open={item !== null} onOpenChange={(next) => (next ? null : props.onClose())}>
      {item ? (
        <SheetContent className='overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md'>
          <Details key={item.id} item={item} {...props} />
        </SheetContent>
      ) : null}
    </Sheet>
  );
}

function Details({
  item,
  timeZone,
  canEdit,
  alert,
  moveTo,
  onDone,
  statusAction,
  cancelAction
}: Props & { item: InteractiveItem }) {
  const when = zonedDateTime(item.startsAt, timeZone);
  const hh = String(Math.floor(when.minutes / 60)).padStart(2, '0');
  const mm = String(when.minutes % 60).padStart(2, '0');
  const [date, setDate] = useState(when.date);
  const [time, setTime] = useState(`${hh}:${mm}`);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [pending, startTransition] = useTransition();
  const editable = canEdit && item.status === 'scheduled';
  const minutes = Math.round(
    (new Date(item.endsAt).getTime() - new Date(item.startsAt).getTime()) / 60000
  );
  const dayText = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  }).format(new Date(`${when.date}T12:00:00Z`));
  const run = (fn: () => Promise<void>) =>
    startTransition(async () => {
      try {
        await fn();
      } catch {
        toast.error('That could not be saved. Nothing was changed.');
        return;
      }
      onDone();
    });

  return (
    <>
      <SheetHeader className='pe-14'>
        <SheetTitle>{nameOf(item)}</SheetTitle>
        <SheetDescription>
          {dayText}, {zonedTimeLabel(item.startsAt, timeZone)} to{' '}
          {zonedTimeLabel(item.endsAt, timeZone)}. Times are {timeZone}.
        </SheetDescription>
      </SheetHeader>
      <div className='grid gap-4 px-4 pb-6'>
        {alert}
        {!canEdit ? <p>{READ_ONLY_TEXT}</p> : null}
        <dl className='grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm'>
          <dt className='text-muted-foreground'>Status</dt>
          <dd>{STATUS_TEXT[item.status] ?? item.status}</dd>
          <dt className='text-muted-foreground'>Type</dt>
          <dd className='flex items-center gap-2'>
            <span
              aria-hidden='true'
              className={cn('size-2.5 rounded-full', KIND_SWATCH[item.kind])}
            />
            {KIND_LABEL[item.kind]}
          </dd>
          <dt className='text-muted-foreground'>Length</dt>
          <dd>{minutes} minutes</dd>
          {item.notes ? (
            <>
              <dt className='text-muted-foreground'>Notes</dt>
              <dd className='min-w-0 break-words whitespace-pre-wrap'>{item.notes}</dd>
            </>
          ) : null}
        </dl>
        {item.contactId ? (
          <Link
            href={`/dashboard/contacts/${item.contactId}`}
            className={cn(buttonVariants({ variant: 'outline' }), 'justify-self-start')}
          >
            Open contact
          </Link>
        ) : null}
        {editable ? (
          <form
            className='grid gap-3 border-t pt-4'
            onSubmit={(event) => {
              event.preventDefault();
              const [h, m] = time.split(':').map(Number);
              if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(h) || Number.isNaN(m)) return;
              moveTo(item, zonedLocalTime(date, h! * 60 + m!, timeZone).getTime());
            }}
          >
            <div className='grid gap-1'>
              <label htmlFor={`move-date-${item.id}`}>New date</label>
              <Input
                id={`move-date-${item.id}`}
                type='date'
                value={date}
                required
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
            <div className='grid gap-1'>
              <label htmlFor={`move-time-${item.id}`}>New start time</label>
              <Input
                id={`move-time-${item.id}`}
                type='time'
                step={900}
                value={time}
                required
                onChange={(event) => setTime(event.target.value)}
              />
            </div>
            <Button type='submit' disabled={pending}>
              Move
            </Button>
          </form>
        ) : null}
        {editable ? (
          <div className='flex flex-wrap gap-2'>
            <Button
              type='button'
              variant='outline'
              disabled={pending}
              onClick={() => run(() => statusAction(item.id, 'completed'))}
            >
              Mark completed
            </Button>
            <Button
              type='button'
              variant='outline'
              disabled={pending}
              onClick={() => run(() => statusAction(item.id, 'no_show'))}
            >
              Mark no show
            </Button>
            {confirmCancel ? (
              <Button
                type='button'
                variant='destructive'
                disabled={pending}
                onClick={() => run(() => cancelAction(item.id))}
              >
                Yes, cancel it
              </Button>
            ) : (
              <Button
                type='button'
                variant='outline'
                disabled={pending}
                onClick={() => setConfirmCancel(true)}
              >
                Cancel appointment
              </Button>
            )}
          </div>
        ) : null}
      </div>
    </>
  );
}
